import { DEFAULT_FREE_OWNED_ITEMS } from '../game/constants.ts';
import { isValidCustomAvatarUrl } from '../game/avatarCrop.ts';
import { normalizeKeyBindings } from '../game/controls.ts';
import { sanitizePlayerLocation } from '../game/location.ts';
import {
  formatPlayerId,
  generateRandomPlayerId,
  isFormattedNineDigitPlayerId,
} from '../game/playerId.ts';
import { normalizeClaimedTierRewards, normalizePlayerStats } from '../game/rank.ts';
import type {
  AuthProviderType,
  PlayerLocation,
  PlayerStatsSummary,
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
  equippedCue?: string;
  equippedTable?: string;
  equippedVenue?: string;
  equippedEffect?: string;
  ownedItems?: string[];
  coinDelta?: number;
  level?: number;
  xp?: number;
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

  const ownedRaw = extras.ownedItems ?? row.owned_items ?? row.ownedItems;
  const ownedItems = Array.isArray(ownedRaw) && ownedRaw.length > 0
    ? Array.from(new Set([...DEFAULT_FREE_OWNED_ITEMS, ...ownedRaw.map(String)]))
    : [...DEFAULT_FREE_OWNED_ITEMS];

  const dbAvatarUrl = String(row.avatar_url ?? row.custom_avatar_url ?? row.customAvatarUrl ?? '').trim();
  const customAvatarCandidate = extras.customAvatarUrl !== undefined
    ? extras.customAvatarUrl
    : isValidCustomAvatarUrl(dbAvatarUrl)
      ? dbAvatarUrl
      : '';
  const customAvatarUrl = isValidCustomAvatarUrl(customAvatarCandidate) ? customAvatarCandidate : '';

  const num = (snake: string, camel: string, def: number, min = 0): number => {
    const val = row[snake] ?? row[camel];
    return typeof val === 'number' && Number.isFinite(val) ? Math.max(min, Math.floor(val)) : def;
  };

  const str = (snake: string, camel: string, def: string): string => {
    const val = row[snake] ?? row[camel];
    return typeof val === 'string' && val.length > 0 ? val : def;
  };

  const dbAvatarPreset = dbAvatarUrl.startsWith('avatar_') ? dbAvatarUrl : '';
  const baseCoins =
    typeof options?.walletCoins === 'number' && Number.isFinite(options.walletCoins)
      ? Math.max(0, Math.floor(options.walletCoins))
      : num('coins', 'coins', 15000, 0);
  const coinDelta = typeof extras.coinDelta === 'number' && Number.isFinite(extras.coinDelta)
    ? Math.trunc(extras.coinDelta)
    : 0;
  const rankPoints = num('rank_points', 'rankPoints', 0, 0);

  return {
    uid,
    playerId,
    username,
    authProvider,
    location: sanitizePlayerLocation(extras.location ?? row.location),
    avatar: extras.avatar || dbAvatarPreset || str('avatar', 'avatar', 'avatar_ace'),
    customAvatarUrl,
    frame: extras.frame || str('frame', 'frame', 'frame_bronze'),
    equippedCue: extras.equippedCue || str('equipped_cue', 'equippedCue', 'cue_basic'),
    equippedTable: extras.equippedTable || str('equipped_table', 'equippedTable', 'table_tournament_blue'),
    equippedVenue: extras.equippedVenue || str('equipped_venue', 'equippedVenue', 'venue_billiard_cafe'),
    equippedEffect: extras.equippedEffect || str('equipped_effect', 'equippedEffect', 'effect_classic'),
    ownedItems,
    level: extras.level ?? num('level', 'level', 1, 1),
    xp: extras.xp ?? num('xp', 'xp', 0, 0),
    coins: Math.max(0, baseCoins + coinDelta),
    rating: extras.rating ?? num('rating', 'rating', 1000, 100),
    rankPoints,
    highestRankPoints: Math.max(
      rankPoints,
      extras.highestRankPoints ?? num('highest_rank_points', 'highestRankPoints', rankPoints, 0),
    ),
    claimedTierRewards: normalizeClaimedTierRewards(
      extras.claimedTierRewards ?? row.claimed_tier_rewards ?? row.claimedTierRewards,
    ),
    wins: extras.wins ?? num('wins', 'wins', 0, 0),
    losses: extras.losses ?? num('losses', 'losses', 0, 0),
    matches: extras.matches ?? num('matches', 'matches', 0, 0),
    stats: normalizePlayerStats((extras.stats ?? row.stats) as Partial<PlayerStatsSummary> | null | undefined),
    dailyStreak: extras.dailyStreak ?? num('daily_streak', 'dailyStreak', 0, 0),
    lastDailyClaim:
      extras.lastDailyClaim ??
      (typeof (row.last_daily_claim ?? row.lastDailyClaim) === 'string'
        ? String(row.last_daily_claim ?? row.lastDailyClaim)
        : ''),
    online: typeof row.online === 'boolean' ? row.online : undefined,
    createdAt: toIsoTimestamp(row.created_at ?? row.createdAt, now),
    updatedAt: toIsoTimestamp(row.updated_at ?? row.updatedAt, now),
  };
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

