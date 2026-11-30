import React, { useEffect, useState } from 'react';
import { motion, MotionConfig } from 'motion/react';
import { ArrowRight, Check, Coins, Crown, Layers, Sparkles, X } from 'lucide-react';
import type { RankPromotionTransition } from '../game/backgrounds.ts';
import { SHOP_CATALOG } from '../game/constants.ts';
import {
  getGrandmasterCatchupPack,
  getRankTierReward,
  getTierRewardItemIds,
  getTierRewardStatus,
} from '../game/rank.ts';
import type { RankTier, UserProfile } from '../game/types.ts';
import { audioEngine } from '../services/audio.ts';
import { t, type Language } from '../services/i18n.ts';
import { ProfileBackgroundLayer } from './ProfileBackgroundLayer.tsx';
import { RankEmblem, TIER_VISUALS } from './RankBadge.tsx';

export interface TierClaimResult {
  ok: boolean;
  error?: string;
  unlockedBackgroundId?: string;
}

interface RankPromotionModalProps {
  transition: RankPromotionTransition;
  profile: UserProfile;
  language: Language;
  onClaimTierReward?: (tier: RankTier) => Promise<TierClaimResult | void>;
  onEquipBackground?: (backgroundId: string) => Promise<{ ok: boolean; error?: string }>;
  onViewCollection: () => void;
  onClose: () => void;
}

export const RankPromotionModal: React.FC<RankPromotionModalProps> = ({
  transition,
  profile,
  language,
  onClaimTierReward,
  onEquipBackground,
  onViewCollection,
  onClose,
}) => {
  const isId = language === 'id';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [equippedSuccess, setEquippedSuccess] = useState(false);

  const reward = getRankTierReward(transition.nextTier);
  const rewardStatus = getTierRewardStatus(profile, transition.nextTier);
  const bg = transition.unlockedBackground;
  const vis = TIER_VISUALS[transition.nextTier];
  const isOwnedBg = (profile.ownedBackgrounds || ['bg_starter']).includes(bg.id);
  const isAlreadyEquipped = profile.equippedBackground === bg.id;
  const directItemIds = getTierRewardItemIds(transition.nextTier);
  const rewardItems = directItemIds
    .map((id) => SHOP_CATALOG.find((item) => item.id === id))
    .filter((item): item is NonNullable<typeof item> => Boolean(item));
  const catchupExtras =
    transition.nextTier === 'Grandmaster'
      ? getGrandmasterCatchupPack().itemIds.filter(
          (id) => !directItemIds.includes(id) && !(profile.ownedItems || []).includes(id),
        )
      : [];

  useEffect(() => {
    audioEngine.playTierUnlock();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handlePrimaryAction = async () => {
    if (busy) return;
    audioEngine.playClick();
    setError(null);
    setBusy(true);
    try {
      if (rewardStatus === 'claimable' && onClaimTierReward) {
        const res = await onClaimTierReward(transition.nextTier);
        if (res && res.ok === false) {
          setError(res.error || t(language, 'tierRewardClaimError'));
          return;
        }
        if (onEquipBackground) {
          const eqRes = await onEquipBackground(bg.id);
          if (!eqRes.ok) {
            setError(eqRes.error || t(language, 'tierRewardClaimError'));
            return;
          }
          setEquippedSuccess(true);
        }
      } else if (isOwnedBg && onEquipBackground && !isAlreadyEquipped) {
        const eqRes = await onEquipBackground(bg.id);
        if (!eqRes.ok) {
          setError(eqRes.error || t(language, 'tierRewardClaimError'));
          return;
        }
        setEquippedSuccess(true);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="fixed inset-0 z-[70] bg-black/82 backdrop-blur-md flex items-center justify-center p-3 sm:p-5">
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label={t(language, 'rankUpTitle')}
          data-testid="rank-promotion-modal"
          initial={{ opacity: 0, scale: 0.94, y: 14 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ duration: 0.28, ease: 'easeOut' }}
          className="w-full max-w-lg zenn-modal-shell liquid-metal-border glass-panel mafia-texture-surface text-[#f4f1ea]"
        >
          {/* Header */}
          <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b border-white/10 shrink-0">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-amber-400/15 border border-amber-300/40 flex items-center justify-center">
                <Crown className="w-4 h-4 text-amber-300" />
              </div>
              <div>
                <h2 className="font-display text-base sm:text-lg font-black text-[#f8f5ee]">
                  {t(language, 'rankUpTitle')}
                </h2>
                <p className="text-[11px] text-[#a69a87]">{t(language, 'rankUpSubtitle')}</p>
              </div>
            </div>
            <button
              type="button"
              aria-label={isId ? 'Tutup Promosi Rank' : 'Close Rank Promotion'}
              onClick={() => {
                audioEngine.playClick();
                onClose();
              }}
              className="w-8 h-8 rounded-full neu-inset flex items-center justify-center text-zinc-300 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="zenn-modal-body p-5 space-y-4">
            {/* Animated Tier Emblem & Rank Transition */}
            <div className="flex flex-col items-center text-center gap-2.5">
              <motion.div
                initial={{ scale: 0.85, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ duration: 0.35, ease: 'easeOut' }}
                className="relative"
              >
                <div
                  className="absolute inset-1 rounded-full blur-2xl opacity-35 pointer-events-none"
                  style={{ backgroundColor: vis.primary }}
                />
                <RankEmblem tier={transition.nextTier} className="w-24 h-24 relative z-10" />
              </motion.div>

              <div className="flex items-center gap-2 text-xs font-bold text-zinc-300">
                <span className="px-2.5 py-1 rounded-lg bg-white/[0.05] border border-white/10">
                  {transition.previousRankLabel}
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-amber-300" />
                <span
                  className={`px-3 py-1 rounded-lg border ${vis.pillBg} ${vis.pillBorder} ${vis.pillText} font-display font-black`}
                >
                  {transition.nextRankLabel}
                </span>
              </div>

              <div className="text-xs font-mono-tabular text-amber-300 font-bold">
                {transition.nextRankPoints.toLocaleString()} RP
              </div>
            </div>

            {/* Exclusive Tier Background Live Showcase Card */}
            <div className="relative rounded-2xl overflow-hidden border border-white/15 p-4 min-h-[126px] flex flex-col justify-between">
              <ProfileBackgroundLayer
                backgroundId={bg.id}
                variant="hero"
                scrim
                className="absolute inset-0 rounded-2xl"
              />
              <div className="relative z-10 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-black/55 border border-amber-300/35 text-[10px] font-black uppercase tracking-wider text-amber-200">
                  <Sparkles className="w-3 h-3 text-amber-300" />
                  <span>{t(language, 'newBackgroundUnlocked')}</span>
                </span>
                <span className="px-2 py-0.5 rounded bg-black/55 border border-white/15 text-[10px] font-bold text-zinc-200">
                  {isId ? bg.effectLabelId : bg.effectLabelEn}
                </span>
              </div>

              <div className="relative z-10 pt-5">
                <div className="font-display text-lg font-black text-white drop-shadow">
                  {isId ? bg.nameId : bg.nameEn}
                </div>
                <p className="text-xs text-zinc-200/90 mt-0.5 leading-snug">
                  {isId ? bg.subtitleId : bg.subtitleEn}
                </p>
              </div>
            </div>

            {/* Tier Reward Summary + Staggered Unlocked Gear Reveal */}
            <div className="rounded-xl neu-inset p-3.5 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-[#e6dfd1] flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-amber-300" />
                  <span>{isId ? reward.titleId : reward.titleEn}</span>
                </span>
                <span className="font-mono-tabular font-black text-amber-300 inline-flex items-center gap-1">
                  <Coins className="w-3.5 h-3.5" />+{reward.coins.toLocaleString()}
                </span>
              </div>

              <div className="space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#a69a87]">
                  {t(language, 'allTierItemsUnlocked')}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {rewardItems.map((item, idx) => (
                    <motion.span
                      key={item.id}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.22, delay: 0.08 + idx * 0.04 }}
                      className={`px-2 py-1 rounded-lg border text-[10px] font-bold ${
                        item.isLimitedEdition
                          ? 'bg-amber-500/20 border-amber-300/60 text-amber-200'
                          : 'bg-white/[0.05] border-white/12 text-zinc-100'
                      }`}
                    >
                      {item.name}
                    </motion.span>
                  ))}
                </div>
              </div>

              {catchupExtras.length > 0 && (
                <div className="rounded-lg bg-amber-400/10 border border-amber-300/35 px-2.5 py-1.5 text-[10px] text-amber-200 font-semibold">
                  {isId
                    ? `+${catchupExtras.length} item & background tier Silver–Master ikut terbuka GRATIS!`
                    : `+${catchupExtras.length} unowned Silver–Master items & backgrounds included FREE!`}
                </div>
              )}
            </div>

            {error && (
              <div
                data-testid="rank-promotion-error"
                className="rounded-xl border border-red-400/35 bg-red-500/12 px-3 py-2 text-xs font-semibold text-red-200"
              >
                {error}
              </div>
            )}

            {/* Actions */}
            <div className="flex flex-col sm:flex-row gap-2 pt-1">
              {(rewardStatus === 'claimable' || (isOwnedBg && !isAlreadyEquipped)) && !equippedSuccess ? (
                <button
                  type="button"
                  data-testid="promotion-primary-btn"
                  disabled={busy}
                  onClick={() => void handlePrimaryAction()}
                  className="flex-1 py-2.5 px-4 rounded-xl neu-btn-gold text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>
                    {rewardStatus === 'claimable'
                      ? t(language, 'claimAndEquipBg')
                      : t(language, 'useBackgroundNow')}
                  </span>
                </button>
              ) : (
                <div className="flex-1 py-2.5 px-4 rounded-xl bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 text-xs font-bold flex items-center justify-center gap-1.5">
                  <Check className="w-4 h-4" />
                  <span>{t(language, 'bgEquippedBtn')}</span>
                </div>
              )}

              <button
                type="button"
                data-testid="promotion-collection-btn"
                onClick={() => {
                  audioEngine.playClick();
                  onViewCollection();
                }}
                className="py-2.5 px-4 rounded-xl neu-btn-blue text-xs font-bold cursor-pointer"
              >
                {t(language, 'viewCollection')}
              </button>

              <button
                type="button"
                data-testid="promotion-continue-btn"
                onClick={() => {
                  audioEngine.playClick();
                  onClose();
                }}
                className="py-2.5 px-4 rounded-xl neu-surface text-xs font-bold text-zinc-200 cursor-pointer"
              >
                {t(language, 'continuePlay')}
              </button>
            </div>
          </div>
        </motion.div>
      </div>
    </MotionConfig>
  );
};
