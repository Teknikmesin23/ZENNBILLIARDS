import { DEFAULT_FREE_OWNED_ITEMS } from '../game/constants.ts';
import { isValidCustomAvatarUrl } from '../game/avatarCrop.ts';
import {
  normalizeOwnedBackgrounds,
  resolveEquippedBackground,
} from '../game/backgrounds.ts';
import { normalizeKeyBindings } from '../game/controls.ts';
import { calculateDailyRewardCoins } from '../game/dailyReward.ts';
import {
  applyLevelMilestonesToProfile,
  getLevelFromLifetimeXp,
  MAX_ACCOUNT_LEVEL,
  normalizeClaimedLevelMilestones,
  resolveLifetimeXpFromProfile,
} from '../game/level.ts';
import { sanitizePlayerLocation } from '../game/location.ts';
import {
  formatPlayerId,
  generateRandomPlayerId,
  isFormattedNineDigitPlayerId,
} from '../game/playerId.ts';
import {
  getGrandmasterCatchupPack,
  getTierRewardItemIds,
  normalizeClaimedTierRewards,
  normalizePlayerStats,
} from '../game/rank.ts';
import type {
  AuthProviderType,
  PlayerLocation,
  PlayerStatsSummary,
  ProfileBackgroundId,
  RankTier,
  UserProfile,
  UserSettings,
} from '../game/types.ts';

export type SupabaseProfileRow = Record<string, unknown>;
export type SupabaseSettingsRow = Record<string, unknown>;

export interface SupabaseLocalProfileExtras {
  avatar?: string;
  customAvatarUrl?: string;
  frame?: string;
  equippedBackground?: string;
  ownedBackgrounds?: string[];
  equippedCue?: string;
  equippedTable?: string;
  equippedVenue?: string;
  equippedEffect?: string;
  ownedItems?: string[];
  coinDelta?: number;
  level?: number;
  xp?: number;
  lifetimeXp?: number;
  claimedLevelMilestones?: number[];
  rating?: number;
  wins?: number;
  losses?: number;
  matches?: number;
  stats?: Partial<PlayerStatsSummary>;
  dailyStreak?: number;
  lastDailyClaim?: string;
  location?: PlayerLocation;
  highestRankPoints?: number;
  claimedTierRewards?: RankTier[];
}

const EXTRAS_KEY_PREFIX = 'zenn_billiard_supa_extras_v1_';

export function loadLocalSupabaseExtras(uid: string): SupabaseLocalProfileExtras {
  if (!uid || typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(`${EXTRAS_KEY_PREFIX}${uid}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as SupabaseLocalProfileExtras;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveLocalSupabaseExtras(
  uid: string,
  patch: Partial<SupabaseLocalProfileExtras>,
): SupabaseLocalProfileExtras {
  const prev = loadLocalSupabaseExtras(uid);
  const next: SupabaseLocalProfileExtras = {
    ...prev,
    ...patch,
  };
  if (typeof window !== 'undefined' && uid) {
    try {
      window.localStorage.setItem(`${EXTRAS_KEY_PREFIX}${uid}`, JSON.stringify(next));
    } catch {
      // Ignore storage quota issues
    }
  }
  return next;
}

export interface SupabaseErrorDetails {
  code: string;
  message: string;
}

export function extractSupabaseErrorInfo(err: unknown): SupabaseErrorDetails {
  if (!err || typeof err !== 'object') {
    return {
      code: '',
      message: typeof err === 'string' ? err : '',
    };
  }
  const rec = err as { code?: unknown; status?: unknown; message?: unknown; error_description?: unknown };
  const code =
    typeof rec.code === 'string'
      ? rec.code
      : typeof rec.status === 'number'
        ? String(rec.status)
        : '';
  const message =
    typeof rec.message === 'string'
      ? rec.message
      : typeof rec.error_description === 'string'
        ? rec.error_description
        : '';
  return { code, message };
}

export function resolveSupabaseAuthProvider(user: {
  is_anonymous?: boolean;
  app_metadata?: Record<string, unknown>;
  identities?: Array<{ provider?: string }>;
} | null | undefined): AuthProviderType {
  if (!user) return 'guest';
  if (user.is_anonymous) return 'guest';
  const appMetaProvider =
    typeof user.app_metadata?.provider === 'string' ? user.app_metadata.provider.toLowerCase() : '';
  const providersList = Array.isArray(user.app_metadata?.providers)
    ? user.app_metadata.providers.map((p) => String(p).toLowerCase())
    : [];
  if (appMetaProvider === 'google' || providersList.includes('google')) {
    return 'google';
  }
  if (
    Array.isArray(user.identities) &&
    user.identities.some((id) => String(id?.provider || '').toLowerCase() === 'google')
  ) {
    return 'google';
  }
  if (appMetaProvider === 'anonymous') {
    return 'guest';
  }
  return 'email';
}

function toIsoTimestamp(value: unknown, fallbackIso: string): string {
  if (typeof value === 'string' && value.length > 0) return value;
  return fallbackIso;
}

export function mapProfileRowToUserProfile(
  row: SupabaseProfileRow,
  fallbackUid: string = '',
  options?: {
    walletCoins?: number;
    authProvider?: AuthProviderType;
    extras?: SupabaseLocalProfileExtras;
  },
): UserProfile {
  const now = new Date().toISOString();
  const uid =
    typeof row.user_id === 'string' && row.user_id
      ? row.user_id
      : typeof row.uid === 'string' && row.uid
        ? row.uid
        : fallbackUid;

  const rawPlayerId =
    typeof row.player_id === 'string'
      ? row.player_id
      : typeof row.playerId === 'string'
        ? row.playerId
        : '';
  const formattedPid = formatPlayerId(rawPlayerId);
  const playerId = isFormattedNineDigitPlayerId(formattedPid) ? formattedPid : generateRandomPlayerId();

  const rawUsername = String(row.display_name ?? row.username ?? '').trim();
  const username = rawUsername || 'Player';

  const extras = options?.extras ?? (uid ? loadLocalSupabaseExtras(uid) : {});

  const rawAuthProvider = options?.authProvider ?? row.auth_provider ?? row.authProvider;
  const authProvider: AuthProviderType =
    rawAuthProvider === 'google' || rawAuthProvider === 'email' || rawAuthProvider === 'guest'
      ? rawAuthProvider
      : /^Guest(?:_[0-9A-Za-z]+)?$/i.test(username)
        ? 'guest'
        : 'email';

  const dbClaimedRewardsRaw = row.claimed_tier_rewards ?? row.claimedTierRewards;
  const claimedTierRewards = normalizeClaimedTierRewards(
    Array.isArray(dbClaimedRewardsRaw) ? dbClaimedRewardsRaw : extras.claimedTierRewards,
  );

  const tierUnlockedGear = claimedTierRewards.flatMap((tier) => getTierRewardItemIds(tier));
  if (claimedTierRewards.includes('Grandmaster')) {
    tierUnlockedGear.push(...getGrandmasterCatchupPack().itemIds);
  }

  const dbOwnedRaw = row.owned_items ?? row.ownedItems;
  const ownedRaw = Array.isArray(dbOwnedRaw) && dbOwnedRaw.length > 0 ? dbOwnedRaw : extras.ownedItems;
  const ownedItems = Array.isArray(ownedRaw) && ownedRaw.length > 0
    ? Array.from(new Set([...DEFAULT_FREE_OWNED_ITEMS, ...tierUnlockedGear, ...ownedRaw.map(String)]))
    : Array.from(new Set([...DEFAULT_FREE_OWNED_ITEMS, ...tierUnlockedGear]));

  const dbOwnedBackgroundsRaw = row.owned_backgrounds ?? row.ownedBackgrounds;
  const ownedBackgrounds = normalizeOwnedBackgrounds(
    Array.isArray(dbOwnedBackgroundsRaw) ? dbOwnedBackgroundsRaw : extras.ownedBackgrounds,
  );
  const rawActiveBackground =
    row.active_background ??
    row.activeBackground ??
    row.equipped_background ??
    row.equippedBackground ??
    extras.equippedBackground;
  const equippedBackground = resolveEquippedBackground(rawActiveBackground, ownedBackgrounds);

  const dbAvatarUrl = String(row.avatar_url ?? row.custom_avatar_url ?? row.customAvatarUrl ?? '').trim();
  const customAvatarCandidate = extras.customAvatarUrl !== undefined
    ? extras.customAvatarUrl
    : isValidCustomAvatarUrl(dbAvatarUrl)
      ? dbAvatarUrl
      : '';
  const customAvatarUrl = isValidCustomAvatarUrl(customAvatarCandidate) ? customAvatarCandidate : '';

  const hasRowVal = (snake: string, camel: string): boolean => {
    const val = row[snake] ?? row[camel];
    return val !== undefined && val !== null;
  };

  const num = (snake: string, camel: string, def: number, min = 0): number => {
    const val = row[snake] ?? row[camel];
    return typeof val === 'number' && Number.isFinite(val) ? Math.max(min, Math.floor(val)) : def;
  };

  const str = (snake: string, camel: string, def: string): string => {
    const val = row[snake] ?? row[camel];
    return typeof val === 'string' && val.length > 0 ? val : def;
  };

  const dbAvatarPreset = dbAvatarUrl.startsWith('avatar_') ? dbAvatarUrl : '';
  const hasAuthoritativeWallet =
    typeof options?.walletCoins === 'number' && Number.isFinite(options.walletCoins);
  const baseCoins = hasAuthoritativeWallet
    ? Math.max(0, Math.floor(options.walletCoins!))
    : num('coins', 'coins', 15000, 0);
  const coinDelta =
    !hasAuthoritativeWallet &&
    typeof extras.coinDelta === 'number' &&
    Number.isFinite(extras.coinDelta)
      ? Math.trunc(extras.coinDelta)
      : 0;
  const rankPoints = num('rank_points', 'rankPoints', 0, 0);
  const dbHighestRp = hasRowVal('highest_rank_points', 'highestRankPoints')
    ? num('highest_rank_points', 'highestRankPoints', rankPoints, 0)
    : undefined;
  const resolvedDailyStreak = hasRowVal('daily_streak', 'dailyStreak')
    ? num('daily_streak', 'dailyStreak', 0, 0)
    : (extras.dailyStreak ?? 0);
  const resolvedLastDailyClaim = hasRowVal('last_daily_claim', 'lastDailyClaim')
    ? String(row.last_daily_claim ?? row.lastDailyClaim ?? '')
    : (extras.lastDailyClaim ?? '');
  const rawLevel = hasRowVal('level', 'level')
    ? num('level', 'level', 1, 1)
    : (extras.level ?? 1);
  const rawXp = hasRowVal('xp', 'xp')
    ? num('xp', 'xp', 0, 0)
    : (extras.xp ?? 0);
  const rawLifetimeXp = hasRowVal('lifetime_xp', 'lifetimeXp')
    ? num('lifetime_xp', 'lifetimeXp', 0, 0)
    : extras.lifetimeXp;
  const resolvedLifetimeXp = resolveLifetimeXpFromProfile({
    lifetimeXp: rawLifetimeXp,
    level: rawLevel,
    xp: rawXp,
  });
  const resolvedLevel = Math.min(
    MAX_ACCOUNT_LEVEL,
    getLevelFromLifetimeXp(resolvedLifetimeXp),
  );
  const dbClaimedMilestones = row.claimed_level_milestones ?? row.claimedLevelMilestones;
  const claimedLevelMilestones = normalizeClaimedLevelMilestones(
    Array.isArray(dbClaimedMilestones) ? dbClaimedMilestones : extras.claimedLevelMilestones,
  );

  const baseProfile: UserProfile = {
    uid,
    playerId,
    username,
    authProvider,
    location: sanitizePlayerLocation(extras.location ?? row.location),
    avatar: extras.avatar || dbAvatarPreset || str('equipped_avatar', 'equippedAvatar', str('avatar', 'avatar', 'avatar_ace')),
    customAvatarUrl,
    frame: extras.frame || str('equipped_frame', 'equippedFrame', str('frame', 'frame', 'frame_bronze')),
    equippedBackground,
    ownedBackgrounds,
    equippedCue: extras.equippedCue || str('equipped_cue', 'equippedCue', 'cue_basic'),
    equippedTable: extras.equippedTable || str('equipped_table', 'equippedTable', 'table_tournament_blue'),
    equippedVenue: extras.equippedVenue || str('equipped_venue', 'equippedVenue', 'venue_billiard_cafe'),
    equippedEffect: extras.equippedEffect || str('equipped_effect', 'equippedEffect', 'effect_classic'),
    ownedItems,
    level: resolvedLevel,
    xp: resolvedLifetimeXp,
    lifetimeXp: resolvedLifetimeXp,
    claimedLevelMilestones,
    coins: Math.max(0, baseCoins + coinDelta),
    rating: extras.rating ?? num('rating', 'rating', 1000, 100),
    rankPoints,
    highestRankPoints: Math.max(
      rankPoints,
      dbHighestRp ?? extras.highestRankPoints ?? rankPoints,
    ),
    claimedTierRewards,
    wins: extras.wins ?? num('wins', 'wins', 0, 0),
    losses: extras.losses ?? num('losses', 'losses', 0, 0),
    matches: extras.matches ?? num('matches', 'matches', 0, 0),
    stats: normalizePlayerStats((extras.stats ?? row.stats) as Partial<PlayerStatsSummary> | null | undefined),
    dailyStreak: resolvedDailyStreak,
    lastDailyClaim: resolvedLastDailyClaim,
    online: typeof row.online === 'boolean' ? row.online : undefined,
    createdAt: toIsoTimestamp(row.created_at ?? row.createdAt, now),
    updatedAt: toIsoTimestamp(row.updated_at ?? row.updatedAt, now),
  };

  return applyLevelMilestonesToProfile(baseProfile, resolvedLevel).profile;
}

export function mapSettingsRowToUserSettings(
  row: SupabaseSettingsRow | null | undefined,
  fallback: UserSettings,
): UserSettings {
  if (!row) return fallback;
  const musicEnabled = row.music_enabled ?? row.musicEnabled;
  const musicVolume = row.music_volume ?? row.musicVolume;
  const sfxEnabled = row.sfx_enabled ?? row.sfxEnabled;
  const vibrationEnabled = row.vibration_enabled ?? row.vibrationEnabled;
  const graphicsQuality = row.graphics_quality ?? row.graphicsQuality;
  const language = row.language;
  const sensitivity = row.sensitivity;
  const aimGuide = row.aim_guide ?? row.aimGuide;
  const keyBindings = row.key_bindings ?? row.keyBindings;

  return {
    musicEnabled: typeof musicEnabled === 'boolean' ? musicEnabled : fallback.musicEnabled,
    musicVolume:
      typeof musicVolume === 'number' && Number.isFinite(musicVolume)
        ? Math.max(0, Math.min(1, musicVolume))
        : fallback.musicVolume,
    sfxEnabled: typeof sfxEnabled === 'boolean' ? sfxEnabled : fallback.sfxEnabled,
    vibrationEnabled: typeof vibrationEnabled === 'boolean' ? vibrationEnabled : fallback.vibrationEnabled,
    graphicsQuality:
      graphicsQuality === 'low' || graphicsQuality === 'medium' || graphicsQuality === 'high'
        ? graphicsQuality
        : fallback.graphicsQuality,
    language: language === 'id' || language === 'en' ? language : fallback.language,
    sensitivity:
      typeof sensitivity === 'number' && Number.isFinite(sensitivity)
        ? Math.max(0.2, Math.min(2.5, sensitivity))
        : fallback.sensitivity,
    aimGuide: aimGuide === 'standard' || aimGuide === 'pro' ? aimGuide : fallback.aimGuide,
    keyBindings: normalizeKeyBindings(keyBindings ?? fallback.keyBindings),
  };
}

export function isSupabaseRoomCodeError(message: string):
  | 'INVALID_FORMAT'
  | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL'
  | 'ROOM_EXPIRED'
  | 'ROOM_IN_PROGRESS'
  | 'INSUFFICIENT_COINS'
  | 'NOT_AUTHENTICATED'
  | 'CONNECTION_FAILED'
  | null {
  const upper = message.toUpperCase();
  if (upper.includes('INVALID_ROOM_CODE_FORMAT') || upper.includes('INVALID CODE')) return 'INVALID_FORMAT';
  if (upper.includes('ROOM_NOT_FOUND') || upper.includes('NOT FOUND')) return 'ROOM_NOT_FOUND';
  if (upper.includes('ROOM_FULL') || upper.includes('FULL')) return 'ROOM_FULL';
  if (upper.includes('ROOM_EXPIRED') || upper.includes('EXPIRED')) return 'ROOM_EXPIRED';
  if (upper.includes('ROOM_IN_PROGRESS') || upper.includes('ALREADY STARTED') || upper.includes('PLAYING')) {
    return 'ROOM_IN_PROGRESS';
  }
  if (upper.includes('INSUFFICIENT_COINS') || upper.includes('COINS') || upper.includes('BALANCE')) {
    return 'INSUFFICIENT_COINS';
  }
  if (upper.includes('NOT_AUTHENTICATED') || upper.includes('JWT') || upper.includes('42501') || upper.includes('UNAUTHENTICATED')) {
    return 'NOT_AUTHENTICATED';
  }
  if (upper.includes('FAILED TO FETCH') || upper.includes('NETWORKERROR') || upper.includes('TIMEOUT')) {
    return 'CONNECTION_FAILED';
  }
  return null;
}

export interface ParsedOAuthCallbackError {
  code: string;
  description: string;
  isGoogle403: boolean;
}

export function parseOAuthCallbackError(search: string, hash: string): ParsedOAuthCallbackError | null {
  const searchParams = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const hashClean = hash.startsWith('#') ? hash.slice(1) : hash;
  const hashParams = new URLSearchParams(hashClean.includes('=') ? hashClean : '');

  const errorCode =
    searchParams.get('error_code') ||
    searchParams.get('error') ||
    hashParams.get('error_code') ||
    hashParams.get('error') ||
    '';
  const rawDesc =
    searchParams.get('error_description') ||
    hashParams.get('error_description') ||
    '';

  if (!errorCode && !rawDesc) return null;

  const decodedDesc = rawDesc.replace(/\+/g, ' ').trim();
  const combined = `${errorCode} ${decodedDesc}`.toLowerCase();
  const isGoogle403 =
    combined.includes('403') ||
    combined.includes('access_denied') ||
    combined.includes('org_internal') ||
    combined.includes('disallowed_useragent') ||
    combined.includes('unable to exchange external code');

  return {
    code: errorCode || 'oauth_error',
    description: decodedDesc,
    isGoogle403,
  };
}

export interface OnlineMatchSettlementResult {
  ok: boolean;
  code?: string;
  serverVerified?: boolean;
  alreadySettled?: boolean;
  won?: boolean;
  rpBefore?: number;
  rpAfter?: number;
  antiFarmDampened?: boolean;
  rankPoints?: number;
  rankPointsDelta?: number;
  coins?: number;
  coinsDelta?: number;
  baseCoinsDelta?: number;
  betPotWon?: number;
  xpEarned?: number;
  lifetimeXp?: number;
  previousLevel?: number;
  level?: number;
  newlyUnlockedMilestones?: number[];
  claimedLevelMilestones?: number[];
  ownedItems?: string[];
  ownedBackgrounds?: ProfileBackgroundId[];
  error?: string;
}

export function parseOnlineMatchSettlementPayload(data: unknown): OnlineMatchSettlementResult {
  if (!data || typeof data !== 'object') {
    return { ok: false, error: 'Empty settlement response' };
  }
  const payload = data as Record<string, unknown>;
  const code = typeof payload.code === 'string' && payload.code ? payload.code : undefined;
  const serverVerified =
    typeof payload.server_verified === 'boolean' ? payload.server_verified : undefined;

  if (payload.ok === false) {
    return {
      ok: false,
      code,
      serverVerified,
      rpBefore: typeof payload.rp_before === 'number' ? payload.rp_before : undefined,
      rpAfter: typeof payload.rp_after === 'number' ? payload.rp_after : undefined,
      error: String(payload.error || 'Match settlement rejected'),
    };
  }

  return {
    ok: true,
    code,
    serverVerified,
    alreadySettled: Boolean(payload.already_settled),
    won: typeof payload.won === 'boolean' ? payload.won : undefined,
    rpBefore: typeof payload.rp_before === 'number' ? payload.rp_before : undefined,
    rpAfter: typeof payload.rp_after === 'number' ? payload.rp_after : undefined,
    antiFarmDampened: typeof payload.anti_farm_dampened === 'boolean' ? payload.anti_farm_dampened : undefined,
    rankPoints: typeof payload.rank_points === 'number' ? payload.rank_points : undefined,
    rankPointsDelta: typeof payload.rank_points_delta === 'number' ? payload.rank_points_delta : undefined,
    coins: typeof payload.coins === 'number' ? payload.coins : undefined,
    coinsDelta: typeof payload.coins_delta === 'number' ? payload.coins_delta : undefined,
    baseCoinsDelta:
      typeof payload.base_coins_delta === 'number' ? payload.base_coins_delta : undefined,
    betPotWon: typeof payload.bet_pot_won === 'number' ? payload.bet_pot_won : undefined,
    xpEarned:
      typeof payload.xp_earned === 'number' && Number.isFinite(payload.xp_earned)
        ? Math.max(0, Math.floor(payload.xp_earned))
        : undefined,
    lifetimeXp:
      typeof payload.lifetime_xp === 'number' && Number.isFinite(payload.lifetime_xp)
        ? Math.max(0, Math.floor(payload.lifetime_xp))
        : undefined,
    previousLevel:
      typeof payload.previous_level === 'number' && Number.isFinite(payload.previous_level)
        ? Math.max(1, Math.min(MAX_ACCOUNT_LEVEL, Math.floor(payload.previous_level)))
        : undefined,
    level:
      typeof payload.level === 'number' && Number.isFinite(payload.level)
        ? Math.max(1, Math.min(MAX_ACCOUNT_LEVEL, Math.floor(payload.level)))
        : undefined,
    newlyUnlockedMilestones: Array.isArray(payload.newly_unlocked_milestones)
      ? normalizeClaimedLevelMilestones(payload.newly_unlocked_milestones)
      : undefined,
    claimedLevelMilestones: Array.isArray(payload.claimed_level_milestones)
      ? normalizeClaimedLevelMilestones(payload.claimed_level_milestones)
      : undefined,
    ownedItems: Array.isArray(payload.owned_items) ? payload.owned_items.map(String) : undefined,
    ownedBackgrounds: Array.isArray(payload.owned_backgrounds)
      ? normalizeOwnedBackgrounds(payload.owned_backgrounds)
      : undefined,
  };
}

export interface StarterStateRpcResult {
  ok: boolean;
  code?: string;
  coins?: number;
  activeBackground: ProfileBackgroundId;
  ownedBackgrounds: ProfileBackgroundId[];
  ownedItems?: string[];
  equippedCue?: string;
  equippedTable?: string;
  equippedVenue?: string;
  equippedFrame?: string;
  equippedEffect?: string;
  equippedAvatar?: string;
  dailyStreak?: number;
  lastDailyClaim?: string;
  highestRankPoints?: number;
  claimedTierRewards: RankTier[];
  level?: number;
  xp?: number;
  lifetimeXp?: number;
  claimedLevelMilestones?: number[];
  error?: string;
}

export function parseEnsureStarterStatePayload(data: unknown): StarterStateRpcResult {
  if (!data || typeof data !== 'object') {
    return {
      ok: false,
      activeBackground: 'bg_starter',
      ownedBackgrounds: ['bg_starter'],
      claimedTierRewards: [],
      error: 'Empty starter state response',
    };
  }
  const p = data as Record<string, unknown>;
  if (p.ok === false) {
    return {
      ok: false,
      code: typeof p.code === 'string' ? p.code : undefined,
      activeBackground: 'bg_starter',
      ownedBackgrounds: ['bg_starter'],
      claimedTierRewards: [],
      error: String(p.error || 'Starter initialization failed'),
    };
  }
  const owned = normalizeOwnedBackgrounds(p.owned_backgrounds);
  return {
    ok: true,
    coins: typeof p.coins === 'number' && Number.isFinite(p.coins) ? Math.max(0, Math.floor(p.coins)) : undefined,
    ownedBackgrounds: owned,
    activeBackground: resolveEquippedBackground(p.active_background, owned),
    ownedItems: Array.isArray(p.owned_items) ? p.owned_items.map(String) : undefined,
    equippedCue: typeof p.equipped_cue === 'string' && p.equipped_cue ? p.equipped_cue : undefined,
    equippedTable: typeof p.equipped_table === 'string' && p.equipped_table ? p.equipped_table : undefined,
    equippedVenue: typeof p.equipped_venue === 'string' && p.equipped_venue ? p.equipped_venue : undefined,
    equippedFrame: typeof p.equipped_frame === 'string' && p.equipped_frame ? p.equipped_frame : undefined,
    equippedEffect: typeof p.equipped_effect === 'string' && p.equipped_effect ? p.equipped_effect : undefined,
    equippedAvatar: typeof p.equipped_avatar === 'string' && p.equipped_avatar ? p.equipped_avatar : undefined,
    dailyStreak:
      typeof p.daily_streak === 'number' && Number.isFinite(p.daily_streak)
        ? Math.max(0, Math.floor(p.daily_streak))
        : undefined,
    lastDailyClaim: typeof p.last_daily_claim === 'string' ? p.last_daily_claim : undefined,
    highestRankPoints:
      typeof p.highest_rank_points === 'number' && Number.isFinite(p.highest_rank_points)
        ? Math.max(0, Math.floor(p.highest_rank_points))
        : undefined,
    claimedTierRewards: normalizeClaimedTierRewards(p.claimed_tier_rewards),
    level:
      typeof p.level === 'number' && Number.isFinite(p.level)
        ? Math.max(1, Math.min(MAX_ACCOUNT_LEVEL, Math.floor(p.level)))
        : undefined,
    xp: typeof p.xp === 'number' && Number.isFinite(p.xp) ? Math.max(0, Math.floor(p.xp)) : undefined,
    lifetimeXp:
      typeof p.lifetime_xp === 'number' && Number.isFinite(p.lifetime_xp)
        ? Math.max(0, Math.floor(p.lifetime_xp))
        : undefined,
    claimedLevelMilestones: Array.isArray(p.claimed_level_milestones)
      ? normalizeClaimedLevelMilestones(p.claimed_level_milestones)
      : undefined,
  };
}

export interface EquipBackgroundRpcResult {
  ok: boolean;
  code?: string;
  activeBackground?: ProfileBackgroundId;
  ownedBackgrounds?: ProfileBackgroundId[];
  error?: string;
}

export function parseEquipBackgroundPayload(data: unknown): EquipBackgroundRpcResult {
  if (!data || typeof data !== 'object') {
    return { ok: false, error: 'Empty response from background service' };
  }
  const p = data as Record<string, unknown>;
  if (p.ok !== true) {
    return {
      ok: false,
      code: typeof p.code === 'string' ? p.code : undefined,
      error: String(p.error || 'Failed to equip profile background'),
    };
  }
  const owned = normalizeOwnedBackgrounds(p.owned_backgrounds);
  return {
    ok: true,
    ownedBackgrounds: owned,
    activeBackground: resolveEquippedBackground(p.active_background, owned),
  };
}

export interface ClaimTierRewardRpcResult {
  ok: boolean;
  code?: string;
  tier?: RankTier;
  backgroundId?: ProfileBackgroundId;
  coinsAwarded?: number;
  coins?: number;
  grantedItems?: string[];
  catchupItems?: string[];
  ownedItems?: string[];
  ownedBackgrounds?: ProfileBackgroundId[];
  activeBackground?: ProfileBackgroundId;
  claimedTierRewards?: RankTier[];
  highestRankPoints?: number;
  error?: string;
}

export function parseClaimTierRewardPayload(data: unknown): ClaimTierRewardRpcResult {
  if (!data || typeof data !== 'object') {
    return { ok: false, error: 'Empty response from tier reward server' };
  }
  const p = data as Record<string, unknown>;
  if (p.ok !== true) {
    return {
      ok: false,
      code: typeof p.code === 'string' ? p.code : undefined,
      error: String(p.error || 'Tier reward claim rejected by server'),
    };
  }
  const owned = normalizeOwnedBackgrounds(p.owned_backgrounds);
  const bg = resolveEquippedBackground(p.background_id, owned);
  return {
    ok: true,
    tier: typeof p.tier === 'string' ? (p.tier as RankTier) : undefined,
    backgroundId: bg,
    coinsAwarded:
      typeof p.coins_awarded === 'number' && Number.isFinite(p.coins_awarded)
        ? Math.max(0, Math.floor(p.coins_awarded))
        : 0,
    coins: typeof p.coins === 'number' && Number.isFinite(p.coins) ? Math.max(0, Math.floor(p.coins)) : undefined,
    grantedItems: Array.isArray(p.granted_items) ? p.granted_items.map(String) : undefined,
    catchupItems: Array.isArray(p.catchup_items) ? p.catchup_items.map(String) : undefined,
    ownedItems: Array.isArray(p.owned_items) ? p.owned_items.map(String) : undefined,
    ownedBackgrounds: owned,
    activeBackground: resolveEquippedBackground(p.active_background, owned),
    claimedTierRewards: normalizeClaimedTierRewards(p.claimed_tier_rewards),
    highestRankPoints:
      typeof p.highest_rank_points === 'number' && Number.isFinite(p.highest_rank_points)
        ? Math.max(0, Math.floor(p.highest_rank_points))
        : undefined,
  };
}

export interface ShopMutationRpcResult {
  ok: boolean;
  code?: string;
  itemId?: string;
  coins?: number;
  coinsSpent?: number;
  ownedItems?: string[];
  equippedCue?: string;
  equippedTable?: string;
  equippedVenue?: string;
  equippedFrame?: string;
  equippedEffect?: string;
  equippedAvatar?: string;
  error?: string;
}

export function parseShopMutationPayload(data: unknown): ShopMutationRpcResult {
  if (!data || typeof data !== 'object') {
    return { ok: false, error: 'Empty response from shop service' };
  }
  const p = data as Record<string, unknown>;
  if (p.ok !== true) {
    return {
      ok: false,
      code: typeof p.code === 'string' ? p.code : undefined,
      coins: typeof p.coins === 'number' ? p.coins : undefined,
      error: String(p.error || 'Shop action rejected by server'),
    };
  }
  return {
    ok: true,
    itemId: typeof p.item_id === 'string' ? p.item_id : undefined,
    coins: typeof p.coins === 'number' && Number.isFinite(p.coins) ? Math.max(0, Math.floor(p.coins)) : undefined,
    coinsSpent: typeof p.coins_spent === 'number' ? Math.max(0, Math.floor(p.coins_spent)) : 0,
    ownedItems: Array.isArray(p.owned_items) ? p.owned_items.map(String) : undefined,
    equippedCue: typeof p.equipped_cue === 'string' ? p.equipped_cue : undefined,
    equippedTable: typeof p.equipped_table === 'string' ? p.equipped_table : undefined,
    equippedVenue: typeof p.equipped_venue === 'string' ? p.equipped_venue : undefined,
    equippedFrame: typeof p.equipped_frame === 'string' ? p.equipped_frame : undefined,
    equippedEffect: typeof p.equipped_effect === 'string' ? p.equipped_effect : undefined,
    equippedAvatar: typeof p.equipped_avatar === 'string' ? p.equipped_avatar : undefined,
  };
}

export interface DailyRewardRpcResult {
  ok: boolean;
  code?: string;
  rewardCoins?: number;
  streak?: number;
  streakReset?: boolean;
  lastDailyClaim?: string;
  coins?: number;
  error?: string;
}

export function parseDailyRewardPayload(data: unknown): DailyRewardRpcResult {
  if (!data || typeof data !== 'object') {
    return { ok: false, error: 'Empty daily reward response' };
  }
  const p = data as Record<string, unknown>;
  if (p.ok !== true) {
    return {
      ok: false,
      code: typeof p.code === 'string' ? p.code : undefined,
      error: String(p.error || 'Daily reward claim rejected'),
    };
  }
  const streak =
    typeof p.streak === 'number' && Number.isFinite(p.streak)
      ? Math.max(1, Math.floor(p.streak))
      : 1;
  return {
    ok: true,
    rewardCoins:
      typeof p.reward_coins === 'number' && Number.isFinite(p.reward_coins)
        ? Math.max(0, Math.floor(p.reward_coins))
        : calculateDailyRewardCoins(streak),
    streak,
    streakReset: Boolean(p.streak_reset),
    lastDailyClaim: typeof p.last_daily_claim === 'string' ? p.last_daily_claim : '',
    coins: typeof p.coins === 'number' && Number.isFinite(p.coins) ? Math.max(0, Math.floor(p.coins)) : undefined,
  };
}


