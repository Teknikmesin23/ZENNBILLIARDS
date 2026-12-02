import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Bot, Loader2, Shield, Trophy, WifiOff, X } from 'lucide-react';
import { LiquidMetalButton } from '@/components/ui/liquid-metal-button.tsx';
import {
  buildCalibratedRankedBotParticipant,
  evaluateRankedMatchWindow,
} from '../game/matchmakingTier.ts';
import { getRankFromPoints } from '../game/rank.ts';
import type { AiDifficulty, GameVariant, OnlineParticipantMeta, UserProfile } from '../game/types.ts';
import { audioEngine } from '../services/audio.ts';
import { t, type Language } from '../services/i18n.ts';
import {
  joinSupabaseMatchmaking,
  leaveSupabaseMatchmaking,
  pollSupabaseMatchmaking,
  startSupabaseBotFallbackMatch,
  subscribeSupabaseMatchmakingQueue,
  type MatchmakingFailureKind,
} from '../services/supabaseMatchmaking.ts';
import { buildRestoredMatchInit, loadSupabaseMatch } from '../services/supabaseRooms.ts';
import { MatchmakingSpinStage } from './MatchmakingSpinStage.tsx';
import { PlayerAvatar } from './PlayerAvatar.tsx';
import { RankBadge } from './RankBadge.tsx';

const RANKED_QUEUE_TIMEOUT_SEC = 18;

export interface ServerStartedMatchPayload {
  matchId: string;
  roomId: string | null;
  gameMode: 'quick_match' | 'private_room' | 'online_ranked';
  matchFormat: '1v1' | '2v2';
  entryFee: number;
  yourSlot: 'A' | 'B';
  yourSeatIndex: number;
  reconnectToken: string;
  seq: number;
  simulating: boolean;
  balls: unknown[];
  rules: unknown;
  turnDeadlineAt: number | null;
  serverNow: number;
  playerA: OnlineParticipantMeta;
  playerB: OnlineParticipantMeta;
  playerA2?: OnlineParticipantMeta;
  playerB2?: OnlineParticipantMeta;
  realtimeSync?: boolean;
  serverVerified?: boolean;
}

interface RankedMatchModalProps {
  token: string;
  profile: UserProfile;
  language?: Language;
  onStartServerMatch: (matchPayload: ServerStartedMatchPayload) => void;
  onOpenRankTiers?: () => void;
  onClose: () => void;
}

interface BotNoticeProfile {
  username: string;
  avatar: string;
  frame: string;
  difficulty: AiDifficulty;
  tier: string;
  rankPoints: number;
  isBot: true;
}

export const RankedMatchModal: React.FC<RankedMatchModalProps> = ({
  profile,
  language = 'en',
  onStartServerMatch,
  onOpenRankTiers,
  onClose,
}) => {
  const isId = language === 'id';
  const [variant, setVariant] = useState<GameVariant>('8ball');
  const [phase, setPhase] = useState<'setup' | 'searching' | 'bot_notice' | 'unavailable'>('setup');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [botProfile, setBotProfile] = useState<BotNoticeProfile | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [unavailableReason, setUnavailableReason] = useState<MatchmakingFailureKind | null>(null);
  const [startingBot, setStartingBot] = useState(false);

  const pollTimerRef = useRef<number | null>(null);
  const clockTimerRef = useRef<number | null>(null);
  const queueUnsubRef = useRef<(() => void) | null>(null);
  const resolvedLockRef = useRef(false);

  const currentRank = getRankFromPoints(profile.rankPoints ?? 0);
  const highestRank = getRankFromPoints(Math.max(profile.highestRankPoints ?? 0, profile.rankPoints ?? 0));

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
    return () => {
      stopSearching();
    };
  }, []);

  const difficultyLabel = (diff: AiDifficulty) => {
    if (diff === 'club') return t(language, 'aiClub');
    if (diff === 'semipro') return t(language, 'aiSemiPro');
    return t(language, 'aiPro');
  };

  const launchMatchedInit = (matchInit: ServerStartedMatchPayload) => {
    if (resolvedLockRef.current) return;
    resolvedLockRef.current = true;
    stopSearching();
    audioEngine.playNotification();
    onStartServerMatch(matchInit);
  };

  const handleJoinQueue = async () => {
    if (phase === 'searching' || startingBot) return;
    audioEngine.playClick();
    setErrorMsg(null);
    setUnavailableReason(null);
    resolvedLockRef.current = false;
    setElapsedSec(0);
    setPhase('searching');

    const joinRes = await joinSupabaseMatchmaking({
      queueMode: 'ranked',
      gameVariant: variant,
      stake: 0,
      profile,
    });

    if (joinRes.status === 'matched') {
      launchMatchedInit(joinRes.matchInit as unknown as ServerStartedMatchPayload);
      return;
    }

    if (joinRes.status === 'unavailable') {
      stopSearching();
      setUnavailableReason(joinRes.reason);
      setPhase('unavailable');
      return;
    }

    queueUnsubRef.current = subscribeSupabaseMatchmakingQueue(profile.uid, async (matchId) => {
      if (resolvedLockRef.current) return;
      const loaded = await loadSupabaseMatch(matchId).catch(() => null);
      if (loaded && !resolvedLockRef.current) {
        const init = buildRestoredMatchInit(profile.uid, loaded, loaded.roomId ?? null);
        launchMatchedInit(init as unknown as ServerStartedMatchPayload);
      }
    });

    const startedAt = Date.now();
    clockTimerRef.current = window.setInterval(() => {
      const elapsed = Math.floor((Date.now() - startedAt) / 1000);
      setElapsedSec(elapsed);

      if (elapsed >= RANKED_QUEUE_TIMEOUT_SEC && !resolvedLockRef.current) {
        resolvedLockRef.current = true;
        stopSearching();
        void leaveSupabaseMatchmaking();
        const botMeta = buildCalibratedRankedBotParticipant(profile.rankPoints ?? 0);
        const botRank = getRankFromPoints(botMeta.rankPoints ?? 0);
        setBotProfile({
          username: botMeta.username,
          avatar: botMeta.avatar,
          frame: botMeta.frame,
          difficulty: botMeta.aiDifficulty || 'pro',
          tier: botRank.tier,
          rankPoints: botMeta.rankPoints ?? 0,
          isBot: true,
        });
        audioEngine.playNotification();
        setPhase('bot_notice');
      }
    }, 500);

    pollTimerRef.current = window.setInterval(async () => {
      if (resolvedLockRef.current) return;
      const pollRes = await pollSupabaseMatchmaking('ranked', profile.uid);
      if (pollRes.status === 'matched') {
        launchMatchedInit(pollRes.matchInit as unknown as ServerStartedMatchPayload);
      } else if (pollRes.status === 'error' && pollRes.reason !== 'connection_failed') {
        stopSearching();
        setUnavailableReason(pollRes.reason);
        setPhase('unavailable');
      }
    }, 1200);
  };

  const handleStartBotMatch = async () => {
    if (startingBot) return;
    audioEngine.playClick();
    setStartingBot(true);
    setErrorMsg(null);

    const botRes = await startSupabaseBotFallbackMatch({
      queueMode: 'ranked',
      gameVariant: variant,
      stake: 0,
      profile,
    });

    setStartingBot(false);

    if (!botRes.ok) {
      setErrorMsg(botRes.message);
      return;
    }

    onStartServerMatch(botRes.matchInit as unknown as ServerStartedMatchPayload);
  };

  const handleCancelAndClose = async () => {
    audioEngine.playClick();
    stopSearching();
    if (phase === 'searching' || phase === 'bot_notice') {
      void leaveSupabaseMatchmaking();
    }
    onClose();
  };

  const windowEval = evaluateRankedMatchWindow(profile.rankPoints ?? 0, profile.rankPoints ?? 0, elapsedSec);
  const unavailableDetail =
    unavailableReason === 'not_signed_in'
      ? t(language, 'rankedNotSignedInBody')
      : unavailableReason === 'migration_missing'
        ? t(language, 'rankedMigrationMissingBody')
        : t(language, 'rankedOfflineBody');

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-2 sm:p-5">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t(language, 'rankedMatchTitle')}
        className="max-w-md zenn-modal-shell liquid-metal-border glass-panel mafia-texture-surface text-[#f4f1ea]"
      >
        <div className="flex items-center justify-between gap-2.5 sm:gap-3 px-3.5 sm:px-6 pt-4 sm:pt-5 pb-3.5 border-b border-white/10 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-red-700 to-amber-500 text-white flex items-center justify-center shadow-sm shrink-0">
              <Trophy className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-lg sm:text-xl font-black text-zinc-50 truncate">
                {t(language, 'rankedMatchTitle')}
              </h2>
              <p className="text-[11px] text-zinc-400 truncate">{t(language, 'rankedSubtitle')}</p>
            </div>
          </div>
          <button
            type="button"
            aria-label={isId ? 'Tutup' : 'Close Ranked Matchmaking'}
            onClick={handleCancelAndClose}
            className="w-9 h-9 rounded-full neu-inset flex items-center justify-center text-zinc-300 hover:text-white shrink-0 cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="zenn-modal-body px-3.5 sm:px-6 py-3.5 sm:py-4 space-y-4">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-red-950/50 border border-red-500/35 text-xs text-red-200 font-semibold">
              {errorMsg}
            </div>
          )}

          {phase === 'setup' && (
            <div className="space-y-4">
              <RankBadge rankPoints={profile.rankPoints ?? 0} size="lg" showProgress language={language} />

              <div className="flex flex-wrap items-center justify-between px-3.5 py-2.5 rounded-xl neu-inset text-xs gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-semibold text-zinc-400">{t(language, 'highestRank')}</span>
                  <RankBadge rankPoints={highestRank.points} size="xs" language={language} />
                </div>
                {onOpenRankTiers && (
                  <button
                    type="button"
                    data-testid="ranked-view-tiers-btn"
                    onClick={() => {
                      audioEngine.playClick();
                      onOpenRankTiers();
                    }}
                    className="px-2.5 py-1 rounded-lg zenn-option-card text-[11px] font-bold text-amber-200 shrink-0 cursor-pointer"
                  >
                    {t(language, 'viewRankTiers')}
                  </button>
                )}
              </div>

              <div className="space-y-2">
                <span className="block text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                  {isId ? 'Pilih Aturan Ranked' : 'Select Ranked Rules'}
                </span>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    data-testid="ranked-variant-8ball"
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
                    data-testid="ranked-variant-9ball"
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

              <div className="p-3.5 rounded-xl neu-inset text-xs text-zinc-300 leading-relaxed flex items-start gap-2.5">
                <Shield className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p>
                    {isId
                      ? `Pencarian dimulai di tier ${currentRank.tier} lalu diperluas ke tier terdekat. Jika tidak ada pemain online, Bot berlabel jelas akan disiapkan sesuai tier Anda.`
                      : `Matchmaking searches ${currentRank.tier} tier first before expanding to adjacent divisions. If no online player is available, a clearly labeled tier Bot is offered.`}
                  </p>
                  <p className="text-[11px] text-emerald-300/95 font-medium">
                    {isId
                      ? 'Terhubung ke wasit server ranked-referee v2: fisika, giliran, statistik stik setara (78), dan perubahan RP dihitung serta diverifikasi di sisi server.'
                      : 'Powered by live ranked-referee v2: server-authoritative shot physics, equalized Pro cue physics (78), and verified RP settlement.'}
                  </p>
                </div>
              </div>
            </div>
          )}

          {phase === 'searching' && (
            <div data-testid="ranked-searching-state" className="space-y-3">
              <MatchmakingSpinStage
                compactModal
                title={t(language, 'rankedMatchTitle')}
                subtitle={`${currentRank.label} · ${elapsedSec}s`}
                variant={variant}
                potAmount={0}
                language={language}
                phase="searching"
                player={{
                  uid: profile.uid,
                  username: profile.username,
                  avatar: profile.avatar,
                  customAvatarUrl: profile.customAvatarUrl,
                  level: profile.level,
                }}
                onCancel={handleCancelAndClose}
                cancelTestId="ranked-cancel-btn"
                cancelLabel={t(language, 'cancelSearch')}
              />
              <div className="text-center text-[11px] font-semibold text-zinc-400">
                {windowEval.adjacentTierAllowed
                  ? t(language, 'searchingRankedWideHint')
                  : t(language, 'searchingRankedHint')}{' '}
                ({elapsedSec}s / {RANKED_QUEUE_TIMEOUT_SEC}s)
              </div>
            </div>
          )}

          {phase === 'bot_notice' && botProfile && (
            <div data-testid="ranked-bot-notice" className="space-y-4">
              <div className="p-3.5 rounded-2xl bg-amber-950/40 border border-amber-400/35 text-amber-100 flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="text-xs font-extrabold uppercase tracking-wide text-amber-200">
                    {t(language, 'botOpponentNoticeTitle')}
                  </div>
                  <p className="text-xs leading-relaxed text-amber-100/85">{t(language, 'botOpponentNoticeBody')}</p>
                </div>
              </div>

              <div className="neu-inset rounded-2xl p-4 flex items-center gap-3.5">
                <PlayerAvatar
                  avatarId={botProfile.avatar}
                  frameId={botProfile.frame}
                  username={botProfile.username}
                  size="lg"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-base font-bold text-zinc-100 truncate">{botProfile.username}</span>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-400/15 border border-amber-400/40 text-amber-300 text-[10px] font-black tracking-wide">
                      <Bot className="w-3 h-3" />
                      <span>{t(language, 'botBadge')}</span>
                    </span>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <RankBadge rankPoints={botProfile.rankPoints} size="xs" />
                    <span className="text-[11px] font-semibold text-zinc-400">
                      {t(language, 'botDifficultyLabel')}: {difficultyLabel(botProfile.difficulty)}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {phase === 'unavailable' && (
            <div data-testid="ranked-unavailable" className="py-4 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-red-950/50 border border-red-500/35 text-red-400 flex items-center justify-center mx-auto">
                <WifiOff className="w-6 h-6" />
              </div>
              <div className="space-y-1.5">
                <div className="text-base font-bold text-zinc-100">{t(language, 'rankedOfflineTitle')}</div>
                <p className="text-xs text-zinc-400 leading-relaxed max-w-sm mx-auto">
                  {unavailableDetail}
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Sticky Docked Footer */}
        {phase === 'setup' && (
          <div className="px-3.5 sm:px-6 py-3 sm:py-4 border-t border-white/10 bg-black/35 shrink-0">
            <LiquidMetalButton
              fullWidth
              height={46}
              testId="ranked-find-btn"
              icon={<Trophy className="w-4 h-4 text-amber-300" />}
              label={t(language, 'findRankedMatch')}
              onClick={handleJoinQueue}
            />
          </div>
        )}

        {phase === 'bot_notice' && botProfile && (
          <div className="grid grid-cols-1 min-[350px]:grid-cols-2 gap-2 sm:gap-2.5 px-3.5 sm:px-6 py-3 sm:py-4 border-t border-white/10 bg-black/35 shrink-0">
            <button
              type="button"
              onClick={handleCancelAndClose}
              className="py-3 rounded-2xl neu-surface text-zinc-200 font-bold text-xs cursor-pointer"
            >
              {t(language, 'cancelSearch')}
            </button>
            <button
              type="button"
              disabled={startingBot}
              data-testid="ranked-start-bot-btn"
              onClick={handleStartBotMatch}
              className="py-3 rounded-2xl neu-btn-gold font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {startingBot ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Bot className="w-3.5 h-3.5" />}
              <span>{t(language, 'acceptBotMatch')}</span>
            </button>
          </div>
        )}

        {phase === 'unavailable' && (
          <div className="px-3.5 sm:px-6 py-3 sm:py-4 border-t border-white/10 bg-black/35 shrink-0">
            <button
              type="button"
              onClick={handleCancelAndClose}
              className="w-full py-3 rounded-2xl neu-surface font-bold text-sm text-zinc-100 cursor-pointer"
            >
              {t(language, 'backToHome')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
