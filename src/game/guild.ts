import { getRankFromPoints, TIER_ORDER } from './rank.ts';
import type {
  GuildAcceptanceMode,
  GuildDetail,
  GuildMember,
  GuildRole,
  GuildSummary,
  GuildType,
  RankTier,
  UserProfile,
} from './types.ts';

export const GUILD_CREATION_COST = 5000;
export const GUILD_INITIAL_CAPACITY = 5;
export const GUILD_MAX_CAPACITY = 15;
export const GUILD_NAME_MIN_LENGTH = 3;
export const GUILD_NAME_MAX_LENGTH = 12;
export const GUILD_TAG_MAX_LENGTH = 4;
export const GUILD_SLOGAN_MAX_LENGTH = 120;
export const GUILD_UPGRADE_STEP_COST = 25000;

export interface GuildCapacityUpgradeOption {
  fromCapacity: number;
  toCapacity: number;
  cost: number;
}

export const GUILD_CAPACITY_UPGRADES: readonly GuildCapacityUpgradeOption[] = [
  { fromCapacity: 5, toCapacity: 10, cost: GUILD_UPGRADE_STEP_COST },
  { fromCapacity: 10, toCapacity: 15, cost: GUILD_UPGRADE_STEP_COST },
] as const;

export interface GuildEmblemDef {
  id: string;
  nameEn: string;
  nameId: string;
  primary: string;
  secondary: string;
  trim: string;
}

export const GUILD_EMBLEMS: readonly GuildEmblemDef[] = [
  {
    id: 'emblem_lion_sovereign',
    nameEn: 'Lion Sovereign',
    nameId: 'Singa Berdaulat',
    primary: '#f59e0b',
    secondary: '#78350f',
    trim: '#fef08a',
  },
  {
    id: 'emblem_crowned_eight',
    nameEn: 'Crowned Eight',
    nameId: 'Delapan Mahkota',
    primary: '#dc2626',
    secondary: '#450a0a',
    trim: '#fde047',
  },
  {
    id: 'emblem_obsidian_eagle',
    nameEn: 'Obsidian Eagle',
    nameId: 'Elang Obsidian',
    primary: '#94a3b8',
    secondary: '#0f172a',
    trim: '#f8fafc',
  },
  {
    id: 'emblem_twin_cues',
    nameEn: 'Imperial Cues',
    nameId: 'Stik Kekaisaran',
    primary: '#10b981',
    secondary: '#064e3b',
    trim: '#a7f3d0',
  },
  {
    id: 'emblem_sapphire_wolf',
    nameEn: 'Sapphire Wolf',
    nameId: 'Serigala Safir',
    primary: '#38bdf8',
    secondary: '#0c4a6e',
    trim: '#e0f2fe',
  },
  {
    id: 'emblem_diamond_ace',
    nameEn: 'Diamond Ace',
    nameId: 'As Berlian',
    primary: '#60a5fa',
    secondary: '#1e3a8a',
    trim: '#eff6ff',
  },
  {
    id: 'emblem_crimson_viper',
    nameEn: 'Crimson Viper',
    nameId: 'Viper Merah',
    primary: '#ef4444',
    secondary: '#7f1d1d',
    trim: '#fecaca',
  },
  {
    id: 'emblem_onyx_phoenix',
    nameEn: 'Onyx Phoenix',
    nameId: 'Phoenix Onyx',
    primary: '#fbbf24',
    secondary: '#991b1b',
    trim: '#fffbeb',
  },
] as const;

export const GUILD_LOCATIONS: readonly string[] = [
  'Indonesia',
  'Jakarta',
  'Surabaya',
  'Bandung',
  'Medan',
  'Makassar',
  'Palangka Raya',
  'Malaysia',
  'Singapore',
  'Global',
] as const;

export const GUILD_MIN_LEVEL_OPTIONS: readonly number[] = [1, 3, 5, 10, 20, 35, 50] as const;

export interface CreateGuildInput {
  name: string;
  tag: string;
  emblemId: string;
  slogan: string;
  location: string;
  guildType: GuildType;
  acceptanceMode: GuildAcceptanceMode;
  minLevel: number;
  minTier: RankTier | null;
}

export type CreateGuildValidationCode =
  | 'INVALID_NAME'
  | 'INVALID_TAG'
  | 'INVALID_EMBLEM'
  | 'INVALID_SLOGAN'
  | 'INVALID_LOCATION'
  | 'INVALID_TYPE'
  | 'INVALID_ACCEPTANCE'
  | 'INVALID_MIN_LEVEL'
  | 'INVALID_MIN_TIER'
  | 'ALREADY_IN_GUILD'
  | 'INSUFFICIENT_COINS';

export interface ValidationResult<T> {
  ok: boolean;
  code?: CreateGuildValidationCode;
  error?: string;
  value?: T;
}

export function normalizeGuildTag(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, GUILD_TAG_MAX_LENGTH);
}

export function getGuildEmblem(emblemId?: string | null): GuildEmblemDef {
  return GUILD_EMBLEMS.find((e) => e.id === emblemId) ?? GUILD_EMBLEMS[0];
}

export function validateCreateGuildInput(
  input: CreateGuildInput,
  playerCoins: number,
  currentGuildId?: string | null,
): ValidationResult<CreateGuildInput> {
  if (currentGuildId) {
    return {
      ok: false,
      code: 'ALREADY_IN_GUILD',
      error: 'You must leave or disband your current guild before creating a new one.',
    };
  }

  const trimmedName = input.name.replace(/\s+/g, ' ').trim();
  if (
    trimmedName.length < GUILD_NAME_MIN_LENGTH ||
    trimmedName.length > GUILD_NAME_MAX_LENGTH
  ) {
    return {
      ok: false,
      code: 'INVALID_NAME',
      error: `Guild name must be between ${GUILD_NAME_MIN_LENGTH} and ${GUILD_NAME_MAX_LENGTH} characters.`,
    };
  }

  const normalizedTag = normalizeGuildTag(input.tag);
  if (normalizedTag.length < 1 || normalizedTag.length > GUILD_TAG_MAX_LENGTH) {
    return {
      ok: false,
      code: 'INVALID_TAG',
      error: `Guild tag must be 1 to ${GUILD_TAG_MAX_LENGTH} alphanumeric characters.`,
    };
  }

  if (!GUILD_EMBLEMS.some((e) => e.id === input.emblemId)) {
    return {
      ok: false,
      code: 'INVALID_EMBLEM',
      error: 'Please select a valid Zenn Billiard guild emblem.',
    };
  }

  const cleanSlogan = input.slogan.replace(/\s+/g, ' ').trim();
  if (cleanSlogan.length > GUILD_SLOGAN_MAX_LENGTH) {
    return {
      ok: false,
      code: 'INVALID_SLOGAN',
      error: `Guild slogan must not exceed ${GUILD_SLOGAN_MAX_LENGTH} characters.`,
    };
  }

  const cleanLocation = input.location.replace(/\s+/g, ' ').trim();
  if (cleanLocation.length < 2 || cleanLocation.length > 48) {
    return {
      ok: false,
      code: 'INVALID_LOCATION',
      error: 'Select a valid guild location or region.',
    };
  }

  if (input.guildType !== 'competitive' && input.guildType !== 'casual') {
    return { ok: false, code: 'INVALID_TYPE', error: 'Invalid guild type.' };
  }

  if (input.acceptanceMode !== 'auto' && input.acceptanceMode !== 'manual') {
    return { ok: false, code: 'INVALID_ACCEPTANCE', error: 'Invalid approval mode.' };
  }

  const cleanMinLevel = Math.floor(Number(input.minLevel));
  if (!Number.isFinite(cleanMinLevel) || cleanMinLevel < 1 || cleanMinLevel > 100) {
    return { ok: false, code: 'INVALID_MIN_LEVEL', error: 'Invalid minimum level requirement.' };
  }

  if (input.minTier !== null && !TIER_ORDER.includes(input.minTier)) {
    return { ok: false, code: 'INVALID_MIN_TIER', error: 'Invalid minimum rank tier.' };
  }

  if (!Number.isFinite(playerCoins) || playerCoins < GUILD_CREATION_COST) {
    return {
      ok: false,
      code: 'INSUFFICIENT_COINS',
      error: `Insufficient coins. Creating a guild requires ${GUILD_CREATION_COST.toLocaleString()} coins.`,
    };
  }

  return {
    ok: true,
    value: {
      name: trimmedName,
      tag: normalizedTag,
      emblemId: input.emblemId,
      slogan: cleanSlogan || 'Welcome to the table!',
      location: cleanLocation,
      guildType: input.guildType,
      acceptanceMode: input.acceptanceMode,
      minLevel: cleanMinLevel,
      minTier: input.minTier,
    },
  };
}

export function getNextGuildUpgrade(currentCapacity: number): GuildCapacityUpgradeOption | null {
  return GUILD_CAPACITY_UPGRADES.find((step) => step.fromCapacity === currentCapacity) ?? null;
}

export function validateGuildCapacityUpgrade(
  currentCapacity: number,
  actorRole: GuildRole | null | undefined,
  actorCoins: number,
):
  | { ok: true; nextCapacity: number; cost: number }
  | {
      ok: false;
      code: 'UNAUTHORIZED' | 'MAX_CAPACITY_REACHED' | 'INVALID_CAPACITY' | 'INSUFFICIENT_COINS';
      error: string;
    } {
  if (actorRole !== 'leader') {
    return {
      ok: false,
      code: 'UNAUTHORIZED',
      error: 'Only the Guild Leader can upgrade guild capacity.',
    };
  }
  if (currentCapacity >= GUILD_MAX_CAPACITY) {
    return {
      ok: false,
      code: 'MAX_CAPACITY_REACHED',
      error: `Guild capacity is already at the maximum limit of ${GUILD_MAX_CAPACITY} members.`,
    };
  }
  const upgrade = getNextGuildUpgrade(currentCapacity);
  if (!upgrade) {
    return {
      ok: false,
      code: 'INVALID_CAPACITY',
      error: 'Invalid guild capacity tier.',
    };
  }
  if (!Number.isFinite(actorCoins) || actorCoins < upgrade.cost) {
    return {
      ok: false,
      code: 'INSUFFICIENT_COINS',
      error: `Upgrading to ${upgrade.toCapacity} slots requires ${upgrade.cost.toLocaleString()} coins.`,
    };
  }
  return { ok: true, nextCapacity: upgrade.toCapacity, cost: upgrade.cost };
}

export function getRankTierIndex(tier: RankTier | null | undefined): number {
  if (!tier) return -1;
  return TIER_ORDER.indexOf(tier);
}

export function canJoinGuild(
  guild: Pick<GuildSummary, 'id' | 'capacity' | 'memberCount' | 'minLevel' | 'minTier' | 'acceptanceMode'>,
  player: Pick<UserProfile, 'level' | 'rankPoints' | 'guildId'>,
): {
  allowed: boolean;
  reasonCode?: 'ALREADY_IN_GUILD' | 'GUILD_FULL' | 'LEVEL_TOO_LOW' | 'RANK_TOO_LOW';
} {
  if (player.guildId) {
    return { allowed: false, reasonCode: 'ALREADY_IN_GUILD' };
  }
  if (guild.memberCount >= guild.capacity || guild.memberCount >= GUILD_MAX_CAPACITY) {
    return { allowed: false, reasonCode: 'GUILD_FULL' };
  }
  if (player.level < guild.minLevel) {
    return { allowed: false, reasonCode: 'LEVEL_TOO_LOW' };
  }
  if (guild.minTier) {
    const playerTierIdx = getRankTierIndex(getRankFromPoints(player.rankPoints ?? 0).tier);
    const minTierIdx = getRankTierIndex(guild.minTier);
    if (playerTierIdx < minTierIdx) {
      return { allowed: false, reasonCode: 'RANK_TOO_LOW' };
    }
  }
  return { allowed: true };
}

const GUILD_LEVEL_THRESHOLDS = [0, 250, 700, 1400, 2500, 4200, 6800, 10500, 15500, 22000];

export function getGuildLevelInfo(activityPoints: number): {
  level: number;
  points: number;
  currentThreshold: number;
  nextThreshold: number | null;
  progressPct: number;
} {
  const pts = Math.max(0, Math.floor(Number.isFinite(activityPoints) ? activityPoints : 0));
  let levelIdx = 0;
  for (let i = 0; i < GUILD_LEVEL_THRESHOLDS.length; i++) {
    if (pts >= GUILD_LEVEL_THRESHOLDS[i]) {
      levelIdx = i;
    } else {
      break;
    }
  }
  const currentThreshold = GUILD_LEVEL_THRESHOLDS[levelIdx];
  const nextThreshold =
    levelIdx + 1 < GUILD_LEVEL_THRESHOLDS.length ? GUILD_LEVEL_THRESHOLDS[levelIdx + 1] : null;
  const progressPct =
    nextThreshold !== null
      ? Math.max(0, Math.min(100, Math.round(((pts - currentThreshold) / (nextThreshold - currentThreshold)) * 100)))
      : 100;

  return {
    level: levelIdx + 1,
    points: pts,
    currentThreshold,
    nextThreshold,
    progressPct,
  };
}

export function isGuildManagerRole(role: GuildRole | null | undefined): boolean {
  return role === 'leader' || role === 'acting_leader' || role === 'admin';
}

export function getGuildRolePermissions(actorRole: GuildRole | null | undefined) {
  return {
    canUpgradeCapacity: actorRole === 'leader',
    canDisbandGuild: actorRole === 'leader',
    canTransferOwnership: actorRole === 'leader',
    canAssignActingLeader: actorRole === 'leader',
    canManageAdmins: actorRole === 'leader' || actorRole === 'acting_leader',
    canReviewRequests: isGuildManagerRole(actorRole),
    canInvitePlayers: isGuildManagerRole(actorRole),
    canLeaveDirectly: actorRole !== 'leader' && Boolean(actorRole),
  };
}

export function canKickGuildMember(actorRole: GuildRole | null | undefined, targetRole: GuildRole): boolean {
  if (!actorRole || targetRole === 'leader') return false;
  if (actorRole === 'leader') return true;
  if (actorRole === 'acting_leader') return targetRole === 'admin' || targetRole === 'member';
  if (actorRole === 'admin') return targetRole === 'member';
  return false;
}

export function getAvailableMemberActions(
  actorRole: GuildRole | null | undefined,
  actorUserId: string,
  target: Pick<GuildMember, 'userId' | 'role'>,
): Array<'promote_admin' | 'demote_member' | 'set_acting_leader' | 'clear_acting_leader' | 'transfer_ownership' | 'kick'> {
  if (!actorRole || target.userId === actorUserId || target.role === 'leader') return [];
  const actions: Array<
    'promote_admin' | 'demote_member' | 'set_acting_leader' | 'clear_acting_leader' | 'transfer_ownership' | 'kick'
  > = [];

  if (actorRole === 'leader') {
    if (target.role === 'member') actions.push('promote_admin');
    if (target.role === 'admin') actions.push('demote_member');
    if (target.role !== 'acting_leader') {
      actions.push('set_acting_leader');
    } else {
      actions.push('clear_acting_leader');
    }
    actions.push('transfer_ownership', 'kick');
    return actions;
  }

  if (actorRole === 'acting_leader') {
    if (target.role === 'member') actions.push('promote_admin');
    if (target.role === 'admin') actions.push('demote_member');
    if (target.role === 'admin' || target.role === 'member') actions.push('kick');
    return actions;
  }

  if (actorRole === 'admin' && target.role === 'member') {
    actions.push('kick');
  }

  return actions;
}

export function getGuildRoleOrder(role: GuildRole): number {
  switch (role) {
    case 'leader':
      return 0;
    case 'acting_leader':
      return 1;
    case 'admin':
      return 2;
    default:
      return 3;
  }
}

export function sortGuildMembers(members: GuildMember[]): GuildMember[] {
  return [...members].sort((a, b) => {
    const roleDiff = getGuildRoleOrder(a.role) - getGuildRoleOrder(b.role);
    if (roleDiff !== 0) return roleDiff;
    if (b.activityPoints !== a.activityPoints) return b.activityPoints - a.activityPoints;
    return a.joinedAt.localeCompare(b.joinedAt);
  });
}

export function verifyGuildInvariants(guild: GuildDetail): {
  valid: boolean;
  leaderCount: number;
  withinCapacity: boolean;
} {
  const leaderCount = guild.members.filter((m) => m.role === 'leader').length;
  const withinCapacity =
    guild.capacity <= GUILD_MAX_CAPACITY &&
    guild.members.length <= guild.capacity &&
    guild.memberCount === guild.members.length;
  return {
    valid: leaderCount === 1 && withinCapacity,
    leaderCount,
    withinCapacity,
  };
}
