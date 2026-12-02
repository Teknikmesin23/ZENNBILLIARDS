import { createClient, type Session, type SupabaseClient, type User } from '@supabase/supabase-js';
import { isValidCustomAvatarUrl } from '../game/avatarCrop.ts';
import { isValidProfileBackgroundId, normalizeOwnedBackgrounds, resolveEquippedBackground } from '../game/backgrounds.ts';
import { DEFAULT_FREE_OWNED_ITEMS, SHOP_CATALOG } from '../game/constants.ts';
import { DEFAULT_KEY_BINDINGS, normalizeKeyBindings } from '../game/controls.ts';
import { getMakassarDateKey } from '../game/dailyReward.ts';
import { computeMatchRewards } from '../game/elo.ts';
import { isLevelMilestoneAvatarId } from '../game/level.ts';
import {
  getBrowserTimezoneRegion,
  isRealRegisteredPlayer,
  sanitizePlayerLocation,
} from '../game/location.ts';
import { generateRandomPlayerId, stripPlayerId } from '../game/playerId.ts';
import {
  applyCompletedMatchToStats,
  getGrandmasterCatchupPack,
  getRankTierReward,
  getTierRewardItemIds,
  normalizeClaimedTierRewards,
  type RankTierReward,
} from '../game/rank.ts';
import {
  buildRefereeActionPayload,
  createRefereeActionId,
  isSequenceConflictCode,
  isTransientRefereeError,
  parseRankedRefereeResponse,
  type RankedRefereeAction,
  type RankedRefereeNormalizedState,
  type RankedRefereeRequestParams,
} from '../game/rankedReferee.ts';
import type { GameVariant, PlayerLocation, ProfileBackgroundId, RankTier, UserProfile, UserSettings } from '../game/types.ts';
import type { Language } from './i18n.ts';
import {
  extractSupabaseErrorInfo,
  loadLocalSupabaseExtras,
  mapProfileRowToUserProfile,
  mapSettingsRowToUserSettings,
  parseClaimTierRewardPayload,
  parseDailyRewardPayload,
  parseEnsureStarterStatePayload,
  parseEquipBackgroundPayload,
  parseOnlineMatchSettlementPayload,
  parseShopMutationPayload,
  resolveSupabaseAuthProvider,
  saveLocalSupabaseExtras,
  type OnlineMatchSettlementResult,
} from './supabaseHelpers.ts';

const SUPABASE_URL = String(import.meta.env.VITE_SUPABASE_URL || '').trim();
const SUPABASE_PUBLISHABLE_KEY = String(import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || '').trim();
const SETTINGS_KEY_PREFIX = 'zenn_billiard_supa_settings_v1_';

export function isSupabaseConfigured(): boolean {
  return Boolean(SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY);
}

export function getAuthRedirectUrl(): string {
  const configured = String(import.meta.env.VITE_PUBLIC_SITE_URL || '').trim().replace(/\/+$/, '');
  if (configured) return `${configured}/`;
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}/`;
  }
  return '/';
}

export const supabase: SupabaseClient | null = isSupabaseConfigured()
  ? createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
      },
      realtime: {
        params: {
          eventsPerSecond: 20,
        },
      },
    })
  : null;

let cachedSession: Session | null = null;
const inFlightProfileSyncs = new Map<string, Promise<UserProfile>>();

if (supabase) {
  supabase.auth
    .getSession()
    .then(({ data }) => {
      cachedSession = data.session ?? null;
    })
    .catch(() => {
      cachedSession = null;
    });

  supabase.auth.onAuthStateChange((_event, session) => {
    cachedSession = session ?? null;
  });
}

export function setCachedSupabaseSession(session: Session | null): void {
  cachedSession = session;
}

export function isSupabaseSessionActive(): boolean {
  return Boolean(supabase && cachedSession?.user);
}

export async function refreshSupabaseSession(): Promise<Session | null> {
  if (!supabase) {
    cachedSession = null;
    return null;
  }
  const { data } = await supabase.auth.getSession();
  cachedSession = data.session ?? null;
  return cachedSession;
}

export async function getSupabaseAccessToken(): Promise<string | null> {
  if (!supabase) return null;
  if (cachedSession?.access_token) return cachedSession.access_token;
  const session = await refreshSupabaseSession();
  return session?.access_token ?? null;
}

export async function getCurrentSupabaseUser(): Promise<User | null> {
  if (!supabase) return null;
  if (cachedSession?.user) return cachedSession.user;
  const { data } = await supabase.auth.getUser();
  return data.user ?? null;
}

export interface SupabaseConnectionDiagnostic {
  ok: boolean;
  configured: boolean;
  url: string;
  code?: string;
  message?: string;
  reason: 'ok' | 'not_configured' | 'offline' | 'auth_disabled' | 'unknown';
}

let lastSupabaseDiagnostic: SupabaseConnectionDiagnostic = {
  ok: isSupabaseConfigured(),
  configured: isSupabaseConfigured(),
  url: SUPABASE_URL,
  reason: isSupabaseConfigured() ? 'ok' : 'not_configured',
};

export function getLastSupabaseDiagnostic(): SupabaseConnectionDiagnostic {
  return lastSupabaseDiagnostic;
}

export async function testSupabaseConnection(): Promise<boolean> {
  if (!supabase) {
    lastSupabaseDiagnostic = {
      ok: false,
      configured: false,
      url: '',
      code: 'not-configured',
      message: 'VITE_SUPABASE_URL or VITE_SUPABASE_PUBLISHABLE_KEY is not set.',
      reason: 'not_configured',
    };
    return false;
  }

  try {
    const session = cachedSession ?? (await refreshSupabaseSession());
    if (!session?.user) {
      const res = await fetch(`${SUPABASE_URL}/auth/v1/settings`, {
        method: 'GET',
        headers: {
          apikey: SUPABASE_PUBLISHABLE_KEY,
        },
      });
      if (!res.ok) {
        lastSupabaseDiagnostic = {
          ok: false,
          configured: true,
          url: SUPABASE_URL,
          code: `http_${res.status}`,
          message: `Supabase Auth returned HTTP ${res.status}`,
          reason: res.status === 401 || res.status === 403 ? 'auth_disabled' : 'offline',
        };
        return false;
      }
      lastSupabaseDiagnostic = {
        ok: true,
        configured: true,
        url: SUPABASE_URL,
        reason: 'ok',
      };
      return true;
    }

    const { error } = await supabase.from('profiles').select('user_id').limit(1);
    if (error) {
      const info = extractSupabaseErrorInfo(error);
      const lower = `${info.code} ${info.message}`.toLowerCase();
      if (lower.includes('failed to fetch') || lower.includes('network')) {
        lastSupabaseDiagnostic = {
          ok: false,
          configured: true,
          url: SUPABASE_URL,
          code: info.code || 'offline',
          message: info.message,
          reason: 'offline',
        };
        return false;
      }
      lastSupabaseDiagnostic = {
        ok: true,
        configured: true,
        url: SUPABASE_URL,
        code: info.code,
        message: info.message,
        reason: 'ok',
      };
      return true;
    }

    lastSupabaseDiagnostic = {
      ok: true,
      configured: true,
      url: SUPABASE_URL,
      reason: 'ok',
    };
    return true;
  } catch (err) {
    const info = extractSupabaseErrorInfo(err);
    lastSupabaseDiagnostic = {
      ok: false,
      configured: true,
      url: SUPABASE_URL,
      code: info.code || 'offline',
      message: info.message || 'Connection failed',
      reason: 'offline',
    };
    return false;
  }
}

export const DEFAULT_SETTINGS: UserSettings = {
  musicEnabled: false,
  musicVolume: 0.35,
  sfxEnabled: true,
  vibrationEnabled: true,
  graphicsQuality: 'high',
  language: 'en',
  sensitivity: 1.0,
  aimGuide: 'pro',
  keyBindings: DEFAULT_KEY_BINDINGS,
};

function sanitizeUsernameForRule(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9_ .-]/g, '').trim().slice(0, 24).trim();
  return cleaned.length >= 2 ? cleaned : 'Player';
}

async function fetchWalletCoins(uid: string): Promise<number | undefined> {
  if (!supabase || !uid) return undefined;
  try {
    const { data, error } = await supabase
      .from('player_wallets')
      .select('coins')
      .eq('user_id', uid)
      .maybeSingle();
    if (!error && data && typeof data.coins === 'number') {
      return Math.max(0, Math.floor(data.coins));
    }
  } catch {
    // Non-fatal fallback to default starter balance
  }
  return undefined;
}

const PROFILE_SELECT_BASE =
  'user_id, player_id, display_name, avatar_url, rank_tier, rank_division, rank_points, created_at';
const PROFILE_SELECT_EXTENDED =
  'user_id, player_id, display_name, avatar_url, rank_tier, rank_division, rank_points, active_background, owned_backgrounds, highest_rank_points, claimed_tier_rewards, owned_items, equipped_cue, equipped_table, equipped_venue, equipped_frame, equipped_effect, equipped_avatar, daily_streak, last_daily_claim, xp, level, likes_count, created_at';
const PROFILE_SELECT_WITH_MILESTONES =
  `${PROFILE_SELECT_EXTENDED}, lifetime_xp, claimed_level_milestones`;

export async function fetchMyWalletCoinsViaSupabase(uid?: string): Promise<number | undefined> {
  if (!supabase || !isSupabaseSessionActive()) return undefined;
  const targetUid = uid || (await getCurrentSupabaseUser())?.id;
  if (!targetUid) return undefined;
  const coins = await fetchWalletCoins(targetUid);
  if (typeof coins === 'number') {
    saveLocalSupabaseExtras(targetUid, { coinDelta: 0 });
  }
  return coins;
}

function isMissingColumnOrRpcError(err: unknown): boolean {
  const { code, message } = extractSupabaseErrorInfo(err);
  const lower = `${code} ${message}`.toLowerCase();
  return (
    code === '42703' ||
    code === '42883' ||
    code === 'PGRST204' ||
    code === 'PGRST202' ||
    code === '404' ||
    lower.includes('does not exist') ||
    lower.includes('could not find the function') ||
    lower.includes('schema cache')
  );
}

let cachedProfileSelectTier: 'milestones' | 'extended' | 'base' = 'milestones';

async function selectProfileRowWithFallback(uid: string): Promise<{
  row: Record<string, unknown> | null;
  error: { code?: string; message?: string } | null;
}> {
  if (!supabase) return { row: null, error: { message: 'Supabase unavailable' } };

  if (cachedProfileSelectTier === 'milestones') {
    const milestoneRes = await supabase
      .from('profiles')
      .select(PROFILE_SELECT_WITH_MILESTONES)
      .eq('user_id', uid)
      .maybeSingle();
    if (!milestoneRes.error) {
      return { row: (milestoneRes.data as Record<string, unknown> | null) ?? null, error: null };
    }
    if (!isMissingColumnOrRpcError(milestoneRes.error)) {
      return { row: null, error: milestoneRes.error };
    }
    cachedProfileSelectTier = 'extended';
  }

  if (cachedProfileSelectTier === 'extended') {
    const extRes = await supabase
      .from('profiles')
      .select(PROFILE_SELECT_EXTENDED)
      .eq('user_id', uid)
      .maybeSingle();
    if (!extRes.error) {
      return { row: (extRes.data as Record<string, unknown> | null) ?? null, error: null };
    }
    if (!isMissingColumnOrRpcError(extRes.error)) {
      return { row: null, error: extRes.error };
    }
    cachedProfileSelectTier = 'base';
  }

  const baseRes = await supabase
    .from('profiles')
    .select(PROFILE_SELECT_BASE)
    .eq('user_id', uid)
    .maybeSingle();
  return {
    row: (baseRes.data as Record<string, unknown> | null) ?? null,
    error: baseRes.error,
  };
}

export async function syncSupabaseUserProfile(
  user: User,
  preferredName?: string,
): Promise<UserProfile> {
  if (!supabase) {
    throw new Error('Supabase is not configured in this environment.');
  }

  const existingPromise = inFlightProfileSyncs.get(user.id);
  if (existingPromise) {
    return existingPromise;
  }

  const syncTask = (async (): Promise<UserProfile> => {
    const now = new Date().toISOString();
    const authProvider = resolveSupabaseAuthProvider(user);
    const defaultRegion = sanitizePlayerLocation({
      ...getBrowserTimezoneRegion(),
      updatedAt: now,
    });

    const extras = loadLocalSupabaseExtras(user.id);
    if (!extras.location && defaultRegion) {
      saveLocalSupabaseExtras(user.id, { location: defaultRegion });
      extras.location = defaultRegion;
    }

    const { row: existingRow, error: selectErr } = await selectProfileRowWithFallback(user.id);

    if (selectErr) {
      throw new Error(selectErr.message || 'Failed to load Supabase player profile.');
    }

    let walletCoins = await fetchWalletCoins(user.id);
    if (walletCoins === undefined) {
      try {
        await supabase
          .from('player_wallets')
          .upsert({ user_id: user.id, coins: 15000 }, { onConflict: 'user_id', ignoreDuplicates: true });
        walletCoins = await fetchWalletCoins(user.id);
      } catch {
        // Non-fatal if server trigger or RLS already handles wallet initialization
      }
    }

    // Idempotently ensure starter wallet (15,000 coins for new accounts only) & Starter Background when RPC is deployed
    const applyStarterRpcOnRow = async (rowObj: Record<string, unknown>) => {
      try {
        const rpcRes = await supabase!.rpc('ensure_player_starter_state');
        if (!rpcRes.error && rpcRes.data) {
          const parsed = parseEnsureStarterStatePayload(rpcRes.data);
          if (parsed.ok) {
            if (typeof parsed.coins === 'number') walletCoins = parsed.coins;
            rowObj.active_background = parsed.activeBackground;
            rowObj.owned_backgrounds = parsed.ownedBackgrounds;
            if (parsed.ownedItems) rowObj.owned_items = parsed.ownedItems;
            if (parsed.equippedCue) rowObj.equipped_cue = parsed.equippedCue;
            if (parsed.equippedTable) rowObj.equipped_table = parsed.equippedTable;
            if (parsed.equippedVenue) rowObj.equipped_venue = parsed.equippedVenue;
            if (parsed.equippedFrame) rowObj.equipped_frame = parsed.equippedFrame;
            if (parsed.equippedEffect) rowObj.equipped_effect = parsed.equippedEffect;
            if (parsed.equippedAvatar) rowObj.equipped_avatar = parsed.equippedAvatar;
            if (typeof parsed.dailyStreak === 'number') rowObj.daily_streak = parsed.dailyStreak;
            if (parsed.lastDailyClaim !== undefined) rowObj.last_daily_claim = parsed.lastDailyClaim;
            if (typeof parsed.highestRankPoints === 'number') {
              rowObj.highest_rank_points = parsed.highestRankPoints;
            }
            if (typeof parsed.level === 'number') {
              rowObj.level = parsed.level;
            }
            if (typeof parsed.xp === 'number') {
              rowObj.xp = parsed.xp;
            }
            if (typeof parsed.lifetimeXp === 'number') {
              rowObj.lifetime_xp = parsed.lifetimeXp;
            }
            if (parsed.claimedLevelMilestones) {
              rowObj.claimed_level_milestones = parsed.claimedLevelMilestones;
            }
            rowObj.claimed_tier_rewards = parsed.claimedTierRewards;
          }
        }
      } catch {
        // Safe ignore if migration RPC has not been applied on live Supabase yet
      }
    };

    if (existingRow) {
      const currentDisplayName = String(existingRow.display_name || '').trim();
      const cleanedPreferred = preferredName ? sanitizeUsernameForRule(preferredName) : '';
      const meta = (user.user_metadata || {}) as Record<string, unknown>;
      const metaName =
        typeof meta.full_name === 'string'
          ? meta.full_name
          : typeof meta.name === 'string'
            ? meta.name
            : typeof meta.username === 'string'
              ? meta.username
              : '';
      const shortTag = user.id.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 4) || 'CLUB';

      let targetDisplayName = currentDisplayName;
      if (authProvider === 'guest') {
        targetDisplayName = /^Guest_[0-9A-Za-z]+$/i.test(currentDisplayName)
          ? currentDisplayName
          : `Guest_${shortTag}`;
      } else if ((!currentDisplayName || currentDisplayName === 'Guest') && (cleanedPreferred || metaName)) {
        targetDisplayName = sanitizeUsernameForRule(
          cleanedPreferred || metaName || user.email?.split('@')[0] || `Player_${shortTag}`,
        );
      }

      if (targetDisplayName && targetDisplayName !== currentDisplayName) {
        await supabase
          .from('profiles')
          .update({ display_name: targetDisplayName })
          .eq('user_id', user.id);
        existingRow.display_name = targetDisplayName;
      }

      await applyStarterRpcOnRow(existingRow);

      if (typeof walletCoins === 'number') {
        saveLocalSupabaseExtras(user.id, { coinDelta: 0 });
      }
      const mappedExisting = mapProfileRowToUserProfile(existingRow as Record<string, unknown>, user.id, {
        walletCoins,
        authProvider,
        extras: loadLocalSupabaseExtras(user.id),
      });
      if (authProvider === 'guest' && cleanedPreferred) {
        mappedExisting.username = cleanedPreferred;
      }
      return mappedExisting;
    }

    // Fallback insert if DB auth trigger hasn't created the profile row yet
    const meta = (user.user_metadata || {}) as Record<string, unknown>;
    const metaName =
      typeof meta.full_name === 'string'
        ? meta.full_name
        : typeof meta.name === 'string'
          ? meta.name
          : typeof meta.username === 'string'
            ? meta.username
            : '';
    const shortTag = user.id.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 4) || 'CLUB';
    const cleanedPreferred = preferredName ? sanitizeUsernameForRule(preferredName) : '';
    const rawName =
      authProvider === 'guest'
        ? `Guest_${shortTag}`
        : preferredName || metaName || user.email?.split('@')[0] || `Player_${shortTag}`;
    const cleanUsername = sanitizeUsernameForRule(rawName);

    let insertedRow: Record<string, unknown> | null = null;
    let insertErr: { code?: string; message?: string } | null = null;

    for (let attempt = 0; attempt < 2; attempt++) {
      const uniqueDigits = stripPlayerId(generateRandomPlayerId());
      const res = await supabase
        .from('profiles')
        .upsert(
          {
            user_id: user.id,
            player_id: uniqueDigits,
            display_name: cleanUsername,
            avatar_url: '',
          },
          { onConflict: 'user_id' },
        )
        .select(PROFILE_SELECT_BASE)
        .single();
      insertedRow = (res.data as Record<string, unknown> | null) ?? null;
      insertErr = res.error;
      if (!insertErr && insertedRow) break;
      const errInfo = extractSupabaseErrorInfo(insertErr);
      if (errInfo.code !== '23505') break;
    }

    if (insertErr || !insertedRow) {
      const { row: retryRow } = await selectProfileRowWithFallback(user.id);
      if (retryRow) {
        await applyStarterRpcOnRow(retryRow);
        if (typeof walletCoins === 'number') {
          saveLocalSupabaseExtras(user.id, { coinDelta: 0 });
        }
        const mappedRetry = mapProfileRowToUserProfile(retryRow, user.id, {
          walletCoins,
          authProvider,
          extras: loadLocalSupabaseExtras(user.id),
        });
        if (authProvider === 'guest' && cleanedPreferred) {
          mappedRetry.username = cleanedPreferred;
        }
        return mappedRetry;
      }
      throw new Error(insertErr?.message || 'Failed to create Supabase player profile.');
    }

    await applyStarterRpcOnRow(insertedRow);
    if (typeof walletCoins === 'number') {
      saveLocalSupabaseExtras(user.id, { coinDelta: 0 });
    }

    const mappedInserted = mapProfileRowToUserProfile(insertedRow as Record<string, unknown>, user.id, {
      walletCoins,
      authProvider,
      extras: loadLocalSupabaseExtras(user.id),
    });
    if (authProvider === 'guest' && cleanedPreferred) {
      mappedInserted.username = cleanedPreferred;
    }
    return mappedInserted;
  })();

  inFlightProfileSyncs.set(user.id, syncTask);
  try {
    return await syncTask;
  } finally {
    inFlightProfileSyncs.delete(user.id);
  }
}

function dataUrlToBlob(dataUrl: string): { blob: Blob; ext: string; mime: string } | null {
  const match = dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return null;
  const mime = match[1];
  const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
  const binStr = atob(match[2]);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }
  return { blob: new Blob([bytes], { type: mime }), ext, mime };
}

export async function uploadCustomAvatarToSupabaseStorage(
  uid: string,
  dataUrl: string,
): Promise<string | null> {
  if (!supabase || !uid || !dataUrl || !dataUrl.startsWith('data:image/')) return null;
  const decoded = dataUrlToBlob(dataUrl);
  if (!decoded) return null;

  const filePath = `${uid}/avatar.${decoded.ext}`;
  try {
    const { error } = await supabase.storage.from('avatars').upload(filePath, decoded.blob, {
      upsert: true,
      contentType: decoded.mime,
    });
    if (error) return null;
    const { data } = supabase.storage.from('avatars').getPublicUrl(filePath);
    if (!data?.publicUrl) return null;
    return `${data.publicUrl}?v=${Date.now()}`;
  } catch {
    return null;
  }
}

export async function updateSupabaseProfileFields(
  uid: string,
  fields: Partial<
    Pick<
      UserProfile,
      | 'username'
      | 'avatar'
      | 'customAvatarUrl'
      | 'frame'
      | 'equippedCue'
      | 'equippedTable'
      | 'equippedVenue'
      | 'equippedEffect'
    >
  >,
): Promise<UserProfile | null> {
  if (!supabase || !uid) return null;

  const extrasPatch: Record<string, unknown> = {};
  if (fields.avatar !== undefined) extrasPatch.avatar = fields.avatar.slice(0, 64);
  if (fields.customAvatarUrl !== undefined) {
    extrasPatch.customAvatarUrl = isValidCustomAvatarUrl(fields.customAvatarUrl) ? fields.customAvatarUrl : '';
  }
  if (fields.frame !== undefined) extrasPatch.frame = fields.frame.slice(0, 64);
  if (fields.equippedCue !== undefined) extrasPatch.equippedCue = fields.equippedCue.slice(0, 64);
  if (fields.equippedTable !== undefined) extrasPatch.equippedTable = fields.equippedTable.slice(0, 64);
  if (fields.equippedVenue !== undefined) extrasPatch.equippedVenue = fields.equippedVenue.slice(0, 64);
  if (fields.equippedEffect !== undefined) extrasPatch.equippedEffect = fields.equippedEffect.slice(0, 64);

  const savedExtras = saveLocalSupabaseExtras(uid, extrasPatch);

  // Live Supabase RLS allows updating ONLY display_name & avatar_url on own profile
  const dbPatch: Record<string, unknown> = {};
  if (fields.username !== undefined) dbPatch.display_name = sanitizeUsernameForRule(fields.username);
  if (fields.customAvatarUrl !== undefined) {
    dbPatch.avatar_url = isValidCustomAvatarUrl(fields.customAvatarUrl) ? fields.customAvatarUrl : '';
  } else if (fields.avatar !== undefined && !savedExtras.customAvatarUrl) {
    dbPatch.avatar_url = fields.avatar.slice(0, 64);
  }

  let latestRow: Record<string, unknown> | null = null;
  if (Object.keys(dbPatch).length > 0) {
    const { data, error } = await supabase
      .from('profiles')
      .update(dbPatch)
      .eq('user_id', uid)
      .select('user_id, player_id, display_name, avatar_url, rank_tier, rank_division, rank_points, created_at')
      .single();
    if (error) {
      throw new Error(error.message || 'Failed to update Supabase profile.');
    }
    latestRow = data as Record<string, unknown>;
  } else {
    const { data } = await supabase
      .from('profiles')
      .select('user_id, player_id, display_name, avatar_url, rank_tier, rank_division, rank_points, created_at')
      .eq('user_id', uid)
      .maybeSingle();
    latestRow = (data as Record<string, unknown>) || { user_id: uid };
  }

  const walletCoins = await fetchWalletCoins(uid);
  const currentUser = await getCurrentSupabaseUser();
  return mapProfileRowToUserProfile(latestRow, uid, {
    walletCoins,
    authProvider: currentUser && currentUser.id === uid ? resolveSupabaseAuthProvider(currentUser) : undefined,
    extras: savedExtras,
  });
}

export async function updateSupabaseLocation(uid: string, location: PlayerLocation): Promise<void> {
  if (!uid) return;
  const clean = sanitizePlayerLocation({ ...location, updatedAt: new Date().toISOString() });
  if (!clean) return;
  saveLocalSupabaseExtras(uid, { location: clean });
}

export async function loadSupabaseSettings(uid: string): Promise<UserSettings> {
  if (!uid || typeof window === 'undefined') return DEFAULT_SETTINGS;
  try {
    const raw = window.localStorage.getItem(`${SETTINGS_KEY_PREFIX}${uid}`);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return mapSettingsRowToUserSettings(parsed, DEFAULT_SETTINGS);
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export async function updateSupabaseSettings(uid: string, settings: UserSettings): Promise<void> {
  if (!uid || typeof window === 'undefined') return;
  const sanitized: UserSettings = {
    musicEnabled: Boolean(settings.musicEnabled),
    musicVolume: Math.max(0, Math.min(1, settings.musicVolume ?? 0.35)),
    sfxEnabled: Boolean(settings.sfxEnabled),
    vibrationEnabled: Boolean(settings.vibrationEnabled),
    graphicsQuality: settings.graphicsQuality,
    language: settings.language,
    sensitivity: Math.max(0.2, Math.min(2.5, settings.sensitivity)),
    aimGuide: settings.aimGuide === 'standard' ? 'standard' : 'pro',
    keyBindings: normalizeKeyBindings(settings.keyBindings),
  };
  try {
    window.localStorage.setItem(`${SETTINGS_KEY_PREFIX}${uid}`, JSON.stringify(sanitized));
  } catch {
    // Ignore storage error
  }
}

async function resolveCurrentProfileSnapshot(passedProfile?: UserProfile): Promise<UserProfile | null> {
  if (passedProfile?.uid) return passedProfile;
  const user = await getCurrentSupabaseUser();
  if (!user) return null;
  return syncSupabaseUserProfile(user);
}

export async function claimDailyRewardViaSupabase(currentProfile?: UserProfile): Promise<
  | { ok: true; rewardCoins: number; streak: number; streakReset?: boolean; profile: UserProfile }
  | { ok: false; error: string }
> {
  const base = await resolveCurrentProfileSnapshot(currentProfile);
  if (!base || !supabase || !isSupabaseSessionActive()) {
    return { ok: false, error: 'Not signed in' };
  }

  try {
    const { data, error } = await supabase.rpc('claim_daily_reward');
    if (error) {
      const info = extractSupabaseErrorInfo(error);
      if (isMissingColumnOrRpcError(error)) {
        return {
          ok: false,
          error: 'Daily reward claim requires applying Supabase migration 20261201000000_zenn_gameplay_ranked_betting_daily_repair.sql first.',
        };
      }
      return { ok: false, error: info.message || 'Failed to claim daily reward' };
    }

    const parsed = parseDailyRewardPayload(data);
    if (!parsed.ok) {
      return { ok: false, error: parsed.error || 'Daily reward rejected by server' };
    }

    const rewardCoins = parsed.rewardCoins ?? 5000;
    const nextStreak = parsed.streak ?? Math.max(1, base.dailyStreak + 1);
    const today = parsed.lastDailyClaim || getMakassarDateKey();
    const nextCoins = typeof parsed.coins === 'number' ? parsed.coins : base.coins + rewardCoins;

    saveLocalSupabaseExtras(base.uid, {
      coinDelta: 0,
      dailyStreak: nextStreak,
      lastDailyClaim: today,
    });

    return {
      ok: true,
      rewardCoins,
      streak: nextStreak,
      streakReset: parsed.streakReset,
      profile: {
        ...base,
        coins: nextCoins,
        dailyStreak: nextStreak,
        lastDailyClaim: today,
        updatedAt: new Date().toISOString(),
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: extractSupabaseErrorInfo(err).message || 'Network error while claiming daily reward',
    };
  }
}

export async function purchaseShopItemViaSupabase(
  itemId: string,
  currentProfile?: UserProfile,
): Promise<{ ok: true; profile: UserProfile } | { ok: false; error: string }> {
  const base = await resolveCurrentProfileSnapshot(currentProfile);
  if (!base || !supabase || !isSupabaseSessionActive()) {
    return { ok: false, error: 'Not signed in' };
  }

  const item = SHOP_CATALOG.find((i) => i.id === itemId);
  if (!item) return { ok: false, error: 'Item not found' };

  const ownedBefore = new Set([...DEFAULT_FREE_OWNED_ITEMS, ...(base.ownedItems || [])]);
  if (!ownedBefore.has(item.id) && item.unlockTier) {
    return { ok: false, error: `Unlock via ${item.unlockTier} Tier Rewards` };
  }

  try {
    const rpcName = ownedBefore.has(item.id) ? 'equip_shop_item' : 'purchase_shop_item';
    const { data, error } = await supabase.rpc(rpcName, {
      p_item_id: itemId,
    });
    if (error) {
      const info = extractSupabaseErrorInfo(error);
      if (isMissingColumnOrRpcError(error)) {
        return {
          ok: false,
          error: 'Shop purchases require applying Supabase migration 20261130000000_zenn_economy_ranked_and_rewards.sql first.',
        };
      }
      return { ok: false, error: info.message || 'Shop purchase failed on server' };
    }

    const parsed = parseShopMutationPayload(data);
    if (!parsed.ok) {
      return { ok: false, error: parsed.error || 'Shop action rejected by server' };
    }

    const nextOwned = Array.from(
      new Set([...DEFAULT_FREE_OWNED_ITEMS, ...(parsed.ownedItems || [...ownedBefore, item.id])]),
    );
    const nextCoins = typeof parsed.coins === 'number' ? parsed.coins : base.coins;
    const patch = {
      ownedItems: nextOwned,
      coinDelta: 0,
      equippedCue: parsed.equippedCue || (item.category === 'cue' ? item.id : base.equippedCue),
      equippedTable: parsed.equippedTable || (item.category === 'table' ? item.id : base.equippedTable),
      equippedVenue: parsed.equippedVenue || (item.category === 'venue' ? item.id : base.equippedVenue || 'venue_billiard_cafe'),
      equippedEffect: parsed.equippedEffect || (item.category === 'effect' ? item.id : base.equippedEffect),
      avatar: parsed.equippedAvatar || (item.category === 'avatar' ? item.id : base.avatar),
      frame: parsed.equippedFrame || (item.category === 'frame' ? item.id : base.frame),
    };
    saveLocalSupabaseExtras(base.uid, patch);

    return {
      ok: true,
      profile: {
        ...base,
        coins: nextCoins,
        ownedItems: nextOwned,
        equippedCue: patch.equippedCue,
        equippedTable: patch.equippedTable,
        equippedVenue: patch.equippedVenue,
        equippedEffect: patch.equippedEffect,
        avatar: patch.avatar,
        frame: patch.frame,
        updatedAt: new Date().toISOString(),
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: extractSupabaseErrorInfo(err).message || 'Network error during shop purchase',
    };
  }
}

export async function equipShopItemViaSupabase(
  itemId: string,
  currentProfile?: UserProfile,
): Promise<{ ok: true; profile: UserProfile } | { ok: false; error: string }> {
  const base = await resolveCurrentProfileSnapshot(currentProfile);
  if (!base || !supabase || !isSupabaseSessionActive()) {
    return { ok: false, error: 'Not signed in' };
  }

  const isMilestoneAvatar = isLevelMilestoneAvatarId(itemId);
  const item = SHOP_CATALOG.find((i) => i.id === itemId);
  if (!item && !isMilestoneAvatar) return { ok: false, error: 'Item not found' };

  const owned = new Set([...DEFAULT_FREE_OWNED_ITEMS, ...(base.ownedItems || [])]);
  if (!owned.has(itemId) && (isMilestoneAvatar || (item && (item.price > 0 || item.unlockTier)))) {
    return { ok: false, error: 'Item not owned yet' };
  }

  try {
    const { data, error } = await supabase.rpc('equip_shop_item', {
      p_item_id: itemId,
    });
    if (error) {
      const info = extractSupabaseErrorInfo(error);
      if (isMilestoneAvatar && owned.has(itemId)) {
        const updated = await updateSupabaseProfileFields(base.uid, {
          avatar: itemId,
          customAvatarUrl: '',
        });
        if (updated) {
          return { ok: true, profile: updated };
        }
      }
      if (isMissingColumnOrRpcError(error)) {
        return {
          ok: false,
          error: 'Equip sync requires applying Supabase migration 20261130000000_zenn_economy_ranked_and_rewards.sql first.',
        };
      }
      return { ok: false, error: info.message || 'Failed to equip item' };
    }

    const parsed = parseShopMutationPayload(data);
    if (!parsed.ok) {
      if (isMilestoneAvatar && owned.has(itemId)) {
        const updated = await updateSupabaseProfileFields(base.uid, {
          avatar: itemId,
          customAvatarUrl: '',
        });
        if (updated) {
          return { ok: true, profile: updated };
        }
      }
      return { ok: false, error: parsed.error || 'Equip rejected by server' };
    }

    const nextOwned = Array.from(
      new Set([...DEFAULT_FREE_OWNED_ITEMS, ...(parsed.ownedItems || [...owned, itemId])]),
    );
    const category = isMilestoneAvatar ? 'avatar' : item?.category;
    const patch = {
      ownedItems: nextOwned,
      equippedCue: parsed.equippedCue || (category === 'cue' ? itemId : base.equippedCue),
      equippedTable: parsed.equippedTable || (category === 'table' ? itemId : base.equippedTable),
      equippedVenue: parsed.equippedVenue || (category === 'venue' ? itemId : base.equippedVenue || 'venue_billiard_cafe'),
      equippedEffect: parsed.equippedEffect || (category === 'effect' ? itemId : base.equippedEffect),
      avatar: parsed.equippedAvatar || (category === 'avatar' ? itemId : base.avatar),
      ...(category === 'avatar' ? { customAvatarUrl: '' } : {}),
      frame: parsed.equippedFrame || (category === 'frame' ? itemId : base.frame),
    };
    saveLocalSupabaseExtras(base.uid, patch);

    return {
      ok: true,
      profile: {
        ...base,
        ownedItems: nextOwned,
        equippedCue: patch.equippedCue,
        equippedTable: patch.equippedTable,
        equippedVenue: patch.equippedVenue,
        equippedEffect: patch.equippedEffect,
        avatar: patch.avatar,
        customAvatarUrl: category === 'avatar' ? '' : base.customAvatarUrl,
        frame: patch.frame,
        updatedAt: new Date().toISOString(),
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: extractSupabaseErrorInfo(err).message || 'Network error while equipping item',
    };
  }
}

export async function equipProfileBackgroundViaSupabase(
  backgroundId: string,
  currentProfile?: UserProfile,
): Promise<{ ok: true; profile: UserProfile } | { ok: false; error: string }> {
  const base = await resolveCurrentProfileSnapshot(currentProfile);
  if (!base || !supabase || !isSupabaseSessionActive()) {
    return { ok: false, error: 'Not signed in' };
  }
  if (!isValidProfileBackgroundId(backgroundId)) {
    return { ok: false, error: 'Invalid profile background' };
  }

  try {
    const { data, error } = await supabase.rpc('equip_profile_background', {
      p_background_id: backgroundId,
    });
    if (error) {
      const info = extractSupabaseErrorInfo(error);
      if (isMissingColumnOrRpcError(error)) {
        return {
          ok: false,
          error: 'Background equip requires running the Supabase migration SQL first.',
        };
      }
      return { ok: false, error: info.message || 'Failed to equip profile background' };
    }

    const parsed = parseEquipBackgroundPayload(data);
    if (!parsed.ok || !parsed.activeBackground) {
      return { ok: false, error: parsed.error || 'Background equip rejected by server' };
    }

    const nextOwned = parsed.ownedBackgrounds || normalizeOwnedBackgrounds(base.ownedBackgrounds);
    const nextEquipped = resolveEquippedBackground(parsed.activeBackground, nextOwned);
    saveLocalSupabaseExtras(base.uid, {
      equippedBackground: nextEquipped,
      ownedBackgrounds: nextOwned,
    });

    return {
      ok: true,
      profile: {
        ...base,
        equippedBackground: nextEquipped,
        ownedBackgrounds: nextOwned,
        updatedAt: new Date().toISOString(),
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: extractSupabaseErrorInfo(err).message || 'Network error while equipping background',
    };
  }
}

export async function claimTierRewardViaSupabase(
  tier: RankTier,
  currentProfile?: UserProfile,
): Promise<
  | {
      ok: true;
      reward: RankTierReward;
      grantedItemIds: string[];
      catchupItemIds: string[];
      grantedBackgroundIds: ProfileBackgroundId[];
      profile: UserProfile;
    }
  | { ok: false; error: string }
> {
  const base = await resolveCurrentProfileSnapshot(currentProfile);
  if (!base || !supabase || !isSupabaseSessionActive()) {
    return { ok: false, error: 'Not signed in' };
  }

  try {
    const { data, error } = await supabase.rpc('claim_rank_tier_reward', {
      p_tier: tier,
    });

    if (error) {
      const info = extractSupabaseErrorInfo(error);
      if (isMissingColumnOrRpcError(error)) {
        return {
          ok: false,
          error: 'Tier reward claim requires applying Supabase migration 20261130000000_zenn_economy_ranked_and_rewards.sql first.',
        };
      }
      return { ok: false, error: info.message || 'Failed to verify tier reward claim on server' };
    }

    const parsed = parseClaimTierRewardPayload(data);
    if (!parsed.ok) {
      return { ok: false, error: parsed.error || 'Tier reward claim rejected by server' };
    }

    const reward = getRankTierReward(tier);
    const directIds = getTierRewardItemIds(tier);
    const prevOwnedSet = new Set(base.ownedItems || []);
    const fallbackGranted = directIds.filter((id) => !prevOwnedSet.has(id));
    const fallbackCatchup =
      tier === 'Grandmaster'
        ? getGrandmasterCatchupPack().itemIds.filter((id) => !directIds.includes(id) && !prevOwnedSet.has(id))
        : [];
    const grantedItemIds = parsed.grantedItems ?? fallbackGranted;
    const catchupItemIds = parsed.catchupItems ?? fallbackCatchup;

    const mergedTierItems =
      tier === 'Grandmaster'
        ? getGrandmasterCatchupPack().itemIds
        : directIds;
    const nextOwnedItems = Array.from(
      new Set([...(parsed.ownedItems || []), ...(base.ownedItems || []), ...mergedTierItems]),
    );
    const prevBgsSet = new Set(base.ownedBackgrounds || ['bg_starter']);
    const nextOwnedBackgrounds =
      parsed.ownedBackgrounds ??
      normalizeOwnedBackgrounds([
        ...(base.ownedBackgrounds || []),
        reward.backgroundId,
        ...(tier === 'Grandmaster' ? getGrandmasterCatchupPack().backgroundIds : []),
      ]);
    const grantedBackgroundIds = nextOwnedBackgrounds.filter((bg) => !prevBgsSet.has(bg));
    const nextClaimed =
      parsed.claimedTierRewards ??
      normalizeClaimedTierRewards([...(base.claimedTierRewards || []), tier]);
    const nextCoins =
      typeof parsed.coins === 'number'
        ? parsed.coins
        : Math.max(0, base.coins + (parsed.coinsAwarded ?? reward.coins));
    const nextPeak = Math.max(
      base.rankPoints ?? 0,
      base.highestRankPoints ?? 0,
      parsed.highestRankPoints ?? 0,
    );

    saveLocalSupabaseExtras(base.uid, {
      coinDelta: 0,
      ownedItems: nextOwnedItems,
      ownedBackgrounds: nextOwnedBackgrounds,
      claimedTierRewards: nextClaimed,
      highestRankPoints: nextPeak,
    });

    return {
      ok: true,
      reward,
      grantedItemIds,
      catchupItemIds,
      grantedBackgroundIds,
      profile: {
        ...base,
        coins: nextCoins,
        ownedItems: nextOwnedItems,
        ownedBackgrounds: nextOwnedBackgrounds,
        equippedBackground: resolveEquippedBackground(
          parsed.activeBackground ?? base.equippedBackground,
          nextOwnedBackgrounds,
        ),
        claimedTierRewards: nextClaimed,
        highestRankPoints: nextPeak,
        updatedAt: new Date().toISOString(),
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: extractSupabaseErrorInfo(err).message || 'Network error while claiming tier reward',
    };
  }
}

export async function startQuickAiMatchViaSupabase(params: {
  matchId: string;
  entryFee: number;
  gameVariant: GameVariant;
}): Promise<{ ok: boolean; coins?: number; code?: string; error?: string }> {
  if (!supabase || !isSupabaseSessionActive()) {
    return { ok: true };
  }
  try {
    const { data, error } = await supabase.rpc('start_quick_ai_match', {
      p_match_id: params.matchId,
      p_stake: Math.max(0, Math.floor(params.entryFee || 0)),
      p_ball_mode: params.gameVariant === '9ball' ? '9_ball' : '8_ball',
    });
    if (error) {
      if (isMissingColumnOrRpcError(error)) {
        return { ok: true };
      }
      const info = extractSupabaseErrorInfo(error);
      return { ok: false, code: info.code || undefined, error: info.message || 'Could not start Quick Match.' };
    }
    const rec = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
    if (rec.ok === false) {
      return {
        ok: false,
        code: typeof rec.code === 'string' ? rec.code : undefined,
        error: typeof rec.error === 'string' ? rec.error : 'Not enough coins for this table stake.',
        coins: typeof rec.coins === 'number' ? Math.max(0, Math.floor(rec.coins)) : undefined,
      };
    }
    const user = await getCurrentSupabaseUser();
    if (user?.id) {
      saveLocalSupabaseExtras(user.id, { coinDelta: 0 });
    }
    return {
      ok: true,
      coins: typeof rec.coins === 'number' ? Math.max(0, Math.floor(rec.coins)) : undefined,
    };
  } catch (err) {
    return { ok: false, error: extractSupabaseErrorInfo(err).message || 'Failed to register Quick Match session.' };
  }
}

export async function recordQuickAiMatchViaSupabase(params: {
  matchId: string;
  sessionId?: string;
  won: boolean;
  entryFee: number;
  shots: number;
  duration: number;
  opponentName: string;
  opponentAvatar: string;
  opponentRating: number;
  gameVariant: GameVariant;
  gameMode?: 'practice' | 'quick_match' | 'private_room';
  currentProfile?: UserProfile;
}): Promise<{
  ok: boolean;
  alreadySettled?: boolean;
  xpEarned?: number;
  coinsEarned?: number;
  baseCoinsEarned?: number;
  betCoinsWon?: number;
  ratingDelta?: number;
  profile?: UserProfile;
  error?: string;
}> {
  const base = await resolveCurrentProfileSnapshot(params.currentProfile);
  if (!base) return { ok: false, error: 'Not signed in' };

  const cleanFee = Math.max(0, Math.floor(params.entryFee || 0));
  const cleanShots = Math.max(0, Math.floor(params.shots || 0));
  const cleanDuration = Math.max(0, Math.floor(params.duration || 0));
  // Quick Match / Friend Match / Practice never grant Account XP
  const xpEarned = 0;
  const ratingDelta = cleanShots > 0 ? (params.won ? 14 : -7) : 0;
  const prevExtras = loadLocalSupabaseExtras(base.uid);
  const stats =
    cleanShots > 0
      ? applyCompletedMatchToStats(base.stats, {
          variant: params.gameVariant,
          isRanked: false,
          isBotOpponent: true,
          won: params.won,
        })
      : base.stats;

  let nextCoins = base.coins;
  let coinsEarned = 0;
  let baseCoinsEarned = 0;
  let betCoinsWon = 0;
  let syncedWallet = false;
  let alreadySettled = false;

  if (supabase && isSupabaseSessionActive()) {
    try {
      const ballMode = params.gameVariant === '9ball' ? '9_ball' : '8_ball';
      let rpcRes = await supabase.rpc('record_quick_ai_match', {
        p_match_id: params.matchId,
        p_won: params.won,
        p_stake: cleanFee,
        p_shots: cleanShots,
        p_ball_mode: ballMode,
        p_session_id: params.sessionId ?? params.matchId,
        p_duration: cleanDuration,
      });

      if (rpcRes.error && isMissingColumnOrRpcError(rpcRes.error)) {
        rpcRes = await supabase.rpc('record_quick_ai_match', {
          p_match_id: params.matchId,
          p_won: params.won,
          p_stake: cleanFee,
          p_shots: cleanShots,
          p_ball_mode: ballMode,
        });
      }

      if (rpcRes.error) {
        if (!isMissingColumnOrRpcError(rpcRes.error)) {
          return {
            ok: false,
            error: extractSupabaseErrorInfo(rpcRes.error).message || 'Quick Match settlement failed',
          };
        }
      } else if (rpcRes.data && typeof rpcRes.data === 'object') {
        const rec = rpcRes.data as Record<string, unknown>;
        if (rec.ok === false) {
          return {
            ok: false,
            error: typeof rec.error === 'string' && rec.error ? rec.error : 'Quick Match settlement rejected by server',
          };
        }
        if (rec.ok === true) {
          alreadySettled = Boolean(rec.already_settled);
          if (typeof rec.coins === 'number') {
            nextCoins = Math.max(0, Math.floor(rec.coins));
            syncedWallet = true;
          }
          if (typeof rec.bet_pot_won === 'number') {
            betCoinsWon = Math.max(0, Math.floor(rec.bet_pot_won));
          }
          if (typeof rec.base_coins_delta === 'number') {
            baseCoinsEarned = Math.max(0, Math.floor(rec.base_coins_delta));
          }
          if (typeof rec.coins_delta === 'number') {
            coinsEarned = Math.max(0, Math.floor(rec.coins_delta));
          } else {
            coinsEarned = baseCoinsEarned + betCoinsWon;
          }
          if (typeof rec.base_coins_delta !== 'number') {
            baseCoinsEarned = Math.max(0, coinsEarned - betCoinsWon);
          }
        }
      }
    } catch (err) {
      return {
        ok: false,
        error: extractSupabaseErrorInfo(err).message || 'Network error settling Quick Match',
      };
    }
  }

  const shouldIncrementStats = cleanShots > 0 && !alreadySettled;
  const nextRating = shouldIncrementStats ? Math.max(400, base.rating + ratingDelta) : base.rating;
  const nextWins = base.wins + (shouldIncrementStats && params.won ? 1 : 0);
  const nextLosses = base.losses + (shouldIncrementStats && !params.won ? 1 : 0);
  const nextMatches = base.matches + (shouldIncrementStats ? 1 : 0);
  const nextStats = shouldIncrementStats ? stats : base.stats;

  saveLocalSupabaseExtras(base.uid, {
    coinDelta: syncedWallet ? 0 : (prevExtras.coinDelta || 0),
    rating: nextRating,
    wins: nextWins,
    losses: nextLosses,
    matches: nextMatches,
    stats: nextStats,
  });

  const updated: UserProfile = {
    ...base,
    coins: nextCoins,
    rating: nextRating,
    wins: nextWins,
    losses: nextLosses,
    matches: nextMatches,
    stats: nextStats,
    updatedAt: new Date().toISOString(),
  };

  return {
    ok: true,
    alreadySettled,
    xpEarned,
    coinsEarned,
    baseCoinsEarned,
    betCoinsWon,
    ratingDelta: shouldIncrementStats ? ratingDelta : 0,
    profile: updated,
  };
}

export async function settleNonRankedMatchViaSupabase(params: {
  matchId: string;
  won: boolean;
  shots: number;
  duration: number;
  opponentName: string;
  opponentAvatar: string;
  opponentRating: number;
  isBot?: boolean;
  gameVariant?: GameVariant;
  currentProfile?: UserProfile;
}): Promise<{
  ok: boolean;
  xpEarned?: number;
  coinsEarned?: number;
  baseCoinsEarned?: number;
  betCoinsWon?: number;
  ratingDelta?: number;
  profile?: UserProfile;
  error?: string;
}> {
  return recordQuickAiMatchViaSupabase({
    matchId: params.matchId,
    won: params.won,
    entryFee: 0,
    shots: params.shots,
    duration: params.duration,
    opponentName: params.opponentName,
    opponentAvatar: params.opponentAvatar,
    opponentRating: params.opponentRating,
    gameVariant: params.gameVariant || '8ball',
    currentProfile: params.currentProfile,
  });
}

export interface SupabaseLeaderboardEntry {
  uid: string;
  playerId: string;
  username: string;
  avatar: string;
  customAvatarUrl?: string;
  frame: string;
  level: number;
  rating: number;
  rankPoints: number;
  wins: number;
  losses: number;
  matches: number;
  online: boolean;
}

export interface SupabaseMatchHistoryEntry {
  matchId: string;
  opponentName: string;
  opponentAvatar: string;
  result: 'win' | 'loss';
  shots: number;
  duration: number;
  xpEarned: number;
  coinsEarned: number;
  ratingDelta: number;
  createdAt: string;
  gameMode?: string;
  ballMode?: string;
}

export async function fetchSupabaseLeaderboard(
  limitCount = 30,
): Promise<SupabaseLeaderboardEntry[]> {
  if (!supabase || !isSupabaseSessionActive()) return [];
  try {
    let data: Array<Record<string, unknown>> | null = null;
    try {
      const rpcRes = await supabase.rpc('get_real_registered_players', {
        p_limit: Math.max(40, Math.min(150, limitCount * 3)),
      });
      if (!rpcRes.error && Array.isArray(rpcRes.data)) {
        data = rpcRes.data as Array<Record<string, unknown>>;
      }
    } catch {
      // Optional RPC not deployed yet; fall back cleanly
    }

    if (!data) {
      const res = await supabase
        .from('profiles')
        .select('user_id, player_id, display_name, avatar_url, rank_tier, rank_division, rank_points, created_at')
        .order('rank_points', { ascending: false })
        .limit(Math.max(50, Math.min(150, limitCount * 3)));
      if (res.error || !res.data) return [];
      data = res.data as Array<Record<string, unknown>>;
    }

    const entries: SupabaseLeaderboardEntry[] = [];
    for (const row of data) {
      const mapped = mapProfileRowToUserProfile(row);
      if (!isRealRegisteredPlayer(mapped)) continue;
      entries.push({
        uid: mapped.uid,
        playerId: mapped.playerId,
        username: mapped.username,
        avatar: mapped.avatar,
        customAvatarUrl: mapped.customAvatarUrl || '',
        frame: mapped.frame,
        level: mapped.level,
        rating: mapped.rating,
        rankPoints: mapped.rankPoints ?? 0,
        wins: mapped.wins,
        losses: mapped.losses,
        matches: mapped.matches,
        online: Boolean(mapped.online),
      });
    }
    return entries.slice(0, limitCount);
  } catch {
    return [];
  }
}

export async function fetchSupabaseMatchHistory(
  uid: string,
  limitCount = 20,
): Promise<SupabaseMatchHistoryEntry[]> {
  if (!supabase || !isSupabaseSessionActive() || !uid) return [];
  try {
    let data: Array<Record<string, unknown>> | null = null;
    const withAppMatch = await supabase
      .from('match_results')
      .select(
        'match_id, app_match_id, room_id, player_id, opponent_type, opponent_user_id, ball_mode, game_mode, won, rank_points_change, finished_at',
      )
      .eq('player_id', uid)
      .order('finished_at', { ascending: false })
      .limit(limitCount);

    if (withAppMatch.error) {
      const baseRes = await supabase
        .from('match_results')
        .select('match_id, room_id, player_id, opponent_type, opponent_user_id, ball_mode, game_mode, won, rank_points_change, finished_at')
        .eq('player_id', uid)
        .order('finished_at', { ascending: false })
        .limit(limitCount);
      if (baseRes.error || !baseRes.data) return [];
      data = baseRes.data as Array<Record<string, unknown>>;
    } else {
      data = (withAppMatch.data as Array<Record<string, unknown>> | null) ?? null;
    }

    if (!data || data.length === 0) return [];

    const oppIds = Array.from(
      new Set(
        data
          .map((d) => String(d.opponent_user_id || ''))
          .filter(Boolean),
      ),
    );
    const oppMap = new Map<string, { display_name: string; avatar_url: string }>();
    if (oppIds.length > 0) {
      const { data: oppRows } = await supabase
        .from('profiles')
        .select('user_id, display_name, avatar_url')
        .in('user_id', oppIds);
      for (const r of oppRows || []) {
        oppMap.set(String(r.user_id), {
          display_name: String(r.display_name || 'Opponent'),
          avatar_url: String(r.avatar_url || 'avatar_ace'),
        });
      }
    }

    return data.map((d) => {
      const opp = oppMap.get(String(d.opponent_user_id || ''));
      const won = Boolean(d.won);
      const isBotOpp = String(d.opponent_type || '').toLowerCase() === 'bot';
      const gameMode = d.game_mode ? String(d.game_mode) : undefined;
      return {
        matchId: String(d.app_match_id || d.match_id || ''),
        opponentName: opp?.display_name || (isBotOpp ? 'Calibrated Bot' : 'Opponent'),
        opponentAvatar: opp?.avatar_url && opp.avatar_url.startsWith('avatar_') ? opp.avatar_url : 'avatar_ace',
        result: won ? 'win' : 'loss',
        shots: 0,
        duration: 0,
        xpEarned: gameMode === 'online_ranked' ? (won ? 120 : 45) : 0,
        coinsEarned: 0,
        ratingDelta: Number(d.rank_points_change || 0),
        createdAt: String(d.finished_at || ''),
        gameMode,
        ballMode: d.ball_mode ? String(d.ball_mode) : undefined,
      };
    });
  } catch {
    return [];
  }
}

export function getSupabaseAuthErrorMessage(error: unknown, lang: Language): string {
  const { code, message } = extractSupabaseErrorInfo(error);
  const combined = `${code} ${message}`.toLowerCase();

  if (combined.includes('not configured')) {
    return lang === 'id'
      ? 'Autentikasi Supabase belum dikonfigurasi. Lengkapi VITE_SUPABASE_URL dan VITE_SUPABASE_PUBLISHABLE_KEY terlebih dahulu.'
      : 'Supabase authentication is not configured yet. Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY first.';
  }
  if (combined.includes('anonymous_provider_disabled') || (combined.includes('anonymous') && combined.includes('disabled'))) {
    return lang === 'id'
      ? 'Anonymous sign-ins belum diaktifkan di Supabase Authentication Settings.'
      : 'Anonymous sign-ins are disabled in Supabase Authentication Settings.';
  }
  if (combined.includes('invalid login credentials') || combined.includes('invalid_credentials')) {
    return lang === 'id'
      ? 'Email atau password tidak sesuai.'
      : 'Invalid email or password.';
  }
  if (combined.includes('email not confirmed') || combined.includes('email_not_confirmed')) {
    return lang === 'id'
      ? 'Email Anda belum dikonfirmasi. Buka tautan verifikasi di kotak masuk email Anda terlebih dahulu.'
      : 'Email not confirmed yet. Open the verification link in your inbox first.';
  }
  if (combined.includes('user already registered') || combined.includes('already been registered') || combined.includes('user_already_exists')) {
    return lang === 'id'
      ? 'Email ini sudah terdaftar. Silakan masuk atau gunakan email lain.'
      : 'This email is already registered. Try signing in instead.';
  }
  if (combined.includes('password should be at least') || combined.includes('weak_password')) {
    return lang === 'id'
      ? 'Password terlalu lemah. Gunakan minimal 6 karakter.'
      : 'Password is too weak. Please use at least 6 characters.';
  }
  if (combined.includes('invalid format') || combined.includes('unable to validate email') || combined.includes('invalid_email')) {
    return lang === 'id'
      ? 'Format alamat email tidak valid.'
      : 'Please enter a valid email address.';
  }
  if (combined.includes('rate limit') || combined.includes('over_email_send_rate_limit') || combined.includes('429')) {
    return lang === 'id'
      ? 'Terlalu banyak percobaan dalam waktu singkat. Tunggu sebentar lalu coba lagi.'
      : 'Too many requests. Please wait a moment and try again.';
  }
  if (combined.includes('provider is not enabled') || combined.includes('unsupported provider')) {
    return lang === 'id'
      ? 'Login Google belum diaktifkan pada proyek Supabase Auth Anda.'
      : 'Google sign-in provider is not enabled in your Supabase Auth settings yet.';
  }
  if (
    combined.includes('403') ||
    combined.includes('access_denied') ||
    combined.includes('org_internal') ||
    combined.includes('unable to exchange external code')
  ) {
    return lang === 'id'
      ? 'Google Login ditolak (403). Periksa Google Cloud Console (Test Users / Publish App & Redirect URI https://quvhqhgbxcdrjebniesm.supabase.co/auth/v1/callback), Client ID/Secret di Supabase, serta URL Preview di Supabase Auth Redirect URLs.'
      : 'Google Login blocked (403). Verify Google OAuth Consent Screen (Test Users / In Production), Redirect URI https://quvhqhgbxcdrjebniesm.supabase.co/auth/v1/callback, Client ID/Secret in Supabase, and this Preview URL in Supabase Auth Redirect URLs.';
  }
  if (combined.includes('redirect_uri_mismatch') || combined.includes('redirect_to')) {
    return lang === 'id'
      ? 'URL Callback atau Redirect tidak cocok. Pastikan Redirect URL Supabase dan callback Google Cloud Console sudah sesuai.'
      : 'Redirect URI mismatch. Ensure Supabase Auth Redirect URLs and Google Cloud Console callback URI match exactly.';
  }
  if (combined.includes('failed to fetch') || combined.includes('network')) {
    return lang === 'id'
      ? 'Koneksi ke server Supabase Auth gagal. Periksa internet Anda.'
      : 'Network error while connecting to Supabase Auth. Check your connection.';
  }

  return message
    ? message
    : lang === 'id'
      ? `Gagal masuk ke akun (${code || 'auth-error'}). Silakan coba lagi.`
      : `Sign in failed (${code || 'auth-error'}). Please try again.`;
}

export type { OnlineMatchSettlementResult };

export async function invokeRankedReferee(
  action: RankedRefereeAction,
  params: RankedRefereeRequestParams,
): Promise<RankedRefereeNormalizedState> {
  if (!supabase || !SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY || !isSupabaseSessionActive()) {
    return parseRankedRefereeResponse(
      { ok: false, code: 'UNAUTHORIZED', error: 'Supabase session is not active.' },
      params.matchId,
    );
  }

  // Generate stable action_id ONCE so transient retries keep identical idempotency token
  const stableActionId =
    action === 'state' ? undefined : (params.actionId || '').trim() || createRefereeActionId();
  let body: Record<string, unknown>;
  try {
    body = buildRefereeActionPayload(action, {
      ...params,
      ...(stableActionId ? { actionId: stableActionId } : {}),
    });
  } catch (err) {
    return parseRankedRefereeResponse(
      {
        ok: false,
        code: 'INVALID_REQUEST',
        error: err instanceof Error ? err.message : 'Invalid referee payload',
      },
      params.matchId,
    );
  }

  const endpointUrl = `${SUPABASE_URL.replace(/\/+$/, '')}/functions/v1/ranked-referee`;
  const timeoutMs = action === 'state' ? 8_000 : 10_000;
  const maxAttempts = action === 'state' ? 2 : 2;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const token = await getSupabaseAccessToken();
    if (!token) {
      return parseRankedRefereeResponse(
        { ok: false, code: 'UNAUTHORIZED', error: 'Ranked JWT session expired.' },
        params.matchId,
      );
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(endpointUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: SUPABASE_PUBLISHABLE_KEY,
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      let parsedBody: Record<string, unknown> | null = null;
      try {
        const text = await response.text();
        if (text) {
          const obj = JSON.parse(text);
          if (obj && typeof obj === 'object') {
            parsedBody = obj as Record<string, unknown>;
          }
        }
      } catch {
        // Ignore non-JSON body
      }

      if (response.ok) {
        return parseRankedRefereeResponse(parsedBody || { ok: true }, params.matchId);
      }

      const combinedPayload: Record<string, unknown> = {
        ok: false,
        ...(parsedBody || {}),
        error: String(
          parsedBody?.error ||
            parsedBody?.message ||
            `Ranked referee HTTP ${response.status}`,
        ),
        code: String(
          parsedBody?.code ||
            parsedBody?.error_code ||
            (response.status === 401 ? 'UNAUTHORIZED' : `HTTP_${response.status}`),
        ),
      };

      const normalized = parseRankedRefereeResponse(combinedPayload, params.matchId);

      // Never retry SEQUENCE_CONFLICT with stale expected_seq; caller must call `state` to resync
      if (isSequenceConflictCode(normalized.code, normalized.error)) {
        return normalized;
      }

      if (attempt < maxAttempts && isTransientRefereeError(normalized.code, normalized.error)) {
        await new Promise((resolve) => setTimeout(resolve, 300 * attempt));
        continue;
      }

      return normalized;
    } catch (err) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      if (isAbort) {
        return parseRankedRefereeResponse(
          {
            ok: false,
            code: 'TIMEOUT',
            error: `Ranked referee timed out after ${Math.round(timeoutMs / 1000)}s.`,
          },
          params.matchId,
        );
      }
      const info = extractSupabaseErrorInfo(err);
      if (attempt < maxAttempts && isTransientRefereeError(info.code, info.message)) {
        await new Promise((resolve) => setTimeout(resolve, 300 * attempt));
        continue;
      }
      return parseRankedRefereeResponse(
        {
          ok: false,
          code: info.code || 'NETWORK_ERROR',
          error: info.message || 'Network error calling ranked-referee',
        },
        params.matchId,
      );
    } finally {
      clearTimeout(timer);
    }
  }

  return parseRankedRefereeResponse(
    { ok: false, code: 'NETWORK_ERROR', error: 'Ranked referee unreachable' },
    params.matchId,
  );
}

export async function settleOnlineMatchViaSupabase(params: {
  matchId: string;
  winnerSlot: 'A' | 'B';
  winReason: string;
  shots: number;
  duration: number;
  isBot: boolean;
}): Promise<OnlineMatchSettlementResult> {
  if (!supabase || !isSupabaseSessionActive()) {
    return { ok: false, error: 'Supabase session not active' };
  }
  try {
    const { data, error } = await supabase.rpc('settle_online_match_result', {
      p_match_id: params.matchId,
      p_winner_slot: params.winnerSlot,
      p_win_reason: params.winReason,
      p_shots: Math.max(0, Math.floor(params.shots || 0)),
      p_duration: Math.max(1, Math.floor(params.duration)),
      p_is_bot: params.isBot,
    });
    if (error) {
      const info = extractSupabaseErrorInfo(error);
      return { ok: false, code: info.code || undefined, error: info.message || 'Settlement RPC error' };
    }
    return parseOnlineMatchSettlementPayload(data || {});
  } catch (err) {
    return { ok: false, error: extractSupabaseErrorInfo(err).message || 'Network settlement error' };
  }
}

export async function loginWithGoogle(): Promise<void> {
  if (!supabase) {
    throw new Error('Supabase is not configured in this environment.');
  }
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: getAuthRedirectUrl(),
      queryParams: {
        prompt: 'select_account',
      },
    },
  });
  if (error) {
    throw error;
  }
}

export async function loginWithEmail(email: string, password: string): Promise<User> {
  if (!supabase) {
    throw new Error('Supabase is not configured in this environment.');
  }
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
  if (!data.user) throw new Error('No user returned from Supabase login.');
  cachedSession = data.session ?? cachedSession;
  return data.user;
}

export async function registerWithEmail(
  email: string,
  password: string,
  displayName?: string,
): Promise<{ user: User | null; session: Session | null; needsEmailConfirmation: boolean }> {
  if (!supabase) {
    throw new Error('Supabase is not configured in this environment.');
  }
  const cleanDisplay = (displayName || '').trim().slice(0, 24);
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      emailRedirectTo: getAuthRedirectUrl(),
      data: cleanDisplay.length >= 2 ? { full_name: cleanDisplay, username: cleanDisplay } : undefined,
    },
  });
  if (error) throw error;
  cachedSession = data.session ?? cachedSession;
  return {
    user: data.user ?? null,
    session: data.session ?? null,
    needsEmailConfirmation: Boolean(data.user && !data.session),
  };
}

export async function resetPassword(email: string): Promise<void> {
  if (!supabase) {
    throw new Error('Supabase is not configured in this environment.');
  }
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: getAuthRedirectUrl(),
  });
  if (error) throw error;
}

export async function loginAnonymouslySupabase(): Promise<User> {
  if (!supabase) {
    throw new Error('Supabase is not configured in this environment.');
  }
  const { data, error } = await supabase.auth.signInAnonymously();
  if (error) throw error;
  if (!data.user) throw new Error('No guest user returned from Supabase.');
  cachedSession = data.session ?? cachedSession;
  return data.user;
}

export async function logoutSupabase(): Promise<void> {
  cachedSession = null;
  if (!supabase) return;
  await supabase.auth.signOut();
}
