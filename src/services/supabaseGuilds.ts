import { isValidCustomAvatarUrl } from '../game/avatarCrop.ts';
import { getGuildEmblem, type CreateGuildInput } from '../game/guild.ts';
import { formatPlayerId, isFormattedNineDigitPlayerId } from '../game/playerId.ts';
import { TIER_ORDER } from '../game/rank.ts';
import type {
  GuildActivityEntry,
  GuildDetail,
  GuildInvite,
  GuildJoinRequest,
  GuildMember,
  GuildRole,
  GuildSummary,
  RankTier,
} from '../game/types.ts';
import { isSupabaseSessionActive, supabase } from './supabase.ts';
import { extractSupabaseErrorInfo } from './supabaseHelpers.ts';

function isMissingGuildRpcError(err: unknown): boolean {
  const { code, message } = extractSupabaseErrorInfo(err);
  const lower = `${code} ${message}`.toLowerCase();
  return (
    code === '42883' ||
    code === '42P01' ||
    code === 'PGRST202' ||
    code === '404' ||
    lower.includes('could not find the function') ||
    lower.includes('does not exist') ||
    lower.includes('schema cache')
  );
}

const GUILD_MIGRATION_HINT =
  'Guild feature requires applying Supabase migration 20261130010000_zenn_guilds_and_likes.sql first.';

function toRankTier(val: unknown): RankTier | null {
  if (typeof val !== 'string') return null;
  return TIER_ORDER.includes(val as RankTier) ? (val as RankTier) : null;
}

function toGuildRole(val: unknown): GuildRole {
  if (val === 'leader' || val === 'acting_leader' || val === 'admin') return val;
  return 'member';
}

function safePlayerId(raw: unknown): string {
  const formatted = formatPlayerId(typeof raw === 'string' ? raw : '');
  return isFormattedNineDigitPlayerId(formatted) ? formatted : '000-000-000';
}

function resolveAvatarField(avatarUrl: unknown, equippedAvatar: unknown): { avatar: string; customAvatarUrl: string } {
  const rawUrl = typeof avatarUrl === 'string' ? avatarUrl.trim() : '';
  const eq = typeof equippedAvatar === 'string' && equippedAvatar ? equippedAvatar : '';
  if (rawUrl.startsWith('avatar_')) {
    return { avatar: rawUrl, customAvatarUrl: '' };
  }
  if (rawUrl && isValidCustomAvatarUrl(rawUrl)) {
    return { avatar: eq || 'avatar_ace', customAvatarUrl: rawUrl };
  }
  return { avatar: eq || 'avatar_ace', customAvatarUrl: '' };
}

export function mapGuildSummaryRow(raw: unknown): GuildSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' ? r.id : '';
  if (!id) return null;
  const emblem = getGuildEmblem(typeof r.emblem_id === 'string' ? r.emblem_id : undefined);
  return {
    id,
    guildCode: String(r.guild_code || ''),
    name: String(r.name || 'Guild'),
    tag: String(r.tag || ''),
    emblemId: emblem.id,
    slogan: String(r.slogan || ''),
    location: String(r.location || 'Indonesia'),
    guildType: r.guild_type === 'casual' ? 'casual' : 'competitive',
    acceptanceMode: r.acceptance_mode === 'manual' ? 'manual' : 'auto',
    minLevel: typeof r.min_level === 'number' ? Math.max(1, Math.floor(r.min_level)) : 1,
    minTier: toRankTier(r.min_tier),
    leaderId: String(r.leader_id || ''),
    leaderName: typeof r.leader_name === 'string' ? r.leader_name : 'Leader',
    capacity: typeof r.capacity === 'number' ? Math.max(5, Math.min(15, Math.floor(r.capacity))) : 5,
    memberCount: typeof r.member_count === 'number' ? Math.max(0, Math.floor(r.member_count)) : 0,
    onlineCount: typeof r.online_count === 'number' ? Math.max(0, Math.floor(r.online_count)) : 0,
    activityPoints: typeof r.activity_points === 'number' ? Math.max(0, Math.floor(r.activity_points)) : 0,
    hasPendingRequest: Boolean(r.has_pending_request),
    createdAt: String(r.created_at || ''),
    updatedAt: String(r.updated_at || ''),
  };
}

export function mapGuildDetailRow(raw: unknown): GuildDetail | null {
  const summary = mapGuildSummaryRow(raw);
  if (!summary || !raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;

  const rawMembers = Array.isArray(r.members) ? r.members : [];
  const members: GuildMember[] = rawMembers
    .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
    .map((m) => {
      const av = resolveAvatarField(m.avatar_url, m.equipped_avatar);
      return {
        userId: String(m.user_id || ''),
        playerId: safePlayerId(m.player_id),
        username: String(m.display_name || 'Player'),
        avatar: av.avatar,
        customAvatarUrl: av.customAvatarUrl,
        frame: typeof m.equipped_frame === 'string' && m.equipped_frame ? m.equipped_frame : 'frame_bronze',
        equippedBackground:
          typeof m.active_background === 'string' && m.active_background ? m.active_background : 'bg_starter',
        level: typeof m.level === 'number' ? Math.max(1, Math.floor(m.level)) : 1,
        rankPoints: typeof m.rank_points === 'number' ? Math.max(0, Math.floor(m.rank_points)) : 0,
        likesCount: typeof m.likes_count === 'number' ? Math.max(0, Math.floor(m.likes_count)) : 0,
        likedByMe: Boolean(m.liked_by_me),
        role: toGuildRole(m.role),
        activityPoints: typeof m.activity_points === 'number' ? Math.max(0, Math.floor(m.activity_points)) : 0,
        online: Boolean(m.online),
        joinedAt: String(m.joined_at || ''),
      };
    });

  const rawRequests = Array.isArray(r.pending_requests) ? r.pending_requests : [];
  const pendingRequests: GuildJoinRequest[] = rawRequests
    .filter((req): req is Record<string, unknown> => Boolean(req && typeof req === 'object'))
    .map((req) => {
      const av = resolveAvatarField(req.avatar_url, req.equipped_avatar);
      return {
        id: String(req.id || ''),
        guildId: String(req.guild_id || summary.id),
        userId: String(req.user_id || ''),
        playerId: safePlayerId(req.player_id),
        username: String(req.display_name || 'Player'),
        avatar: av.avatar,
        customAvatarUrl: av.customAvatarUrl,
        frame: typeof req.equipped_frame === 'string' && req.equipped_frame ? req.equipped_frame : 'frame_bronze',
        level: typeof req.level === 'number' ? Math.max(1, Math.floor(req.level)) : 1,
        rankPoints: typeof req.rank_points === 'number' ? Math.max(0, Math.floor(req.rank_points)) : 0,
        status: req.status === 'accepted' ? 'accepted' : req.status === 'rejected' ? 'rejected' : 'pending',
        createdAt: String(req.created_at || ''),
      };
    });

  const rawLogs = Array.isArray(r.activity_logs) ? r.activity_logs : [];
  const activityLogs: GuildActivityEntry[] = rawLogs
    .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object'))
    .map((entry) => ({
      id: String(entry.id || ''),
      guildId: String(entry.guild_id || summary.id),
      userId: String(entry.user_id || ''),
      username: String(entry.display_name || 'Player'),
      matchId: String(entry.match_id || ''),
      gameMode: String(entry.game_mode || 'quick_match'),
      won: Boolean(entry.won),
      pointsDelta: typeof entry.points_delta === 'number' ? Math.max(0, Math.floor(entry.points_delta)) : 0,
      createdAt: String(entry.created_at || ''),
    }));

  return {
    ...summary,
    members,
    pendingRequests,
    activityLogs,
  };
}

export function mapGuildInviteRow(raw: unknown): GuildInvite | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' ? r.id : '';
  if (!id) return null;
  return {
    id,
    guildId: String(r.guild_id || ''),
    guildCode: String(r.guild_code || ''),
    guildName: String(r.guild_name || 'Guild'),
    guildTag: String(r.guild_tag || ''),
    emblemId: getGuildEmblem(typeof r.emblem_id === 'string' ? r.emblem_id : undefined).id,
    guildType: r.guild_type === 'casual' ? 'casual' : 'competitive',
    invitedByName: String(r.invited_by_name || 'Leader'),
    memberCount: typeof r.member_count === 'number' ? Math.max(0, Math.floor(r.member_count)) : 0,
    capacity: typeof r.capacity === 'number' ? Math.max(5, Math.floor(r.capacity)) : 5,
    status: r.status === 'accepted' ? 'accepted' : r.status === 'declined' ? 'declined' : 'pending',
    createdAt: String(r.created_at || ''),
  };
}

export interface MyGuildStateResult {
  ok: boolean;
  likesCount: number;
  myRole: GuildRole | null;
  guild: GuildDetail | null;
  incomingInvites: GuildInvite[];
  migrationMissing?: boolean;
  error?: string;
}

export async function fetchMyGuildStateViaSupabase(): Promise<MyGuildStateResult> {
  if (!supabase || !isSupabaseSessionActive()) {
    return { ok: false, likesCount: 0, myRole: null, guild: null, incomingInvites: [], error: 'Not signed in' };
  }
  try {
    const { data, error } = await supabase.rpc('get_my_guild_state');
    if (error) {
      if (isMissingGuildRpcError(error)) {
        return {
          ok: false,
          likesCount: 0,
          myRole: null,
          guild: null,
          incomingInvites: [],
          migrationMissing: true,
          error: GUILD_MIGRATION_HINT,
        };
      }
      return {
        ok: false,
        likesCount: 0,
        myRole: null,
        guild: null,
        incomingInvites: [],
        error: extractSupabaseErrorInfo(error).message || 'Failed to load guild state',
      };
    }
    const p = (data || {}) as Record<string, unknown>;
    if (p.ok !== true) {
      return {
        ok: false,
        likesCount: 0,
        myRole: null,
        guild: null,
        incomingInvites: [],
        error: String(p.error || 'Failed to load guild state'),
      };
    }
    const guild = p.guild ? mapGuildDetailRow(p.guild) : null;
    const invites = Array.isArray(p.incoming_invites)
      ? p.incoming_invites.map(mapGuildInviteRow).filter((x): x is GuildInvite => Boolean(x))
      : [];
    return {
      ok: true,
      likesCount: typeof p.likes_count === 'number' ? Math.max(0, Math.floor(p.likes_count)) : 0,
      myRole: p.my_role ? toGuildRole(p.my_role) : null,
      guild,
      incomingInvites: invites,
    };
  } catch (err) {
    return {
      ok: false,
      likesCount: 0,
      myRole: null,
      guild: null,
      incomingInvites: [],
      error: extractSupabaseErrorInfo(err).message || 'Network error loading guild state',
    };
  }
}

export async function searchGuildsViaSupabase(params: {
  query?: string;
  guildType?: 'all' | 'competitive' | 'casual';
  acceptance?: 'all' | 'auto' | 'manual';
  onlyOpen?: boolean;
  limit?: number;
}): Promise<{ ok: boolean; guilds: GuildSummary[]; migrationMissing?: boolean; error?: string }> {
  if (!supabase || !isSupabaseSessionActive()) {
    return { ok: false, guilds: [], error: 'Not signed in' };
  }
  try {
    const { data, error } = await supabase.rpc('search_guilds', {
      p_query: params.query || '',
      p_type: params.guildType || 'all',
      p_acceptance: params.acceptance || 'all',
      p_only_open: Boolean(params.onlyOpen),
      p_limit: params.limit ?? 30,
    });
    if (error) {
      if (isMissingGuildRpcError(error)) {
        return { ok: false, guilds: [], migrationMissing: true, error: GUILD_MIGRATION_HINT };
      }
      return { ok: false, guilds: [], error: extractSupabaseErrorInfo(error).message || 'Failed to search guilds' };
    }
    const p = (data || {}) as Record<string, unknown>;
    if (p.ok !== true) {
      return { ok: false, guilds: [], error: String(p.error || 'Guild search failed') };
    }
    const list = Array.isArray(p.guilds)
      ? p.guilds.map(mapGuildSummaryRow).filter((x): x is GuildSummary => Boolean(x))
      : [];
    return { ok: true, guilds: list };
  } catch (err) {
    return { ok: false, guilds: [], error: extractSupabaseErrorInfo(err).message || 'Network error searching guilds' };
  }
}

export async function fetchGuildDetailViaSupabase(
  guildId: string,
): Promise<{ ok: boolean; guild?: GuildDetail; error?: string }> {
  if (!supabase || !isSupabaseSessionActive()) {
    return { ok: false, error: 'Not signed in' };
  }
  try {
    const { data, error } = await supabase.rpc('get_guild_detail', { p_guild_id: guildId });
    if (error) {
      if (isMissingGuildRpcError(error)) return { ok: false, error: GUILD_MIGRATION_HINT };
      return { ok: false, error: extractSupabaseErrorInfo(error).message || 'Failed to load guild detail' };
    }
    const p = (data || {}) as Record<string, unknown>;
    if (p.ok !== true) return { ok: false, error: String(p.error || 'Guild not found') };
    const guild = mapGuildDetailRow(p.guild);
    if (!guild) return { ok: false, error: 'Invalid guild response' };
    return { ok: true, guild };
  } catch (err) {
    return { ok: false, error: extractSupabaseErrorInfo(err).message || 'Network error loading guild' };
  }
}

export async function fetchGuildLeaderboardViaSupabase(
  limit = 25,
): Promise<{ ok: boolean; guilds: GuildSummary[]; error?: string }> {
  if (!supabase || !isSupabaseSessionActive()) {
    return { ok: false, guilds: [], error: 'Not signed in' };
  }
  try {
    const { data, error } = await supabase.rpc('get_guild_leaderboard', { p_limit: limit });
    if (error) {
      if (isMissingGuildRpcError(error)) return { ok: false, guilds: [], error: GUILD_MIGRATION_HINT };
      return { ok: false, guilds: [], error: extractSupabaseErrorInfo(error).message || 'Failed to load guild leaderboard' };
    }
    const p = (data || {}) as Record<string, unknown>;
    if (p.ok !== true) return { ok: false, guilds: [], error: String(p.error || 'Failed to load leaderboard') };
    const guilds = Array.isArray(p.guilds)
      ? p.guilds.map(mapGuildSummaryRow).filter((x): x is GuildSummary => Boolean(x))
      : [];
    return { ok: true, guilds };
  } catch (err) {
    return { ok: false, guilds: [], error: extractSupabaseErrorInfo(err).message || 'Network error loading leaderboard' };
  }
}

export async function createGuildViaSupabase(
  input: CreateGuildInput,
): Promise<{ ok: true; coins?: number; guild: GuildDetail } | { ok: false; error: string }> {
  if (!supabase || !isSupabaseSessionActive()) {
    return { ok: false, error: 'Sign in with a Supabase account to create a persistent guild.' };
  }
  try {
    const { data, error } = await supabase.rpc('create_guild', {
      p_name: input.name,
      p_tag: input.tag,
      p_emblem_id: input.emblemId,
      p_slogan: input.slogan,
      p_location: input.location,
      p_guild_type: input.guildType,
      p_acceptance_mode: input.acceptanceMode,
      p_min_level: input.minLevel,
      p_min_tier: input.minTier,
    });
    if (error) {
      if (isMissingGuildRpcError(error)) return { ok: false, error: GUILD_MIGRATION_HINT };
      return { ok: false, error: extractSupabaseErrorInfo(error).message || 'Failed to create guild' };
    }
    const p = (data || {}) as Record<string, unknown>;
    if (p.ok !== true) {
      return { ok: false, error: String(p.error || 'Guild creation rejected by server') };
    }
    const guild = mapGuildDetailRow(p.guild);
    if (!guild) {
      return { ok: false, error: 'Guild created, but detail payload was incomplete.' };
    }
    const coins = typeof p.coins === 'number' ? Math.max(0, Math.floor(p.coins)) : undefined;
    return { ok: true, coins, guild };
  } catch (err) {
    return { ok: false, error: extractSupabaseErrorInfo(err).message || 'Network error creating guild' };
  }
}

export async function upgradeGuildCapacityViaSupabase(
  guildId: string,
): Promise<{ ok: true; coins?: number; capacity: number; guild: GuildDetail } | { ok: false; error: string }> {
  if (!supabase || !isSupabaseSessionActive()) {
    return { ok: false, error: 'Not signed in' };
  }
  try {
    const { data, error } = await supabase.rpc('upgrade_guild_capacity', { p_guild_id: guildId });
    if (error) {
      if (isMissingGuildRpcError(error)) return { ok: false, error: GUILD_MIGRATION_HINT };
      return { ok: false, error: extractSupabaseErrorInfo(error).message || 'Capacity upgrade failed' };
    }
    const p = (data || {}) as Record<string, unknown>;
    if (p.ok !== true) {
      return { ok: false, error: String(p.error || 'Capacity upgrade rejected by server') };
    }
    const guild = mapGuildDetailRow(p.guild);
    if (!guild) return { ok: false, error: 'Updated guild payload missing' };
    return {
      ok: true,
      coins: typeof p.coins === 'number' ? Math.max(0, Math.floor(p.coins)) : undefined,
      capacity: typeof p.capacity === 'number' ? Math.floor(p.capacity) : guild.capacity,
      guild,
    };
  } catch (err) {
    return { ok: false, error: extractSupabaseErrorInfo(err).message || 'Network error upgrading capacity' };
  }
}

export async function joinGuildViaSupabase(
  guildId: string,
): Promise<{ ok: true; joined: boolean; pending: boolean; guild?: GuildDetail } | { ok: false; error: string }> {
  if (!supabase || !isSupabaseSessionActive()) {
    return { ok: false, error: 'Not signed in' };
  }
  try {
    const { data, error } = await supabase.rpc('join_guild', { p_guild_id: guildId });
    if (error) {
      if (isMissingGuildRpcError(error)) return { ok: false, error: GUILD_MIGRATION_HINT };
      return { ok: false, error: extractSupabaseErrorInfo(error).message || 'Failed to join guild' };
    }
    const p = (data || {}) as Record<string, unknown>;
    if (p.ok !== true) return { ok: false, error: String(p.error || 'Join request rejected') };
    return {
      ok: true,
      joined: Boolean(p.joined),
      pending: Boolean(p.pending),
      guild: p.guild ? mapGuildDetailRow(p.guild) || undefined : undefined,
    };
  } catch (err) {
    return { ok: false, error: extractSupabaseErrorInfo(err).message || 'Network error joining guild' };
  }
}

export async function reviewGuildRequestViaSupabase(
  requestId: string,
  approve: boolean,
): Promise<{ ok: true; guild?: GuildDetail } | { ok: false; error: string }> {
  if (!supabase || !isSupabaseSessionActive()) return { ok: false, error: 'Not signed in' };
  try {
    const { data, error } = await supabase.rpc('review_guild_request', {
      p_request_id: requestId,
      p_approve: approve,
    });
    if (error) {
      if (isMissingGuildRpcError(error)) return { ok: false, error: GUILD_MIGRATION_HINT };
      return { ok: false, error: extractSupabaseErrorInfo(error).message || 'Failed to review request' };
    }
    const p = (data || {}) as Record<string, unknown>;
    if (p.ok !== true) return { ok: false, error: String(p.error || 'Request review failed') };
    return { ok: true, guild: p.guild ? mapGuildDetailRow(p.guild) || undefined : undefined };
  } catch (err) {
    return { ok: false, error: extractSupabaseErrorInfo(err).message || 'Network error reviewing request' };
  }
}

export async function inviteToGuildViaSupabase(
  guildId: string,
  targetPlayerId: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!supabase || !isSupabaseSessionActive()) return { ok: false, error: 'Not signed in' };
  try {
    const { data, error } = await supabase.rpc('invite_to_guild', {
      p_guild_id: guildId,
      p_target_player_id: targetPlayerId,
    });
    if (error) {
      if (isMissingGuildRpcError(error)) return { ok: false, error: GUILD_MIGRATION_HINT };
      return { ok: false, error: extractSupabaseErrorInfo(error).message || 'Failed to send invite' };
    }
    const p = (data || {}) as Record<string, unknown>;
    if (p.ok !== true) return { ok: false, error: String(p.error || 'Invite rejected') };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: extractSupabaseErrorInfo(err).message || 'Network error inviting player' };
  }
}

export async function respondGuildInviteViaSupabase(
  inviteId: string,
  accept: boolean,
): Promise<{ ok: true; accepted: boolean; guild?: GuildDetail } | { ok: false; error: string }> {
  if (!supabase || !isSupabaseSessionActive()) return { ok: false, error: 'Not signed in' };
  try {
    const { data, error } = await supabase.rpc('respond_guild_invite', {
      p_invite_id: inviteId,
      p_accept: accept,
    });
    if (error) {
      if (isMissingGuildRpcError(error)) return { ok: false, error: GUILD_MIGRATION_HINT };
      return { ok: false, error: extractSupabaseErrorInfo(error).message || 'Failed to respond to invite' };
    }
    const p = (data || {}) as Record<string, unknown>;
    if (p.ok !== true) return { ok: false, error: String(p.error || 'Invite response rejected') };
    return {
      ok: true,
      accepted: Boolean(p.accepted),
      guild: p.guild ? mapGuildDetailRow(p.guild) || undefined : undefined,
    };
  } catch (err) {
    return { ok: false, error: extractSupabaseErrorInfo(err).message || 'Network error responding to invite' };
  }
}

export async function manageGuildMemberViaSupabase(
  guildId: string,
  targetUserId: string,
  action: 'promote_admin' | 'demote_member' | 'set_acting_leader' | 'clear_acting_leader' | 'transfer_ownership' | 'kick',
): Promise<{ ok: true; guild?: GuildDetail } | { ok: false; error: string }> {
  if (!supabase || !isSupabaseSessionActive()) return { ok: false, error: 'Not signed in' };
  try {
    const { data, error } = await supabase.rpc('manage_guild_member', {
      p_guild_id: guildId,
      p_target_user_id: targetUserId,
      p_action: action,
    });
    if (error) {
      if (isMissingGuildRpcError(error)) return { ok: false, error: GUILD_MIGRATION_HINT };
      return { ok: false, error: extractSupabaseErrorInfo(error).message || 'Member action failed' };
    }
    const p = (data || {}) as Record<string, unknown>;
    if (p.ok !== true) return { ok: false, error: String(p.error || 'Member action rejected') };
    return { ok: true, guild: p.guild ? mapGuildDetailRow(p.guild) || undefined : undefined };
  } catch (err) {
    return { ok: false, error: extractSupabaseErrorInfo(err).message || 'Network error updating member' };
  }
}

export async function leaveGuildViaSupabase(guildId: string): Promise<{ ok: boolean; error?: string }> {
  if (!supabase || !isSupabaseSessionActive()) return { ok: false, error: 'Not signed in' };
  try {
    const { data, error } = await supabase.rpc('leave_guild', { p_guild_id: guildId });
    if (error) {
      if (isMissingGuildRpcError(error)) return { ok: false, error: GUILD_MIGRATION_HINT };
      return { ok: false, error: extractSupabaseErrorInfo(error).message || 'Failed to leave guild' };
    }
    const p = (data || {}) as Record<string, unknown>;
    if (p.ok !== true) return { ok: false, error: String(p.error || 'Cannot leave guild') };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: extractSupabaseErrorInfo(err).message || 'Network error leaving guild' };
  }
}

export async function disbandGuildViaSupabase(guildId: string): Promise<{ ok: boolean; error?: string }> {
  if (!supabase || !isSupabaseSessionActive()) return { ok: false, error: 'Not signed in' };
  try {
    const { data, error } = await supabase.rpc('disband_guild', { p_guild_id: guildId });
    if (error) {
      if (isMissingGuildRpcError(error)) return { ok: false, error: GUILD_MIGRATION_HINT };
      return { ok: false, error: extractSupabaseErrorInfo(error).message || 'Failed to disband guild' };
    }
    const p = (data || {}) as Record<string, unknown>;
    if (p.ok !== true) return { ok: false, error: String(p.error || 'Cannot disband guild') };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: extractSupabaseErrorInfo(err).message || 'Network error disbanding guild' };
  }
}

export async function likePlayerViaSupabase(
  targetUserId: string,
): Promise<{ ok: true; likesCount: number; alreadyLiked: boolean } | { ok: false; error: string }> {
  if (!supabase || !isSupabaseSessionActive()) {
    return { ok: false, error: 'Not signed in' };
  }
  try {
    const { data, error } = await supabase.rpc('like_player', { p_target_user_id: targetUserId });
    if (error) {
      if (isMissingGuildRpcError(error)) return { ok: false, error: GUILD_MIGRATION_HINT };
      return { ok: false, error: extractSupabaseErrorInfo(error).message || 'Failed to like player' };
    }
    const p = (data || {}) as Record<string, unknown>;
    if (p.ok !== true) return { ok: false, error: String(p.error || 'Like rejected') };
    return {
      ok: true,
      likesCount: typeof p.likes_count === 'number' ? Math.max(0, Math.floor(p.likes_count)) : 0,
      alreadyLiked: Boolean(p.already_liked),
    };
  } catch (err) {
    return { ok: false, error: extractSupabaseErrorInfo(err).message || 'Network error liking player' };
  }
}
