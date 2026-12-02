import React, { useEffect, useState } from 'react';
import { motion, MotionConfig } from 'motion/react';
import { Award, Check, Crown, Layers, Sparkles, X } from 'lucide-react';
import { getProfileBackground } from '../game/backgrounds.ts';
import type { LevelMilestoneRewardDef } from '../game/level.ts';
import type { UserProfile } from '../game/types.ts';
import { audioEngine } from '../services/audio.ts';
import { t, type Language } from '../services/i18n.ts';
import { PlayerAvatar } from './PlayerAvatar.tsx';
import { ProfileBackgroundLayer } from './ProfileBackgroundLayer.tsx';

interface LevelMilestoneModalProps {
  milestone: LevelMilestoneRewardDef;
  profile: UserProfile;
  language: Language;
  onEquipAvatar?: (avatarId: string) => void;
  onEquipBackground?: (backgroundId: string) => Promise<{ ok: boolean; error?: string }>;
  onViewCollection: () => void;
  onClose: () => void;
}

export const LevelMilestoneModal: React.FC<LevelMilestoneModalProps> = ({
  milestone,
  profile,
  language,
  onEquipAvatar,
  onEquipBackground,
  onViewCollection,
  onClose,
}) => {
  const isId = language === 'id';
  const [busyBg, setBusyBg] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const bg = getProfileBackground(milestone.backgroundId);
  const isAvatarOwned = (profile.ownedItems || []).includes(milestone.avatarId);
  const isAvatarEquipped = profile.avatar === milestone.avatarId && !profile.customAvatarUrl;
  const isBgOwned = (profile.ownedBackgrounds || ['bg_starter']).includes(milestone.backgroundId);
  const isBgEquipped = profile.equippedBackground === milestone.backgroundId;
  const isLv100 = milestone.level === 100;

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

  const handleEquipBg = async () => {
    if (!onEquipBackground || busyBg || !isBgOwned || isBgEquipped) return;
    audioEngine.playClick();
    setError(null);
    setBusyBg(true);
    try {
      const res = await onEquipBackground(milestone.backgroundId);
      if (!res.ok) {
        setError(res.error || (isId ? 'Gagal memasang background.' : 'Failed to equip background.'));
      }
    } finally {
      setBusyBg(false);
    }
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="fixed inset-0 z-[72] bg-black/82 backdrop-blur-md flex items-center justify-center p-3 sm:p-5">
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label={isLv100 ? t(language, 'levelUpMaxTitle') : t(language, 'levelUpModalTitle')}
          data-testid="level-milestone-modal"
          data-milestone-level={milestone.level}
          initial={{ opacity: 0, scale: 0.94, y: 14 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ duration: 0.28, ease: 'easeOut' }}
          className="w-full max-w-lg zenn-modal-shell liquid-metal-border glass-panel mafia-texture-surface text-[#f4f1ea]"
        >
          {/* Header */}
          <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b border-white/10 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className="w-9 h-9 rounded-xl border flex items-center justify-center shrink-0"
                style={{
                  backgroundColor: `${milestone.accentHex}22`,
                  borderColor: `${milestone.accentHex}66`,
                }}
              >
                {isLv100 ? (
                  <Crown className="w-4.5 h-4.5 text-amber-300" />
                ) : (
                  <Award className="w-4.5 h-4.5 text-amber-300" />
                )}
              </div>
              <div className="min-w-0">
                <h2 className="font-display text-base sm:text-lg font-black text-[#f8f5ee] truncate">
                  {isLv100 ? t(language, 'levelUpMaxTitle') : t(language, 'levelUpModalTitle')}
                </h2>
                <p className="text-[11px] text-[#a69a87] truncate">{t(language, 'levelUpSubtitle')}</p>
              </div>
            </div>
            <button
              type="button"
              aria-label={isId ? 'Tutup Hadiah Level' : 'Close Level Reward'}
              onClick={() => {
                audioEngine.playClick();
                onClose();
              }}
              className="w-8 h-8 rounded-full neu-inset flex items-center justify-center text-zinc-300 hover:text-white cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="zenn-modal-body p-5 space-y-4">
            {/* Level Milestone Crest + Avatar Preview */}
            <div className="flex flex-col items-center text-center gap-2.5">
              <div className="flex flex-wrap items-center justify-center gap-2">
                <span
                  className="px-2.5 py-0.5 rounded-md border text-[10px] font-black uppercase tracking-wider"
                  style={{
                    backgroundColor: `${milestone.accentHex}24`,
                    borderColor: `${milestone.accentHex}70`,
                    color: milestone.accentHex,
                  }}
                >
                  {milestone.badgeText}
                </span>
                <span className="px-2.5 py-0.5 rounded-md bg-white/[0.06] border border-white/15 text-[10px] font-bold text-amber-200">
                  {milestone.rarity}
                </span>
              </div>

              {isLv100 && (
                <div className="px-3 py-1 rounded-lg bg-amber-400/15 border border-amber-300/60 text-[10px] font-black uppercase tracking-wider text-amber-200">
                  {t(language, 'maxLevelStatusBadge')}
                </div>
              )}

              <div className="pt-1 flex flex-col items-center gap-2">
                <PlayerAvatar
                  avatarId={milestone.avatarId}
                  frameId={profile.frame}
                  username={profile.username}
                  size="xl"
                />
                <div>
                  <div className="font-display text-lg font-black text-[#f8f5ee]">
                    {milestone.avatarName}
                  </div>
                  <div className="text-[11px] text-[#b4a996]">
                    {isId ? milestone.subtitleId : milestone.subtitleEn}
                  </div>
                </div>
              </div>
            </div>

            {/* Background Showcase */}
            <div className="relative rounded-2xl overflow-hidden border border-white/15 p-4 min-h-[118px] flex flex-col justify-between">
              <ProfileBackgroundLayer
                backgroundId={bg.id}
                variant="hero"
                scrim
                className="absolute inset-0 rounded-2xl"
              />
              <div className="relative z-10 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-black/55 border border-amber-300/35 text-[10px] font-black uppercase tracking-wider text-amber-200">
                  <Layers className="w-3 h-3 text-amber-300" />
                  <span>{isId ? bg.nameId : bg.nameEn}</span>
                </span>
                <span className="px-2 py-0.5 rounded bg-black/55 border border-white/15 text-[10px] font-bold text-zinc-200">
                  {milestone.rarity}
                </span>
              </div>
              <p className="relative z-10 text-xs text-zinc-200/90 mt-4 leading-snug">
                {isId ? bg.subtitleId : bg.subtitleEn}
              </p>
            </div>

            <div className="rounded-xl neu-inset px-3.5 py-2.5 text-[11px] text-[#c5b9a6] text-center font-semibold">
              {t(language, 'notSoldInShopNote')}
            </div>

            {error && (
              <div className="rounded-xl border border-red-400/35 bg-red-500/12 px-3 py-2 text-xs font-semibold text-red-200">
                {error}
              </div>
            )}

            {/* Optional Quick-Equip Buttons (Never auto-overwrites existing equipped items) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                data-testid="milestone-equip-avatar-btn"
                disabled={!isAvatarOwned || isAvatarEquipped || !onEquipAvatar}
                onClick={() => {
                  if (!onEquipAvatar) return;
                  audioEngine.playClick();
                  onEquipAvatar(milestone.avatarId);
                }}
                className={`py-2.5 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 ${
                  isAvatarEquipped
                    ? 'bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 cursor-default'
                    : 'neu-btn-gold cursor-pointer disabled:opacity-55'
                }`}
              >
                {isAvatarEquipped ? <Check className="w-3.5 h-3.5" /> : <Sparkles className="w-3.5 h-3.5" />}
                <span>{isAvatarEquipped ? t(language, 'equippedLabel') : t(language, 'equipAvatarBtn')}</span>
              </button>

              <button
                type="button"
                data-testid="milestone-equip-bg-btn"
                disabled={!isBgOwned || isBgEquipped || !onEquipBackground || busyBg}
                onClick={() => void handleEquipBg()}
                className={`py-2.5 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 ${
                  isBgEquipped
                    ? 'bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 cursor-default'
                    : 'neu-btn-blue cursor-pointer disabled:opacity-55'
                }`}
              >
                {isBgEquipped ? <Check className="w-3.5 h-3.5" /> : <Layers className="w-3.5 h-3.5" />}
                <span>{isBgEquipped ? t(language, 'equippedLabel') : t(language, 'equipBgBtn')}</span>
              </button>
            </div>

            {/* Footer Navigation */}
            <div className="flex flex-col sm:flex-row gap-2 pt-1">
              <button
                type="button"
                data-testid="milestone-collection-btn"
                onClick={() => {
                  audioEngine.playClick();
                  onViewCollection();
                }}
                className="flex-1 py-2.5 px-4 rounded-xl neu-surface border border-white/12 text-xs font-bold text-amber-200 cursor-pointer hover:bg-white/[0.06]"
              >
                {t(language, 'viewCollection')}
              </button>
              <button
                type="button"
                data-testid="milestone-continue-btn"
                onClick={() => {
                  audioEngine.playClick();
                  onClose();
                }}
                className="flex-1 py-2.5 px-4 rounded-xl neu-surface text-xs font-bold text-zinc-100 cursor-pointer hover:bg-white/[0.08]"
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
