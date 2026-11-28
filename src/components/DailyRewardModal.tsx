import React, { useState } from 'react';
import { Check, Coins, Gift, Sparkles, X } from 'lucide-react';
import { LiquidMetalButton } from '@/components/ui/liquid-metal-button.tsx';
import { DAILY_REWARD_SCHEDULE } from '../game/constants.ts';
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
  const today = new Date().toISOString().slice(0, 10);
  const alreadyClaimed = profile.lastDailyClaim === today;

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
              ? `Berhasil klaim +${sbRes.rewardCoins.toLocaleString()} koin!`
              : `Claimed +${sbRes.rewardCoins.toLocaleString()} coins!`,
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
            ? `Berhasil klaim +${localRes.rewardCoins.toLocaleString()} koin!`
            : `Claimed +${localRes.rewardCoins.toLocaleString()} coins!`,
        );
      } else {
        setMessage(localRes.error);
      }
    } finally {
      setClaiming(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-3 sm:p-5">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t(language, 'dailyReward')}
        className="w-full max-w-lg zenn-modal-shell liquid-metal-border glass-panel mafia-texture-surface text-[#f4f1ea]"
      >
        <div className="flex items-center justify-between px-5 sm:px-6 pt-5 pb-3.5 border-b border-white/10 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Gift className="w-5 h-5 text-amber-400 shrink-0" />
            <h2 className="font-display text-xl font-black text-zinc-50 truncate">{t(language, 'dailyReward')}</h2>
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

        <div className="zenn-modal-body px-5 sm:px-6 py-4 space-y-4">
          <div className="flex items-center justify-between px-4 py-2.5 rounded-2xl bg-amber-950/35 border border-amber-400/35">
            <div className="flex items-center gap-2 text-xs font-bold text-amber-200">
              <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
              <span>{isId ? 'Bonus Login Harian' : 'Daily Login Bonus'}</span>
            </div>
            <span className="font-mono-tabular text-sm font-extrabold text-amber-300">
              +5,000 Coins
            </span>
          </div>

          <div className="grid grid-cols-4 sm:grid-cols-7 gap-2">
            {DAILY_REWARD_SCHEDULE.map((coins, idx) => {
              const day = idx + 1;
              const claimed = day <= profile.dailyStreak;
              const isNext = !alreadyClaimed && day === (profile.dailyStreak % 7) + 1;

              return (
                <div
                  key={day}
                  data-selected={isNext ? 'true' : 'false'}
                  className="zenn-option-card p-2.5 text-center space-y-1.5"
                >
                  <div className="text-[10px] font-bold text-zinc-400">
                    {isId ? `Hari ${day}` : `Day ${day}`}
                  </div>
                  <Coins className="w-4 h-4 text-amber-400 mx-auto" />
                  <div className="font-mono-tabular text-xs font-extrabold text-zinc-100">
                    {coins >= 1000 ? `${coins / 1000}K` : coins}
                  </div>
                  {claimed && <Check className="w-3.5 h-3.5 text-amber-400 mx-auto" />}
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

        <div className="px-5 sm:px-6 py-3.5 border-t border-white/10 bg-black/35 shrink-0">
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
                  ? 'Sudah Diklaim Hari Ini'
                  : 'Already Claimed Today'
                : claiming
                  ? isId
                    ? 'Mengklaim...'
                    : 'Claiming...'
                  : isId
                    ? 'Klaim +5,000 Koin'
                    : 'Claim +5,000 Coins'
            }
          />
        </div>
      </div>
    </div>
  );
};
