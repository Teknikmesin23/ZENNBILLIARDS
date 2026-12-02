import { getRankFromPoints, getTierIndex } from './rank.ts';
import type { ProfileBackgroundId, RankTier } from './types.ts';

export const STARTER_BACKGROUND_ID: ProfileBackgroundId = 'bg_starter';

export interface ProfileBackgroundDef {
  id: ProfileBackgroundId;
  tierLabel: 'Starter' | RankTier | 'Level 25' | 'Level 50' | 'Level 75' | 'Level 100';
  unlockTier: RankTier | null;
  requiredLevel?: number;
  minRankPoints: number;
  nameEn: string;
  nameId: string;
  subtitleEn: string;
  subtitleId: string;
  effectLabelEn: string;
  effectLabelId: string;
  accentHex: string;
  cssClass: string;
}

export const PROFILE_BACKGROUNDS: readonly ProfileBackgroundDef[] = [
  {
    id: 'bg_starter',
    tierLabel: 'Starter',
    unlockTier: null,
    minRankPoints: 0,
    nameEn: 'Starter Velvet',
    nameId: 'Beludru Pemula',
    subtitleEn: 'Clean obsidian pinstripe cloth granted automatically to every account.',
    subtitleId: 'Latar beludru obsidian bergaris halus yang otomatis dimiliki setiap akun baru.',
    effectLabelEn: 'Tailored Classic',
    effectLabelId: 'Elegan Dasar',
    accentHex: '#d4af37',
    cssClass: 'zenn-bg-starter',
  },
  {
    id: 'bg_silver',
    tierLabel: 'Silver',
    unlockTier: 'Silver',
    minRankPoints: 0,
    nameEn: 'Sterling Shimmer',
    nameId: 'Kilau Perak',
    subtitleEn: 'Brushed sterling silver surface with a gentle passing metallic sheen.',
    subtitleId: 'Permukaan perak halus dengan sapuan kilau metalik lembut.',
    effectLabelEn: 'Subtle Shimmer',
    effectLabelId: 'Kilau Halus',
    accentHex: '#cbd5e1',
    cssClass: 'zenn-bg-silver',
  },
  {
    id: 'bg_gold',
    tierLabel: 'Gold',
    unlockTier: 'Gold',
    minRankPoints: 300,
    nameEn: 'Sovereign Amber',
    nameId: 'Cahaya Emas',
    subtitleEn: 'Warm 24k amber lounge radiance unlocked upon reaching Gold tier.',
    subtitleId: 'Pendar cahaya emas hangat yang terbuka saat promosi ke tier Gold.',
    effectLabelEn: 'Warm Glow',
    effectLabelId: 'Cahaya Hangat',
    accentHex: '#fbbf24',
    cssClass: 'zenn-bg-gold',
  },
  {
    id: 'bg_platinum',
    tierLabel: 'Platinum',
    unlockTier: 'Platinum',
    minRankPoints: 900,
    nameEn: 'Prismatic Foil',
    nameId: 'Foil Prismatik',
    subtitleEn: 'High-roller arctic steel refraction with gliding prismatic light.',
    subtitleId: 'Refraksi baja platinum dengan sapuan cahaya prismatik yang bersih.',
    effectLabelEn: 'Prismatic Sheen',
    effectLabelId: 'Efek Prismatik',
    accentHex: '#38bdf8',
    cssClass: 'zenn-bg-platinum',
  },
  {
    id: 'bg_diamond',
    tierLabel: 'Diamond',
    unlockTier: 'Diamond',
    minRankPoints: 1900,
    nameEn: 'Celestial Crystal',
    nameId: 'Kristal Bercahaya',
    subtitleEn: 'Faceted deep sapphire lattice illuminated by crisp diamond glints.',
    subtitleId: 'Pola faset safir dengan kilauan titik kristal bercahaya.',
    effectLabelEn: 'Luminous Crystal',
    effectLabelId: 'Kristal Bercahaya',
    accentHex: '#60a5fa',
    cssClass: 'zenn-bg-diamond',
  },
  {
    id: 'bg_master',
    tierLabel: 'Master',
    unlockTier: 'Master',
    minRankPoints: 3150,
    nameEn: 'Underboss Aura',
    nameId: 'Aura Penguasa',
    subtitleEn: 'Crimson-obsidian syndicate tapestry wrapped in a moving golden aura.',
    subtitleId: 'Latar merah marun sindikat dengan aura bergerak yang tegas dan berkelas.',
    effectLabelEn: 'Moving Aura',
    effectLabelId: 'Aura Bergerak',
    accentHex: '#f87171',
    cssClass: 'zenn-bg-master',
  },
  {
    id: 'bg_grandmaster',
    tierLabel: 'Grandmaster',
    unlockTier: 'Grandmaster',
    minRankPoints: 6200,
    nameEn: 'Imperial Crown',
    nameId: 'Mahkota Agung',
    subtitleEn: 'Supreme gilded filigree and imperial animated aura exclusive to Grandmaster MAX.',
    subtitleId: 'Latar paling mewah dengan aura imperial berlapis emas eksklusif Grandmaster MAX.',
    effectLabelEn: 'Supreme Imperial',
    effectLabelId: 'Efek Paling Mewah',
    accentHex: '#fde047',
    cssClass: 'zenn-bg-grandmaster',
  },
  {
    id: 'bg_level_25',
    tierLabel: 'Level 25',
    unlockTier: null,
    requiredLevel: 25,
    minRankPoints: 0,
    nameEn: 'Emerald Ascension',
    nameId: 'Emerald Ascension',
    subtitleEn: 'Exclusive Level 25 milestone emerald foil backdrop. Cannot be purchased in Shop.',
    subtitleId: 'Latar foil zamrud eksklusif Milestone Level 25. Tidak dijual di Shop.',
    effectLabelEn: 'Elite Limited',
    effectLabelId: 'Elite Limited',
    accentHex: '#10b981',
    cssClass: 'zenn-bg-level-25',
  },
  {
    id: 'bg_level_50',
    tierLabel: 'Level 50',
    unlockTier: null,
    requiredLevel: 50,
    minRankPoints: 0,
    nameEn: 'Gilded Dynasty',
    nameId: 'Gilded Dynasty',
    subtitleEn: 'Exclusive Level 50 milestone gilded royal crimson & gold backdrop. Cannot be purchased in Shop.',
    subtitleId: 'Latar dinasti emas eksklusif Milestone Level 50. Tidak dijual di Shop.',
    effectLabelEn: 'Mythic Limited',
    effectLabelId: 'Mythic Limited',
    accentHex: '#f59e0b',
    cssClass: 'zenn-bg-level-50',
  },
  {
    id: 'bg_level_75',
    tierLabel: 'Level 75',
    unlockTier: null,
    requiredLevel: 75,
    minRankPoints: 0,
    nameEn: 'Celestial Throne',
    nameId: 'Celestial Throne',
    subtitleEn: 'Exclusive Level 75 milestone celestial indigo & starlight prism backdrop. Cannot be purchased in Shop.',
    subtitleId: 'Latar tahta selestial eksklusif Milestone Level 75. Tidak dijual di Shop.',
    effectLabelEn: 'Legendary Limited',
    effectLabelId: 'Legendary Limited',
    accentHex: '#38bdf8',
    cssClass: 'zenn-bg-level-75',
  },
  {
    id: 'bg_level_100',
    tierLabel: 'Level 100',
    unlockTier: null,
    requiredLevel: 100,
    minRankPoints: 0,
    nameEn: 'Imperial Zenith',
    nameId: 'Imperial Zenith',
    subtitleEn: 'Max Account Level 100 prestige aura with subtle golden zenith glow. Cannot be purchased in Shop.',
    subtitleId: 'Aura prestise Level Maksimal 100 dengan kilau emas Imperial Zenith. Tidak dijual di Shop.',
    effectLabelEn: 'Ultra Limited',
    effectLabelId: 'Ultra Limited',
    accentHex: '#fde047',
    cssClass: 'zenn-bg-level-100',
  },
] as const;

const VALID_BACKGROUND_IDS = new Set<ProfileBackgroundId>(
  PROFILE_BACKGROUNDS.map((b) => b.id),
);

export function isValidProfileBackgroundId(id: unknown): id is ProfileBackgroundId {
  return typeof id === 'string' && VALID_BACKGROUND_IDS.has(id as ProfileBackgroundId);
}

export function getProfileBackground(id?: string | null): ProfileBackgroundDef {
  if (isValidProfileBackgroundId(id)) {
    const found = PROFILE_BACKGROUNDS.find((b) => b.id === id);
    if (found) return found;
  }
  return PROFILE_BACKGROUNDS[0];
}

export function getBackgroundForTier(tier: RankTier): ProfileBackgroundDef {
  return (
    PROFILE_BACKGROUNDS.find((b) => b.unlockTier === tier) ?? PROFILE_BACKGROUNDS[0]
  );
}

export function normalizeOwnedBackgrounds(raw: unknown): ProfileBackgroundId[] {
  const result: ProfileBackgroundId[] = [STARTER_BACKGROUND_ID];
  if (!Array.isArray(raw)) return result;

  for (const entry of raw) {
    if (isValidProfileBackgroundId(entry) && !result.includes(entry)) {
      result.push(entry);
    }
  }
  return result;
}

export function resolveEquippedBackground(
  activeId: unknown,
  ownedRaw: unknown,
): ProfileBackgroundId {
  const owned = normalizeOwnedBackgrounds(ownedRaw);
  if (isValidProfileBackgroundId(activeId) && owned.includes(activeId)) {
    return activeId;
  }
  return STARTER_BACKGROUND_ID;
}

export function canEquipProfileBackground(
  ownedRaw: unknown,
  targetId: unknown,
): targetId is ProfileBackgroundId {
  if (!isValidProfileBackgroundId(targetId)) return false;
  const owned = normalizeOwnedBackgrounds(ownedRaw);
  return owned.includes(targetId);
}

export interface RankPromotionTransition {
  previousTier: RankTier;
  nextTier: RankTier;
  previousRankLabel: string;
  nextRankLabel: string;
  nextRankPoints: number;
  unlockedBackground: ProfileBackgroundDef;
}

/**
 * Detects an authentic upward tier promotion (e.g. Silver -> Gold, Gold -> Platinum).
 * Returns null on initial hydration (`prevRankPoints == null`), same tier, or demotion.
 */
export function detectRankPromotionTransition(
  prevRankPoints: number | null | undefined,
  nextRankPoints: number | null | undefined,
): RankPromotionTransition | null {
  if (
    typeof prevRankPoints !== 'number' ||
    !Number.isFinite(prevRankPoints) ||
    typeof nextRankPoints !== 'number' ||
    !Number.isFinite(nextRankPoints)
  ) {
    return null;
  }

  const prevRank = getRankFromPoints(prevRankPoints);
  const nextRank = getRankFromPoints(nextRankPoints);
  if (getTierIndex(nextRank.tier) <= getTierIndex(prevRank.tier)) {
    return null;
  }

  return {
    previousTier: prevRank.tier,
    nextTier: nextRank.tier,
    previousRankLabel: prevRank.label,
    nextRankLabel: nextRank.label,
    nextRankPoints: nextRank.points,
    unlockedBackground: getBackgroundForTier(nextRank.tier),
  };
}
