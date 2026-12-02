import { SHOP_CATALOG } from './constants.ts';
import type { ProfileBackgroundId, UserProfile } from './types.ts';

export const MAX_ACCOUNT_LEVEL = 100;

export type LevelMilestoneRarity =
  | 'Elite Limited'
  | 'Mythic Limited'
  | 'Legendary Limited'
  | 'Ultra Limited';

export type LevelMilestoneAvatarId =
  | 'avatar_level_25'
  | 'avatar_level_50'
  | 'avatar_level_75'
  | 'avatar_level_100';

export type LevelMilestoneBackgroundId =
  | 'bg_level_25'
  | 'bg_level_50'
  | 'bg_level_75'
  | 'bg_level_100';

export interface LevelMilestoneRewardDef {
  level: 25 | 50 | 75 | 100;
  cumulativeXpRequired: number;
  titleEn: string;
  titleId: string;
  rarity: LevelMilestoneRarity;
  subtitleEn: string;
  subtitleId: string;
  avatarId: LevelMilestoneAvatarId;
  avatarName: string;
  backgroundId: LevelMilestoneBackgroundId;
  backgroundNameEn: string;
  backgroundNameId: string;
  accentHex: string;
  badgeText: string;
}

export const LEVEL_MILESTONES: readonly LevelMilestoneRewardDef[] = [
  {
    level: 25,
    cumulativeXpRequired: 31200,
    titleEn: 'Emerald Elite',
    titleId: 'Emerald Elite',
    rarity: 'Elite Limited',
    subtitleEn: 'Awarded automatically upon reaching Account Level 25 in Online Ranked.',
    subtitleId: 'Diberikan otomatis saat mencapai Account Level 25 melalui Online Ranked.',
    avatarId: 'avatar_level_25',
    avatarName: 'Emerald Vanguard',
    backgroundId: 'bg_level_25',
    backgroundNameEn: 'Emerald Ascension',
    backgroundNameId: 'Emerald Ascension',
    accentHex: '#10b981',
    badgeText: 'LV.25 MILESTONE',
  },
  {
    level: 50,
    cumulativeXpRequired: 124950,
    titleEn: 'Royal Sovereign',
    titleId: 'Royal Sovereign',
    rarity: 'Mythic Limited',
    subtitleEn: 'Awarded automatically upon reaching Account Level 50 in Online Ranked.',
    subtitleId: 'Diberikan otomatis saat mencapai Account Level 50 melalui Online Ranked.',
    avatarId: 'avatar_level_50',
    avatarName: 'Royal Sovereign',
    backgroundId: 'bg_level_50',
    backgroundNameEn: 'Gilded Dynasty',
    backgroundNameId: 'Gilded Dynasty',
    accentHex: '#f59e0b',
    badgeText: 'LV.50 MILESTONE',
  },
  {
    level: 75,
    cumulativeXpRequired: 281200,
    titleEn: 'Celestial Monarch',
    titleId: 'Celestial Monarch',
    rarity: 'Legendary Limited',
    subtitleEn: 'Awarded automatically upon reaching Account Level 75 in Online Ranked.',
    subtitleId: 'Diberikan otomatis saat mencapai Account Level 75 melalui Online Ranked.',
    avatarId: 'avatar_level_75',
    avatarName: 'Celestial Monarch',
    backgroundId: 'bg_level_75',
    backgroundNameEn: 'Celestial Throne',
    backgroundNameId: 'Celestial Throne',
    accentHex: '#38bdf8',
    badgeText: 'LV.75 MILESTONE',
  },
  {
    level: 100,
    cumulativeXpRequired: 499950,
    titleEn: 'Eternal Zenith',
    titleId: 'Eternal Zenith',
    rarity: 'Ultra Limited',
    subtitleEn: 'Max Account Level 100 Prestige — Grandmaster Exclusive Permanent Legacy.',
    subtitleId: 'Prestise Maksimal Level 100 — Warisan Permanen Eksklusif Grandmaster.',
    avatarId: 'avatar_level_100',
    avatarName: 'Zenn Eternal Don',
    backgroundId: 'bg_level_100',
    backgroundNameEn: 'Imperial Zenith',
    backgroundNameId: 'Imperial Zenith',
    accentHex: '#fde047',
    badgeText: 'LV.100 MAX LEVEL',
  },
] as const;

export const LEVEL_MILESTONE_AVATAR_IDS: readonly LevelMilestoneAvatarId[] = LEVEL_MILESTONES.map(
  (m) => m.avatarId,
);

export const LEVEL_MILESTONE_BACKGROUND_IDS: readonly LevelMilestoneBackgroundId[] = LEVEL_MILESTONES.map(
  (m) => m.backgroundId,
);

export const LEVEL_MILESTONE_LEVELS: readonly (25 | 50 | 75 | 100)[] = [25, 50, 75, 100];

/**
 * XP required to advance from `level` -> `level + 1`.
 * Level 1->2 = 150, Level 2->3 = 250, ..., Level 99->100 = 9,950.
 * Level 100 is the permanent hard cap (returns 0).
 */
export function getXpNeededForNextLevel(level: number): number {
  const safeLevel = Math.max(1, Math.floor(Number.isFinite(level) ? level : 1));
  if (safeLevel >= MAX_ACCOUNT_LEVEL) return 0;
  return 150 + (safeLevel - 1) * 100;
}

/**
 * Total cumulative Lifetime XP required to reach `level`.
 * L1 = 0, L2 = 150, L25 = 31,200, L50 = 124,950, L75 = 281,200, L100 = 499,950.
 */
export function getCumulativeXpForLevel(level: number): number {
  const safeLevel = Math.max(1, Math.min(MAX_ACCOUNT_LEVEL, Math.floor(Number.isFinite(level) ? level : 1)));
  return 50 * (safeLevel - 1) * (safeLevel + 1);
}

/**
 * Derives account level (1..100) purely from cumulative Lifetime XP.
 * Never exceeds Level 100 regardless of how much Lifetime XP accumulates.
 */
export function getLevelFromLifetimeXp(lifetimeXp: number): number {
  const safeXp = Math.max(0, Math.floor(Number.isFinite(lifetimeXp) ? lifetimeXp : 0));
  let level = Math.max(
    1,
    Math.min(MAX_ACCOUNT_LEVEL, Math.floor(Math.sqrt(1 + safeXp / 50))),
  );
  while (level < MAX_ACCOUNT_LEVEL && safeXp >= getCumulativeXpForLevel(level + 1)) {
    level += 1;
  }
  while (level > 1 && safeXp < getCumulativeXpForLevel(level)) {
    level -= 1;
  }
  return level;
}

export interface LevelProgressSummary {
  level: number;
  lifetimeXp: number;
  isMaxLevel: boolean;
  levelStartXp: number;
  nextLevelXp: number | null;
  xpIntoLevel: number;
  xpRequiredForNext: number;
  xpRemainingToNext: number;
  progressPct: number;
}

export function getLevelProgressFromLifetimeXp(lifetimeXp: number): LevelProgressSummary {
  const safeXp = Math.max(0, Math.floor(Number.isFinite(lifetimeXp) ? lifetimeXp : 0));
  const level = getLevelFromLifetimeXp(safeXp);
  const isMaxLevel = level >= MAX_ACCOUNT_LEVEL;
  const levelStartXp = getCumulativeXpForLevel(level);
  const nextLevelXp = isMaxLevel ? null : getCumulativeXpForLevel(level + 1);
  const xpIntoLevel = Math.max(0, safeXp - levelStartXp);
  const xpRequiredForNext = isMaxLevel ? 0 : getXpNeededForNextLevel(level);
  const xpRemainingToNext = isMaxLevel || nextLevelXp === null ? 0 : Math.max(0, nextLevelXp - safeXp);
  const progressPct = isMaxLevel
    ? 100
    : xpRequiredForNext > 0
      ? Math.min(100, Math.max(0, (xpIntoLevel / xpRequiredForNext) * 100))
      : 100;

  return {
    level,
    lifetimeXp: safeXp,
    isMaxLevel,
    levelStartXp,
    nextLevelXp,
    xpIntoLevel,
    xpRequiredForNext,
    xpRemainingToNext,
    progressPct,
  };
}

/**
 * Ranked-Only XP calculation:
 * - Only completed, server-verified `online_ranked` matches grant XP.
 * - Quick Match, Friend Match, Private Room, Practice, Offline AI, and unverified fallbacks grant 0 XP.
 */
export function calculateRankedMatchXp(params: {
  won: boolean;
  shots: number;
  gameMode: string;
  serverVerified: boolean;
  aborted?: boolean;
}): number {
  if (params.gameMode !== 'online_ranked') return 0;
  if (params.serverVerified !== true) return 0;
  if (params.aborted) return 0;
  const safeShots = Math.max(0, Math.floor(params.shots || 0));
  if (safeShots <= 0) return 0;

  return params.won
    ? 120 + Math.min(180, safeShots * 12)
    : 45 + Math.min(75, safeShots * 6);
}

/**
 * Applies Ranked XP to cumulative Lifetime XP.
 * Lifetime XP never decreases or resets on level-up, and level never exceeds 100.
 */
export function applyRankedXpProgress(
  currentLifetimeXp: number,
  earnedXp: number,
): {
  previousLevel: number;
  nextLevel: number;
  previousLifetimeXp: number;
  nextLifetimeXp: number;
  newlyReachedMilestones: LevelMilestoneRewardDef[];
} {
  const prevXp = Math.max(0, Math.floor(Number.isFinite(currentLifetimeXp) ? currentLifetimeXp : 0));
  const addXp = Math.max(0, Math.floor(Number.isFinite(earnedXp) ? earnedXp : 0));
  const nextXp = prevXp + addXp;
  const prevLevel = getLevelFromLifetimeXp(prevXp);
  const nextLevel = getLevelFromLifetimeXp(nextXp);
  const newlyReachedMilestones = LEVEL_MILESTONES.filter(
    (m) => prevLevel < m.level && nextLevel >= m.level,
  );
  return {
    previousLevel: prevLevel,
    nextLevel,
    previousLifetimeXp: prevXp,
    nextLifetimeXp: nextXp,
    newlyReachedMilestones,
  };
}

export function isLevelMilestoneAvatarId(id: unknown): id is LevelMilestoneAvatarId {
  return (
    typeof id === 'string' &&
    (LEVEL_MILESTONE_AVATAR_IDS as readonly string[]).includes(id)
  );
}

export function isLevelMilestoneBackgroundId(id: unknown): id is LevelMilestoneBackgroundId {
  return (
    typeof id === 'string' &&
    (LEVEL_MILESTONE_BACKGROUND_IDS as readonly string[]).includes(id)
  );
}

export function getLevelMilestoneByLevel(level: number): LevelMilestoneRewardDef | null {
  return LEVEL_MILESTONES.find((m) => m.level === level) ?? null;
}

export function getLevelMilestoneByAvatarId(avatarId: string): LevelMilestoneRewardDef | null {
  return LEVEL_MILESTONES.find((m) => m.avatarId === avatarId) ?? null;
}

export function getLevelMilestoneByBackgroundId(
  backgroundId: ProfileBackgroundId | string,
): LevelMilestoneRewardDef | null {
  return LEVEL_MILESTONES.find((m) => m.backgroundId === backgroundId) ?? null;
}

export function normalizeClaimedLevelMilestones(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const valid = new Set<number>();
  for (const val of raw) {
    const num = Number(val);
    if (num === 25 || num === 50 || num === 75 || num === 100) {
      valid.add(num);
    }
  }
  return Array.from(valid).sort((a, b) => a - b);
}

export function getNewlyUnlockedLevelMilestones(
  level: number,
  claimedMilestonesRaw: unknown,
): LevelMilestoneRewardDef[] {
  const safeLevel = Math.min(MAX_ACCOUNT_LEVEL, Math.max(1, Math.floor(level || 1)));
  const claimed = new Set(normalizeClaimedLevelMilestones(claimedMilestonesRaw));
  return LEVEL_MILESTONES.filter((m) => safeLevel >= m.level && !claimed.has(m.level));
}

export function getLegacyCatchupMilestones(params: {
  level: number;
  ownedItems?: string[] | null;
  ownedBackgrounds?: string[] | null;
  claimedLevelMilestones?: number[] | null;
}): LevelMilestoneRewardDef[] {
  const safeLevel = Math.min(MAX_ACCOUNT_LEVEL, Math.max(1, Math.floor(params.level || 1)));
  const ownedItems = new Set(params.ownedItems || []);
  const ownedBgs = new Set(params.ownedBackgrounds || []);
  const claimed = new Set(normalizeClaimedLevelMilestones(params.claimedLevelMilestones));

  return LEVEL_MILESTONES.filter(
    (m) =>
      safeLevel >= m.level &&
      (!claimed.has(m.level) || !ownedItems.has(m.avatarId) || !ownedBgs.has(m.backgroundId)),
  );
}

/**
 * Resolves cumulative Lifetime XP from either explicit `lifetimeXp`, or legacy `(level, xp)`
 * cleanly capped to Level 100 without shrinking XP when an older profile already had `lifetime_xp`.
 */
export function resolveLifetimeXpFromProfile(params: {
  lifetimeXp?: number | null;
  level?: number | null;
  xp?: number | null;
}): number {
  const explicit =
    typeof params.lifetimeXp === 'number' && Number.isFinite(params.lifetimeXp)
      ? Math.max(0, Math.floor(params.lifetimeXp))
      : null;
  const legacyLevel =
    typeof params.level === 'number' && Number.isFinite(params.level)
      ? Math.max(1, Math.min(MAX_ACCOUNT_LEVEL, Math.floor(params.level)))
      : 1;
  const legacyXp =
    typeof params.xp === 'number' && Number.isFinite(params.xp)
      ? Math.max(0, Math.floor(params.xp))
      : 0;

  if (explicit !== null) {
    return Math.max(explicit, getCumulativeXpForLevel(legacyLevel));
  }
  return getCumulativeXpForLevel(legacyLevel) + legacyXp;
}

export function applyLevelMilestonesToProfile(
  profile: UserProfile,
  targetLevel?: number,
): {
  profile: UserProfile;
  unlockedMilestones: LevelMilestoneRewardDef[];
} {
  const effectiveLevel = Math.min(
    MAX_ACCOUNT_LEVEL,
    Math.max(1, Math.floor(targetLevel ?? profile.level ?? 1)),
  );
  const unlockedMilestones = getLegacyCatchupMilestones({
    level: effectiveLevel,
    ownedItems: profile.ownedItems,
    ownedBackgrounds: profile.ownedBackgrounds,
    claimedLevelMilestones: profile.claimedLevelMilestones,
  });

  if (unlockedMilestones.length === 0) {
    return { profile, unlockedMilestones: [] };
  }

  const nextOwnedItems = new Set(profile.ownedItems || []);
  const nextOwnedBackgrounds = new Set(profile.ownedBackgrounds || ['bg_starter']);
  const nextClaimed = new Set(normalizeClaimedLevelMilestones(profile.claimedLevelMilestones));

  for (const milestone of unlockedMilestones) {
    nextOwnedItems.add(milestone.avatarId);
    nextOwnedBackgrounds.add(milestone.backgroundId);
    nextClaimed.add(milestone.level);
  }

  // Never overwrite the player's currently equipped avatar or background!
  return {
    unlockedMilestones,
    profile: {
      ...profile,
      ownedItems: Array.from(nextOwnedItems),
      ownedBackgrounds: Array.from(nextOwnedBackgrounds),
      claimedLevelMilestones: Array.from(nextClaimed).sort((a, b) => a - b),
    },
  };
}

export function assertMilestonesExcludedFromShop(): boolean {
  const shopIds = new Set(SHOP_CATALOG.map((item) => item.id));
  for (const milestone of LEVEL_MILESTONES) {
    if (shopIds.has(milestone.avatarId) || shopIds.has(milestone.backgroundId)) {
      return false;
    }
  }
  return true;
}
