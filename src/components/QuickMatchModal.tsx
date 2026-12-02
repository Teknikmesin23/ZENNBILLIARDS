import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Bot, Cpu, Loader2, Users, X, Zap } from 'lucide-react';
import { LiquidMetalButton } from '@/components/ui/liquid-metal-button.tsx';
import { MAX_CUSTOM_ENTRY_FEE, PRESET_ENTRY_FEES, sanitizeEntryFee } from '../game/constants.ts';
import { pickRandomQuickMatchOpponent } from '../game/quickMatchAi.ts';
import type { GameVariant, OnlineParticipantMeta, UserProfile } from '../game/types.ts';
import { audioEngine } from '../services/audio.ts';
import { t, type Language } from '../services/i18n.ts';
import {
  fetchMyWalletCoinsViaSupabase,
  isSupabaseSessionActive,
  startQuickAiMatchViaSupabase,
} from '../services/supabase.ts';
import {
  joinSupabaseMatchmaking,
  leaveSupabaseMatchmaking,
  pollSupabaseMatchmaking,
  startSupabaseBotFallbackMatch,
  subscribeSupabaseMatchmakingQueue,
  type MatchmakingFailureKind,
} from '../services/supabaseMatchmaking.ts';
import { listOpenSupabaseRooms, loadSupabaseMatch, buildRestoredMatchInit } from '../services/supabaseRooms.ts';
import { MatchmakingSpinStage } from './MatchmakingSpinStage.tsx';
import { PlayerAvatar } from './PlayerAvatar.tsx';
import type { ServerStartedMatchPayload } from './RankedMatchModal.tsx';

const HUMAN_QUEUE_TIMEOUT_SEC = 18;

interface QuickBotNoticeProfile {
  username: string;
  avatar: string;
  frame: string;
  rating: number;
  tier: string;
  isBot: true;
}

interface QuickMatchModalProps {
  token: string;
  playerCoins: number;
  playerProfile: UserProfile;
  language?: Language;
  onWalletCoinsSync?: (coins: number) => void;
  onStartServerMatch: (matchPayload: ServerStartedMatchPayload) => void;
  onStartQuickMatch: (cfg: {
    variant: GameVariant;
    entryFee: number;
    opponent: OnlineParticipantMeta;
    sessionId?: string;
  }) => void;
  onOpenPrivateRoom?: () => void;
  onClose: () => void;
}

export const QuickMatchModal: React.FC<QuickMatchModalProps> = ({
  playerCoins,
  playerProfile,
  language = 'en',
  onWalletCoinsSync,
  onStartServerMatch,
  onStartQuickMatch,
  onOpenPrivateRoom,
  onClose,
}) => {
  const isId = language === 'id';
  const [variant, setVariant] = useState<GameVariant>('8ball');
  const [entryFee, setEntryFee] = useState(0);
  const [customStakeInput, setCustomStakeInput] = useState('');
  const [phase, setPhase] = useState<'setup' | 'searching' | 'bot_notice' | 'offline_notice'>('setup');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [botProfile, setBotProfile] = useState<QuickBotNoticeProfile | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [offlineReason, setOfflineReason] = useState<MatchmakingFailureKind | null>(null);
  const [startingBot, setStartingBot] = useState(false);
  const [openRoomsCount, setOpenRoomsCount] = useState<number>(0);

  const pollTimerRef = useRef<number | null>(null);
  const clockTimerRef = useRef<number | null>(null);
  const queueUnsubRef = useRef<(() => void) | null>(null);
  const resolvedLockRef = useRef(false);

  const stopSearching = () => {
    if (pollTimerRef.current) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (clockTimerRef.current) {
      window.clearInterval(clockTimerRef.current);
      clockTimerRef.current = null;
    }
    if (queueUnsubRef.current) {
      queueUnsubRef.current();
      queueUnsubRef.current = null;
    }
  };

  useEffect(() => {
    if (isSupabaseSessionActive()) {
      void listOpenSupabaseRooms()
        .then((rooms) => setOpenRoomsCount(rooms.length))
        .catch(() => setOpenRoomsCount(0));
    }
    return () => {
      stopSearching();
    };
  }, []);

  const maxAllowed = Math.min(MAX_CUSTOM_ENTRY_FEE, Math.max(0, playerCoins));
  const resolvedFee = sanitizeEntryFee(entryFee, MAX_CUSTOM_ENTRY_FEE);

  const launchMatchedInit = (matchInit: ServerStartedMatchPayload) => {
    if (resolvedLockRef.current) return;
    resolvedLockRef.current = true;
    stopSearching();
    audioEngine.playNotification();
    onStartServerMatch(matchInit);
  };

  const handleFindOpponent = async () => {
    if (phase === 'searching' || startingBot) return;
    audioEngine.playClick();
    setLocalError(null);
    setOfflineReason(null);
    resolvedLockRef.current = false;

    if (resolvedFee > playerCoins) {
      setLocalError(t(language, 'roomInsufficientCoins'));
      return;
    }

    setElapsedSec(0);
    setPhase('searching');

    const joinRes = await joinSupabaseMatchmaking({
      queueMode: 'quick',
      gameVariant: variant,
      stake: resolvedFee,
      profile: playerProfile,
    });

    if (joinRes.status === 'matched') {
      if (typeof joinRes.coins === 'number') {
        onWalletCoinsSync?.(joinRes.coins);
      } else if (resolvedFee > 0 && isSupabaseSessionActive()) {
        void fetchMyWalletCoinsViaSupabase(playerProfile.uid).then((c) => {
          if (typeof c === 'number') onWalletCoinsSync?.(c);
        });
      }
      launchMatchedInit(joinRes.matchInit as unknown as ServerStartedMatchPayload);
      return;
    }

    if (joinRes.status === 'unavailable') {
      stopSearching();
      if (joinRes.reason === 'insufficient_coins') {
        setPhase('setup');
        setLocalError(t(language, 'roomInsufficientCoins'));
        return;
      }
      setOfflineReason(joinRes.reason);
      setPhase('offline_notice');
      return;
    }

    if (typeof joinRes.coins === 'number') {
      onWalletCoinsSync?.(joinRes.coins);
    }

    // Subscribe to realtime match notifications for immediate human match pairing
    queueUnsubRef.current = subscribeSupabaseMatchmakingQueue(playerProfile.uid, async (matchId) => {
      if (resolvedLockRef.current) return;
      const loaded = await loadSupabaseMatch(matchId).catch(() => null);
      if (loaded && !resolvedLockRef.current) {
        if (resolvedFee > 0 && isSupabaseSessionActive()) {
          void fetchMyWalletCoinsViaSupabase(playerProfile.uid).then((c) => {
            if (typeof c === 'number') onWalletCoinsSync?.(c);
          });
        }
        const init = buildRestoredMatchInit(playerProfile.uid, loaded, loaded.roomId ?? null);
        launchMatchedInit(init as unknown as ServerStartedMatchPayload);
      }
    });

    const startedAt = Date.now();
    clockTimerRef.current = window.setInterval(() => {
      const elapsed = Math.floor((Date.now() - startedAt) / 1000);
      setElapsedSec(elapsed);
      if (elapsed >= HUMAN_QUEUE_TIMEOUT_SEC && !resolvedLockRef.current) {
        resolvedLockRef.current = true;
        stopSearching();
        void leaveSupabaseMatchmaking().then((res) => {
          if (typeof res.coins === 'number') onWalletCoinsSync?.(res.coins);
        });
        const picked = pickRandomQuickMatchOpponent();
        setBotProfile({
          username: picked.username,
          avatar: picked.avatar,
          frame: picked.frame,
          rating: picked.rating,
          tier: 'Club AI',
          isBot: true,
        });
        audioEngine.playNotification();
        setPhase('bot_notice');
      }
    }, 500);

    pollTimerRef.current = window.setInterval(async () => {
      if (resolvedLockRef.current) return;
      const pollRes = await pollSupabaseMatchmaking('quick', playerProfile.uid);
      if (pollRes.status === 'matched') {
        if (typeof pollRes.coins === 'number') {
          onWalletCoinsSync?.(pollRes.coins);
        } else if (resolvedFee > 0 && isSupabaseSessionActive()) {
          void fetchMyWalletCoinsViaSupabase(playerProfile.uid).then((c) => {
            if (typeof c === 'number') onWalletCoinsSync?.(c);
          });
        }
        launchMatchedInit(pollRes.matchInit as unknown as ServerStartedMatchPayload);
      } else if (pollRes.status === 'error' && pollRes.reason !== 'connection_failed') {
        stopSearching();
        setOfflineReason(pollRes.reason);
        setPhase('offline_notice');
      }
    }, 1200);
  };

  const handleStartOnlineBotMatch = async () => {
    if (startingBot) return;
    audioEngine.playClick();
    setStartingBot(true);
    setLocalError(null);
    const botRes = await startSupabaseBotFallbackMatch({
      queueMode: 'quick',
      gameVariant: variant,
      stake: resolvedFee,
      profile: playerProfile,
    });
    setStartingBot(false);

    if (!botRes.ok) {
      setLocalError(botRes.message);
      return;
    }
    if (typeof botRes.coins === 'number') {
      onWalletCoinsSync?.(botRes.coins);
    }
    onStartServerMatch(botRes.matchInit as unknown as ServerStartedMatchPayload);
  };

  const handleStartOfflineBotMatch = async () => {
    if (startingBot) return;
    audioEngine.playClick();
    setLocalError(null);
    const sessionId = `qai_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    if (isSupabaseSessionActive()) {
      setStartingBot(true);
      const startRes = await startQuickAiMatchViaSupabase({
        matchId: sessionId,
        entryFee: resolvedFee,
        gameVariant: variant,
      });
      setStartingBot(false);
      if (!startRes.ok) {
        setLocalError(startRes.error || t(language, 'roomInsufficientCoins'));
        return;
      }
      if (typeof startRes.coins === 'number') {
        onWalletCoinsSync?.(startRes.coins);
      }
    }
    const bot = pickRandomQuickMatchOpponent();
    onStartQuickMatch({
      variant,
      entryFee: resolvedFee,
      opponent: bot,
      sessionId,
    });
  };

  const handleCancel = () => {
    audioEngine.playClick();
    stopSearching();
    if (phase === 'searching' || phase === 'bot_notice') {
      void leaveSupabaseMatchmaking().then((res) => {
        if (typeof res.coins === 'number') onWalletCoinsSync?.(res.coins);
      });
    }
    onClose();
  };

  const offlineSubtitle =
    offlineReason === 'not_signed_in'
      ? isId
        ? 'Sesi cloud belum aktif atau mode tamu offline. Anda tetap dapat bertanding melawan Bot terkalibrasi secara lokal.'
        : 'Cloud session is inactive or running offline. You can play immediately against a calibrated local Bot.'
      : offlineReason === 'migration_missing'
        ? isId
          ? 'Tabel matchmaking Supabase belum dipasang. Anda tetap bisa memainkan Quick Match melawan Bot lokal.'
          : 'Supabase matchmaking migration is not yet installed. You can play Quick Match against a local Bot.'
        : t(language, 'quickOfflineBotBody');

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-2 sm:p-5">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t(language, 'quickMatch')}
        className="max-w-md zenn-modal-shell liquid-metal-border glass-panel mafia-texture-surface text-[#f4f1ea]"
      >
        {/* Sticky Clean Header */}
        <div className="flex items-center justify-between gap-2.5 sm:gap-3 px-3.5 sm:px-6 pt-4 sm:pt-5 pb-3.5 border-b border-white/10 shrink-0">
          <div className="min-w-0">
            <h2 className="font-display text-lg sm:text-xl font-black text-zinc-50 truncate">{t(language, 'quickMatch')}</h2>
            <p className="text-[11px] text-zinc-400 mt-0.5 truncate">
              {isId ? 'Duel taruhan koin melawan pemain online atau Bot' : 'Coin match against online players or Bot'}
            </p>
          </div>
          <button
            type="button"
            aria-label={isId ? 'Tutup' : 'Close Matchmaking'}
            onClick={handleCancel}
            className="w-9 h-9 rounded-full neu-inset flex items-center justify-center text-zinc-300 hover:text-white shrink-0 cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Luxury Body */}
        <div className="zenn-modal-body px-3.5 sm:px-6 py-3.5 sm:py-4 space-y-4">
          {localError && (
            <div className="p-3 rounded-xl bg-red-950/50 border border-red-500/35 text-xs text-red-200 font-semibold">
              {localError}
            </div>
          )}

          {phase === 'setup' && (
            <div className="space-y-4">
              <div className="space-y-2">
                <span className="block text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                  {isId ? 'Pilih Aturan Permainan' : 'Select Billiard Rules'}
                </span>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    data-testid="quickmatch-variant-8ball"
                    data-selected={variant === '8ball' ? 'true' : 'false'}
                    onClick={() => {
                      audioEngine.playClick();
                      setVariant('8ball');
                    }}
                    className="zenn-option-card py-2.5 px-3 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <span className="w-5 h-5 rounded-full bg-zinc-950 border border-amber-400/70 text-white text-[10px] flex items-center justify-center font-mono-tabular">
                      8
                    </span>
                    <span>8 Ball</span>
                  </button>
                  <button
                    type="button"
                    data-testid="quickmatch-variant-9ball"
                    data-selected={variant === '9ball' ? 'true' : 'false'}
                    onClick={() => {
                      audioEngine.playClick();
                      setVariant('9ball');
                    }}
                    className="zenn-option-card py-2.5 px-3 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <span className="w-5 h-5 rounded-full bg-yellow-400 text-zinc-950 text-[10px] flex items-center justify-center font-mono-tabular font-extrabold">
                      9
                    </span>
                    <span>9 Ball</span>
                  </button>
                </div>
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                    {isId ? 'Taruhan Meja' : 'Table Stake'}
                  </span>
                  <span className="font-mono-tabular text-amber-300 font-bold">
                    {resolvedFee === 0 ? t(language, 'freeMatch') : `${resolvedFee.toLocaleString()} Coins`}
                  </span>
                </div>

                <div className="zenn-segmented-track grid grid-cols-3 gap-1.5">
                  {PRESET_ENTRY_FEES.map((fee) => {
                    const selected = resolvedFee === fee;
                    return (
                      <button
                        key={fee}
                        type="button"
                        disabled={playerCoins < fee}
                        data-selected={selected ? 'true' : 'false'}
                        onClick={() => {
                          audioEngine.playClick();
                          setEntryFee(fee);
                          setCustomStakeInput(fee === 0 ? '' : String(fee));
                        }}
                        className="zenn-option-pill py-2 text-xs font-mono-tabular font-bold disabled:opacity-40 cursor-pointer"
                      >
                        {fee === 0 ? t(language, 'freeMatch') : fee >= 1000 ? `${fee / 1000}K` : `${fee}`}
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    max={maxAllowed}
                    step={100}
                    value={customStakeInput}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setCustomStakeInput(raw);
                      if (raw.trim() === '') {
                        setEntryFee(0);
                      } else {
                        setEntryFee(sanitizeEntryFee(Number(raw), maxAllowed));
                      }
                    }}
                    placeholder={`${t(language, 'customStake')} (0 to ${maxAllowed.toLocaleString()})`}
                    className="min-w-0 flex-1 px-3 py-2.5 rounded-xl neu-inset text-xs font-mono-tabular text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-400"
                  />
                  <button
                    type="button"
                    disabled={playerCoins < 100}
                    onClick={() => {
                      audioEngine.playClick();
                      const allIn = Math.min(MAX_CUSTOM_ENTRY_FEE, playerCoins);
                      setEntryFee(allIn);
                      setCustomStakeInput(String(allIn));
                    }}
                    className="px-3.5 py-2.5 rounded-xl zenn-option-card text-[11px] font-bold text-amber-200 disabled:opacity-40 cursor-pointer"
                  >
                    MAX
                  </button>
                </div>
              </div>

              <div className="p-3.5 rounded-xl neu-inset text-xs text-zinc-300 leading-relaxed flex items-center gap-2.5">
                <Cpu className="w-4 h-4 text-amber-400 shrink-0" />
                <span>
                  {isId
                    ? 'Mencari lawan online terlebih dahulu; jika tidak ada yang online, Anda bisa lanjut melawan Bot.'
                    : 'Searches live online players first; if none are online, you can opt into a Bot match.'}
                </span>
              </div>
            </div>
          )}

          {phase === 'searching' && (
            <div className="space-y-3" data-testid="quickmatch-searching-stage">
              <MatchmakingSpinStage
                compactModal
                title={t(language, 'searchingQuickMatch')}
                subtitle={
                  resolvedFee === 0 ? t(language, 'freeMatch') : `${resolvedFee.toLocaleString()} Coins`
                }
                variant={variant}
                potAmount={resolvedFee * 2}
                language={language}
                phase="searching"
                player={playerProfile}
                opponent={null}
                onCancel={handleCancel}
                cancelLabel={t(language, 'cancelSearch')}
              />
              <div className="text-center text-[11px] font-mono-tabular font-bold text-zinc-400">
                {t(language, 'searchingQuickMatchHint')} ({elapsedSec}s / {HUMAN_QUEUE_TIMEOUT_SEC}s)
              </div>
            </div>
          )}

          {phase === 'bot_notice' && botProfile && (
            <div className="space-y-4" data-testid="quickmatch-bot-notice">
              <div className="p-4 rounded-2xl bg-amber-950/35 border border-amber-400/35 space-y-2.5">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-sm font-black text-amber-200">{t(language, 'quickBotNoticeTitle')}</div>
                    <p className="text-xs text-amber-100/80 mt-0.5 leading-relaxed">
                      {t(language, 'quickBotNoticeBody')}
                    </p>
                  </div>
                </div>
              </div>

              <div className="p-4 rounded-2xl neu-inset flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <PlayerAvatar
                    avatarId={botProfile.avatar}
                    frameId={botProfile.frame}
                    username={botProfile.username}
                    size="md"
                    online
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-sm text-zinc-100 truncate">{botProfile.username}</span>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-400/15 border border-amber-400/40 text-[10px] font-mono-tabular font-black text-amber-300">
                        <Bot className="w-3 h-3" />
                        {t(language, 'botBadge')}
                      </span>
                    </div>
                    <div className="text-[11px] text-zinc-400 mt-0.5">
                      {t(language, 'botDifficultyLabel')}: {t(language, 'aiPro')} · ELO {botProfile.rating}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {phase === 'offline_notice' && (
            <div className="space-y-4" data-testid="quickmatch-offline-notice">
              <div className="p-4 rounded-2xl neu-inset space-y-2">
                <div className="text-sm font-black text-zinc-100">{t(language, 'quickOfflineBotTitle')}</div>
                <p className="text-xs text-zinc-300 leading-relaxed">{offlineSubtitle}</p>
              </div>
            </div>
          )}
        </div>

        {/* Sticky Docked Footer CTAs */}
        {phase === 'setup' && (
          <div className="px-3.5 sm:px-6 py-3 sm:py-4 border-t border-white/10 bg-black/35 space-y-2.5 shrink-0">
            <LiquidMetalButton
              fullWidth
              height={46}
              testId="quickmatch-find-btn"
              icon={<Zap className="w-4 h-4 text-amber-300" />}
              label={isId ? 'Cari Lawan' : 'Find Opponent'}
              onClick={() => void handleFindOpponent()}
            />

            {onOpenPrivateRoom && (
              <button
                type="button"
                onClick={() => {
                  audioEngine.playClick();
                  onClose();
                  onOpenPrivateRoom();
                }}
                className="w-full py-2.5 rounded-xl zenn-option-card text-xs font-bold text-zinc-200 flex items-center justify-center gap-2 cursor-pointer"
              >
                <Users className="w-3.5 h-3.5 text-amber-400" />
                <span>
                  {t(language, 'openRooms')}
                  {openRoomsCount > 0 ? ` (${openRoomsCount})` : ''}
                </span>
              </button>
            )}
          </div>
        )}

        {phase === 'bot_notice' && botProfile && (
          <div className="flex flex-wrap min-[350px]:flex-nowrap items-center gap-2 sm:gap-3 px-3.5 sm:px-6 py-3 sm:py-4 border-t border-white/10 bg-black/35 shrink-0">
            <button
              type="button"
              onClick={handleCancel}
              className="px-3.5 sm:px-4 py-3 rounded-2xl neu-surface text-xs font-bold text-zinc-200 whitespace-nowrap cursor-pointer"
            >
              {t(language, 'cancelSearch')}
            </button>
            <button
              type="button"
              disabled={startingBot}
              onClick={() => void handleStartOnlineBotMatch()}
              data-testid="quickmatch-accept-bot-btn"
              className="flex-1 py-3 px-4 rounded-2xl neu-btn-gold text-xs sm:text-sm font-black flex items-center justify-center gap-2 cursor-pointer"
            >
              {startingBot ? <Loader2 className="w-4 h-4 animate-spin" /> : <Bot className="w-4 h-4" />}
              <span>{t(language, 'acceptQuickBotMatch')}</span>
            </button>
          </div>
        )}

        {phase === 'offline_notice' && (
          <div className="flex flex-wrap min-[350px]:flex-nowrap items-center gap-2 sm:gap-3 px-3.5 sm:px-6 py-3 sm:py-4 border-t border-white/10 bg-black/35 shrink-0">
            <button
              type="button"
              onClick={handleCancel}
              className="px-3.5 sm:px-4 py-3 rounded-2xl neu-surface text-xs font-bold text-zinc-200 whitespace-nowrap cursor-pointer"
            >
              {t(language, 'cancelSearch')}
            </button>
            <button
              type="button"
              disabled={startingBot}
              onClick={() => void handleStartOfflineBotMatch()}
              data-testid="quickmatch-offline-bot-btn"
              className="flex-1 py-3 px-4 rounded-2xl neu-btn-gold text-xs sm:text-sm font-black flex items-center justify-center gap-2 cursor-pointer"
            >
              {startingBot ? <Loader2 className="w-4 h-4 animate-spin" /> : <Bot className="w-4 h-4" />}
              <span>{t(language, 'startOfflineBotMatch')}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
