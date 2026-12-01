import type { RealtimeChannel } from '@supabase/supabase-js';
import { TURN_DURATION_MS } from '../game/constants.ts';
import { stripUndefinedDeep } from '../game/matchmakingSpin.ts';
import { createInitialRulesState, createRackForVariant } from '../game/rack.ts';
import { extractRoomCode } from '../game/roomCode.ts';
import type {
  BallState,
  GameVariant,
  MatchFormat,
  MatchRulesState,
  OnlineParticipantMeta,
  PlayerSlot,
  ShotInput,
  UserProfile,
} from '../game/types.ts';
import {
  getCurrentSupabaseUser,
  isSupabaseConfigured,
  isSupabaseSessionActive,
  supabase,
} from './supabase.ts';
import {
  extractSupabaseErrorInfo,
  isSupabaseRoomCodeError,
  mapProfileRowToUserProfile,
} from './supabaseHelpers.ts';

export interface SupabaseParticipant {
  uid: string;
  username: string;
  avatar: string;
  customAvatarUrl?: string;
  frame: string;
  level: number;
  rating: number;
  rankPoints?: number;
  equippedCue: string;
  equippedTable: string;
  equippedEffect: string;
  online: boolean;
  connected: boolean;
  isBot?: boolean;
}

export interface SupabaseRoomDoc {
  roomId: string;
  roomCode: string;
  hostId: string;
  guestId: string;
  entryFee: number;
  gameVariant?: GameVariant;
  matchFormat?: MatchFormat;
  participants?: string[];
  matchId: string;
  status: 'waiting' | 'playing' | 'finished' | 'cancelled';
  createdAt: string;
  expiresAt: string;
}

export interface SupabaseMatchAction {
  type: 'init' | 'aim' | 'place_cue_ball' | 'shot' | 'turn_resolved' | 'turn_timeout' | 'concede' | 'chat';
  actorSlot: PlayerSlot;
  seq: number;
  angle?: number;
  power?: number;
  spinX?: number;
  spinY?: number;
  cueId?: string;
  x?: number;
  y?: number;
  cueBallX?: number;
  cueBallY?: number;
  targetBallId?: number;
  aiReasonEn?: string;
  aiReasonId?: string;
  turnDeadlineAt?: number;
  text?: string;
  emote?: string;
  senderUid?: string;
  senderName?: string;
  timestamp?: number;
}

export interface SupabaseAimState {
  actorSlot: PlayerSlot;
  angle: number;
  spinX: number;
  spinY: number;
  power: number;
  turnNumber?: number;
  aimingStatus?: 'aiming' | 'placing' | 'pulling' | 'idle';
  cueBallPos?: { x: number; y: number };
  cueId?: string;
  strikeSeq?: number;
  targetBallId?: number;
  aiReasonEn?: string;
  aiReasonId?: string;
  timestamp: number;
}

export type OnlineGameMode = 'private_room' | 'quick_match' | 'online_ranked';

export interface SupabaseMatchDoc {
  matchId: string;
  roomId?: string | null;
  playerA: string;
  playerB: string;
  playerA2?: string;
  playerB2?: string;
  participants?: string[];
  gameMode: OnlineGameMode;
  gameVariant?: GameVariant;
  matchFormat?: MatchFormat;
  currentTurn: PlayerSlot;
  status: 'active' | 'completed' | 'cancelled';
  winnerId: string;
  createdAt: string;
  endedAt?: string;
  entryFee: number;
  seq: number;
  winReason: string;
  balls: BallState[];
  rules: MatchRulesState;
  lastAction: SupabaseMatchAction;
  aimState?: SupabaseAimState;
  serverVerified?: boolean;
  rematchStatus?: 'none' | 'pending' | 'accepted' | 'declined' | 'expired';
  rematchRequesterUid?: string;
  rematchExpiresAt?: number;
  rematchNextMatchId?: string;
}

export interface ActiveSupabaseRoomView {
  roomId: string;
  roomCode: string;
  hostId: string;
  guestId: string | null;
  entryFee: number;
  gameVariant: GameVariant;
  matchFormat: MatchFormat;
  participantIds: string[];
  seats: (SupabaseParticipant | null)[];
  status: string;
  matchId: string;
  host: SupabaseParticipant | null;
  guest: SupabaseParticipant | null;
  isSupabaseBridged: true;
}

export interface SupabaseOpenRoomSummary {
  roomId: string;
  roomCode: string;
  entryFee: number;
  gameVariant: GameVariant;
  matchFormat: MatchFormat;
  seatsCount: number;
  maxSeats: number;
  createdAt: number;
  host: {
    username: string;
    avatar: string;
    frame: string;
    rating: number;
    online: boolean;
  } | null;
}

export interface SupabaseRoomInvite {
  inviteId: string;
  roomId: string;
  roomCode: string;
  hostId: string;
  hostName: string;
  hostAvatar: string;
  targetUid: string;
  entryFee: number;
  gameVariant: GameVariant;
  matchFormat: MatchFormat;
  status: 'pending' | 'accepted' | 'declined';
  createdAt: string;
}

export interface ActiveSupabaseMatchInit {
  matchId: string;
  roomId: string | null;
  gameMode: OnlineGameMode;
  matchFormat?: MatchFormat;
  entryFee: number;
  yourSlot: PlayerSlot;
  yourSeatIndex?: number;
  reconnectToken: string;
  seq: number;
  simulating: boolean;
  balls: BallState[];
  rules: MatchRulesState;
  realtimeSync?: boolean;
  realtimeRoomCode?: string;
  serverVerified?: boolean;
  playerA: OnlineParticipantMeta;
  playerB: OnlineParticipantMeta;
  playerA2?: OnlineParticipantMeta;
  playerB2?: OnlineParticipantMeta;
}

export interface ActiveSupabaseSession {
  activeMatch?: ActiveSupabaseMatchInit;
  activeRoom?: ActiveSupabaseRoomView;
}

const LEFT_ROOMS_KEY_PREFIX = 'zenn_billiard_left_rooms_v1_';
const PROFILE_COLUMNS =
  'user_id, player_id, display_name, avatar_url, rank_tier, rank_division, rank_points, created_at';
const participantCache = new Map<string, SupabaseParticipant>();
const activeMatchChannels = new Map<string, RealtimeChannel>();
const activeRoomBusChannels = new Map<string, RealtimeChannel>();
const matchDocMemoryCache = new Map<string, SupabaseMatchDoc>();
const startedRoomMatchMemory = new Map<string, ActiveSupabaseMatchInit>();
let realtimeTopicSeq = 0;

export { isSupabaseSessionActive, matchDocMemoryCache };

export async function removeChannelsByNames(names: string[]): Promise<void> {
  if (!supabase || names.length === 0) return;
  const targets = new Set(names.flatMap((n) => [n, `realtime:${n}`]));
  const existing = supabase.getChannels().filter((ch) => targets.has(ch.topic));
  if (existing.length === 0) return;
  await Promise.all(
    existing.map((ch) =>
      supabase!
        .removeChannel(ch)
        .catch(() => undefined),
    ),
  );
}

function getLeftRoomSet(uid: string): Set<string> {
  if (!uid || typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(`${LEFT_ROOMS_KEY_PREFIX}${uid}`);
    const parsed = raw ? (JSON.parse(raw) as unknown[]) : [];
    return new Set(Array.isArray(parsed) ? parsed.map(String) : []);
  } catch {
    return new Set();
  }
}

function markRoomLeftLocally(uid: string, roomId: string): void {
  if (!uid || !roomId || typeof window === 'undefined') return;
  try {
    const existing = Array.from(getLeftRoomSet(uid));
    const updated = Array.from(new Set([roomId, ...existing])).slice(0, 40);
    window.localStorage.setItem(`${LEFT_ROOMS_KEY_PREFIX}${uid}`, JSON.stringify(updated));
  } catch {
    // Ignore storage error
  }
}

function unmarkRoomLeftLocally(uid: string, roomId: string): void {
  if (!uid || !roomId || typeof window === 'undefined') return;
  try {
    const next = Array.from(getLeftRoomSet(uid)).filter((id) => id !== roomId);
    window.localStorage.setItem(`${LEFT_ROOMS_KEY_PREFIX}${uid}`, JSON.stringify(next));
  } catch {
    // Ignore
  }
}

export function buildBotParticipant(uid: string, name: string, avatar: string): SupabaseParticipant {
  return {
    uid,
    username: name,
    avatar,
    frame: 'frame_royal_gold',
    level: 14,
    rating: 1220,
    equippedCue: 'cue_gold',
    equippedTable: 'table_tournament_blue',
    equippedEffect: 'effect_gold_spark',
    online: true,
    connected: true,
    isBot: true,
  };
}

function toVariant(ballMode: unknown): GameVariant {
  const str = String(ballMode || '').toLowerCase();
  return str === '9_ball' || str === '9ball' ? '9ball' : '8ball';
}

function toDbBallMode(variant: GameVariant | undefined): '8_ball' | '9_ball' {
  return variant === '9ball' ? '9_ball' : '8_ball';
}

function mapGameRoomRow(
  row: Record<string, unknown>,
  participantIds: string[] = [],
  matchId: string = '',
): SupabaseRoomDoc {
  const hostId = String(row.host_id || row.hostId || '');
  const cleanParticipants = Array.from(new Set(participantIds.filter(Boolean)));
  if (hostId && !cleanParticipants.includes(hostId)) {
    cleanParticipants.unshift(hostId);
  }
  const guestId = cleanParticipants.find((id) => id !== hostId) || '';

  return {
    roomId: String(row.room_id || row.id || row.roomId || ''),
    roomCode: String(row.room_code || row.roomCode || '').toUpperCase(),
    hostId,
    guestId,
    entryFee: Number(row.stake ?? row.entry_fee ?? row.entryFee ?? 0),
    gameVariant: toVariant(row.ball_mode ?? row.game_variant ?? row.gameVariant),
    matchFormat: (row.team_format ?? row.match_format ?? row.matchFormat) === '2v2' ? '2v2' : '1v1',
    participants: cleanParticipants,
    matchId: matchId || String(row.match_id || ''),
    status: (row.status as SupabaseRoomDoc['status']) || 'waiting',
    createdAt: String(row.created_at || new Date().toISOString()),
    expiresAt: String(row.expires_at || new Date(Date.now() + 1800_000).toISOString()),
  };
}

function extractRpcRow(data: unknown): Record<string, unknown> | null {
  if (!data) return null;
  if (Array.isArray(data)) {
    const first = data[0];
    return first && typeof first === 'object' ? (first as Record<string, unknown>) : null;
  }
  if (typeof data === 'object') {
    const rec = data as Record<string, unknown>;
    if (rec.room && typeof rec.room === 'object') {
      return rec.room as Record<string, unknown>;
    }
    return rec;
  }
  if (typeof data === 'string') {
    return { room_id: data };
  }
  return null;
}

export function parseRoomErrorMessage(
  err: unknown,
  context?: {
    isBackendAvailable?: boolean;
    status?: number;
    dataError?: string;
    hasSupabaseUser?: boolean;
  },
): string {
  const { code, message } = extractSupabaseErrorInfo(err);
  const raw = err instanceof Error ? err.message : message || String(err || '');
  const classified = isSupabaseRoomCodeError(`${code} ${raw}`);

  if (classified === 'NOT_AUTHENTICATED' || context?.status === 401) {
    return 'Session authentication expired. Please sign in again or reload to refresh your session.';
  }
  if (classified === 'CONNECTION_FAILED') {
    return 'Network connection to Supabase failed. Check your internet connection and retry.';
  }
  if (classified === 'ROOM_NOT_FOUND') {
    return 'Room code was not found. Check the room code and try again.';
  }
  if (classified === 'ROOM_FULL') {
    return 'This room is already full.';
  }
  if (classified === 'ROOM_EXPIRED') {
    return 'This room has expired or was closed by the host.';
  }
  if (classified === 'ROOM_IN_PROGRESS') {
    return 'This match is already in progress.';
  }
  if (classified === 'INSUFFICIENT_COINS') {
    return 'You do not have enough coins for this room stake.';
  }
  if (context?.dataError) {
    return context.dataError;
  }
  if (context && context.isBackendAvailable === false && !context.hasSupabaseUser) {
    return isSupabaseConfigured()
      ? 'Sign in first to create cross-device Mabar rooms.'
      : 'Supabase configuration is missing in this environment.';
  }
  return raw || 'Unable to process room request due to an unexpected error.';
}

export async function fetchSupabaseParticipant(uid: string): Promise<SupabaseParticipant> {
  const cached = participantCache.get(uid);
  if (cached) return cached;

  if (supabase && uid) {
    try {
      const { data } = await supabase
        .from('profiles')
        .select(PROFILE_COLUMNS)
        .eq('user_id', uid)
        .maybeSingle();
      if (data) {
        const p = mapProfileRowToUserProfile(data as Record<string, unknown>, uid);
        const participant: SupabaseParticipant = {
          uid,
          username: p.username || 'Player',
          avatar: p.avatar || 'avatar_ace',
          customAvatarUrl: p.customAvatarUrl || '',
          frame: p.frame || 'frame_bronze',
          level: p.level,
          rating: p.rating,
          rankPoints: p.rankPoints ?? 0,
          equippedCue: p.equippedCue || 'cue_basic',
          equippedTable: p.equippedTable || 'table_tournament_blue',
          equippedEffect: p.equippedEffect || 'effect_classic',
          online: true,
          connected: true,
        };
        participantCache.set(uid, participant);
        return participant;
      }
    } catch {
      // Fallback below
    }
  }

  return {
    uid,
    username: 'Player',
    avatar: 'avatar_ace',
    frame: 'frame_bronze',
    level: 1,
    rating: 1000,
    equippedCue: 'cue_basic',
    equippedTable: 'table_tournament_blue',
    equippedEffect: 'effect_classic',
    online: false,
    connected: false,
  };
}

async function fetchRoomPlayerUids(roomId: string): Promise<string[]> {
  if (!supabase || !roomId) return [];
  const { data, error } = await supabase
    .from('game_room_players')
    .select('user_id, seat_no, team_no, joined_at')
    .eq('room_id', roomId)
    .order('seat_no', { ascending: true })
    .order('joined_at', { ascending: true });

  if (error || !data) return [];
  return data.map((row) => String(row.user_id || '')).filter(Boolean);
}

async function hydrateRoomView(data: SupabaseRoomDoc): Promise<ActiveSupabaseRoomView> {
  const matchFormat: MatchFormat = data.matchFormat === '2v2' ? '2v2' : '1v1';
  const maxSeats = matchFormat === '2v2' ? 4 : 2;
  const participantIds =
    Array.isArray(data.participants) && data.participants.length > 0
      ? data.participants.slice(0, maxSeats)
      : [data.hostId, ...(data.guestId ? [data.guestId] : [])].filter(Boolean);

  const resolved = await Promise.all(participantIds.map((uid) => fetchSupabaseParticipant(uid)));
  const seats: (SupabaseParticipant | null)[] = Array.from({ length: maxSeats }, (_, idx) => resolved[idx] ?? null);
  return {
    roomId: data.roomId,
    roomCode: data.roomCode,
    hostId: data.hostId,
    guestId: participantIds.find((uid) => uid !== data.hostId) || null,
    entryFee: data.entryFee,
    gameVariant: data.gameVariant === '9ball' ? '9ball' : '8ball',
    matchFormat,
    participantIds,
    seats,
    status: data.status,
    matchId: data.matchId || '',
    host: seats[0] ?? null,
    guest: seats[1] ?? null,
    isSupabaseBridged: true,
  };
}

async function hydrateRoomByIdOrCode(params: {
  roomId?: string;
  roomCode?: string;
  ensureUid?: string;
  fallbackRow?: Record<string, unknown> | null;
}): Promise<ActiveSupabaseRoomView> {
  let roomRow: Record<string, unknown> | null = null;
  if (supabase) {
    if (params.roomId) {
      const { data } = await supabase
        .from('game_rooms')
        .select('*')
        .eq('room_id', params.roomId)
        .maybeSingle();
      if (data) roomRow = data as Record<string, unknown>;
    }
    if (!roomRow && params.roomCode) {
      const { data } = await supabase
        .from('game_rooms')
        .select('*')
        .eq('room_code', params.roomCode)
        .maybeSingle();
      if (data) roomRow = data as Record<string, unknown>;
    }
  }

  const effectiveRow = roomRow || params.fallbackRow;
  if (!effectiveRow) {
    throw new Error('ROOM_NOT_FOUND');
  }

  const roomId = String(effectiveRow.room_id || effectiveRow.id || params.roomId || '');
  const playerUids = await fetchRoomPlayerUids(roomId);
  if (params.ensureUid && !playerUids.includes(params.ensureUid)) {
    playerUids.push(params.ensureUid);
  }
  const doc = mapGameRoomRow(effectiveRow, playerUids);
  return hydrateRoomView(doc);
}

async function sendChannelBroadcastOnce(
  channelName: string,
  event: string,
  payload: Record<string, unknown>,
): Promise<boolean> {
  if (!supabase) return false;

  // Reuse already subscribed bus channel or any live matching topic to avoid channel topic collision
  const existingBus = activeRoomBusChannels.get(channelName);
  if (existingBus) {
    try {
      const res = await existingBus.send({ type: 'broadcast', event, payload });
      if (res === 'ok') return true;
    } catch {
      // Fall through to ephemeral channel send
    }
  }

  const liveMatch = supabase
    .getChannels()
    .find((ch) => ch.topic === channelName || ch.topic === `realtime:${channelName}`);
  if (liveMatch) {
    try {
      const res = await liveMatch.send({ type: 'broadcast', event, payload });
      if (res === 'ok') return true;
    } catch {
      // Fall through
    }
  }

  const ephemeralTopic = liveMatch ? `${channelName}:tx:${++realtimeTopicSeq}` : channelName;

  return new Promise((resolve) => {
    const channel = supabase!.channel(ephemeralTopic, {
      config: { broadcast: { self: false } },
    });
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      setTimeout(() => {
        if (activeRoomBusChannels.get(channelName) !== channel) {
          void supabase?.removeChannel(channel).catch(() => undefined);
        }
      }, 300);
      resolve(ok);
    };

    const timer = setTimeout(() => finish(false), 3500);
    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        void channel
          .send({ type: 'broadcast', event, payload })
          .then((res) => {
            clearTimeout(timer);
            finish(res === 'ok');
          })
          .catch(() => {
            clearTimeout(timer);
            finish(false);
          });
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        clearTimeout(timer);
        finish(false);
      }
    });
  });
}

export async function createSupabaseRoomDirectly(params: {
  hostProfile: UserProfile;
  entryFee: number;
  gameVariant: GameVariant;
  matchFormat?: MatchFormat;
}): Promise<ActiveSupabaseRoomView> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const user = await getCurrentSupabaseUser();
  if (!user) throw new Error('Supabase session not active');

  const { data, error } = await supabase.rpc('create_game_room', {
    p_ball_mode: toDbBallMode(params.gameVariant),
    p_stake: Math.max(0, Math.floor(params.entryFee || 0)),
    p_team_format: params.matchFormat || '1v1',
  });
  if (error) {
    throw new Error(error.message || 'Could not create Supabase room.');
  }

  const rpcRow = extractRpcRow(data);
  if (!rpcRow) {
    throw new Error('Could not create Supabase room.');
  }
  if (rpcRow.ok === false && typeof rpcRow.error === 'string') {
    throw new Error(rpcRow.error);
  }

  const roomId = String(rpcRow.room_id || rpcRow.id || '');
  const roomCode = String(rpcRow.room_code || '').toUpperCase();
  if (roomId) unmarkRoomLeftLocally(user.id, roomId);

  return hydrateRoomByIdOrCode({
    roomId,
    roomCode,
    ensureUid: user.id,
    fallbackRow: {
      ...rpcRow,
      host_id: rpcRow.host_id || user.id,
      ball_mode: rpcRow.ball_mode || toDbBallMode(params.gameVariant),
      stake: rpcRow.stake ?? Math.max(0, Math.floor(params.entryFee || 0)),
      team_format: rpcRow.team_format || params.matchFormat || '1v1',
      status: rpcRow.status || 'waiting',
    },
  });
}

export async function listOpenSupabaseRooms(): Promise<SupabaseOpenRoomSummary[]> {
  if (!supabase || !isSupabaseSessionActive()) return [];
  const { data, error } = await supabase
    .from('game_rooms')
    .select('*')
    .eq('status', 'waiting')
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false })
    .limit(20);

  if (error || !data) return [];
  const now = Date.now();
  const summaries: SupabaseOpenRoomSummary[] = [];

  for (const row of data) {
    const raw = row as Record<string, unknown>;
    const roomId = String(raw.room_id || '');
    const pids = roomId ? await fetchRoomPlayerUids(roomId) : [];
    const r = mapGameRoomRow(raw, pids);
    if (!r.roomCode || !r.hostId) continue;
    const fmt: MatchFormat = r.matchFormat === '2v2' ? '2v2' : '1v1';
    const maxSeats = fmt === '2v2' ? 4 : 2;
    const count = r.participants?.length || 1;
    if (count >= maxSeats) continue;

    const host = await fetchSupabaseParticipant(r.hostId).catch(() => null);
    summaries.push({
      roomId: r.roomId,
      roomCode: r.roomCode,
      entryFee: r.entryFee,
      gameVariant: r.gameVariant === '9ball' ? '9ball' : '8ball',
      matchFormat: fmt,
      seatsCount: count,
      maxSeats,
      createdAt: new Date(r.createdAt).getTime() || now,
      host: host
        ? {
            username: host.username,
            avatar: host.avatar,
            frame: host.frame,
            rating: host.rating,
            online: host.online,
          }
        : null,
    });
  }
  return summaries;
}

export async function sendSupabaseRoomInvite(params: {
  roomId: string;
  roomCode: string;
  hostProfile: UserProfile;
  targetUid: string;
  entryFee: number;
  gameVariant?: GameVariant;
  matchFormat?: MatchFormat;
}): Promise<boolean> {
  if (!supabase || !params.targetUid) return false;
  const user = await getCurrentSupabaseUser();
  if (!user || user.id !== params.hostProfile.uid) return false;

  const invite: SupabaseRoomInvite = {
    inviteId: `inv_${params.roomCode}_${Date.now().toString(36)}`,
    roomId: params.roomId,
    roomCode: params.roomCode,
    hostId: user.id,
    hostName: (params.hostProfile.username || 'Host').slice(0, 32),
    hostAvatar: (params.hostProfile.avatar || 'avatar_ace').slice(0, 64),
    targetUid: params.targetUid,
    entryFee: Math.max(0, Math.floor(params.entryFee || 0)),
    gameVariant: params.gameVariant === '9ball' ? '9ball' : '8ball',
    matchFormat: params.matchFormat === '2v2' ? '2v2' : '1v1',
    status: 'pending',
    createdAt: new Date().toISOString(),
  };

  return sendChannelBroadcastOnce(`zenn_invites:${params.targetUid}`, 'room_invite', invite as unknown as Record<string, unknown>);
}

export function subscribeSupabaseRoomInvites(
  targetUid: string,
  onInvite: (invite: SupabaseRoomInvite) => void,
): () => void {
  if (!supabase || !targetUid || !isSupabaseSessionActive()) return () => {};
  let disposed = false;

  const channel = supabase
    .channel(`zenn_invites:${targetUid}`)
    .on('broadcast', { event: 'room_invite' }, ({ payload }) => {
      if (disposed || !payload) return;
      onInvite(payload as SupabaseRoomInvite);
    })
    .subscribe();

  return () => {
    disposed = true;
    void supabase?.removeChannel(channel);
  };
}

export async function respondSupabaseRoomInvite(
  _inviteId: string,
  _status: 'accepted' | 'declined',
): Promise<void> {
  // Handled cleanly via room join flow or dismissing local invite banner
}

export async function joinRoomViaSupabase(
  roomCode: string,
  _currentProfile: UserProfile,
): Promise<
  | { ok: true; room: ActiveSupabaseRoomView }
  | { ok: false; code: string; error: string }
> {
  if (!supabase) {
    return {
      ok: false,
      code: 'CONNECTION_FAILED',
      error: 'Supabase is not configured in this environment.',
    };
  }
  const user = await getCurrentSupabaseUser();
  if (!user) {
    return {
      ok: false,
      code: 'NOT_SIGNED_IN',
      error: 'Please sign in first before joining an online room.',
    };
  }

  const normalized = extractRoomCode(roomCode) || roomCode.trim().toUpperCase();
  try {
    const { data, error } = await supabase.rpc('join_game_room', {
      p_room_code: normalized,
    });
    if (error) {
      const classified = isSupabaseRoomCodeError(error.message || '') || 'SERVER_ERROR';
      return {
        ok: false,
        code: classified,
        error: parseRoomErrorMessage(error),
      };
    }

    const rpcRow = extractRpcRow(data);
    if (!rpcRow) {
      return {
        ok: false,
        code: 'ROOM_NOT_FOUND',
        error: parseRoomErrorMessage('ROOM_NOT_FOUND'),
      };
    }
    if (rpcRow.ok === false) {
      const errMsg = String(rpcRow.error || 'Could not join room.');
      return {
        ok: false,
        code: String(rpcRow.code || isSupabaseRoomCodeError(errMsg) || 'ROOM_NOT_FOUND'),
        error: errMsg,
      };
    }

    const roomId = String(rpcRow.room_id || rpcRow.id || '');
    const resolvedCode = String(rpcRow.room_code || normalized).toUpperCase();
    if (roomId) unmarkRoomLeftLocally(user.id, roomId);

    const roomView = await hydrateRoomByIdOrCode({
      roomId,
      roomCode: resolvedCode,
      ensureUid: user.id,
      fallbackRow: rpcRow,
    });

    if (roomView.roomId) {
      void sendChannelBroadcastOnce(`zenn_room_bus:${roomView.roomId}`, 'player_joined', {
        userId: user.id,
        roomId: roomView.roomId,
        timestamp: Date.now(),
      });
    }

    return { ok: true, room: roomView };
  } catch (err) {
    return {
      ok: false,
      code: 'CONNECTION_FAILED',
      error: parseRoomErrorMessage(err),
    };
  }
}

export interface RoomSubscriptionHandlers {
  onMatchStarted?: (matchInit: ActiveSupabaseMatchInit) => void;
  onPlayerLeft?: (uid: string) => void;
  currentUid?: string;
}

export function subscribeSupabaseRoom(
  roomIdOrCode: string,
  onRoomChange: (room: ActiveSupabaseRoomView) => void,
  onError?: (error: unknown) => void,
  handlers?: RoomSubscriptionHandlers,
): () => void {
  if (!supabase || !roomIdOrCode) return () => {};
  const identifier = roomIdOrCode.trim();
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(identifier);

  let disposed = false;
  let resolvedRoomId = isUuid ? identifier : '';
  let attachStarted = false;
  let dbChannel: RealtimeChannel | null = null;
  let busChannel: RealtimeChannel | null = null;
  let startedDispatchedForMatchId = '';

  const emitMatchStartedOnce = (init: ActiveSupabaseMatchInit) => {
    if (disposed || !init?.matchId || startedDispatchedForMatchId === init.matchId) return;
    startedDispatchedForMatchId = init.matchId;
    handlers?.onMatchStarted?.(init);
  };

  const fetchLatest = async () => {
    if (!supabase || disposed) return;
    try {
      const query = supabase.from('game_rooms').select('*');
      const { data, error } = isUuid
        ? await query.eq('room_id', identifier).maybeSingle()
        : await query.eq('room_code', identifier.toUpperCase()).maybeSingle();
      if (error) {
        onError?.(error);
        return;
      }
      if (!data || disposed) return;

      const raw = data as Record<string, unknown>;
      const rid = String(raw.room_id || '');
      if (rid && !resolvedRoomId) {
        resolvedRoomId = rid;
      }
      if (resolvedRoomId && !attachStarted) {
        void attachRealtime(resolvedRoomId);
      }

      const pids = await fetchRoomPlayerUids(rid);
      const doc = mapGameRoomRow(raw, pids);

      const hydrated = await hydrateRoomView(doc);
      if (!disposed) onRoomChange(hydrated);

      // Backup trigger if guest missed match:started broadcast packet or game_rooms lacks match_id column
      if (!disposed && doc.status === 'playing') {
        let roomMatchId = String(raw.match_id || doc.matchId || '');
        if (!roomMatchId && rid) {
          const { data: activeRow } = await supabase
            .from('game_match_states')
            .select('*')
            .eq('room_id', rid)
            .eq('status', 'active')
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();
          if (activeRow) {
            const matchDoc = mapMatchStateRow(activeRow as Record<string, unknown>);
            matchDocMemoryCache.set(matchDoc.matchId, matchDoc);
            roomMatchId = matchDoc.matchId;
          }
        }

        if (roomMatchId && startedDispatchedForMatchId !== roomMatchId && !disposed) {
          const memInit = startedRoomMatchMemory.get(rid);
          if (memInit && memInit.matchId === roomMatchId) {
            emitMatchStartedOnce({
              ...memInit,
              yourSlot:
                handlers?.currentUid === memInit.playerB.uid || handlers?.currentUid === memInit.playerB2?.uid
                  ? 'B'
                  : 'A',
            });
          } else {
            const loaded = await loadSupabaseMatch(roomMatchId).catch(() => null);
            if (loaded && !disposed) {
              const uidForSlot = handlers?.currentUid || hydrated.guestId || hydrated.hostId;
              emitMatchStartedOnce(buildRestoredMatchInit(uidForSlot, loaded, rid, hydrated.roomCode));
            }
          }
        }
      }
    } catch (err) {
      onError?.(err);
    }
  };

  const attachRealtime = async (rid: string) => {
    if (!supabase || disposed || attachStarted || !rid) return;
    attachStarted = true;

    // Monotonic topic for postgres_changes prevents "cannot add postgres_changes callbacks ... after subscribe()"
    const dbTopic = `zenn_room_db:${rid}:${++realtimeTopicSeq}`;
    const busTopic = `zenn_room_bus:${rid}`;
    await removeChannelsByNames([busTopic]);
    if (disposed || !supabase) return;

    const nextDbChannel = supabase
      .channel(dbTopic)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'game_rooms',
          filter: `room_id=eq.${rid}`,
        },
        () => {
          void fetchLatest();
        },
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'game_room_players',
          filter: `room_id=eq.${rid}`,
        },
        () => {
          void fetchLatest();
        },
      )
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'game_match_states',
          filter: `room_id=eq.${rid}`,
        },
        ({ new: matchRow }) => {
          if (disposed || !matchRow) return;
          const matchDoc = mapMatchStateRow(matchRow as Record<string, unknown>);
          matchDocMemoryCache.set(matchDoc.matchId, matchDoc);
          if (matchDoc.status === 'active' && startedDispatchedForMatchId !== matchDoc.matchId) {
            void hydrateMatchWithParticipants(matchDoc)
              .then((loaded) => {
                if (disposed) return;
                const uidForSlot = handlers?.currentUid || loaded.playerB;
                emitMatchStartedOnce(buildRestoredMatchInit(uidForSlot, loaded, rid));
              })
              .catch(() => {
                void fetchLatest();
              });
          }
        },
      )
      .subscribe((status) => {
        if (disposed) return;
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          void fetchLatest();
        }
      });

    const nextBusChannel = supabase
      .channel(busTopic, {
        config: {
          broadcast: { self: false },
          ...(handlers?.currentUid ? { presence: { key: handlers.currentUid } } : {}),
        },
      })
      .on('broadcast', { event: 'player_joined' }, () => {
        if (disposed) return;
        void fetchLatest();
      })
      .on('broadcast', { event: 'player_left' }, ({ payload }) => {
        if (disposed) return;
        const uid = String((payload as { userId?: string } | undefined)?.userId || '');
        if (uid) {
          handlers?.onPlayerLeft?.(uid);
        }
        void fetchLatest();
      })
      .on('broadcast', { event: 'room_sync_request' }, () => {
        if (disposed) return;
        const started = startedRoomMatchMemory.get(rid);
        if (started && nextBusChannel) {
          void nextBusChannel.send({
            type: 'broadcast',
            event: 'match:started',
            payload: started,
          });
        }
      })
      .on('broadcast', { event: 'match:started' }, ({ payload }) => {
        if (disposed || !payload) return;
        emitMatchStartedOnce(payload as ActiveSupabaseMatchInit);
      })
      .subscribe((status) => {
        if (disposed) return;
        if (status === 'SUBSCRIBED') {
          activeRoomBusChannels.set(busTopic, nextBusChannel);
          if (handlers?.currentUid) {
            void nextBusChannel.track({ uid: handlers.currentUid, at: Date.now() });
          }
          void nextBusChannel.send({
            type: 'broadcast',
            event: 'room_sync_request',
            payload: { userId: handlers?.currentUid || '', timestamp: Date.now() },
          });
        }
      });

    dbChannel = nextDbChannel;
    busChannel = nextBusChannel;
  };

  if (resolvedRoomId) {
    void attachRealtime(resolvedRoomId);
  }
  void fetchLatest();

  const pollTimer = setInterval(() => {
    if (!disposed) void fetchLatest();
  }, 2500);

  return () => {
    disposed = true;
    clearInterval(pollTimer);
    if (resolvedRoomId) {
      const busKey = `zenn_room_bus:${resolvedRoomId}`;
      if (activeRoomBusChannels.get(busKey) === busChannel) {
        activeRoomBusChannels.delete(busKey);
      }
    }
    if (dbChannel) {
      void supabase?.removeChannel(dbChannel).catch(() => undefined);
      dbChannel = null;
    }
    if (busChannel) {
      void supabase?.removeChannel(busChannel).catch(() => undefined);
      busChannel = null;
    }
  };
}

export async function leaveSupabaseRoom(
  roomIdOrCode: string,
): Promise<{ ok: boolean; refunded?: number; coins?: number }> {
  if (!roomIdOrCode) return { ok: true };
  const user = await getCurrentSupabaseUser();
  let roomId = roomIdOrCode;
  let refunded: number | undefined;
  let coins: number | undefined;

  if (supabase && !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(roomIdOrCode)) {
    const { data } = await supabase
      .from('game_rooms')
      .select('room_id')
      .eq('room_code', roomIdOrCode.toUpperCase())
      .maybeSingle();
    if (data?.room_id) roomId = String(data.room_id);
  }

  if (user?.id && roomId) {
    markRoomLeftLocally(user.id, roomId);
    startedRoomMatchMemory.delete(roomId);
    if (supabase) {
      try {
        const { data: rpcData, error: rpcErr } = await supabase.rpc('leave_game_room', { p_room_id: roomId });
        if (rpcErr) {
          await supabase
            .from('game_room_players')
            .delete()
            .eq('room_id', roomId)
            .eq('user_id', user.id);
        } else if (rpcData && typeof rpcData === 'object') {
          const rec = rpcData as Record<string, unknown>;
          if (typeof rec.refunded === 'number') refunded = Math.max(0, Math.floor(rec.refunded));
          if (typeof rec.coins === 'number') coins = Math.max(0, Math.floor(rec.coins));
        }
      } catch {
        // Non-fatal fallback
      }
    }
    await sendChannelBroadcastOnce(`zenn_room_bus:${roomId}`, 'player_left', {
      userId: user.id,
      roomId,
      timestamp: Date.now(),
    });
  }

  return { ok: true, refunded, coins };
}

export async function cancelEscrowedMatchViaSupabase(
  matchId: string,
): Promise<{ ok: boolean; refunded?: number; coins?: number }> {
  if (!supabase || !matchId || !isSupabaseSessionActive()) return { ok: false };
  try {
    const { data, error } = await supabase.rpc('cancel_escrowed_match', {
      p_match_id: matchId,
    });
    if (error || !data || typeof data !== 'object') {
      return { ok: false };
    }
    const rec = data as Record<string, unknown>;
    if (rec.ok !== true) return { ok: false };
    return {
      ok: true,
      refunded: typeof rec.refunded === 'number' ? Math.max(0, Math.floor(rec.refunded)) : undefined,
      coins: typeof rec.coins === 'number' ? Math.max(0, Math.floor(rec.coins)) : undefined,
    };
  } catch {
    return { ok: false };
  }
}

export async function restoreActiveSupabaseSession(uid: string): Promise<ActiveSupabaseSession> {
  if (!supabase || !uid) return {};
  const user = await getCurrentSupabaseUser();
  if (!user || user.id !== uid) return {};

  const leftRooms = getLeftRoomSet(uid);

  // Check optional additive `game_match_states` table first (non-fatal if absent)
  try {
    const staleCutoffIso = new Date(Date.now() - 1000 * 60 * 120).toISOString();
    const { data: matchRows, error } = await supabase
      .from('game_match_states')
      .select('*')
      .eq('status', 'active')
      .contains('participants', [uid])
      .gte('created_at', staleCutoffIso)
      .order('created_at', { ascending: false })
      .limit(2);

    if (!error && matchRows && matchRows.length > 0) {
      const m = matchRows[0] as Record<string, unknown>;
      const matchDoc = mapMatchStateRow(m);
      if (matchDoc.status === 'active') {
        const loaded = await hydrateMatchWithParticipants(matchDoc);
        return { activeMatch: buildRestoredMatchInit(uid, loaded, loaded.roomId ?? null) };
      }
    }
  } catch {
    // Table may not be added yet — safe to skip
  }

  // Restore any non-expired room where the user is still a participant and hasn't explicitly left
  try {
    const { data: memberRows } = await supabase
      .from('game_room_players')
      .select('room_id')
      .eq('user_id', uid)
      .order('joined_at', { ascending: false })
      .limit(5);

    const roomIds = (memberRows || [])
      .map((r) => String(r.room_id || ''))
      .filter((rid) => rid && !leftRooms.has(rid));

    if (roomIds.length > 0) {
      const nowIso = new Date().toISOString();
      const { data: roomRows } = await supabase
        .from('game_rooms')
        .select('*')
        .in('room_id', roomIds)
        .in('status', ['waiting', 'playing'])
        .gt('expires_at', nowIso)
        .order('created_at', { ascending: false })
        .limit(3);

      if (roomRows && roomRows.length > 0) {
        const playingRoom = roomRows.find((r) => r.status === 'playing');
        if (playingRoom) {
          const rid = String(playingRoom.room_id || '');
          const { data: activeRow } = await supabase
            .from('game_match_states')
            .select('*')
            .eq('room_id', rid)
            .eq('status', 'active')
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();
          if (activeRow) {
            const loaded = await hydrateMatchWithParticipants(
              mapMatchStateRow(activeRow as Record<string, unknown>),
            );
            return {
              activeMatch: buildRestoredMatchInit(
                uid,
                loaded,
                rid,
                String(playingRoom.room_code || ''),
              ),
            };
          }
        }

        const waitingRoom = roomRows.find((r) => r.status === 'waiting') as
          | Record<string, unknown>
          | undefined;
        if (waitingRoom) {
          const rid = String(waitingRoom.room_id || '');
          const pids = await fetchRoomPlayerUids(rid);
          return { activeRoom: await hydrateRoomView(mapGameRoomRow(waitingRoom, pids)) };
        }
      }
    }
  } catch (err) {
    console.warn('Could not restore active Supabase room:', err);
  }

  return {};
}

export async function startSupabaseMatch(
  roomCodeOrId: string,
  hostProfile: UserProfile,
  guestOrParticipants: string | string[],
  entryFee: number,
  gameVariant: GameVariant = '8ball',
  matchFormat: MatchFormat = '1v1',
  knownRoomId?: string,
): Promise<
  SupabaseMatchDoc & {
    playerAInfo: SupabaseParticipant;
    playerBInfo: SupabaseParticipant;
    playerA2Info?: SupabaseParticipant;
    playerB2Info?: SupabaseParticipant;
    walletCoins?: number;
  }
> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const user = await getCurrentSupabaseUser();
  if (!user || user.id !== hostProfile.uid) {
    throw new Error('Only the authenticated host can start this match.');
  }

  const rawList = Array.isArray(guestOrParticipants)
    ? guestOrParticipants.filter(Boolean)
    : [hostProfile.uid, guestOrParticipants].filter(Boolean);

  const requiredHumans = matchFormat === '2v2' ? 4 : 2;
  if (rawList.length < requiredHumans) {
    throw new Error('All player seats must be filled by real players before starting.');
  }

  let roomId = knownRoomId || '';
  let roomCode = roomCodeOrId;
  if (!roomId) {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(roomCodeOrId);
    const q = supabase.from('game_rooms').select('room_id, room_code');
    const { data: rRow } = isUuid
      ? await q.eq('room_id', roomCodeOrId).maybeSingle()
      : await q.eq('room_code', roomCodeOrId.toUpperCase()).maybeSingle();
    if (rRow) {
      roomId = String(rRow.room_id || '');
      roomCode = String(rRow.room_code || roomCodeOrId).toUpperCase();
    }
  }

  if (!roomId) {
    throw new Error('ROOM_NOT_FOUND');
  }

  const matchId = `mf_${roomCode}_${Date.now().toString(36)}`;
  const initialDeadline = Date.now() + TURN_DURATION_MS + 1800;
  const initialRules: MatchRulesState = {
    ...createInitialRulesState('A', gameVariant, matchFormat),
    turnDeadlineAt: initialDeadline,
  };
  const initialBalls = stripUndefinedDeep(createRackForVariant(gameVariant));
  const now = new Date().toISOString();

  // Persist atomically via RPC so Host and Guest only transition to the exact same match_id
  const { data: rpcRes, error: rpcErr } = await supabase.rpc('start_private_room_match', {
    p_room_id: roomId,
    p_match_id: matchId,
    p_balls: initialBalls,
    p_rules: stripUndefinedDeep(initialRules),
  });

  if (rpcErr) {
    const info = extractSupabaseErrorInfo(rpcErr);
    const lower = `${info.code} ${info.message}`.toLowerCase();
    if (
      info.code === '42883' ||
      info.code === '42P01' ||
      info.code === 'PGRST202' ||
      lower.includes('could not find the function') ||
      lower.includes('does not exist')
    ) {
      throw new Error(
        'Server match state sync (start_private_room_match / game_match_states) is not installed on Supabase yet. Apply migration 20261128000000_zenn_matchmaking_and_state.sql first.',
      );
    }
    throw new Error(info.message || 'Could not start online room match.');
  }

  const rpcPayload = (rpcRes || {}) as Record<string, unknown>;
  if (rpcPayload.ok === false) {
    throw new Error(String(rpcPayload.error || 'Match could not be started on the server.'));
  }

  const resolvedWalletCoins =
    typeof rpcPayload.coins === 'number' ? Math.max(0, Math.floor(rpcPayload.coins)) : undefined;

  // Idempotent return if room match was already started (e.g. double click or reconnect)
  const resolvedMatchId =
    typeof rpcPayload.match_id === 'string' && rpcPayload.match_id ? rpcPayload.match_id : matchId;
  if (rpcPayload.already_started === true) {
    const existingLoaded = await loadSupabaseMatch(resolvedMatchId);
    if (existingLoaded) {
      const existingInit = buildRestoredMatchInit(rawList[0], existingLoaded, roomId, roomCode);
      startedRoomMatchMemory.set(roomId, existingInit);
      await sendChannelBroadcastOnce(
        `zenn_room_bus:${roomId}`,
        'match:started',
        existingInit as unknown as Record<string, unknown>,
      );
      return { ...existingLoaded, ...(resolvedWalletCoins !== undefined ? { walletCoins: resolvedWalletCoins } : {}) };
    }
  }

  const matchDoc: SupabaseMatchDoc = {
    matchId: resolvedMatchId,
    roomId,
    playerA: rawList[0],
    playerB: rawList[1],
    ...(rawList[2] ? { playerA2: rawList[2] } : {}),
    ...(rawList[3] ? { playerB2: rawList[3] } : {}),
    participants: rawList,
    gameMode: 'private_room',
    gameVariant,
    matchFormat,
    currentTurn: 'A',
    status: 'active',
    winnerId: '',
    createdAt: now,
    entryFee: Math.max(0, Math.floor(entryFee || 0)),
    seq: 1,
    winReason: '',
    balls: initialBalls,
    rules: stripUndefinedDeep(initialRules),
    lastAction: {
      type: 'init',
      actorSlot: 'A',
      seq: 1,
      turnDeadlineAt: initialDeadline,
      timestamp: Date.now(),
    },
    rematchStatus: 'none',
  };

  matchDocMemoryCache.set(resolvedMatchId, matchDoc);
  const hydrated = await hydrateMatchWithParticipants(matchDoc);

  // Store & broadcast match:started so awaiting guest devices transition together
  const sharedMatchInit = buildRestoredMatchInit(rawList[0], hydrated, roomId, roomCode);
  startedRoomMatchMemory.set(roomId, sharedMatchInit);
  await sendChannelBroadcastOnce(
    `zenn_room_bus:${roomId}`,
    'match:started',
    sharedMatchInit as unknown as Record<string, unknown>,
  );

  return { ...hydrated, ...(resolvedWalletCoins !== undefined ? { walletCoins: resolvedWalletCoins } : {}) };
}

function normalizeOnlineGameMode(raw: unknown): OnlineGameMode {
  if (raw === 'online_ranked' || raw === 'ranked') return 'online_ranked';
  if (raw === 'quick_match' || raw === 'quick') return 'quick_match';
  return 'private_room';
}

function mapMatchStateRow(row: Record<string, unknown>): SupabaseMatchDoc {
  const participants = Array.isArray(row.participants) ? row.participants.map(String) : [];
  const defaultAction: SupabaseMatchAction = {
    type: 'init',
    actorSlot: 'A',
    seq: Number(row.seq || 1),
    timestamp: Date.now(),
  };
  return {
    matchId: String(row.match_id || ''),
    roomId: row.room_id ? String(row.room_id) : null,
    playerA: String(row.player_a || ''),
    playerB: String(row.player_b || ''),
    playerA2: row.player_a2 ? String(row.player_a2) : undefined,
    playerB2: row.player_b2 ? String(row.player_b2) : undefined,
    participants,
    gameMode: normalizeOnlineGameMode(row.game_mode),
    gameVariant: toVariant(row.ball_mode ?? row.game_variant),
    matchFormat: (row.team_format ?? row.match_format) === '2v2' ? '2v2' : '1v1',
    currentTurn: row.current_turn === 'B' ? 'B' : 'A',
    status: (row.status as SupabaseMatchDoc['status']) || 'active',
    winnerId: String(row.winner_id || ''),
    createdAt: String(row.created_at || new Date().toISOString()),
    endedAt: row.ended_at ? String(row.ended_at) : undefined,
    entryFee: Number(row.stake ?? row.entry_fee ?? 0),
    seq: Number(row.seq ?? 1),
    winReason: String(row.win_reason || ''),
    balls: Array.isArray(row.balls) ? (row.balls as BallState[]) : [],
    rules: (row.rules as MatchRulesState) || createInitialRulesState('A', '8ball', '1v1'),
    lastAction: (row.last_action as SupabaseMatchAction) || defaultAction,
    aimState: (row.aim_state as SupabaseAimState | undefined) ?? undefined,
    serverVerified: Boolean(row.server_verified),
    rematchStatus: (row.rematch_status as SupabaseMatchDoc['rematchStatus']) || 'none',
    rematchRequesterUid: row.rematch_requester_uid ? String(row.rematch_requester_uid) : undefined,
    rematchExpiresAt: typeof row.rematch_expires_at === 'number' ? row.rematch_expires_at : undefined,
    rematchNextMatchId: row.rematch_next_match_id ? String(row.rematch_next_match_id) : undefined,
  };
}

export async function hydrateMatchWithParticipants(
  matchDoc: SupabaseMatchDoc,
): Promise<
  SupabaseMatchDoc & {
    playerAInfo: SupabaseParticipant;
    playerBInfo: SupabaseParticipant;
    playerA2Info?: SupabaseParticipant;
    playerB2Info?: SupabaseParticipant;
  }
> {
  const [playerAInfo, playerBInfo, playerA2Info, playerB2Info] = await Promise.all([
    fetchSupabaseParticipant(matchDoc.playerA),
    fetchSupabaseParticipant(matchDoc.playerB),
    matchDoc.playerA2 ? fetchSupabaseParticipant(matchDoc.playerA2) : Promise.resolve(undefined),
    matchDoc.playerB2 ? fetchSupabaseParticipant(matchDoc.playerB2) : Promise.resolve(undefined),
  ]);
  return {
    ...matchDoc,
    playerAInfo,
    playerBInfo,
    ...(playerA2Info ? { playerA2Info } : {}),
    ...(playerB2Info ? { playerB2Info } : {}),
  };
}

export function buildRestoredMatchInit(
  uid: string,
  loaded: SupabaseMatchDoc & {
    playerAInfo: SupabaseParticipant;
    playerBInfo: SupabaseParticipant;
    playerA2Info?: SupabaseParticipant;
    playerB2Info?: SupabaseParticipant;
  },
  roomId: string | null,
  roomCode?: string,
): ActiveSupabaseMatchInit {
  const seatIdx = [loaded.playerA, loaded.playerB, loaded.playerA2, loaded.playerB2].findIndex(
    (u) => u === uid,
  );
  const yourSlot: PlayerSlot = seatIdx === 0 || seatIdx === 2 ? 'A' : 'B';
  const inferredCode = roomCode || loaded.matchId.match(/^mf_([A-Z0-9]{6,16})_/)?.[1];
  return {
    matchId: loaded.matchId,
    roomId: roomId || loaded.roomId || null,
    gameMode: loaded.gameMode || 'private_room',
    matchFormat: loaded.matchFormat || '1v1',
    entryFee: loaded.entryFee || 0,
    yourSlot,
    yourSeatIndex: seatIdx >= 0 ? seatIdx : 1,
    reconnectToken: '',
    seq: loaded.seq || 1,
    simulating: false,
    balls: loaded.balls,
    rules: loaded.rules,
    playerA: loaded.playerAInfo,
    playerB: loaded.playerBInfo,
    ...(loaded.playerA2Info ? { playerA2: loaded.playerA2Info } : {}),
    ...(loaded.playerB2Info ? { playerB2: loaded.playerB2Info } : {}),
    realtimeSync: true,
    serverVerified: Boolean(loaded.serverVerified),
    ...(inferredCode ? { realtimeRoomCode: inferredCode } : {}),
  };
}

export async function loadSupabaseMatch(
  matchId: string,
): Promise<
  | (SupabaseMatchDoc & {
      playerAInfo: SupabaseParticipant;
      playerBInfo: SupabaseParticipant;
      playerA2Info?: SupabaseParticipant;
      playerB2Info?: SupabaseParticipant;
    })
  | null
> {
  const cached = matchDocMemoryCache.get(matchId);
  if (cached) {
    return hydrateMatchWithParticipants(cached);
  }
  if (!supabase || !matchId) return null;
  try {
    const { data, error } = await supabase
      .from('game_match_states')
      .select('*')
      .eq('match_id', matchId)
      .maybeSingle();
    if (error || !data) return null;
    const doc = mapMatchStateRow(data as Record<string, unknown>);
    matchDocMemoryCache.set(matchId, doc);
    return hydrateMatchWithParticipants(doc);
  } catch {
    return null;
  }
}

export function subscribeSupabaseMatch(
  matchId: string,
  onMatchUpdate: (matchDoc: SupabaseMatchDoc) => void,
  onError?: (error: unknown) => void,
  options?: {
    currentUid?: string;
    seedMatch?: Partial<SupabaseMatchDoc>;
    onPresenceChange?: (connectedUids: string[]) => void;
    onChannelStatusChange?: (status: 'connected' | 'connecting' | 'disconnected') => void;
  },
): () => void {
  if (!supabase || !matchId) return () => {};
  let disposed = false;

  if (options?.seedMatch && !matchDocMemoryCache.has(matchId)) {
    const seeded: SupabaseMatchDoc = {
      matchId,
      roomId: options.seedMatch.roomId ?? null,
      playerA: options.seedMatch.playerA || '',
      playerB: options.seedMatch.playerB || '',
      playerA2: options.seedMatch.playerA2,
      playerB2: options.seedMatch.playerB2,
      participants: options.seedMatch.participants || [],
      gameMode: 'private_room',
      gameVariant: options.seedMatch.gameVariant || '8ball',
      matchFormat: options.seedMatch.matchFormat || '1v1',
      currentTurn: options.seedMatch.currentTurn || 'A',
      status: options.seedMatch.status || 'active',
      winnerId: options.seedMatch.winnerId || '',
      createdAt: options.seedMatch.createdAt || new Date().toISOString(),
      entryFee: options.seedMatch.entryFee || 0,
      seq: options.seedMatch.seq || 1,
      winReason: '',
      balls: options.seedMatch.balls || [],
      rules: options.seedMatch.rules || createInitialRulesState('A', '8ball', '1v1'),
      lastAction: options.seedMatch.lastAction || {
        type: 'init',
        actorSlot: 'A',
        seq: options.seedMatch.seq || 1,
        timestamp: Date.now(),
      },
      rematchStatus: 'none',
    };
    matchDocMemoryCache.set(matchId, seeded);
  }

  let latestDoc: SupabaseMatchDoc | null = matchDocMemoryCache.get(matchId) ?? null;

  const mergeAndEmit = (patch: Partial<SupabaseMatchDoc>) => {
    if (disposed || !latestDoc) return;
    const incomingSeq = typeof patch.seq === 'number' ? patch.seq : undefined;
    const isTerminalUpgrade =
      (patch.status === 'completed' && latestDoc.status !== 'completed') ||
      (Boolean(patch.winnerId) && patch.winnerId !== latestDoc.winnerId);
    if (incomingSeq !== undefined && incomingSeq < latestDoc.seq && !isTerminalUpgrade) {
      return;
    }
    if (
      patch.aimState &&
      latestDoc.aimState &&
      patch.aimState.timestamp < latestDoc.aimState.timestamp
    ) {
      return;
    }
    const next: SupabaseMatchDoc = { ...latestDoc, ...patch };
    latestDoc = next;
    matchDocMemoryCache.set(matchId, next);
    onMatchUpdate(next);
  };

  options?.onChannelStatusChange?.('connecting');

  let activeBusChannelRef: RealtimeChannel | null = null;
  let activeDbChannelRef: RealtimeChannel | null = null;
  const dbTopic = `zenn_match_db:${matchId}:${++realtimeTopicSeq}`;
  const busTopic = `zenn_match:${matchId}`;

  const setupChannels = async () => {
    await removeChannelsByNames([busTopic]);
    if (disposed || !supabase) return;

    const dbChannel = supabase
      .channel(dbTopic)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'game_match_states',
          filter: `match_id=eq.${matchId}`,
        },
        ({ new: nextRow }) => {
          if (disposed || !nextRow) return;
          const mapped = mapMatchStateRow(nextRow as Record<string, unknown>);
          if (
            !latestDoc ||
            mapped.seq >= latestDoc.seq ||
            mapped.status !== latestDoc.status ||
            (mapped.winnerId && mapped.winnerId !== latestDoc.winnerId)
          ) {
            latestDoc = mapped;
            matchDocMemoryCache.set(matchId, mapped);
            onMatchUpdate(mapped);
          }
        },
      )
      .subscribe();

    const channel = supabase
      .channel(busTopic, {
        config: {
          broadcast: { self: false },
          ...(options?.currentUid ? { presence: { key: options.currentUid } } : {}),
        },
      })
      .on('broadcast', { event: 'action' }, ({ payload }) => {
        if (disposed || !payload) return;
        mergeAndEmit(payload as Partial<SupabaseMatchDoc>);
      })
      .on('broadcast', { event: 'aim' }, ({ payload }) => {
        if (disposed || !payload) return;
        mergeAndEmit({ aimState: payload as SupabaseAimState });
      })
      .on('broadcast', { event: 'rematch_request' }, ({ payload }) => {
        if (disposed || !payload) return;
        const p = payload as { requesterUid?: string; expiresAt?: number };
        mergeAndEmit({
          rematchStatus: 'pending',
          rematchRequesterUid: p.requesterUid,
          rematchExpiresAt: p.expiresAt,
        });
      })
      .on('broadcast', { event: 'rematch_response' }, ({ payload }) => {
        if (disposed || !payload) return;
        const p = payload as {
          rematchStatus?: SupabaseMatchDoc['rematchStatus'];
          rematchNextMatchId?: string;
          nextMatchDoc?: SupabaseMatchDoc;
        };
        if (p.nextMatchDoc) {
          matchDocMemoryCache.set(p.nextMatchDoc.matchId, p.nextMatchDoc);
        }
        mergeAndEmit({
          rematchStatus: p.rematchStatus || 'declined',
          rematchNextMatchId: p.rematchNextMatchId,
        });
      })
      .on('presence', { event: 'sync' }, () => {
        if (disposed || !options?.onPresenceChange) return;
        const state = channel.presenceState();
        const onlineUids = Object.keys(state);
        options.onPresenceChange(onlineUids);
      })
      .subscribe((status) => {
        if (disposed) return;
        if (status === 'SUBSCRIBED') {
          options?.onChannelStatusChange?.('connected');
          if (options?.currentUid) {
            void channel.track({ uid: options.currentUid, at: Date.now() });
          }
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          options?.onChannelStatusChange?.('disconnected');
          onError?.(new Error('Match realtime channel interrupted'));
        } else if (status === 'CLOSED') {
          options?.onChannelStatusChange?.('disconnected');
        }
      });

    activeDbChannelRef = dbChannel;
    activeBusChannelRef = channel;
    activeMatchChannels.set(matchId, channel);
  };

  void setupChannels();

  // Initial snapshot sync from game_match_states if present
  void Promise.resolve(
    supabase
      .from('game_match_states')
      .select('*')
      .eq('match_id', matchId)
      .maybeSingle(),
  )
    .then(({ data, error }) => {
      if (disposed || error || !data) return;
      const mapped = mapMatchStateRow(data as Record<string, unknown>);
      if (
        !latestDoc ||
        mapped.seq >= latestDoc.seq ||
        mapped.status !== latestDoc.status ||
        (mapped.winnerId && mapped.winnerId !== latestDoc.winnerId)
      ) {
        latestDoc = mapped;
        matchDocMemoryCache.set(matchId, mapped);
        onMatchUpdate(mapped);
      }
    })
    .catch(() => undefined);

  return () => {
    disposed = true;
    if (activeMatchChannels.get(matchId) === activeBusChannelRef) {
      activeMatchChannels.delete(matchId);
    }
    if (activeDbChannelRef) {
      void supabase?.removeChannel(activeDbChannelRef).catch(() => undefined);
      activeDbChannelRef = null;
    }
    if (activeBusChannelRef) {
      void supabase?.removeChannel(activeBusChannelRef).catch(() => undefined);
      activeBusChannelRef = null;
    }
  };
}

export async function fetchAuthoritativeMatchOutcome(
  matchId: string,
): Promise<SupabaseMatchDoc | null> {
  if (!supabase || !matchId) {
    return matchDocMemoryCache.get(matchId) ?? null;
  }
  try {
    const { data, error } = await supabase
      .from('game_match_states')
      .select('*')
      .eq('match_id', matchId)
      .maybeSingle();
    if (!error && data) {
      const mapped = mapMatchStateRow(data as Record<string, unknown>);
      if (!mapped.winnerId) {
        const { data: mrRows } = await supabase
          .from('match_results')
          .select('player_id, won, opponent_user_id')
          .eq('app_match_id', matchId)
          .limit(4);
        if (mrRows && mrRows.length > 0) {
          const winnerRow = mrRows.find((r) => Boolean(r.won) && r.player_id);
          const loserRow = mrRows.find((r) => !r.won && r.opponent_user_id);
          const derivedWinnerId = winnerRow?.player_id
            ? String(winnerRow.player_id)
            : loserRow?.opponent_user_id
              ? String(loserRow.opponent_user_id)
              : '';
          if (derivedWinnerId) {
            mapped.winnerId = derivedWinnerId;
          }
        }
      }
      matchDocMemoryCache.set(matchId, mapped);
      return mapped;
    }
  } catch {
    // Fallback to memory cache if table unavailable
  }
  return matchDocMemoryCache.get(matchId) ?? null;
}

export function clearSupabaseMatchCache(matchId: string): void {
  if (!matchId) return;
  matchDocMemoryCache.delete(matchId);
}

export async function pushSupabaseMatchAction(
  matchId: string,
  payload: Partial<
    Pick<
      SupabaseMatchDoc,
      'currentTurn' | 'status' | 'winnerId' | 'endedAt' | 'seq' | 'winReason' | 'balls' | 'rules' | 'lastAction' | 'aimState'
    >
  >,
): Promise<{ ok: boolean; dbPersisted: boolean; matchDoc?: SupabaseMatchDoc }> {
  if (!supabase || !matchId) return { ok: false, dbPersisted: false };

  const prev = matchDocMemoryCache.get(matchId);
  const optimisticDoc = prev ? { ...prev, ...payload } : undefined;
  if (optimisticDoc) {
    matchDocMemoryCache.set(matchId, optimisticDoc);
  }

  const dbPatch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (payload.currentTurn !== undefined) dbPatch.current_turn = payload.currentTurn;
  if (payload.status !== undefined) dbPatch.status = payload.status;
  if (payload.winnerId !== undefined) dbPatch.winner_id = payload.winnerId || null;
  if (payload.endedAt !== undefined) dbPatch.ended_at = payload.endedAt;
  if (payload.seq !== undefined) dbPatch.seq = payload.seq;
  if (payload.winReason !== undefined) dbPatch.win_reason = payload.winReason;
  if (payload.balls !== undefined) dbPatch.balls = stripUndefinedDeep(payload.balls);
  if (payload.rules !== undefined) dbPatch.rules = stripUndefinedDeep(payload.rules);
  if (payload.lastAction !== undefined) dbPatch.last_action = stripUndefinedDeep(payload.lastAction);
  if (payload.aimState !== undefined) dbPatch.aim_state = stripUndefinedDeep(payload.aimState);

  let dbPersisted = false;
  let canonicalDoc: SupabaseMatchDoc | undefined = optimisticDoc;

  if (payload.status === 'completed') {
    try {
      const { data: updatedRow, error } = await supabase
        .from('game_match_states')
        .update(dbPatch)
        .eq('match_id', matchId)
        .select('*')
        .maybeSingle();
      if (!error && updatedRow) {
        dbPersisted = true;
        canonicalDoc = mapMatchStateRow(updatedRow as Record<string, unknown>);
        matchDocMemoryCache.set(matchId, canonicalDoc);
      }
    } catch {
      dbPersisted = false;
    }
  } else {
    let q = supabase.from('game_match_states').update(dbPatch).eq('match_id', matchId);
    if (typeof payload.seq === 'number' && payload.seq > 1) {
      q = q.lt('seq', Math.floor(payload.seq));
    }
    void Promise.resolve(q).catch(() => undefined);
  }

  const broadcastPayload = canonicalDoc
    ? stripUndefinedDeep({
        ...payload,
        ...(canonicalDoc.status ? { status: canonicalDoc.status } : {}),
        ...(canonicalDoc.winnerId ? { winnerId: canonicalDoc.winnerId } : {}),
        ...(canonicalDoc.winReason ? { winReason: canonicalDoc.winReason } : {}),
        ...(canonicalDoc.rules ? { rules: canonicalDoc.rules } : {}),
      })
    : stripUndefinedDeep(payload);

  const chan = activeMatchChannels.get(matchId);
  if (chan) {
    void chan.send({ type: 'broadcast', event: 'action', payload: broadcastPayload });
  }

  return { ok: true, dbPersisted, matchDoc: canonicalDoc };
}

export async function pushSupabaseAimState(
  matchId: string,
  aimState: SupabaseAimState,
): Promise<void> {
  if (!supabase || !matchId) return;
  const cleanAim = stripUndefinedDeep(aimState);
  const chan = activeMatchChannels.get(matchId);
  if (chan) {
    void chan.send({ type: 'broadcast', event: 'aim', payload: cleanAim });
  }
}

export async function requestSupabaseRematch(
  matchId: string,
  requesterUid: string,
  expiresAt: number = Date.now() + 30_000,
): Promise<void> {
  if (!supabase || !matchId) return;
  const chan = activeMatchChannels.get(matchId);
  if (chan) {
    await chan.send({
      type: 'broadcast',
      event: 'rematch_request',
      payload: { requesterUid, expiresAt },
    });
  }
  const prev = matchDocMemoryCache.get(matchId);
  if (prev) {
    matchDocMemoryCache.set(matchId, {
      ...prev,
      rematchStatus: 'pending',
      rematchRequesterUid: requesterUid,
      rematchExpiresAt: expiresAt,
    });
  }
}

export async function respondSupabaseRematch(
  currentMatch: SupabaseMatchDoc,
  accept: boolean,
): Promise<string | null> {
  if (!supabase) return null;
  const chan = activeMatchChannels.get(currentMatch.matchId);

  if (!accept) {
    if (chan) {
      await chan.send({
        type: 'broadcast',
        event: 'rematch_response',
        payload: { rematchStatus: 'declined' },
      });
    }
    return null;
  }

  const nextMatchId = `mf_re_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const gameVariant: GameVariant = currentMatch.gameVariant === '9ball' ? '9ball' : '8ball';
  const matchFormat: MatchFormat = currentMatch.matchFormat === '2v2' ? '2v2' : '1v1';
  const initialDeadline = Date.now() + TURN_DURATION_MS + 1800;
  const nextBalls = stripUndefinedDeep(createRackForVariant(gameVariant));
  const nextRules = stripUndefinedDeep({
    ...createInitialRulesState('A', gameVariant, matchFormat),
    turnDeadlineAt: initialDeadline,
  });

  const nextDoc: SupabaseMatchDoc = {
    ...currentMatch,
    matchId: nextMatchId,
    currentTurn: 'A',
    status: 'active',
    winnerId: '',
    endedAt: undefined,
    createdAt: new Date().toISOString(),
    seq: 1,
    winReason: '',
    balls: nextBalls,
    rules: nextRules,
    lastAction: {
      type: 'init',
      actorSlot: 'A',
      seq: 1,
      turnDeadlineAt: initialDeadline,
      timestamp: Date.now(),
    },
    rematchStatus: 'none',
    rematchRequesterUid: undefined,
    rematchExpiresAt: undefined,
    rematchNextMatchId: undefined,
  };

  let persistedViaRpc = false;
  let rpcMissing = false;
  try {
    const { data: rpcData, error: rpcErr } = await supabase.rpc('create_private_rematch', {
      p_prev_match_id: currentMatch.matchId,
      p_next_match_id: nextMatchId,
      p_balls: nextBalls,
      p_rules: nextRules,
    });
    if (rpcErr) {
      const info = extractSupabaseErrorInfo(rpcErr);
      const lower = `${info.code} ${info.message}`.toLowerCase();
      rpcMissing = info.code === '42883' || info.code === 'PGRST202' || lower.includes('could not find the function');
    } else if (rpcData && typeof rpcData === 'object') {
      const rec = rpcData as Record<string, unknown>;
      if (rec.ok === false) {
        if (chan) {
          await chan.send({
            type: 'broadcast',
            event: 'rematch_response',
            payload: { rematchStatus: 'declined' },
          });
        }
        return null;
      }
      persistedViaRpc = true;
    }
  } catch {
    persistedViaRpc = false;
  }

  matchDocMemoryCache.set(nextMatchId, nextDoc);

  if (chan) {
    await chan.send({
      type: 'broadcast',
      event: 'rematch_response',
      payload: {
        rematchStatus: 'accepted',
        rematchNextMatchId: nextMatchId,
        nextMatchDoc: nextDoc,
      },
    });
  }

  if (!persistedViaRpc && rpcMissing) {
    void Promise.resolve(
      supabase.from('game_match_states').upsert(
        {
          match_id: nextMatchId,
          room_id: currentMatch.roomId || null,
          player_a: currentMatch.playerA,
          player_b: currentMatch.playerB,
          player_a2: currentMatch.playerA2 || null,
          player_b2: currentMatch.playerB2 || null,
          participants: currentMatch.participants || [currentMatch.playerA, currentMatch.playerB],
          ball_mode: toDbBallMode(gameVariant),
          team_format: matchFormat,
          stake: currentMatch.entryFee || 0,
          current_turn: 'A',
          status: 'active',
          seq: 1,
          balls: nextBalls,
          rules: nextRules,
          last_action: nextDoc.lastAction,
        },
        { onConflict: 'match_id' },
      ),
    ).catch(() => undefined);
  }

  return nextMatchId;
}

export async function expireSupabaseRematch(matchId: string): Promise<void> {
  if (!supabase || !matchId) return;
  const chan = activeMatchChannels.get(matchId);
  if (chan) {
    await chan.send({
      type: 'broadcast',
      event: 'rematch_response',
      payload: { rematchStatus: 'expired' },
    });
  }
}

export function buildShotAction(
  actorSlot: PlayerSlot,
  seq: number,
  shot: ShotInput,
): SupabaseMatchAction {
  return {
    type: 'shot',
    actorSlot,
    seq,
    angle: shot.angle,
    power: shot.power,
    spinX: shot.spinX,
    spinY: shot.spinY,
    ...(shot.cueId ? { cueId: shot.cueId } : {}),
    ...(shot.cueBallPos ? { cueBallX: shot.cueBallPos.x, cueBallY: shot.cueBallPos.y } : {}),
    timestamp: Date.now(),
  };
}
