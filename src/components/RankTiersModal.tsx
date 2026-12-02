import React, { useEffect, useState } from 'react';
import {
  Award,
  BarChart3,
  Check,
  ChevronRight,
  Coins,
  Crown,
  Gift,
  History,
  Layers,
  Lock,
  Play,
  Sparkles,
  Trophy,
  X,
} from 'lucide-react';
import {
  formatRankTierRange,
  getClaimableTierRewardsCount,
  getDivisionProgressState,
  getNextRankStep,
  getRankFromPoints,
  getRankTierReward,
  getRankedWinRatePct,
  getTierIndex,
  getTierRewardItemIds,
  getTierRewardStatus,
  normalizePlayerStats,
  RANK_TIER_GROUPS,
  RANK_TIER_REWARDS,
} from '../game/rank.ts';
import { SHOP_CATALOG } from '../game/constants.ts';
import { getProfileBackground, normalizeOwnedBackgrounds } from '../game/backgrounds.ts';
import type { RankTier, UserProfile } from '../game/types.ts';
import { audioEngine } from '../services/audio.ts';
import { t, type Language } from '../services/i18n.ts';
import { fetchSupabaseMatchHistory, type SupabaseMatchHistoryEntry } from '../services/supabase.ts';
import { PlayerAvatar } from './PlayerAvatar.tsx';
import { ProfileBackgroundLayer } from './ProfileBackgroundLayer.tsx';
import { RankBadge, RankEmblem, RankShieldIcon, TIER_VISUALS } from './RankBadge.tsx';

type RankHubTab = 'overview' | 'ladder' | 'history';

interface RankTiersModalProps {
  language: Language;
  profile?: UserProfile;
  rankPoints?: number;
  highestRankPoints?: number;
  isSupabaseAccount?: boolean;
  onClaimTierReward?: (tier: RankTier) => Promise<{ ok: boolean; error?: string } | void> | void;
  onEquipTierLoadout?: (avatarId: string, frameId: string) => void;
  onEquipBackground?: (backgroundId: string) => Promise<{ ok: boolean; error?: string }>;
  onOpenRanked?: () => void;
  onOpenLeaderboard?: () => void;
  onClose: () => void;
}

export const RankTiersModal: React.FC<RankTiersModalProps> = ({
  language,
  profile,
  rankPoints: rankPointsProp,
  highestRankPoints: highestRankPointsProp,
  isSupabaseAccount = false,
  onClaimTierReward,
  onEquipTierLoadout,
  onEquipBackground,
  onOpenRanked,
  onOpenLeaderboard,
  onClose,
}) => {
  const isId = language === 'id';
  const [activeTab, setActiveTab] = useState<RankHubTab>('overview');
  const [rankedHistory, setRankedHistory] = useState<SupabaseMatchHistoryEntry[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [claimingTier, setClaimingTier] = useState<RankTier | null>(null);
  const [claimError, setClaimError] = useState<string | null>(null);

  const effectivePoints = profile?.rankPoints ?? rankPointsProp ?? 0;
  const effectivePeakPoints = Math.max(
    effectivePoints,
    profile?.highestRankPoints ?? highestRankPointsProp ?? 0,
  );
  const current = getRankFromPoints(effectivePoints);
  const peak = getRankFromPoints(effectivePeakPoints);
  const nextStep = getNextRankStep(effectivePoints);
  const vis = TIER_VISUALS[current.tier];
  const stats = normalizePlayerStats(profile?.stats);
  const rankedWinRate = getRankedWinRatePct(stats);
  const currentTierIdx = getTierIndex(current.tier);
  const claimableCount = getClaimableTierRewardsCount(profile);
  const ownedBackgrounds = normalizeOwnedBackgrounds(profile?.ownedBackgrounds);

  const handleClaim = async (tier: RankTier) => {
    if (!onClaimTierReward || claimingTier) return;
    setClaimError(null);
    setClaimingTier(tier);
    try {
      const res = await onClaimTierReward(tier);
      if (res && res.ok === false) {
        setClaimError(res.error || t(language, 'tierRewardClaimError'));
        return;
      }
      audioEngine.playTierUnlock();
    } catch (err: unknown) {
      setClaimError(
        err instanceof Error ? err.message : t(language, 'tierRewardClaimError'),
      );
    } finally {
      setClaimingTier(null);
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    let active = true;
    const loadRankedHistory = async () => {
      if (!isSupabaseAccount || !profile?.uid) {
        if (active) setRankedHistory([]);
        return;
      }
      setLoadingHistory(true);
      const entries = await fetchSupabaseMatchHistory(profile.uid, 30).catch(() => []);
      if (!active) return;
      const filtered = entries.filter(
        (entry) => entry.gameMode === 'online_ranked' || entry.ratingDelta !== 0,
      );
      setRankedHistory(filtered);
      setLoadingHistory(false);
    };
    void loadRankedHistory();
    return () => {
      active = false;
    };
  }, [isSupabaseAccount, profile?.uid]);

  const formatDate = (iso: string) => {
    if (!iso) return '';
    try {
      return new Intl.DateTimeFormat(isId ? 'id-ID' : 'en-US', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(iso));
    } catch {
      return iso.slice(0, 10);
    }
  };

  const tabs: Array<{ id: RankHubTab; label: string; mobileLabel: string; icon: React.ReactNode }> = [
    {
      id: 'overview',
      label: t(language, 'rankTabOverview'),
      mobileLabel: isId ? 'Ringkas' : 'Overview',
      icon: <Award className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'ladder',
      label: t(language, 'rankTabLadder'),
      mobileLabel: isId ? 'Jenjang' : 'Tiers',
      icon: <Layers className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'history',
      label: t(language, 'rankTabHistory'),
      mobileLabel: isId ? 'Riwayat' : 'History',
      icon: <History className="w-4 h-4 shrink-0" />,
    },
  ];

  return (
    <div className="fixed inset-0 z-50 bg-black/82 backdrop-blur-md flex items-center justify-center p-2 sm:p-5">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t(language, 'rankHubTitle')}
        data-testid="rank-hub-dialog"
        className="w-full max-w-5xl zenn-modal-shell liquid-metal-border glass-panel mafia-texture-surface text-[#f4f1ea]"
      >
        {/* Top Modal Header */}
        <div className="flex items-center justify-between gap-2.5 sm:gap-3 px-3.5 sm:px-6 py-3.5 sm:py-4 border-b border-white/10 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl neu-surface flex items-center justify-center shrink-0">
              <RankShieldIcon tier={current.tier} className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-xl font-display font-black tracking-tight text-[#f8f5ee] truncate">
                {t(language, 'rankHubTitle')}
              </h2>
              <p className="text-[11px] sm:text-xs text-[#a69a87] truncate">
                {t(language, 'rankHubSubtitle')}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onOpenLeaderboard && (
              <button
                type="button"
                data-testid="rank-header-leaderboard-btn"
                onClick={() => {
                  audioEngine.playClick();
                  onOpenLeaderboard();
                }}
                className="hidden sm:inline-flex md:hidden items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/12 text-xs font-bold text-[#e8dcc4] cursor-pointer transition-colors whitespace-nowrap"
              >
                <BarChart3 className="w-3.5 h-3.5 text-amber-300" />
                <span>{t(language, 'leaderboard')}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                audioEngine.playClick();
                onClose();
              }}
              aria-label={isId ? 'Tutup Halaman Rank' : 'Close Rank Page'}
              data-testid="rank-hub-close-btn"
              className="w-9 h-9 rounded-full neu-inset flex items-center justify-center text-zinc-300 hover:text-white cursor-pointer transition-colors shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Two-Zone Shell: Left Navigation Rail (top strip on mobile) + Single Scrollable Main Pane */}
        <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
          {/* Navigation Rail */}
          <nav
            aria-label={t(language, 'rankHubTitle')}
            className="shrink-0 md:w-56 border-b md:border-b-0 md:border-r border-white/10 bg-black/25 p-2.5 sm:p-4 flex flex-col justify-between gap-3"
          >
            <div className="grid grid-cols-3 md:grid-cols-1 gap-1.5">
              {tabs.map((tab) => {
                const selected = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    data-testid={`rank-tab-${tab.id}`}
                    data-selected={selected ? 'true' : 'false'}
                    onClick={() => {
                      audioEngine.playClick();
                      setActiveTab(tab.id);
                    }}
                    className={`px-1.5 sm:px-3.5 py-2 sm:py-2.5 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center md:justify-start gap-1.5 sm:gap-2 transition-all cursor-pointer whitespace-nowrap ${
                      selected
                        ? 'bg-gradient-to-r from-amber-400/20 to-amber-500/5 border border-amber-300/45 text-amber-200 shadow-[inset_0_1px_0_rgba(254,240,138,0.2)]'
                        : 'bg-white/[0.03] hover:bg-white/[0.07] border border-white/8 text-zinc-300'
                    }`}
                  >
                    <span className={selected ? 'text-amber-300' : 'text-zinc-400'}>{tab.icon}</span>
                    <span className="sm:hidden whitespace-nowrap">{tab.mobileLabel}</span>
                    <span className="hidden sm:inline truncate">{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Desktop Quick Actions in Rail */}
            <div className="hidden md:flex flex-col gap-2 pt-3 border-t border-white/10">
              {onOpenLeaderboard && (
                <button
                  type="button"
                  data-testid="rank-open-leaderboard-btn"
                  onClick={() => {
                    audioEngine.playClick();
                    onOpenLeaderboard();
                  }}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-xs font-bold text-[#e6dfd1] flex items-center justify-between cursor-pointer transition-colors"
                >
                  <span className="flex items-center gap-2 whitespace-nowrap">
                    <BarChart3 className="w-4 h-4 text-amber-300" />
                    <span>{t(language, 'leaderboard')}</span>
                  </span>
                  <ChevronRight className="w-3.5 h-3.5 text-zinc-500" />
                </button>
              )}

              {onOpenRanked && (
                <button
                  type="button"
                  data-testid="rank-play-ranked-btn"
                  onClick={() => {
                    audioEngine.playClick();
                    onOpenRanked();
                  }}
                  className="w-full px-4 py-3 rounded-xl neu-btn-gold text-xs font-black uppercase tracking-wide flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>{t(language, 'playRankedCta')}</span>
                </button>
              )}
            </div>
          </nav>

          {/* Single Scrollable Content Pane */}
          <div className="zenn-modal-body px-3.5 sm:px-6 py-3.5 sm:py-5 space-y-5">
            {activeTab === 'overview' && (
              <div className="space-y-5">
                {/* Focal Hero Rank Stage + Competitive Summary */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
                  {/* Left Hero Crest Panel */}
                  <div
                    className="lg:col-span-7 rounded-2xl border border-white/12 p-3.5 sm:p-6 flex flex-col justify-between gap-4 sm:gap-5 relative overflow-hidden"
                    style={{
                      background: `radial-gradient(110% 85% at 50% 0%, ${vis.primary}26 0%, transparent 65%), linear-gradient(165deg, rgba(24,27,36,0.96) 0%, rgba(11,13,18,0.99) 100%)`,
                    }}
                  >
                    <div className="flex flex-col sm:flex-row items-center gap-5 text-center sm:text-left">
                      <div className="relative shrink-0">
                        <div
                          className="absolute inset-2 rounded-full blur-2xl opacity-30 pointer-events-none"
                          style={{ backgroundColor: vis.primary }}
                        />
                        <RankEmblem tier={current.tier} className="w-24 h-24 sm:w-28 sm:h-28 relative z-10" />
                      </div>

                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="text-[11px] font-bold uppercase tracking-widest text-[#a69a87]">
                          {t(language, 'currentRank')}
                        </div>
                        <div
                          data-testid="rank-hero-label"
                          className={`text-2xl sm:text-3xl font-display font-black tracking-tight ${vis.pillText}`}
                        >
                          {current.label}
                        </div>
                        <div className="flex items-baseline justify-center sm:justify-start gap-2">
                          <span
                            data-testid="rank-hero-points"
                            className="text-xl sm:text-2xl font-mono-tabular font-black text-[#f8f5ee]"
                          >
                            {current.points.toLocaleString()} RP
                          </span>
                          {nextStep && (
                            <span className="text-xs font-mono-tabular text-[#a69a87]">
                              / {nextStep.minPoints.toLocaleString()} RP
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Division Progress Track */}
                    <div className="space-y-2 pt-2 border-t border-white/10">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-[#cfc4b0]">
                          {nextStep ? `${nextStep.label} (${nextStep.minPoints.toLocaleString()} RP)` : t(language, 'maxDivisionReached')}
                        </span>
                        <span className="font-mono-tabular font-bold text-amber-300">
                          {current.isMaxRank
                            ? '100%'
                            : `${current.pointsToNext} ${t(language, 'pointsToNextRank')}`}
                        </span>
                      </div>
                      <div className="w-full h-2.5 rounded-full bg-[#07080c] border border-white/10 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${vis.barFill}`}
                          style={{ width: `${current.progressPct}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Right Key Competitive Milestones */}
                  <div className="lg:col-span-5 flex flex-col gap-3">
                    {/* Highest Rank Milestone */}
                    <div className="rounded-2xl neu-inset p-4 flex items-center justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-[#a69a87] flex items-center gap-1.5">
                          <Crown className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                          <span>{t(language, 'highestRank')}</span>
                        </div>
                        <div className="text-base font-display font-black text-[#f8f5ee] truncate">
                          {peak.label}
                        </div>
                        <div className="text-xs font-mono-tabular text-amber-300">
                          {peak.points.toLocaleString()} RP · {t(language, 'peakMilestoneLabel')}
                        </div>
                      </div>
                      <RankShieldIcon tier={peak.tier} className="w-10 h-10 shrink-0" />
                    </div>

                    {/* Next Promotion Card */}
                    <div className="rounded-2xl neu-inset p-4 flex items-center justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-[#a69a87]">
                          {t(language, 'nextPromotionLabel')}
                        </div>
                        <div className="text-base font-display font-black text-[#f8f5ee] truncate">
                          {nextStep ? nextStep.label : 'Grandmaster MAX'}
                        </div>
                        <div className="text-xs font-mono-tabular text-zinc-400">
                          {nextStep
                            ? `${nextStep.minPoints.toLocaleString()} RP (${current.pointsToNext} RP left)`
                            : t(language, 'maxDivisionReached')}
                        </div>
                      </div>
                      <RankShieldIcon tier={nextStep ? nextStep.tier : 'Grandmaster'} className="w-9 h-9 shrink-0 opacity-90" />
                    </div>

                    {/* Real Ranked Career Stats */}
                    <div className="rounded-2xl neu-inset p-4 flex-1 flex flex-col justify-between gap-2.5">
                      <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-[#a69a87]">
                        <span className="flex items-center gap-1.5">
                          <Trophy className="w-3.5 h-3.5 text-amber-300" />
                          <span>{t(language, 'rankedRecordLabel')}</span>
                        </span>
                        <span className="font-mono-tabular text-amber-300">{rankedWinRate}% {t(language, 'rankedWinRateLabel')}</span>
                      </div>
                      <div className="grid grid-cols-3 gap-2 pt-1 text-center">
                        <div className="rounded-xl bg-white/[0.03] border border-white/8 py-2 px-1">
                          <div className="text-[10px] text-zinc-400 font-semibold">{t(language, 'statsWins')}</div>
                          <div className="text-base font-mono-tabular font-black text-sky-400">
                            {stats.ranked.wins}
                          </div>
                        </div>
                        <div className="rounded-xl bg-white/[0.03] border border-white/8 py-2 px-1">
                          <div className="text-[10px] text-zinc-400 font-semibold">{t(language, 'statsLosses')}</div>
                          <div className="text-base font-mono-tabular font-black text-red-400">
                            {stats.ranked.losses}
                          </div>
                        </div>
                        <div className="rounded-xl bg-white/[0.03] border border-white/8 py-2 px-1">
                          <div className="text-[10px] text-zinc-400 font-semibold">{t(language, 'statsMatches')}</div>
                          <div className="text-base font-mono-tabular font-black text-[#f8f5ee]">
                            {stats.ranked.matches}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Tier Promotion Rewards Vault */}
                <div data-testid="tier-rewards-vault" className="rounded-2xl neu-inset p-4 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Gift className="w-4 h-4 text-amber-400 shrink-0" />
                      <span className="text-xs font-bold uppercase tracking-wider text-[#f4e8ce]">
                        {t(language, 'tierRewardsTitle')}
                      </span>
                      {claimableCount > 0 && (
                        <span className="px-2 py-0.5 rounded-md bg-amber-400 text-[#090a0d] text-[10px] font-black uppercase tracking-wider">
                          {claimableCount} {t(language, 'claim')}
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] text-[#a69a87]">
                      {t(language, 'exclusiveTierGear')}
                    </span>
                  </div>

                  <div className="rounded-xl bg-amber-400/8 border border-amber-300/25 px-3 py-2 text-[11px] text-amber-200/90 flex items-center gap-2">
                    <Crown className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                    <span>{t(language, 'grandmasterCatchupBanner')}</span>
                  </div>

                  {claimError && (
                    <div
                      data-testid="tier-reward-claim-error"
                      className="rounded-xl border border-red-400/35 bg-red-500/12 px-3 py-2 text-xs font-semibold text-red-200"
                    >
                      {claimError}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {RANK_TIER_REWARDS.map((reward) => {
                      const status = getTierRewardStatus(
                        profile ?? {
                          rankPoints: effectivePoints,
                          highestRankPoints: effectivePeakPoints,
                          claimedTierRewards: [],
                        },
                        reward.tier,
                      );
                      const rewardVis = TIER_VISUALS[reward.tier];
                      const bgDef = getProfileBackground(reward.backgroundId);
                      const isEquippedLook =
                        profile?.avatar === reward.avatarId &&
                        profile?.frame === reward.frameId &&
                        (!ownedBackgrounds.includes(reward.backgroundId) ||
                          profile?.equippedBackground === reward.backgroundId);

                      return (
                        <div
                          key={reward.tier}
                          data-testid={`tier-reward-card-${reward.tier}`}
                          data-status={status}
                          className={`rounded-xl border p-3 flex flex-col justify-between gap-2.5 transition-colors ${
                            status === 'claimable'
                              ? 'bg-gradient-to-br from-amber-400/14 via-amber-500/5 to-transparent border-amber-300/65 shadow-[0_0_20px_rgba(251,191,36,0.14)]'
                              : status === 'claimed'
                                ? 'bg-white/[0.04] border-white/15'
                                : 'bg-black/30 border-white/8 opacity-85'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <PlayerAvatar
                              avatarId={reward.avatarId}
                              frameId={reward.frameId}
                              username={reward.tier}
                              size="md"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className={`text-xs font-display font-black ${rewardVis.pillText}`}>
                                  {reward.tier}
                                </span>
                                {reward.tier === 'Grandmaster' && (
                                  <span className="px-1.5 py-0.5 rounded bg-gradient-to-r from-amber-500/30 to-rose-500/25 border border-amber-300/60 text-[8px] font-black uppercase tracking-wider text-amber-200">
                                    {t(language, 'rarityLimitedEdition')}
                                  </span>
                                )}
                                <span className="text-[10px] font-mono-tabular font-bold text-amber-300 inline-flex items-center gap-0.5">
                                  <Coins className="w-3 h-3" />+{reward.coins.toLocaleString()}
                                </span>
                              </div>
                              <div className="text-[11px] font-semibold text-[#e6dfd1] truncate">
                                {isId ? reward.titleId : reward.titleEn}
                              </div>
                              <div className="text-[10px] font-mono-tabular text-zinc-400">
                                {reward.minPoints.toLocaleString()} RP
                              </div>
                            </div>
                          </div>

                          {/* Complete Tier Gear Bundle (Cue + Table/Venue/Effect + Avatar + Frame) */}
                          <div className="flex flex-wrap gap-1">
                            {getTierRewardItemIds(reward.tier)
                              .map((itemId) => SHOP_CATALOG.find((item) => item.id === itemId))
                              .filter((item): item is NonNullable<typeof item> => Boolean(item))
                              .map((item) => (
                                <span
                                  key={item.id}
                                  className={`px-1.5 py-0.5 rounded border text-[9px] font-semibold truncate max-w-full ${
                                    item.isLimitedEdition
                                      ? 'bg-amber-500/15 border-amber-300/45 text-amber-200'
                                      : 'bg-white/[0.04] border-white/10 text-zinc-200'
                                  }`}
                                >
                                  {item.name}
                                </span>
                              ))}
                          </div>

                          {/* Exclusive Tier Profile Background Strip */}
                          <div className="relative h-11 rounded-lg overflow-hidden border border-white/12 px-2.5 py-1.5 flex items-center justify-between gap-2">
                            <ProfileBackgroundLayer
                              backgroundId={reward.backgroundId}
                              variant="swatch"
                              scrim
                              className="absolute inset-0 rounded-lg"
                            />
                            <span className="relative z-10 text-[10px] font-bold text-white truncate drop-shadow-sm">
                              BG: {isId ? bgDef.nameId : bgDef.nameEn}
                            </span>
                            <span className="relative z-10 text-[9px] font-semibold text-amber-200 shrink-0 drop-shadow-sm">
                              {isId ? bgDef.effectLabelId : bgDef.effectLabelEn}
                            </span>
                          </div>

                          <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-white/8">
                            {status === 'claimable' ? (
                              <button
                                type="button"
                                data-testid={`claim-tier-reward-${reward.tier}`}
                                disabled={!onClaimTierReward || claimingTier === reward.tier}
                                onClick={() => void handleClaim(reward.tier)}
                                className="w-full py-1.5 px-3 rounded-lg neu-btn-gold text-[11px] font-black flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                              >
                                <Sparkles className="w-3.5 h-3.5" />
                                <span>{t(language, 'claimReward')}</span>
                              </button>
                            ) : status === 'claimed' ? (
                              onEquipTierLoadout ? (
                                <button
                                  type="button"
                                  data-testid={`equip-tier-reward-${reward.tier}`}
                                  disabled={isEquippedLook}
                                  onClick={() => {
                                    audioEngine.playClick();
                                    onEquipTierLoadout(reward.avatarId, reward.frameId);
                                    if (onEquipBackground && ownedBackgrounds.includes(reward.backgroundId)) {
                                      void onEquipBackground(reward.backgroundId);
                                    }
                                  }}
                                  className={`w-full py-1.5 px-3 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1.5 ${
                                    isEquippedLook
                                      ? 'bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 cursor-default'
                                      : 'neu-btn-blue cursor-pointer'
                                  }`}
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  <span>
                                    {isEquippedLook
                                      ? isId
                                        ? 'Dipakai'
                                        : 'Equipped'
                                      : t(language, 'equipTierLook')}
                                  </span>
                                </button>
                              ) : (
                                <span className="w-full py-1.5 px-3 rounded-lg bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 text-[11px] font-bold flex items-center justify-center gap-1">
                                  <Check className="w-3.5 h-3.5" />
                                  <span>{t(language, 'rewardClaimed')}</span>
                                </span>
                              )
                            ) : (
                              <span className="w-full py-1.5 px-3 rounded-lg bg-white/[0.03] border border-white/8 text-zinc-500 text-[11px] font-semibold flex items-center justify-center gap-1.5">
                                <Lock className="w-3 h-3" />
                                <span>
                                  {t(language, 'unlockAtTier')} {reward.tier}
                                </span>
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* 6-Tier Competitive Path Strip */}
                <div className="rounded-2xl neu-inset p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-[#cfc4b0]">
                      {t(language, 'rankTiersTitle')}
                    </span>
                    <button
                      type="button"
                      data-testid="rank-overview-to-ladder-btn"
                      onClick={() => {
                        audioEngine.playClick();
                        setActiveTab('ladder');
                      }}
                      className="text-xs font-bold text-amber-300 hover:text-amber-200 inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
                    >
                      <span>{t(language, 'viewFullLadder')}</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                    {RANK_TIER_GROUPS.map((group, idx) => {
                      const groupVis = TIER_VISUALS[group.tier];
                      const isCurrent = idx === currentTierIdx;
                      const isUnlocked = idx < currentTierIdx || isCurrent;
                      return (
                        <button
                          key={group.tier}
                          type="button"
                          onClick={() => {
                            audioEngine.playClick();
                            setActiveTab('ladder');
                          }}
                          className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-2 ${
                            isCurrent
                              ? `${groupVis.pillBg} ${groupVis.pillBorder} shadow-[0_0_18px_rgba(251,191,36,0.14)]`
                              : isUnlocked
                                ? 'bg-white/[0.05] border-white/15 hover:border-amber-300/40'
                                : 'bg-black/30 border-white/8 opacity-75 hover:opacity-100'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <RankShieldIcon tier={group.tier} className="w-5 h-5" />
                            {isCurrent && (
                              <span className="text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded bg-amber-400 text-black whitespace-nowrap">
                                {t(language, 'tierCurrent')}
                              </span>
                            )}
                          </div>
                          <div>
                            <div className={`text-xs font-display font-black ${groupVis.pillText}`}>
                              {group.tier}
                            </div>
                            <div className="text-[10px] font-mono-tabular text-zinc-400 mt-0.5 whitespace-nowrap">
                              {group.steps.length > 1 ? `${group.steps.length} Div` : '1 MAX'} · {group.minPoints.toLocaleString()}+
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'ladder' && (
              <div data-testid="rank-ladder-panel" className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-white/10">
                  <div className="text-xs font-semibold text-[#cfc4b0]">
                    {isId
                      ? '6 Tier Kompetitif · 28 Divisi (Silver I – Grandmaster MAX)'
                      : '6 Competitive Tiers · 28 Divisions (Silver I – Grandmaster MAX)'}
                  </div>
                  <RankBadge rankPoints={effectivePoints} size="sm" showPoints language={language} />
                </div>

                {/* Clean Structured Tier Progression Rows (Single Elevation, Zero Capsule Clutter) */}
                <div className="divide-y divide-white/10 rounded-2xl border border-white/10 bg-[#0b0d13]/85 overflow-hidden">
                  {RANK_TIER_GROUPS.map((group, tierIdx) => {
                    const groupVis = TIER_VISUALS[group.tier];
                    const isCurrentTier = current.tier === group.tier;
                    const isTierUnlocked = tierIdx <= currentTierIdx;
                    const tierReward = getRankTierReward(group.tier);
                    const tierRewardStatus = getTierRewardStatus(
                      profile ?? {
                        rankPoints: effectivePoints,
                        highestRankPoints: effectivePeakPoints,
                        claimedTierRewards: [],
                      },
                      group.tier,
                    );

                    return (
                      <section
                        key={group.tier}
                        aria-label={group.tier}
                        className={`p-3.5 sm:p-5 transition-colors ${
                          isCurrentTier ? 'bg-amber-400/[0.04]' : ''
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <PlayerAvatar
                              avatarId={tierReward.avatarId}
                              frameId={tierReward.frameId}
                              username={group.tier}
                              size="sm"
                            />
                            <RankShieldIcon tier={group.tier} className="w-6 h-6 shrink-0" />
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <h3 className={`text-base font-display font-black ${groupVis.pillText}`}>
                                  {group.tier}
                                </h3>
                                {isCurrentTier ? (
                                  <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded bg-amber-400 text-[#090a0d] whitespace-nowrap">
                                    {t(language, 'currentTierLabel')}
                                  </span>
                                ) : isTierUnlocked ? (
                                  <span className="text-[10px] font-bold uppercase tracking-wider text-sky-300 whitespace-nowrap">
                                    {t(language, 'tierUnlocked')}
                                  </span>
                                ) : null}
                              </div>
                              <div className="text-[10px] font-mono-tabular text-amber-300/90">
                                +{tierReward.coins.toLocaleString()} Coins · {isId ? tierReward.titleId : tierReward.titleEn}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            {tierRewardStatus === 'claimable' && onClaimTierReward && (
                              <button
                                type="button"
                                onClick={() => void handleClaim(group.tier)}
                                className="px-2.5 py-1 rounded-lg neu-btn-gold text-[10px] font-black cursor-pointer whitespace-nowrap"
                              >
                                {t(language, 'claimReward')}
                              </button>
                            )}
                            <span className="text-xs font-mono-tabular font-semibold text-zinc-400">
                              {formatRankTierRange(group)}
                            </span>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
                          {group.steps.map((step) => {
                            const divState = getDivisionProgressState(effectivePoints, step);
                            const isCurrentDiv = divState === 'current';
                            const isCompleted = divState === 'completed';

                            return (
                              <div
                                key={step.label}
                                data-testid={`rank-step-${step.index}`}
                                data-state={divState}
                                className={`px-3 py-2.5 rounded-xl border flex items-center justify-between gap-2 transition-colors ${
                                  isCurrentDiv
                                    ? 'bg-gradient-to-br from-amber-400/20 to-amber-500/5 border-amber-300/75 text-amber-100'
                                    : isCompleted
                                      ? 'bg-white/[0.06] border-white/15 text-zinc-100'
                                      : 'bg-black/30 border-white/6 text-zinc-500'
                                }`}
                              >
                                <div className="min-w-0">
                                  <div className="text-xs font-bold truncate">{step.label}</div>
                                  <div
                                    className={`text-[11px] font-mono-tabular ${
                                      isCurrentDiv ? 'text-amber-300 font-bold' : 'text-zinc-500'
                                    }`}
                                  >
                                    {step.minPoints.toLocaleString()} RP
                                  </div>
                                </div>

                                {isCurrentDiv ? (
                                  <span className="w-2 h-2 rounded-full bg-amber-300 shrink-0" />
                                ) : isCompleted ? (
                                  <Check className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                                ) : (
                                  <Lock className="w-3 h-3 text-zinc-600 shrink-0" />
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </section>
                    );
                  })}
                </div>
              </div>
            )}

            {activeTab === 'history' && (
              <div data-testid="rank-history-panel" className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="rounded-2xl neu-inset p-4 space-y-1">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[#a69a87]">
                      {t(language, 'currentRank')}
                    </div>
                    <div className={`text-lg font-display font-black ${vis.pillText}`}>{current.label}</div>
                    <div className="text-xs font-mono-tabular text-zinc-300">
                      {current.points.toLocaleString()} RP
                    </div>
                  </div>

                  <div className="rounded-2xl neu-inset p-4 space-y-1">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[#a69a87]">
                      {t(language, 'highestRank')}
                    </div>
                    <div className="text-lg font-display font-black text-amber-300">{peak.label}</div>
                    <div className="text-xs font-mono-tabular text-zinc-300">
                      {peak.points.toLocaleString()} RP
                    </div>
                  </div>

                  <div className="rounded-2xl neu-inset p-4 space-y-1">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[#a69a87]">
                      {t(language, 'rankedRecordLabel')}
                    </div>
                    <div className="text-lg font-display font-black text-[#f8f5ee] font-mono-tabular">
                      {stats.ranked.wins}W / {stats.ranked.losses}L
                    </div>
                    <div className="text-xs font-mono-tabular text-zinc-400">
                      {stats.ranked.matches} {t(language, 'statsMatches')} · {rankedWinRate}% {t(language, 'rankedWinRateLabel')}
                    </div>
                  </div>
                </div>

                {loadingHistory ? (
                  <div className="rounded-2xl neu-inset p-8 text-center text-xs text-zinc-400">
                    {isId ? 'Memuat riwayat Ranked...' : 'Loading Ranked history...'}
                  </div>
                ) : rankedHistory.length === 0 ? (
                  <div className="rounded-2xl neu-inset p-7 text-center space-y-3">
                    <Trophy className="w-8 h-8 text-amber-300/75 mx-auto" />
                    <div className="space-y-1 max-w-md mx-auto">
                      <h3 className="text-sm font-display font-bold text-[#f8f5ee]">
                        {t(language, 'rankHistoryEmptyTitle')}
                      </h3>
                      <p className="text-xs text-[#a69a87] leading-relaxed">
                        {t(language, 'rankHistoryEmptyBody')}
                      </p>
                    </div>
                    {onOpenRanked && (
                      <button
                        type="button"
                        onClick={() => {
                          audioEngine.playClick();
                          onOpenRanked();
                        }}
                        className="hidden md:inline-flex items-center gap-2 px-5 py-2.5 rounded-xl neu-btn-gold text-xs font-black cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        <span>{t(language, 'playRankedCta')}</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="divide-y divide-white/10 rounded-2xl border border-white/10 bg-[#0b0d13]/85 overflow-hidden">
                    {rankedHistory.map((m) => (
                      <div
                        key={m.matchId}
                        className="px-4 py-3 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span
                            className={`px-2 py-0.5 rounded font-black uppercase text-[10px] shrink-0 ${
                              m.result === 'win'
                                ? 'bg-amber-400/15 text-amber-300 border border-amber-400/30'
                                : 'bg-red-500/15 text-red-400 border border-red-400/30'
                            }`}
                          >
                            {m.result}
                          </span>
                          <div className="min-w-0">
                            <div className="font-bold text-[#f8f5ee] truncate">vs {m.opponentName}</div>
                            <div className="text-[11px] text-zinc-400 flex items-center gap-2">
                              <span>{m.ballMode === '9ball' ? '9 Ball' : '8 Ball'}</span>
                              {m.createdAt && <span>· {formatDate(m.createdAt)}</span>}
                            </div>
                          </div>
                        </div>

                        <div
                          className={`font-mono-tabular font-black shrink-0 ${
                            m.ratingDelta >= 0 ? 'text-emerald-400' : 'text-red-400'
                          }`}
                        >
                          {m.ratingDelta >= 0 ? `+${m.ratingDelta}` : m.ratingDelta} RP
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Mobile Bottom Action Bar (Play Ranked + Leaderboard on <768px) */}
        {(onOpenRanked || onOpenLeaderboard) && (
          <div className="md:hidden px-4 py-3 border-t border-white/10 bg-black/45 flex items-center gap-2.5 shrink-0">
            {onOpenLeaderboard && (
              <button
                type="button"
                onClick={() => {
                  audioEngine.playClick();
                  onOpenLeaderboard();
                }}
                className="flex-1 py-2.5 px-3 rounded-xl neu-surface text-xs font-bold text-[#f4f1ea] flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <BarChart3 className="w-3.5 h-3.5 text-amber-300" />
                <span>{t(language, 'leaderboard')}</span>
              </button>
            )}
            {onOpenRanked && (
              <button
                type="button"
                onClick={() => {
                  audioEngine.playClick();
                  onOpenRanked();
                }}
                className="flex-[1.3] py-2.5 px-4 rounded-xl neu-btn-gold text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>{t(language, 'playRankedCta')}</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
