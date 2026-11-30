import type { AuthProviderType, PlayerLocation, UserProfile } from '../game/types.ts';
import {
  evaluatePlayerProximity,
  isRealRegisteredPlayer,
  sanitizePlayerLocation,
  sortPlayersByProximity,
} from '../game/location.ts';
import { formatPlayerId, matchesPlayerIdQuery, stripPlayerId } from '../game/playerId.ts';
import { getCurrentSupabaseUser, isSupabaseSessionActive, supabase } from './supabase.ts';
import { mapProfileRowToUserProfile } from './supabaseHelpers.ts';

export interface SupabaseFriendPlayer {
  uid: string;
  playerId: string;
  username: string;
  authProvider?: AuthProviderType;
  avatar: string;
  customAvatarUrl?: string;
  frame: string;
  level: number;
  rating: number;
  rankPoints?: number;
  online: boolean;
  location?: PlayerLocation;
  distanceKm?: number | null;
  sameRegion?: boolean;
  locationLabel?: string;
}

export interface SupabaseFriendEntry {
  friendshipId: string;
  status: 'pending' | 'accepted';
  direction: 'incoming' | 'outgoing';
  player: SupabaseFriendPlayer;
}

const PROFILE_COLUMNS =
  'user_id, player_id, display_name, avatar_url, rank_tier, rank_division, rank_points, created_at';

function toFriendPlayer(
  uid: string,
  p: Partial<UserProfile>,
  selfLocation?: PlayerLocation,
): SupabaseFriendPlayer {
  const location = sanitizePlayerLocation(p.location);
  const base: SupabaseFriendPlayer = {
    uid,
    playerId: formatPlayerId(p.playerId || ''),
    username: p.username || 'Player',
    authProvider: p.authProvider,
    avatar: p.avatar || 'avatar_ace',
    customAvatarUrl: typeof p.customAvatarUrl === 'string' ? p.customAvatarUrl : '',
    frame: p.frame || 'frame_bronze',
    level: typeof p.level === 'number' ? p.level : 1,
    rating: typeof p.rating === 'number' ? p.rating : 1000,
    rankPoints: typeof p.rankPoints === 'number' ? p.rankPoints : 0,
    online: Boolean(p.online),
    location,
  };
  return evaluatePlayerProximity(base, selfLocation);
}

export async function fetchSupabaseRecommendedPlayers(
  currentUid: string,
  searchQuery: string = '',
  selfLocation?: PlayerLocation,
): Promise<SupabaseFriendPlayer[]> {
  if (!supabase || !isSupabaseSessionActive()) return [];
  const trimmedQuery = searchQuery.trim();
  const qLower = trimmedQuery.toLowerCase();
  const digits = stripPlayerId(trimmedQuery);

  const list: SupabaseFriendPlayer[] = [];
  const seen = new Set<string>();

  // Exact 9-digit unhyphenated Player ID lookup (live DB stores e.g. "989700703")
  if (digits.length === 9 && !/[a-zA-Z]/.test(trimmedQuery)) {
    const { data: exactRows } = await supabase
      .from('profiles')
      .select(PROFILE_COLUMNS)
      .eq('player_id', digits)
      .limit(5);

    if (exactRows) {
      for (const row of exactRows) {
        const mapped = mapProfileRowToUserProfile(row as Record<string, unknown>);
        if (mapped.uid === currentUid || seen.has(mapped.uid)) continue;
        if (!isRealRegisteredPlayer(mapped)) continue;
        seen.add(mapped.uid);
        list.push(toFriendPlayer(mapped.uid, mapped, selfLocation));
      }
    }
  }

  // Try server RPC that excludes anonymous auth users if deployed; fallback gracefully to profiles table
  let rows: Array<Record<string, unknown>> | null = null;
  try {
    const rpcRes = await supabase.rpc('get_real_registered_players', { p_limit: 120 });
    if (!rpcRes.error && Array.isArray(rpcRes.data)) {
      rows = rpcRes.data as Array<Record<string, unknown>>;
    }
  } catch {
    // RPC not deployed yet; fall back to direct profiles query
  }

  if (!rows) {
    const { data, error } = await supabase
      .from('profiles')
      .select(PROFILE_COLUMNS)
      .neq('user_id', currentUid)
      .order('created_at', { ascending: false })
      .limit(150);

    if (error || !data) return sortPlayersByProximity(list);
    rows = data as Array<Record<string, unknown>>;
  }

  for (const row of rows) {
    const mapped = mapProfileRowToUserProfile(row);
    if (!mapped.uid || mapped.uid === currentUid || seen.has(mapped.uid)) continue;
    if (!isRealRegisteredPlayer(mapped)) continue;
    const p = toFriendPlayer(mapped.uid, mapped, selfLocation);
    if (
      !trimmedQuery ||
      p.username.toLowerCase().includes(qLower) ||
      matchesPlayerIdQuery(p.playerId, trimmedQuery)
    ) {
      seen.add(mapped.uid);
      list.push(p);
    }
    if (list.length >= 30) break;
  }

  return sortPlayersByProximity(list);
}

export async function fetchSupabaseFriends(currentUid: string): Promise<SupabaseFriendEntry[]> {
  if (!supabase || !isSupabaseSessionActive() || !currentUid) return [];

  const { data: rows, error } = await supabase
    .from('friend_requests')
    .select('request_id, sender_id, recipient_id, status, created_at')
    .or(`sender_id.eq.${currentUid},recipient_id.eq.${currentUid}`)
    .order('created_at', { ascending: false })
    .limit(80);

  if (error || !rows) return [];

  const activeRows = rows.filter(
    (row) => row.status === 'pending' || row.status === 'accepted',
  );

  const otherUids = Array.from(
    new Set(
      activeRows
        .map((row) =>
          String(row.sender_id) === currentUid ? String(row.recipient_id) : String(row.sender_id),
        )
        .filter(Boolean),
    ),
  );

  const profileMap = new Map<string, UserProfile>();
  if (otherUids.length > 0) {
    const { data: profileRows } = await supabase
      .from('profiles')
      .select(PROFILE_COLUMNS)
      .in('user_id', otherUids);
    for (const pRow of profileRows || []) {
      const uid = String(pRow.user_id || '');
      if (uid) {
        profileMap.set(uid, mapProfileRowToUserProfile(pRow as Record<string, unknown>, uid));
      }
    }
  }

  return activeRows.map((row): SupabaseFriendEntry => {
    const senderId = String(row.sender_id || '');
    const recipientId = String(row.recipient_id || '');
    const outgoing = senderId === currentUid;
    const otherUid = outgoing ? recipientId : senderId;
    const playerData = profileMap.get(otherUid) || {};

    return {
      friendshipId: String(row.request_id || ''),
      status: row.status === 'accepted' ? 'accepted' : 'pending',
      direction: outgoing ? 'outgoing' : 'incoming',
      player: toFriendPlayer(otherUid, playerData),
    };
  });
}

export async function sendSupabaseFriendRequest(
  currentUid: string,
  targetUid: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!supabase) {
    return { ok: false, error: 'Supabase is not configured.' };
  }
  const user = await getCurrentSupabaseUser();
  if (!user || user.id !== currentUid) {
    return { ok: false, error: 'Sign in with Google or Email to add cross-device friends.' };
  }
  if (!targetUid || targetUid === currentUid) {
    return { ok: false, error: 'Invalid friend target.' };
  }

  const { data: existing } = await supabase
    .from('friend_requests')
    .select('request_id, status')
    .or(
      `and(sender_id.eq.${currentUid},recipient_id.eq.${targetUid}),and(sender_id.eq.${targetUid},recipient_id.eq.${currentUid})`,
    )
    .in('status', ['pending', 'accepted'])
    .limit(1);

  if (existing && existing.length > 0) {
    return {
      ok: false,
      error: existing[0].status === 'accepted' ? 'Already friends!' : 'Friend request already pending.',
    };
  }

  const requestId =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : undefined;

  const insertPayload: Record<string, unknown> = {
    sender_id: currentUid,
    recipient_id: targetUid,
    status: 'pending',
  };
  if (requestId) insertPayload.request_id = requestId;

  const { error } = await supabase.from('friend_requests').insert(insertPayload);

  if (error) {
    return { ok: false, error: error.message || 'Could not send friend request.' };
  }
  return { ok: true };
}

export async function respondSupabaseFriendRequest(
  friendshipId: string,
  accept: boolean,
): Promise<void> {
  if (!supabase || !isSupabaseSessionActive() || !friendshipId) return;
  if (accept) {
    await supabase
      .from('friend_requests')
      .update({ status: 'accepted' })
      .eq('request_id', friendshipId);
    return;
  }
  const { error } = await supabase
    .from('friend_requests')
    .delete()
    .eq('request_id', friendshipId);
  if (error) {
    await supabase
      .from('friend_requests')
      .update({ status: 'declined' })
      .eq('request_id', friendshipId);
  }
}

export async function removeSupabaseFriendship(friendshipId: string): Promise<void> {
  if (!supabase || !isSupabaseSessionActive() || !friendshipId) return;
  const { error } = await supabase
    .from('friend_requests')
    .delete()
    .eq('request_id', friendshipId);
  if (error) {
    await supabase
      .from('friend_requests')
      .update({ status: 'declined' })
      .eq('request_id', friendshipId);
  }
}
