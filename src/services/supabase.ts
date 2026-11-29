import { createClient, type Session, type SupabaseClient, type User } from '@supabase/supabase-js';
import { isValidCustomAvatarUrl } from '../game/avatarCrop.ts';
import { isValidProfileBackgroundId, normalizeOwnedBackgrounds, resolveEquippedBackground } from '../game/backgrounds.ts';
import { DAILY_REWARD_SCHEDULE, DEFAULT_FREE_OWNED_ITEMS, SHOP_CATALOG } from '../game/constants.ts';
import { DEFAULT_KEY_BINDINGS, normalizeKeyBindings } from '../game/controls.ts';
import {
  getBrowserTimezoneRegion,
  isRealRegisteredPlayer,
  sanitizePlayerLocation,
} from '../game/location.ts';
import { generateRandomPlayerId, stripPlayerId } from '../game/playerId.ts';
import {
  applyCompletedMatchToStats,
  getRankTierReward,
  normalizeClaimedTierRewards,
  type RankTierReward,
} from '../game/rank.ts';
import type { GameVariant, PlayerLocation, RankTier, UserProfile, UserSettings } from '../game/types.ts';
import type { Language } from './i18n.ts';
import {
  extractSupabaseErrorInfo,
  loadLocalSupabaseExtras,
  mapProfileRowToUserProfile,
  mapSettingsRowToUserSettings,
  parseClaimTierRewardPayload,
  parseEnsureStarterStatePayload,
  parseEquipBackgroundPayload,
  parseOnlineMatchSettlementPayload,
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
  'user_id, player_id, display_name, avatar_url, rank_tier, rank_division, rank_points, active_background, owned_backgrounds, highest_rank_points, claimed_tier_rewards, created_at';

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

async function selectProfileRowWithFallback(uid: string): Promise<{
  row: Record<string, unknown> | null;
  error: { code?: string; message?: string } | null;
}> {
  if (!supabase) return { row: null, error: { message: 'Supabase unavailable' } };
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
            if (typeof parsed.highestRankPoints === 'number') {
              rowObj.highest_rank_points = parsed.highestRankPoints;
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
      if ((!currentDisplayName || currentDisplayName === 'Guest') && (cleanedPreferred || metaName || authProvider !== 'guest')) {
        targetDisplayName = sanitizeUsernameForRule(
          cleanedPreferred ||
            metaName ||
            (authProvider === 'guest' ? `Guest_${shortTag}` : user.email?.split('@')[0] || `Player_${shortTag}`),
        );
      } else if (cleanedPreferred && (!currentDisplayName || currentDisplayName === 'Guest')) {
        targetDisplayName = cleanedPreferred;
      }

      if (targetDisplayName && targetDisplayName !== currentDisplayName) {
        await supabase
          .from('profiles')
          .update({ display_name: targetDisplayName })
          .eq('user_id', user.id);
        existingRow.display_name = targetDisplayName;
      }

      await applyStarterRpcOnRow(existingRow);

      return mapProfileRowToUserProfile(existingRow as Record<string, unknown>, user.id, {
        walletCoins,
        authProvider,
        extras: loadLocalSupabaseExtras(user.id),
      });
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
    const rawName =
      preferredName ||
      metaName ||
      (authProvider === 'guest' ? `Guest_${shortTag}` : user.email?.split('@')[0] || `Player_${shortTag}`);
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
        return mapProfileRowToUserProfile(retryRow, user.id, {
          walletCoins,
          authProvider,
          extras: loadLocalSupabaseExtras(user.id),
        });
      }
      throw new Error(insertErr?.message || 'Failed to create Supabase player profile.');
    }

    await applyStarterRpcOnRow(insertedRow);

    return mapProfileRowToUserProfile(insertedRow as Record<string, unknown>, user.id, {
      walletCoins,
      authProvider,
      extras: loadLocalSupabaseExtras(user.id),
    });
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
  | { ok: true; rewardCoins: number; streak: number; profile: UserProfile }
  | { ok: false; error: string }
> {
  const base = await resolveCurrentProfileSnapshot(currentProfile);
  if (!base) return { ok: false, error: 'Not signed in' };

  const today = new Date().toISOString().slice(0, 10);
  if (base.lastDailyClaim === today) {
    return { ok: false, error: 'Already claimed today' };
  }
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const nextStreak = base.lastDailyClaim === yesterday ? base.dailyStreak + 1 : 1;
  const rewardCoins = DAILY_REWARD_SCHEDULE[(nextStreak - 1) % DAILY_REWARD_SCHEDULE.length];
  const prevExtras = loadLocalSupabaseExtras(base.uid);
  const nextCoinDelta = (prevExtras.coinDelta || 0) + rewardCoins;

  saveLocalSupabaseExtras(base.uid, {
    coinDelta: nextCoinDelta,
    dailyStreak: nextStreak,
    lastDailyClaim: today,
  });

  const updated: UserProfile = {
    ...base,
    coins: Math.max(0, base.coins + rewardCoins),
    dailyStreak: nextStreak,
    lastDailyClaim: today,
    updatedAt: new Date().toISOString(),
  };
  return { ok: true, rewardCoins, streak: nextStreak, profile: updated };
}

export async function purchaseShopItemViaSupabase(
  itemId: string,
  currentProfile?: UserProfile,
): Promise<{ ok: true; profile: UserProfile } | { ok: false; error: string }> {
  const base = await resolveCurrentProfileSnapshot(currentProfile);
  if (!base) return { ok: false, error: 'Not signed in' };

  const item = SHOP_CATALOG.find((i) => i.id === itemId);
  if (!item) return { ok: false, error: 'Item not found' };

  const owned = new Set([...DEFAULT_FREE_OWNED_ITEMS, ...(base.ownedItems || [])]);
  if (!owned.has(item.id) && item.unlockTier) {
    return { ok: false, error: 'Unlock via Ranked Tier Rewards' };
  }
  let coinCost = 0;
  if (!owned.has(item.id) && item.price > 0) {
    if (base.coins < item.price) {
      return { ok: false, error: 'Not enough coins' };
    }
    coinCost = item.price;
    owned.add(item.id);
  } else {
    owned.add(item.id);
  }

  const prevExtras = loadLocalSupabaseExtras(base.uid);
  const nextOwned = Array.from(owned);
  const patch = {
    ownedItems: nextOwned,
    coinDelta: (prevExtras.coinDelta || 0) - coinCost,
    equippedCue: item.category === 'cue' ? item.id : base.equippedCue,
    equippedTable: item.category === 'table' ? item.id : base.equippedTable,
    equippedVenue: item.category === 'venue' ? item.id : (base.equippedVenue || 'venue_billiard_cafe'),
    equippedEffect: item.category === 'effect' ? item.id : base.equippedEffect,
    avatar: item.category === 'avatar' ? item.id : base.avatar,
    frame: item.category === 'frame' ? item.id : base.frame,
  };
  saveLocalSupabaseExtras(base.uid, patch);

  return {
    ok: true,
    profile: {
      ...base,
      coins: Math.max(0, base.coins - coinCost),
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
}

export async function equipShopItemViaSupabase(
  itemId: string,
  currentProfile?: UserProfile,
): Promise<{ ok: true; profile: UserProfile } | { ok: false; error: string }> {
  const base = await resolveCurrentProfileSnapshot(currentProfile);
  if (!base) return { ok: false, error: 'Not signed in' };

  const item = SHOP_CATALOG.find((i) => i.id === itemId);
  if (!item) return { ok: false, error: 'Item not found' };

  const owned = new Set([...DEFAULT_FREE_OWNED_ITEMS, ...(base.ownedItems || [])]);
  if (!owned.has(item.id) && (item.price > 0 || item.unlockTier)) {
    return { ok: false, error: 'Item not owned yet' };
  }
  owned.add(item.id);

  const patch = {
    ownedItems: Array.from(owned),
    equippedCue: item.category === 'cue' ? item.id : base.equippedCue,
    equippedTable: item.category === 'table' ? item.id : base.equippedTable,
    equippedVenue: item.category === 'venue' ? item.id : (base.equippedVenue || 'venue_billiard_cafe'),
    equippedEffect: item.category === 'effect' ? item.id : base.equippedEffect,
    avatar: item.category === 'avatar' ? item.id : base.avatar,
    frame: item.category === 'frame' ? item.id : base.frame,
  };
  saveLocalSupabaseExtras(base.uid, patch);

  return {
    ok: true,
    profile: {
      ...base,
      ownedItems: patch.ownedItems,
      equippedCue: patch.equippedCue,
      equippedTable: patch.equippedTable,
      equippedVenue: patch.equippedVenue,
      equippedEffect: patch.equippedEffect,
      avatar: patch.avatar,
      frame: patch.frame,
      updatedAt: new Date().toISOString(),
    },
  };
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
  | { ok: true; reward: RankTierReward; profile: UserProfile }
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
          error: 'Tier reward claim requires applying the Supabase migration SQL first.',
        };
      }
      return { ok: false, error: info.message || 'Failed to verify tier reward claim on server' };
    }

    const parsed = parseClaimTierRewardPayload(data);
    if (!parsed.ok) {
      return { ok: false, error: parsed.error || 'Tier reward claim rejected by server' };
    }

    const reward = getRankTierReward(tier);
    const nextOwnedItems = Array.from(
      new Set([...(base.ownedItems || []), reward.avatarId, reward.frameId]),
    );
    const nextOwnedBackgrounds =
      parsed.ownedBackgrounds ??
      normalizeOwnedBackgrounds([...(base.ownedBackgrounds || []), reward.backgroundId]);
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
      ownedItems: nextOwnedItems,
      ownedBackgrounds: nextOwnedBackgrounds,
      claimedTierRewards: nextClaimed,
      highestRankPoints: nextPeak,
    });

    return {
      ok: true,
      reward,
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

export async function recordQuickAiMatchViaSupabase(params: {
  matchId: string;
  won: boolean;
  entryFee: number;
  shots: number;
  duration: number;
  opponentName: string;
  opponentAvatar: string;
  opponentRating: number;
  gameVariant: GameVariant;
  currentProfile?: UserProfile;
}): Promise<{
  ok: boolean;
  xpEarned?: number;
  coinsEarned?: number;
  ratingDelta?: number;
  profile?: UserProfile;
  error?: string;
}> {
  const base = await resolveCurrentProfileSnapshot(params.currentProfile);
  if (!base) return { ok: false, error: 'Not signed in' };

  const xpEarned = params.won ? 45 : 18;
  const coinsEarned = params.won ? Math.max(250, params.entryFee * 2) : 0;
  const ratingDelta = params.won ? 12 : -6;
  const prevExtras = loadLocalSupabaseExtras(base.uid);
  const nextXp = base.xp + xpEarned;
  const nextLevel = Math.max(1, 1 + Math.floor(nextXp / 150));
  const stats = applyCompletedMatchToStats(base.stats, {
    variant: params.gameVariant,
    isRanked: false,
    isBotOpponent: true,
    won: params.won,
  });

  const netCoinDelta = (prevExtras.coinDelta || 0) + coinsEarned - (params.won ? 0 : Math.min(base.coins, params.entryFee));
  const nextCoins = Math.max(0, base.coins + coinsEarned - (params.won ? 0 : Math.min(base.coins, params.entryFee)));

  saveLocalSupabaseExtras(base.uid, {
    coinDelta: netCoinDelta,
    xp: nextXp,
    level: nextLevel,
    rating: Math.max(400, base.rating + ratingDelta),
    wins: base.wins + (params.won ? 1 : 0),
    losses: base.losses + (params.won ? 0 : 1),
    matches: base.matches + 1,
    stats,
  });

  const updated: UserProfile = {
    ...base,
    coins: nextCoins,
    xp: nextXp,
    level: nextLevel,
    rating: Math.max(400, base.rating + ratingDelta),
    wins: base.wins + (params.won ? 1 : 0),
    losses: base.losses + (params.won ? 0 : 1),
    matches: base.matches + 1,
    stats,
    updatedAt: new Date().toISOString(),
  };

  return { ok: true, xpEarned, coinsEarned, ratingDelta, profile: updated };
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
    const { data, error } = await supabase
      .from('profiles')
      .select('user_id, player_id, display_name, avatar_url, rank_tier, rank_division, rank_points, created_at')
      .order('rank_points', { ascending: false })
      .limit(Math.max(20, Math.min(80, limitCount * 2)));

    if (error || !data) return [];

    const entries: SupabaseLeaderboardEntry[] = [];
    for (const row of data) {
      const mapped = mapProfileRowToUserProfile(row as Record<string, unknown>);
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
      return {
        matchId: String(d.app_match_id || d.match_id || ''),
        opponentName: opp?.display_name || (isBotOpp ? 'Calibrated Bot' : 'Opponent'),
        opponentAvatar: opp?.avatar_url && opp.avatar_url.startsWith('avatar_') ? opp.avatar_url : 'avatar_ace',
        result: won ? 'win' : 'loss',
        shots: 0,
        duration: 0,
        xpEarned: won ? 45 : 15,
        coinsEarned: 0,
        ratingDelta: Number(d.rank_points_change || 0),
        createdAt: String(d.finished_at || ''),
        gameMode: d.game_mode ? String(d.game_mode) : undefined,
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
      p_shots: Math.max(1, Math.floor(params.shots)),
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
