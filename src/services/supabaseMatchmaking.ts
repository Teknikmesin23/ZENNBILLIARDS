import type { RealtimeChannel } from '@supabase/supabase-js';
import { TURN_DURATION_MS } from '../game/constants.ts';
import { buildCalibratedRankedBotParticipant } from '../game/matchmakingTier.ts';
import { stripUndefinedDeep } from '../game/matchmakingSpin.ts';
import { pickRandomQuickMatchOpponent } from '../game/quickMatchAi.ts';
import { createInitialRulesState, createRackForVariant } from '../game/rack.ts';
import type { GameVariant, OnlineParticipantMeta, UserProfile } from '../game/types.ts';
import {
  getCurrentSupabaseUser,
  isSupabaseConfigured,
  isSupabaseSessionActive,
  supabase,
} from './supabase.ts';
import { extractSupabaseErrorInfo } from './supabaseHelpers.ts';
import {
  buildRestoredMatchInit,
  loadSupabaseMatch,
  matchDocMemoryCache,
  removeChannelsByNames,
  type ActiveSupabaseMatchInit,
  type SupabaseMatchDoc,
} from './supabaseRooms.ts';

export type MatchmakingFailureKind =
  | 'not_configured'
  | 'not_signed_in'
  | 'migration_missing'
  | 'permission_denied'
  | 'insufficient_coins'
  | 'connection_failed';

export type MatchmakingJoinResult =
  | { status: 'waiting'; rankPoints: number; coins?: number }
  | { status: 'matched'; matchInit: ActiveSupabaseMatchInit; coins?: number }
  | { status: 'unavailable'; reason: MatchmakingFailureKind; message: string };

export type MatchmakingPollResult =
  | { status: 'waiting'; coins?: number }
  | { status: 'matched'; matchInit: ActiveSupabaseMatchInit; coins?: number }
  | { status: 'error'; reason: MatchmakingFailureKind; message: string };

function classifyMatchmakingError(err: unknown): { reason: MatchmakingFailureKind; message: string } {
  const { code, message } = extractSupabaseErrorInfo(err);
  const lower = `${code} ${message}`.toLowerCase();

  if (lower.includes('not_signed_in') || lower.includes('not authenticated') || lower.includes('jwt')) {
    return {
      reason: 'not_signed_in',
      message: message || 'Please sign in first to enter online matchmaking.',
    };
  }
  if (lower.includes('insufficient_coins') || lower.includes('not enough coins')) {
    return {
      reason: 'insufficient_coins',
      message: message || 'Not enough coins for this table stake.',
    };
  }
  if (
    code === '42883' ||
    code === '42P01' ||
    code === 'PGRST202' ||
    lower.includes('does not exist') ||
    lower.includes('could not find the function') ||
    lower.includes('schema cache')
  ) {
    return {
      reason: 'migration_missing',
      message:
        'Matchmaking tables/RPC are not installed on Supabase yet. Run migration 20261128000000_zenn_matchmaking_and_state.sql.',
    };
  }
  if (code === '42501' || lower.includes('row-level security') || lower.includes('permission')) {
    return {
      reason: 'permission_denied',
      message: message || 'Database permission denied for matchmaking queue.',
    };
  }
  return {
    reason: 'connection_failed',
    message: message || 'Could not reach Supabase matchmaking server.',
  };
}

function buildUserMeta(profile: UserProfile): OnlineParticipantMeta {
  return {
    uid: profile.uid,
    username: profile.username,
    avatar: profile.avatar,
    customAvatarUrl: profile.customAvatarUrl || '',
    frame: profile.frame,
    level: profile.level,
    rating: profile.rating,
    rankPoints: profile.rankPoints ?? 0,
    equippedCue: profile.equippedCue,
    equippedTable: profile.equippedTable,
    equippedVenue: profile.equippedVenue || 'venue_billiard_cafe',
    equippedEffect: profile.equippedEffect,
    connected: true,
    isBot: false,
  };
}

async function resolveMatchedInit(matchId: string, uid: string): Promise<ActiveSupabaseMatchInit | null> {
  const loaded = await loadSupabaseMatch(matchId);
  if (!loaded) return null;
  return buildRestoredMatchInit(uid, loaded, loaded.roomId ?? null);
}

export async function joinSupabaseMatchmaking(params: {
  queueMode: 'quick' | 'ranked';
  gameVariant: GameVariant;
  stake: number;
  profile: UserProfile;
}): Promise<MatchmakingJoinResult> {
  if (!isSupabaseConfigured() || !supabase) {
    return {
      status: 'unavailable',
      reason: 'not_configured',
      message: 'Supabase is not configured in this environment.',
    };
  }
  if (!isSupabaseSessionActive()) {
    return {
      status: 'unavailable',
      reason: 'not_signed_in',
      message: 'Please sign in with an active Supabase session first.',
    };
  }

  const user = await getCurrentSupabaseUser();
  if (!user) {
    return {
      status: 'unavailable',
      reason: 'not_signed_in',
      message: 'Supabase authentication session is missing.',
    };
  }

  const initialBalls = stripUndefinedDeep(createRackForVariant(params.gameVariant));
  const initialDeadline = Date.now() + TURN_DURATION_MS + 1800;
  const initialRules = stripUndefinedDeep({
    ...createInitialRulesState('A', params.gameVariant, '1v1'),
    turnDeadlineAt: initialDeadline,
  });

  try {
    const { data, error } = await supabase.rpc('join_matchmaking_queue', {
      p_queue_mode: params.queueMode,
      p_ball_mode: params.gameVariant === '9ball' ? '9_ball' : '8_ball',
      p_stake: params.queueMode === 'ranked' ? 0 : Math.max(0, Math.floor(params.stake)),
      p_balls: initialBalls,
      p_rules: initialRules,
    });

    if (error) {
      const classified = classifyMatchmakingError(error);
      return { status: 'unavailable', ...classified };
    }

    const row = (data || {}) as Record<string, unknown>;
    if (row.ok === false) {
      const classified = classifyMatchmakingError({
        code: String(row.code || ''),
        message: String(row.error || ''),
      });
      return { status: 'unavailable', ...classified };
    }

    const coins = typeof row.coins === 'number' ? Math.max(0, Math.floor(row.coins)) : undefined;

    if (row.status === 'matched' && typeof row.match_id === 'string') {
      const matchInit = await resolveMatchedInit(row.match_id, user.id);
      if (matchInit) {
        return { status: 'matched', matchInit, ...(coins !== undefined ? { coins } : {}) };
      }
    }

    return {
      status: 'waiting',
      rankPoints: typeof row.rank_points === 'number' ? row.rank_points : params.profile.rankPoints ?? 0,
      ...(coins !== undefined ? { coins } : {}),
    };
  } catch (err) {
    const classified = classifyMatchmakingError(err);
    return { status: 'unavailable', ...classified };
  }
}

export async function pollSupabaseMatchmaking(
  queueMode: 'quick' | 'ranked',
  uid: string,
): Promise<MatchmakingPollResult> {
  if (!isSupabaseConfigured() || !supabase || !isSupabaseSessionActive()) {
    return {
      status: 'error',
      reason: 'not_configured',
      message: 'Supabase session inactive.',
    };
  }

  try {
    const { data, error } = await supabase.rpc('heartbeat_matchmaking_queue', {
      p_queue_mode: queueMode,
    });
    if (error) {
      const classified = classifyMatchmakingError(error);
      return { status: 'error', ...classified };
    }
    const row = (data || {}) as Record<string, unknown>;
    const coins = typeof row.coins === 'number' ? Math.max(0, Math.floor(row.coins)) : undefined;
    if (row.status === 'matched' && typeof row.match_id === 'string') {
      const matchInit = await resolveMatchedInit(row.match_id, uid);
      if (matchInit) {
        return { status: 'matched', matchInit, ...(coins !== undefined ? { coins } : {}) };
      }
    }
    return { status: 'waiting', ...(coins !== undefined ? { coins } : {}) };
  } catch (err) {
    const classified = classifyMatchmakingError(err);
    return { status: 'error', ...classified };
  }
}

export async function leaveSupabaseMatchmaking(): Promise<{ refunded?: number; coins?: number }> {
  if (!isSupabaseConfigured() || !supabase || !isSupabaseSessionActive()) return {};
  try {
    const { data, error } = await supabase.rpc('leave_matchmaking_queue');
    if (!error && data && typeof data === 'object') {
      const rec = data as Record<string, unknown>;
      return {
        refunded: typeof rec.refunded === 'number' ? Math.max(0, Math.floor(rec.refunded)) : undefined,
        coins: typeof rec.coins === 'number' ? Math.max(0, Math.floor(rec.coins)) : undefined,
      };
    }
  } catch {
    // Non-fatal cleanup
  }
  return {};
}

let matchmakingQueueChanSeq = 0;

export function subscribeSupabaseMatchmakingQueue(
  uid: string,
  onMatchedMatchId: (matchId: string) => void,
): () => void {
  if (!supabase || !uid || !isSupabaseSessionActive()) return () => {};
  let disposed = false;
  let channel: RealtimeChannel | null = null;
  const topic = `zenn_mm_queue:${uid}:${++matchmakingQueueChanSeq}`;

  const setup = () => {
    if (disposed || !supabase) return;

    const nextChan = supabase
      .channel(topic)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'matchmaking_queue',
          filter: `user_id=eq.${uid}`,
        },
        ({ new: row }) => {
          if (disposed || !row) return;
          const rec = row as Record<string, unknown>;
          if (rec.status === 'matched' && typeof rec.matched_match_id === 'string') {
            onMatchedMatchId(rec.matched_match_id);
          }
        },
      )
      .subscribe();
    channel = nextChan;
  };

  setup();

  return () => {
    disposed = true;
    if (channel) {
      void supabase?.removeChannel(channel).catch(() => undefined);
      channel = null;
    }
  };
}

/**
 * Starts an explicit solo match against a calibrated Bot ONLY after the human-first queue
 * times out (or offline practice fallback for Quick Match). Never pretends a bot is human.
 */
export async function startSupabaseBotFallbackMatch(params: {
  queueMode: 'quick' | 'ranked';
  gameVariant: GameVariant;
  stake: number;
  profile: UserProfile;
}): Promise<
  | { ok: true; matchInit: ActiveSupabaseMatchInit; coins?: number }
  | { ok: false; message: string }
> {
  const botMeta: OnlineParticipantMeta =
    params.queueMode === 'ranked'
      ? buildCalibratedRankedBotParticipant(params.profile.rankPoints ?? 0)
      : pickRandomQuickMatchOpponent();

  const matchId = `${params.queueMode === 'ranked' ? 'rk_bot' : 'qm_bot'}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const initialBalls = stripUndefinedDeep(createRackForVariant(params.gameVariant));
  const initialDeadline = Date.now() + TURN_DURATION_MS + 1800;
  const initialRules = stripUndefinedDeep({
    ...createInitialRulesState('A', params.gameVariant, '1v1'),
    turnDeadlineAt: initialDeadline,
  });

  let updatedCoins: number | undefined;

  // For Ranked bot matches, server registration via Supabase RPC is required for authoritative settlement.
  if (params.queueMode === 'ranked') {
    if (!supabase || !isSupabaseSessionActive()) {
      return {
        ok: false,
        message: 'Ranked matches require an active Supabase connection.',
      };
    }
    const { data, error } = await supabase.rpc('start_bot_fallback_match', {
      p_queue_mode: 'ranked',
      p_ball_mode: params.gameVariant === '9ball' ? '9_ball' : '8_ball',
      p_stake: 0,
      p_match_id: matchId,
      p_balls: initialBalls,
      p_rules: initialRules,
    });
    if (error || (data && (data as Record<string, unknown>).ok === false)) {
      return {
        ok: false,
        message:
          error?.message ||
          String((data as Record<string, unknown> | undefined)?.error || 'Ranked Bot match could not be registered.'),
      };
    }
    if (data && typeof (data as Record<string, unknown>).coins === 'number') {
      updatedCoins = Math.max(0, Math.floor((data as Record<string, unknown>).coins as number));
    }
  } else if (supabase && isSupabaseSessionActive()) {
    // Quick Match vs Bot: register via RPC if available and enforce stake check when RPC responds
    try {
      const { data, error } = await supabase.rpc('start_bot_fallback_match', {
        p_queue_mode: 'quick',
        p_ball_mode: params.gameVariant === '9ball' ? '9_ball' : '8_ball',
        p_stake: Math.max(0, Math.floor(params.stake)),
        p_match_id: matchId,
        p_balls: initialBalls,
        p_rules: initialRules,
      });
      if (!error && data && typeof data === 'object') {
        const rec = data as Record<string, unknown>;
        if (rec.ok === false) {
          return {
            ok: false,
            message: String(rec.error || 'Not enough coins for this table stake.'),
          };
        }
        if (typeof rec.coins === 'number') {
          updatedCoins = Math.max(0, Math.floor(rec.coins));
        }
      }
    } catch {
      // Safe fallback to local simulation if Quick offline or migration missing
    }
  }

  const playerAMeta = buildUserMeta(params.profile);
  const seededDoc: SupabaseMatchDoc = {
    matchId,
    roomId: null,
    playerA: params.profile.uid,
    playerB: botMeta.uid,
    participants: [params.profile.uid],
    gameMode: params.queueMode === 'ranked' ? 'online_ranked' : 'quick_match',
    gameVariant: params.gameVariant,
    matchFormat: '1v1',
    currentTurn: 'A',
    status: 'active',
    winnerId: '',
    createdAt: new Date().toISOString(),
    entryFee: params.queueMode === 'ranked' ? 0 : Math.max(0, Math.floor(params.stake)),
    seq: 1,
    winReason: '',
    balls: initialBalls,
    rules: initialRules,
    lastAction: {
      type: 'init',
      actorSlot: 'A',
      seq: 1,
      turnDeadlineAt: initialDeadline,
      timestamp: Date.now(),
    },
    rematchStatus: 'none',
  };
  matchDocMemoryCache.set(matchId, seededDoc);

  return {
    ok: true,
    ...(updatedCoins !== undefined ? { coins: updatedCoins } : {}),
    matchInit: {
      matchId,
      roomId: null,
      gameMode: seededDoc.gameMode,
      matchFormat: '1v1',
      entryFee: seededDoc.entryFee,
      yourSlot: 'A',
      yourSeatIndex: 0,
      reconnectToken: '',
      seq: 1,
      simulating: false,
      balls: initialBalls,
      rules: initialRules,
      realtimeSync: false,
      playerA: playerAMeta,
      playerB: { ...botMeta, isBot: true },
    },
  };
}
