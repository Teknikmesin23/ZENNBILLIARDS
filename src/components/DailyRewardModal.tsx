import React, { useEffect, useState } from 'react';
import { Check, Clock, Coins, Flame, Gift, RotateCcw, Sparkles, X } from 'lucide-react';
import { LiquidMetalButton } from '@/components/ui/liquid-metal-button.tsx';
import {
  buildDailyStreakCalendar,
  evaluateDailyRewardClaim,
  formatCountdownHms,
} from '../game/dailyReward.ts';
import type { UserProfile } from '../game/types.ts';
import { applyLocalDailyReward } from '../services/apiFallback.ts';
import { audioEngine } from '../services/audio.ts';
import { claimDailyRewardViaSupabase, isSupabaseSessionActive } from '../services/supabase.ts';
import { t, type Language } from '../services/i18n.ts';

interface DailyRewardModalProps {
  profile: UserProfile;
  language?: Language;
  token: string;
  isSupabaseAccount?: boolean;
  onProfileUpdate: (profile: UserProfile) => void;
  onClose: () => void;
}

function formatCompactCoins(coins: number): string {
  if (coins >= 1_000_000) {
    const m = coins / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  if (coins >= 1000) {
    const k = coins / 1000;
    return `${Number.isInteger(k) ? k : k.toFixed(1)}K`;
  }
  return String(coins);
}

export const DailyRewardModal: React.FC<DailyRewardModalProps> = ({
  profile,
  language = 'en',
  isSupabaseAccount = false,
  onProfileUpdate,
  onClose,
}) => {
  const isId = language === 'id';
  const [claiming, setClaiming] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const evaluation = evaluateDailyRewardClaim(
    profile.lastDailyClaim,
    profile.dailyStreak,
    new Date(nowMs),
  );
  const alreadyClaimed = evaluation.alreadyClaimed;
  const calendarDays = buildDailyStreakCalendar(evaluation, 7);
  const countdownText = formatCountdownHms(evaluation.msUntilReset);
  const activeClaimCoins = evaluation.nextRewardCoins;

  const handleClaim = async () => {
    audioEngine.unlock();
    audioEngine.playClick();
    setClaiming(true);
    setMessage(null);
    try {
      if (isSupabaseAccount || isSupabaseSessionActive()) {
        const sbRes = await claimDailyRewardViaSupabase(profile);
        if (sbRes.ok) {
          audioEngine.playCoinCollect();
          onProfileUpdate(sbRes.profile);
          setMessage(
            isId
              ? `Berhasil klaim Hari ${sbRes.streak}: +${sbRes.rewardCoins.toLocaleString()} koin!`
              : `Claimed Day ${sbRes.streak}: +${sbRes.rewardCoins.toLocaleString()} coins!`,
          );
        } else {
          setMessage(sbRes.error);
        }
        return;
      }

      const localRes = applyLocalDailyReward(profile);
      if (localRes.ok) {
        audioEngine.playCoinCollect();
        onProfileUpdate(localRes.profile);
        setMessage(
          isId
            ? `Berhasil klaim Hari ${localRes.streak}: +${localRes.rewardCoins.toLocaleString()} koin!`
            : `Claimed Day ${localRes.streak}: +${localRes.rewardCoins.toLocaleString()} coins!`,
        );
      } else {
        setMessage(localRes.error);
      }
    } finally {
      setClaiming(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-2 sm:p-5">
      <div
        role="dialog"
        aria-modal="true"
        data-testid="daily-reward-modal"
        aria-label={t(language, 'dailyReward')}
        className="w-full max-w-lg zenn-modal-shell liquid-metal-border glass-panel mafia-texture-surface text-[#f4f1ea]"
      >
        <div className="flex items-center justify-between px-3.5 sm:px-6 pt-4 sm:pt-5 pb-3 sm:pb-3.5 border-b border-white/10 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Gift className="w-5 h-5 text-amber-400 shrink-0" />
            <h2 className="font-display text-lg sm:text-xl font-black text-zinc-50 truncate">{t(language, 'dailyReward')}</h2>
          </div>
          <button
            type="button"
            aria-label={isId ? 'Tutup Hadiah Harian' : 'Close Daily Rewards'}
            onClick={onClose}
            className="w-9 h-9 rounded-full neu-inset text-zinc-300 hover:text-white flex items-center justify-center shrink-0 cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="zenn-modal-body px-3.5 sm:px-6 py-3.5 sm:py-4 space-y-3.5 sm:space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 sm:px-4 py-2.5 rounded-2xl bg-amber-950/35 border border-amber-400/35">
            <div className="flex items-center gap-2 text-xs font-bold text-amber-200 min-w-0">
              <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
              <div className="truncate">
                {alreadyClaimed
                  ? isId
                    ? `Streak Hari ${evaluation.currentStreak}`
                    : `Day ${evaluation.currentStreak} Streak`
                  : isId
                    ? `Hadiah Hari ${evaluation.nextStreak}`
                    : `Day ${evaluation.nextStreak} Reward`}
              </div>
            </div>
            <span
              data-testid="daily-reward-next-amount"
              className="font-mono-tabular text-sm font-extrabold text-amber-300 shrink-0 whitespace-nowrap"
            >
              +{activeClaimCoins.toLocaleString()} Coins
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-xl neu-inset text-[11px]">
            <div className="flex items-center gap-1.5 text-zinc-300 font-semibold min-w-0">
              <Flame className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>
                {isId
                  ? `Streak Berlanjut (+1.000/hari tanpa batas)`
                  : `Unlimited Streak (+1,000/day)`}
              </span>
            </div>
            <div
              data-testid="daily-makassar-countdown"
              className="flex items-center gap-1.5 font-mono-tabular font-bold text-amber-200 shrink-0 whitespace-nowrap"
            >
              <Clock className="w-3 h-3 text-amber-400" />
              <span>{countdownText} WITA</span>
            </div>
          </div>

          {evaluation.streakReset && evaluation.canClaim && (
            <div
              data-testid="daily-streak-reset-notice"
              className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-rose-950/40 border border-rose-400/35 text-[11px] text-rose-200 font-semibold"
            >
              <RotateCcw className="w-3.5 h-3.5 text-rose-300 shrink-0" />
              <span>
                {isId
                  ? 'Anda melewatkan login kemarin (WITA) — streak kembali ke Hari 1 (+5.000 koin).'
                  : 'Missed a day (Asia/Makassar) — streak resets to Day 1 (+5,000 coins).'}
              </span>
            </div>
          )}

          <div className="grid grid-cols-3 min-[360px]:grid-cols-4 sm:grid-cols-7 gap-1.5 sm:gap-2">
            {calendarDays.map((entry) => {
              const claimed = entry.status === 'claimed';
              const isNext = entry.status === 'available';

              return (
                <div
                  key={entry.day}
                  data-testid={`daily-day-${entry.day}`}
                  data-selected={isNext ? 'true' : 'false'}
                  className={`zenn-option-card p-2 sm:p-2.5 text-center space-y-1 sm:space-y-1.5 ${
                    claimed ? 'opacity-80' : ''
                  }`}
                >
                  <div className="text-[10px] font-bold text-zinc-400">
                    {isId ? `H${entry.day}` : `Day ${entry.day}`}
                  </div>
                  <Coins className={`w-4 h-4 mx-auto ${isNext ? 'text-amber-300' : 'text-amber-400'}`} />
                  <div className="font-mono-tabular text-xs font-extrabold text-zinc-100">
                    {formatCompactCoins(entry.coins)}
                  </div>
                  {claimed && <Check className="w-3.5 h-3.5 text-emerald-400 mx-auto" />}
                </div>
              );
            })}
          </div>

          {message && (
            <div className="p-3 rounded-2xl bg-zinc-800/80 border border-white/15 text-xs text-zinc-100 text-center font-semibold">
              {message}
            </div>
          )}
        </div>

        <div className="px-3.5 sm:px-6 py-3 sm:py-3.5 border-t border-white/10 bg-black/35 shrink-0">
          <LiquidMetalButton
            fullWidth
            height={46}
            disabled={alreadyClaimed || claiming}
            onClick={handleClaim}
            testId="claim-daily-btn"
            icon={<Gift className="w-4 h-4 text-amber-300" />}
            label={
              alreadyClaimed
                ? isId
                  ? `Sudah Diklaim · Reset ${countdownText} WITA`
                  : `Claimed · Next in ${countdownText} WITA`
                : claiming
                  ? isId
                    ? 'Mengklaim...'
                    : 'Claiming...'
                  : isId
                    ? `Klaim Hari ${evaluation.nextStreak} (+${activeClaimCoins.toLocaleString()} Koin)`
                    : `Claim Day ${evaluation.nextStreak} (+${activeClaimCoins.toLocaleString()} Coins)`
            }
          />
        </div>
      </div>
    </div>
  );
};
