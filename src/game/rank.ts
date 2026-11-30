import type {
  AiDifficulty,
  GameVariant,
  PlayerStatsBreakdown,
  PlayerStatsSummary,
  ProfileBackgroundId,
  RankDivision,
  RankTier,
  UserProfile,
} from './types.ts';

export interface RankStep {
  index: number;
  tier: RankTier;
  division: RankDivision;
  label: string;
  minPoints: number;
  nextThreshold: number | null;
}

export interface RankInfo extends RankStep {
  points: number;
  pointsInDivision: number;
  pointsToNext: number;
  progressPct: number;
  isMaxRank: boolean;
}

export interface RankedBotProfile {
  uid: string;
  username: string;
  avatar: string;
  frame: string;
  level: number;
  rating: number;
  rankPoints: number;
  equippedCue: string;
  equippedTable: string;
  equippedEffect: string;
  aiDifficulty: AiDifficulty;
  tierLabel: RankTier;
}

/**
 * Full 28-step Ranked Ladder starting at Silver I (default 0 RP) up to Grandmaster MAX:
 * Silver I–III, Gold I–IV, Platinum I–V, Diamond I–V, Master I–X, Grandmaster MAX.
 */
export const RANK_STEPS: readonly RankStep[] = [
  // Silver I - III (0..299)
  { index: 0, tier: 'Silver', division: 'I', label: 'Silver I', minPoints: 0, nextThreshold: 100 },
  { index: 1, tier: 'Silver', division: 'II', label: 'Silver II', minPoints: 100, nextThreshold: 200 },
  { index: 2, tier: 'Silver', division: 'III', label: 'Silver III', minPoints: 200, nextThreshold: 300 },
  // Gold I - IV (300..899)
  { index: 3, tier: 'Gold', division: 'I', label: 'Gold I', minPoints: 300, nextThreshold: 450 },
  { index: 4, tier: 'Gold', division: 'II', label: 'Gold II', minPoints: 450, nextThreshold: 600 },
  { index: 5, tier: 'Gold', division: 'III', label: 'Gold III', minPoints: 600, nextThreshold: 750 },
  { index: 6, tier: 'Gold', division: 'IV', label: 'Gold IV', minPoints: 750, nextThreshold: 900 },
  // Platinum I - V (900..1899)
  { index: 7, tier: 'Platinum', division: 'I', label: 'Platinum I', minPoints: 900, nextThreshold: 1100 },
  { index: 8, tier: 'Platinum', division: 'II', label: 'Platinum II', minPoints: 1100, nextThreshold: 1300 },
  { index: 9, tier: 'Platinum', division: 'III', label: 'Platinum III', minPoints: 1300, nextThreshold: 1500 },
  { index: 10, tier: 'Platinum', division: 'IV', label: 'Platinum IV', minPoints: 1500, nextThreshold: 1700 },
  { index: 11, tier: 'Platinum', division: 'V', label: 'Platinum V', minPoints: 1700, nextThreshold: 1900 },
  // Diamond I - V (1900..3149)
  { index: 12, tier: 'Diamond', division: 'I', label: 'Diamond I', minPoints: 1900, nextThreshold: 2150 },
  { index: 13, tier: 'Diamond', division: 'II', label: 'Diamond II', minPoints: 2150, nextThreshold: 2400 },
  { index: 14, tier: 'Diamond', division: 'III', label: 'Diamond III', minPoints: 2400, nextThreshold: 2650 },
  { index: 15, tier: 'Diamond', division: 'IV', label: 'Diamond IV', minPoints: 2650, nextThreshold: 2900 },
  { index: 16, tier: 'Diamond', division: 'V', label: 'Diamond V', minPoints: 2900, nextThreshold: 3150 },
  // Master I - X (3150..6199)
  { index: 17, tier: 'Master', division: 'I', label: 'Master I', minPoints: 3150, nextThreshold: 3450 },
  { index: 18, tier: 'Master', division: 'II', label: 'Master II', minPoints: 3450, nextThreshold: 3750 },
  { index: 19, tier: 'Master', division: 'III', label: 'Master III', minPoints: 3750, nextThreshold: 4050 },
  { index: 20, tier: 'Master', division: 'IV', label: 'Master IV', minPoints: 4050, nextThreshold: 4350 },
  { index: 21, tier: 'Master', division: 'V', label: 'Master V', minPoints: 4350, nextThreshold: 4650 },
  { index: 22, tier: 'Master', division: 'VI', label: 'Master VI', minPoints: 4650, nextThreshold: 4950 },
  { index: 23, tier: 'Master', division: 'VII', label: 'Master VII', minPoints: 4950, nextThreshold: 5250 },
  { index: 24, tier: 'Master', division: 'VIII', label: 'Master VIII', minPoints: 5250, nextThreshold: 5550 },
  { index: 25, tier: 'Master', division: 'IX', label: 'Master IX', minPoints: 5550, nextThreshold: 5850 },
  { index: 26, tier: 'Master', division: 'X', label: 'Master X', minPoints: 5850, nextThreshold: 6200 },
  // Grandmaster MAX (6200+)
  { index: 27, tier: 'Grandmaster', division: 'MAX', label: 'Grandmaster MAX', minPoints: 6200, nextThreshold: null },
] as const;

export const TIER_ORDER: readonly RankTier[] = [
  'Silver',
  'Gold',
  'Platinum',
  'Diamond',
  'Master',
  'Grandmaster',
] as const;

export interface RankTierGroup {
  tier: RankTier;
  steps: RankStep[];
  minPoints: number;
  maxPoints: number | null;
}

export const RANK_TIER_GROUPS: readonly RankTierGroup[] = TIER_ORDER.map((tier) => {
  const steps = RANK_STEPS.filter((s) => s.tier === tier);
  const first = steps[0];
  const last = steps[steps.length - 1];
  return {
    tier,
    steps,
    minPoints: first.minPoints,
    maxPoints: last.nextThreshold !== null ? last.nextThreshold - 1 : null,
  };
});

export function sanitizeRankPoints(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 0;
  return Math.max(0, Math.min(999999, Math.floor(raw)));
}

export function getRankFromPoints(rawPoints: number): RankInfo {
  const points = sanitizeRankPoints(rawPoints);
  let matched = RANK_STEPS[0];
  for (const step of RANK_STEPS) {
    if (points >= step.minPoints) {
      matched = step;
    } else {
      break;
    }
  }

  const pointsInDivision = points - matched.minPoints;
  if (matched.nextThreshold === null) {
    return {
      ...matched,
      points,
      pointsInDivision,
      pointsToNext: 0,
      progressPct: 100,
      isMaxRank: true,
    };
  }

  const span = Math.max(1, matched.nextThreshold - matched.minPoints);
  const pointsToNext = Math.max(0, matched.nextThreshold - points);
  const progressPct = Math.max(0, Math.min(100, Math.round((pointsInDivision / span) * 100)));

  return {
    ...matched,
    points,
    pointsInDivision,
    pointsToNext,
    progressPct,
    isMaxRank: false,
  };
}

export function getTierIndex(tier: RankTier): number {
  return TIER_ORDER.indexOf(tier);
}

export type DivisionProgressState = 'completed' | 'current' | 'locked';

export function getDivisionProgressState(
  rankPoints: number,
  step: RankStep,
): DivisionProgressState {
  const current = getRankFromPoints(rankPoints);
  if (step.index < current.index) return 'completed';
  if (step.index === current.index) return 'current';
  return 'locked';
}

export function getNextRankStep(rankPoints: number): RankStep | null {
  const current = getRankFromPoints(rankPoints);
  if (current.isMaxRank) return null;
  return RANK_STEPS[current.index + 1] ?? null;
}

export function getRankedWinRatePct(stats?: Partial<PlayerStatsSummary> | null): number {
  const normalized = normalizePlayerStats(stats);
  if (normalized.ranked.matches <= 0) return 0;
  return Math.round((normalized.ranked.wins / normalized.ranked.matches) * 100);
}

export function formatRankTierRange(group: RankTierGroup): string {
  if (group.maxPoints !== null) {
    return `${group.minPoints.toLocaleString()} – ${group.maxPoints.toLocaleString()} RP`;
  }
  return `${group.minPoints.toLocaleString()}+ RP`;
}

export interface RankTierReward {
  tier: RankTier;
  minPoints: number;
  coins: number;
  cueId: string;
  avatarId: string;
  frameId: string;
  backgroundId: ProfileBackgroundId;
  extraItemIds: readonly string[];
  titleEn: string;
  titleId: string;
  auraColor: string;
}

export const RANK_TIER_REWARDS: readonly RankTierReward[] = [
  {
    tier: 'Silver',
    minPoints: 0,
    coins: 2500,
    cueId: 'cue_tier_silver',
    avatarId: 'avatar_tier_silver',
    frameId: 'frame_silver_crest',
    backgroundId: 'bg_silver',
    extraItemIds: [],
    titleEn: 'Syndicate Initiate Arsenal',
    titleId: 'Paket Pemula Sindikat',
    auraColor: '#94a3b8',
  },
  {
    tier: 'Gold',
    minPoints: 300,
    coins: 6000,
    cueId: 'cue_tier_gold',
    avatarId: 'avatar_tier_gold',
    frameId: 'frame_royal_gold',
    backgroundId: 'bg_gold',
    extraItemIds: ['effect_tier_gold'],
    titleEn: 'Capo Sovereign Vault',
    titleId: 'Brankas Capo Sovereign',
    auraColor: '#fbbf24',
  },
  {
    tier: 'Platinum',
    minPoints: 900,
    coins: 14000,
    cueId: 'cue_tier_platinum',
    avatarId: 'avatar_tier_platinum',
    frameId: 'frame_platinum_prism',
    backgroundId: 'bg_platinum',
    extraItemIds: ['effect_tier_platinum'],
    titleEn: 'High-Roller Prism Pack',
    titleId: 'Paket Prisma High-Roller',
    auraColor: '#38bdf8',
  },
  {
    tier: 'Diamond',
    minPoints: 1900,
    coins: 28000,
    cueId: 'cue_tier_diamond',
    avatarId: 'avatar_tier_diamond',
    frameId: 'frame_diamond_halo',
    backgroundId: 'bg_diamond',
    extraItemIds: ['table_tier_diamond'],
    titleEn: 'Consigliere Halo Regalia',
    titleId: 'Regalia Consigliere Halo',
    auraColor: '#60a5fa',
  },
  {
    tier: 'Master',
    minPoints: 3150,
    coins: 60000,
    cueId: 'cue_tier_master',
    avatarId: 'avatar_tier_master',
    frameId: 'frame_master_sovereign',
    backgroundId: 'bg_master',
    extraItemIds: ['venue_tier_master'],
    titleEn: 'Underboss Crimson Regalia',
    titleId: 'Regalia Crimson Underboss',
    auraColor: '#f87171',
  },
  {
    tier: 'Grandmaster',
    minPoints: 6200,
    coins: 150000,
    cueId: 'cue_tier_grandmaster',
    avatarId: 'avatar_tier_grandmaster',
    frameId: 'frame_grandmaster_imperial',
    backgroundId: 'bg_grandmaster',
    extraItemIds: ['table_tier_grandmaster', 'venue_tier_grandmaster', 'effect_tier_grandmaster'],
    titleEn: 'Imperial Don Limited Edition Vault',
    titleId: 'Paket Limited Edition Don Imperial',
    auraColor: '#fde047',
  },
] as const;

export function getRankTierReward(tier: RankTier): RankTierReward {
  return RANK_TIER_REWARDS.find((r) => r.tier === tier) ?? RANK_TIER_REWARDS[0];
}

export function getTierRewardItemIds(tier: RankTier): string[] {
  const reward = getRankTierReward(tier);
  return Array.from(
    new Set([reward.cueId, reward.avatarId, reward.frameId, ...reward.extraItemIds]),
  );
}

export function getGrandmasterCatchupPack(): {
  itemIds: string[];
  backgroundIds: ProfileBackgroundId[];
} {
  const itemSet = new Set<string>();
  const bgSet = new Set<ProfileBackgroundId>(['bg_starter']);
  for (const reward of RANK_TIER_REWARDS) {
    itemSet.add(reward.cueId);
    itemSet.add(reward.avatarId);
    itemSet.add(reward.frameId);
    for (const extra of reward.extraItemIds) {
      itemSet.add(extra);
    }
    bgSet.add(reward.backgroundId);
  }
  return {
    itemIds: Array.from(itemSet),
    backgroundIds: Array.from(bgSet),
  };
}

export function normalizeClaimedTierRewards(raw: unknown): RankTier[] {
  if (!Array.isArray(raw)) return [];
  const valid = new Set<RankTier>(TIER_ORDER);
  const out: RankTier[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && valid.has(item as RankTier) && !out.includes(item as RankTier)) {
      out.push(item as RankTier);
    }
  }
  return out;
}

export type TierRewardStatus = 'locked' | 'claimable' | 'claimed';

export function isTierRewardEligible(highestRankPoints: number, tier: RankTier): boolean {
  const reward = getRankTierReward(tier);
  return sanitizeRankPoints(highestRankPoints) >= reward.minPoints;
}

export function getTierRewardStatus(
  profile: Pick<UserProfile, 'rankPoints' | 'highestRankPoints' | 'claimedTierRewards'> | undefined,
  tier: RankTier,
): TierRewardStatus {
  const claimed = normalizeClaimedTierRewards(profile?.claimedTierRewards);
  if (claimed.includes(tier)) return 'claimed';
  const peak = Math.max(
    sanitizeRankPoints(profile?.rankPoints ?? 0),
    sanitizeRankPoints(profile?.highestRankPoints ?? 0),
  );
  return isTierRewardEligible(peak, tier) ? 'claimable' : 'locked';
}

export function getClaimableTierRewardsCount(
  profile: Pick<UserProfile, 'rankPoints' | 'highestRankPoints' | 'claimedTierRewards'> | undefined,
): number {
  if (!profile) return 0;
  return RANK_TIER_REWARDS.filter((r) => getTierRewardStatus(profile, r.tier) === 'claimable').length;
}

export function applyClaimTierReward(
  profile: UserProfile,
  tier: RankTier,
):
  | {
      ok: true;
      reward: RankTierReward;
      grantedItemIds: string[];
      catchupItemIds: string[];
      grantedBackgroundIds: ProfileBackgroundId[];
      profile: UserProfile;
    }
  | { ok: false; error: string } {
  const status = getTierRewardStatus(profile, tier);
  if (status === 'claimed') {
    return { ok: false, error: 'Tier reward already claimed' };
  }
  if (status === 'locked') {
    return { ok: false, error: 'Rank tier not reached yet' };
  }

  const reward = getRankTierReward(tier);
  const prevItems = new Set(profile.ownedItems || []);
  const prevBgs = new Set(['bg_starter', ...(profile.ownedBackgrounds || [])]);

  const directIds = getTierRewardItemIds(tier);
  const grantedItemIds: string[] = [];
  const catchupItemIds: string[] = [];
  const grantedBackgroundIds: ProfileBackgroundId[] = [];

  for (const id of directIds) {
    if (!prevItems.has(id)) {
      prevItems.add(id);
      grantedItemIds.push(id);
    }
  }
  if (!prevBgs.has(reward.backgroundId)) {
    prevBgs.add(reward.backgroundId);
    grantedBackgroundIds.push(reward.backgroundId);
  }

  // First time claiming Grandmaster grants any unowned Silver..Master items & backgrounds FREE
  if (tier === 'Grandmaster') {
    const fullPack = getGrandmasterCatchupPack();
    for (const id of fullPack.itemIds) {
      if (!prevItems.has(id)) {
        prevItems.add(id);
        catchupItemIds.push(id);
      }
    }
    for (const bg of fullPack.backgroundIds) {
      if (!prevBgs.has(bg)) {
        prevBgs.add(bg);
        grantedBackgroundIds.push(bg);
      }
    }
  }

  const claimed = Array.from(
    new Set([...normalizeClaimedTierRewards(profile.claimedTierRewards), tier]),
  );

  return {
    ok: true,
    reward,
    grantedItemIds,
    catchupItemIds,
    grantedBackgroundIds,
    profile: {
      ...profile,
      coins: Math.max(0, profile.coins + reward.coins),
      ownedItems: Array.from(prevItems),
      ownedBackgrounds: Array.from(prevBgs),
      claimedTierRewards: claimed,
      updatedAt: new Date().toISOString(),
    },
  };
}

/**
 * Ranked matchmaking searches within the player's own tier initially,
 * then widens cleanly to adjacent tiers as wait time increases.
 */
export function areRanksMatchmakingCompatible(
  pointsA: number,
  pointsB: number,
  waitSeconds: number,
): boolean {
  const tierA = getTierIndex(getRankFromPoints(pointsA).tier);
  const tierB = getTierIndex(getRankFromPoints(pointsB).tier);
  const tierDiff = Math.abs(tierA - tierB);
  if (waitSeconds < 2.5) {
    return tierDiff === 0;
  }
  return tierDiff <= 1;
}

export function getBotConfigForRank(playerRankPoints: number): RankedBotProfile {
  const rank = getRankFromPoints(playerRankPoints);
  switch (rank.tier) {
    case 'Silver':
      return {
        uid: `ranked_bot_silver_${rank.division.toLowerCase()}`,
        username: `Zenn Bot · ${rank.label}`,
        avatar: 'avatar_ace',
        frame: 'frame_silver_crest',
        level: 8 + rank.index * 2,
        rating: 1050 + rank.index * 40,
        rankPoints: rank.minPoints + 35,
        equippedCue: 'cue_wooden',
        equippedTable: 'table_tournament_blue',
        equippedEffect: 'effect_classic',
        aiDifficulty: rank.division === 'III' ? 'semipro' : 'club',
        tierLabel: 'Silver',
      };
    case 'Gold':
      return {
        uid: `ranked_bot_gold_${rank.division.toLowerCase()}`,
        username: `Zenn Bot · ${rank.label}`,
        avatar: 'avatar_royale',
        frame: 'frame_royal_gold',
        level: 14 + (rank.index - 3) * 2,
        rating: 1280 + (rank.index - 3) * 50,
        rankPoints: rank.minPoints + 55,
        equippedCue: 'cue_premium',
        equippedTable: 'table_tournament_blue',
        equippedEffect: 'effect_gold_spark',
        aiDifficulty: 'semipro',
        tierLabel: 'Gold',
      };
    case 'Platinum':
      return {
        uid: `ranked_bot_platinum_${rank.division.toLowerCase()}`,
        username: `Zenn Bot · ${rank.label}`,
        avatar: 'avatar_shark',
        frame: 'frame_platinum_prism',
        level: 22 + (rank.index - 7) * 2,
        rating: 1520 + (rank.index - 7) * 55,
        rankPoints: rank.minPoints + 75,
        equippedCue: 'cue_gold',
        equippedTable: 'table_sky_azure',
        equippedEffect: 'effect_sky_trail',
        aiDifficulty: 'pro',
        tierLabel: 'Platinum',
      };
    case 'Diamond':
      return {
        uid: `ranked_bot_diamond_${rank.division.toLowerCase()}`,
        username: `Zenn Bot · ${rank.label}`,
        avatar: 'avatar_master',
        frame: 'frame_diamond_halo',
        level: 32 + (rank.index - 12) * 2,
        rating: 1840 + (rank.index - 12) * 60,
        rankPoints: rank.minPoints + 95,
        equippedCue: 'cue_carbon',
        equippedTable: 'table_obsidian_gold',
        equippedEffect: 'effect_sky_trail',
        aiDifficulty: 'pro',
        tierLabel: 'Diamond',
      };
    case 'Master':
      return {
        uid: `ranked_bot_master_${rank.division.toLowerCase()}`,
        username: `Zenn Bot · ${rank.label}`,
        avatar: 'avatar_master',
        frame: 'frame_master_sovereign',
        level: 44 + (rank.index - 17) * 2,
        rating: 2180 + (rank.index - 17) * 55,
        rankPoints: rank.minPoints + 120,
        equippedCue: 'cue_legendary',
        equippedTable: 'table_imperial_violet',
        equippedEffect: 'effect_gold_spark',
        aiDifficulty: 'pro',
        tierLabel: 'Master',
      };
    case 'Grandmaster':
    default:
      return {
        uid: 'ranked_bot_grandmaster_max',
        username: 'Zenn Bot · Grandmaster MAX',
        avatar: 'avatar_tier_grandmaster',
        frame: 'frame_grandmaster_imperial',
        level: 75,
        rating: 2800,
        rankPoints: rank.minPoints,
        equippedCue: 'cue_legendary',
        equippedTable: 'table_imperial_violet',
        equippedEffect: 'effect_gold_spark',
        aiDifficulty: 'pro',
        tierLabel: 'Grandmaster',
      };
  }
}

export const RANKED_MAX_WIN_DELTA = 42;
export const RANKED_MAX_LOSS_DELTA = -35;

/**
 * Authoritative Ranked RP calculation for human vs human matches.
 * Faster early climb in Silver/Gold, tougher higher tiers, opponent strength
 * scaling, single-match cap [-35, +42], and 0 RP floor.
 */
export function computeHumanRankedDelta(
  playerRankPoints: number,
  opponentRankPoints: number,
  won: boolean,
): number {
  const playerRank = getRankFromPoints(playerRankPoints);
  const oppRank = getRankFromPoints(opponentRankPoints);
  const tierDiff = getTierIndex(oppRank.tier) - getTierIndex(playerRank.tier);
  const rpDiffStep = Math.round((oppRank.points - playerRank.points) / 400);

  if (won) {
    const baseWin =
      playerRank.tier === 'Silver'
        ? 34
        : playerRank.tier === 'Gold'
          ? 30
          : playerRank.tier === 'Platinum'
            ? 26
            : playerRank.tier === 'Diamond'
              ? 23
              : playerRank.tier === 'Master'
                ? 20
                : 18;
    const strengthBonus = Math.max(-6, Math.min(12, tierDiff * 4 + rpDiffStep * 2));
    return Math.min(RANKED_MAX_WIN_DELTA, Math.max(12, baseWin + strengthBonus));
  }

  const baseLoss =
    playerRank.tier === 'Silver'
      ? 10
      : playerRank.tier === 'Gold'
        ? 14
        : playerRank.tier === 'Platinum'
          ? 18
          : playerRank.tier === 'Diamond'
            ? 22
            : playerRank.tier === 'Master'
              ? 26
              : 28;
  const penaltyAdjust = Math.max(-7, Math.min(6, -(tierDiff * 2 + rpDiffStep)));
  const rawLoss = -Math.min(Math.abs(RANKED_MAX_LOSS_DELTA), Math.max(6, baseLoss + penaltyAdjust));
  const clampedDelta = Math.max(RANKED_MAX_LOSS_DELTA, rawLoss);
  const nextPoints = Math.max(0, playerRank.points + clampedDelta);
  return nextPoints - playerRank.points;
}

/**
 * Authoritative Ranked RP calculation for server-validated Ranked vs Bot matches.
 * Higher tiers receive modest bot win rewards so players cannot farm top ranks off bots.
 */
export function computeBotRankedDelta(playerRankPoints: number, won: boolean): number {
  const playerRank = getRankFromPoints(playerRankPoints);
  if (won) {
    switch (playerRank.tier) {
      case 'Silver':
        return 18;
      case 'Gold':
        return 14;
      case 'Platinum':
        return 10;
      case 'Diamond':
        return 7;
      case 'Master':
        return 4;
      case 'Grandmaster':
        return 2;
    }
  }

  const lossAmount =
    playerRank.tier === 'Silver'
      ? 10
      : playerRank.tier === 'Gold'
        ? 14
        : playerRank.tier === 'Platinum'
          ? 18
          : playerRank.tier === 'Diamond'
            ? 22
            : playerRank.tier === 'Master'
              ? 26
              : 29;
  const nextPoints = Math.max(0, playerRank.points - lossAmount);
  return nextPoints - playerRank.points;
}

/**
 * Diminishes RP gains if playing the same human opponent repeatedly within a short window.
 * Losses are never reduced so conceding or throwing does not evade penalty.
 */
export function computeAntiFarmDampenedDelta(
  rawDelta: number,
  recentMatchesVsSameOpponent: number,
): number {
  if (rawDelta <= 0 || recentMatchesVsSameOpponent < 2) {
    return rawDelta;
  }
  if (recentMatchesVsSameOpponent >= 5) {
    return 0;
  }
  if (recentMatchesVsSameOpponent >= 4) {
    return Math.max(1, Math.round(rawDelta * 0.25));
  }
  if (recentMatchesVsSameOpponent >= 3) {
    return Math.max(2, Math.round(rawDelta * 0.45));
  }
  return Math.max(4, Math.round(rawDelta * 0.65));
}

export function formatRankedRpReason(params: {
  won: boolean;
  rpDelta: number;
  playerRankBefore: number;
  opponentRankPoints?: number;
  isBotOpponent?: boolean;
  serverVerified?: boolean;
  antiFarmDampened?: boolean;
  language?: 'en' | 'id';
}): string {
  const isId = params.language === 'id';
  if (params.serverVerified === false) {
    return isId
      ? 'Pertandingan belum terverifikasi server ranked-referee (0 RP).'
      : 'Match not server-verified by ranked-referee (0 RP).';
  }
  if (params.antiFarmDampened && params.won) {
    return isId
      ? 'Proteksi anti-farming aktif untuk lawan berulang dalam waktu singkat.'
      : 'Anti-farming protection applied for repeated matches vs same opponent.';
  }
  const myRank = getRankFromPoints(params.playerRankBefore);
  if (params.isBotOpponent) {
    return params.won
      ? isId
        ? `Menang vs Ranked Bot terverifikasi (${myRank.tier}).`
        : `Server-verified win vs Ranked Bot (${myRank.tier} pacing).`
      : isId
        ? `Kalah vs Ranked Bot di tier ${myRank.tier}.`
        : `Loss vs Ranked Bot in ${myRank.tier} tier.`;
  }
  if (typeof params.opponentRankPoints === 'number') {
    const oppRank = getRankFromPoints(params.opponentRankPoints);
    const diff = oppRank.points - myRank.points;
    if (diff >= 150) {
      return params.won
        ? isId
          ? `Menang lawan peringkat lebih tinggi (${oppRank.label}) · Bonus RP.`
          : `Victory over higher-rated opponent (${oppRank.label}) · Bonus RP.`
        : isId
          ? `Kalah lawan peringkat lebih tinggi (${oppRank.label}) · Penalti diringankan.`
          : `Loss vs higher-rated opponent (${oppRank.label}) · Reduced loss.`;
    }
    if (diff <= -150) {
      return params.won
        ? isId
          ? `Menang sesuai unggulan di ${myRank.tier} (${params.rpDelta >= 0 ? `+${params.rpDelta}` : params.rpDelta} RP).`
          : `Favored victory in ${myRank.tier} tier (${params.rpDelta >= 0 ? `+${params.rpDelta}` : params.rpDelta} RP).`
        : isId
          ? `Kalah dari peringkat lebih rendah (${oppRank.label}).`
          : `Upset loss vs lower-rated opponent (${oppRank.label}).`;
    }
  }
  return params.won
    ? isId
      ? `Kemenangan seimbang terverifikasi di tier ${myRank.tier}.`
      : `Balanced server-verified victory in ${myRank.tier} tier.`
    : isId
      ? `Kekalahan seimbang di tier ${myRank.tier}.`
      : `Even-tier match loss in ${myRank.tier} tier.`;
}

export function createEmptyBreakdown(): PlayerStatsBreakdown {
  return { matches: 0, wins: 0, losses: 0 };
}

export function createEmptyPlayerStats(): PlayerStatsSummary {
  return {
    eightBall: createEmptyBreakdown(),
    nineBall: createEmptyBreakdown(),
    ranked: createEmptyBreakdown(),
    vsPlayers: createEmptyBreakdown(),
    vsBots: createEmptyBreakdown(),
  };
}

export function normalizePlayerStats(raw?: Partial<PlayerStatsSummary> | null): PlayerStatsSummary {
  const cleanBucket = (b?: Partial<PlayerStatsBreakdown>): PlayerStatsBreakdown => {
    const wins = typeof b?.wins === 'number' && Number.isFinite(b.wins) ? Math.max(0, Math.floor(b.wins)) : 0;
    const losses =
      typeof b?.losses === 'number' && Number.isFinite(b.losses) ? Math.max(0, Math.floor(b.losses)) : 0;
    const matches =
      typeof b?.matches === 'number' && Number.isFinite(b.matches)
        ? Math.max(wins + losses, Math.floor(b.matches))
        : wins + losses;
    return { matches, wins, losses };
  };
  return {
    eightBall: cleanBucket(raw?.eightBall),
    nineBall: cleanBucket(raw?.nineBall),
    ranked: cleanBucket(raw?.ranked),
    vsPlayers: cleanBucket(raw?.vsPlayers),
    vsBots: cleanBucket(raw?.vsBots),
  };
}

export function applyCompletedMatchToStats(
  current: PlayerStatsSummary | undefined,
  opts: {
    variant: GameVariant;
    isRanked: boolean;
    isBotOpponent: boolean;
    won: boolean;
  },
): PlayerStatsSummary {
  const next = normalizePlayerStats(current);
  const bump = (bucket: PlayerStatsBreakdown) => {
    bucket.matches += 1;
    if (opts.won) bucket.wins += 1;
    else bucket.losses += 1;
  };

  if (opts.variant === '9ball') bump(next.nineBall);
  else bump(next.eightBall);

  if (opts.isRanked) bump(next.ranked);

  if (opts.isBotOpponent) bump(next.vsBots);
  else bump(next.vsPlayers);

  return next;
}
