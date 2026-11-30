import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canJoinGuild,
  canKickGuildMember,
  getAvailableMemberActions,
  getGuildLevelInfo,
  getGuildRolePermissions,
  getNextGuildUpgrade,
  GUILD_CAPACITY_UPGRADES,
  GUILD_CREATION_COST,
  GUILD_EMBLEMS,
  GUILD_INITIAL_CAPACITY,
  GUILD_MAX_CAPACITY,
  normalizeGuildTag,
  sortGuildMembers,
  validateCreateGuildInput,
  validateGuildCapacityUpgrade,
  verifyGuildInvariants,
} from './guild.ts';
import type { GuildDetail, GuildMember } from './types.ts';

test('guild constants enforce 5,000 creation cost, 5->10->15 slots at 25,000 each, max 15', () => {
  assert.equal(GUILD_CREATION_COST, 5000);
  assert.equal(GUILD_INITIAL_CAPACITY, 5);
  assert.equal(GUILD_MAX_CAPACITY, 15);
  assert.deepEqual(GUILD_CAPACITY_UPGRADES, [
    { fromCapacity: 5, toCapacity: 10, cost: 25000 },
    { fromCapacity: 10, toCapacity: 15, cost: 25000 },
  ]);
  assert.ok(GUILD_EMBLEMS.length >= 6);
});

test('validateCreateGuildInput validates name (3-12), tag (1-4), diamond tier kept, and 5,000 coin balance', () => {
  const baseInput = {
    name: 'Apex Cue',
    tag: 'apex99',
    emblemId: GUILD_EMBLEMS[0].id,
    slogan: 'Precision every rack',
    location: 'Indonesia',
    guildType: 'competitive' as const,
    acceptanceMode: 'manual' as const,
    minLevel: 5,
    minTier: 'Diamond' as const,
  };

  const okRes = validateCreateGuildInput(baseInput, 5000, null);
  assert.equal(okRes.ok, true);
  assert.equal(okRes.value?.tag, 'APEX');
  assert.equal(okRes.value?.minTier, 'Diamond');

  const shortName = validateCreateGuildInput({ ...baseInput, name: 'AB' }, 15000, null);
  assert.equal(shortName.ok, false);
  assert.equal(shortName.code, 'INVALID_NAME');

  const longName = validateCreateGuildInput({ ...baseInput, name: 'ThirteenChars' }, 15000, null);
  assert.equal(longName.ok, false);
  assert.equal(longName.code, 'INVALID_NAME');

  assert.equal(normalizeGuildTag(' z-99x! '), 'Z99X');
  const emptyTag = validateCreateGuildInput({ ...baseInput, tag: '---' }, 15000, null);
  assert.equal(emptyTag.ok, false);
  assert.equal(emptyTag.code, 'INVALID_TAG');

  const lowBalance = validateCreateGuildInput(baseInput, 4999, null);
  assert.equal(lowBalance.ok, false);
  assert.equal(lowBalance.code, 'INSUFFICIENT_COINS');

  const alreadyMember = validateCreateGuildInput(baseInput, 50000, 'guild_123');
  assert.equal(alreadyMember.ok, false);
  assert.equal(alreadyMember.code, 'ALREADY_IN_GUILD');
});

test('capacity upgrade flow enforces 5 -> 10 (25,000) -> 15 (25,000) and blocks >15, non-leader, or low coins', () => {
  assert.deepEqual(getNextGuildUpgrade(5), { fromCapacity: 5, toCapacity: 10, cost: 25000 });
  assert.deepEqual(getNextGuildUpgrade(10), { fromCapacity: 10, toCapacity: 15, cost: 25000 });
  assert.equal(getNextGuildUpgrade(15), null);

  assert.deepEqual(validateGuildCapacityUpgrade(5, 'leader', 25000), {
    ok: true,
    nextCapacity: 10,
    cost: 25000,
  });
  assert.deepEqual(validateGuildCapacityUpgrade(10, 'leader', 30000), {
    ok: true,
    nextCapacity: 15,
    cost: 25000,
  });

  const nonLeader = validateGuildCapacityUpgrade(5, 'admin', 100000);
  assert.equal(nonLeader.ok, false);
  assert.equal((nonLeader as { code: string }).code, 'UNAUTHORIZED');

  const lowCoins = validateGuildCapacityUpgrade(5, 'leader', 24999);
  assert.equal(lowCoins.ok, false);
  assert.equal((lowCoins as { code: string }).code, 'INSUFFICIENT_COINS');

  const maxCap = validateGuildCapacityUpgrade(15, 'leader', 100000);
  assert.equal(maxCap.ok, false);
  assert.equal((maxCap as { code: string }).code, 'MAX_CAPACITY_REACHED');
});

test('canJoinGuild checks slot capacity, existing guild, min level, and min rank tier', () => {
  const guild = {
    id: 'g1',
    capacity: 5,
    memberCount: 4,
    minLevel: 3,
    minTier: 'Gold' as const,
    acceptanceMode: 'auto' as const,
  };

  assert.deepEqual(canJoinGuild(guild, { level: 3, rankPoints: 300, guildId: null }), { allowed: true });
  assert.equal(canJoinGuild(guild, { level: 2, rankPoints: 600, guildId: null }).reasonCode, 'LEVEL_TOO_LOW');
  assert.equal(canJoinGuild(guild, { level: 10, rankPoints: 299, guildId: null }).reasonCode, 'RANK_TOO_LOW');
  assert.equal(canJoinGuild({ ...guild, memberCount: 5 }, { level: 10, rankPoints: 2000, guildId: null }).reasonCode, 'GUILD_FULL');
  assert.equal(canJoinGuild(guild, { level: 10, rankPoints: 2000, guildId: 'g2' }).reasonCode, 'ALREADY_IN_GUILD');
});

test('role permission matrix protects leader uniqueness and restricts members/admins properly', () => {
  assert.equal(getGuildRolePermissions('member').canReviewRequests, false);
  assert.equal(getGuildRolePermissions('member').canInvitePlayers, false);
  assert.equal(getGuildRolePermissions('member').canLeaveDirectly, true);

  assert.equal(getGuildRolePermissions('admin').canReviewRequests, true);
  assert.equal(getGuildRolePermissions('admin').canUpgradeCapacity, false);
  assert.equal(getGuildRolePermissions('admin').canTransferOwnership, false);

  assert.equal(getGuildRolePermissions('leader').canUpgradeCapacity, true);
  assert.equal(getGuildRolePermissions('leader').canDisbandGuild, true);
  assert.equal(getGuildRolePermissions('leader').canLeaveDirectly, false);

  assert.equal(canKickGuildMember('leader', 'admin'), true);
  assert.equal(canKickGuildMember('leader', 'leader'), false);
  assert.equal(canKickGuildMember('admin', 'member'), true);
  assert.equal(canKickGuildMember('admin', 'admin'), false);
  assert.equal(canKickGuildMember('admin', 'leader'), false);
  assert.equal(canKickGuildMember('member', 'member'), false);

  const leaderActionsOnMember = getAvailableMemberActions('leader', 'u1', { userId: 'u2', role: 'member' });
  assert.ok(leaderActionsOnMember.includes('promote_admin'));
  assert.ok(leaderActionsOnMember.includes('set_acting_leader'));
  assert.ok(leaderActionsOnMember.includes('transfer_ownership'));
  assert.ok(leaderActionsOnMember.includes('kick'));

  const memberActionsOnAnyone = getAvailableMemberActions('member', 'u2', { userId: 'u3', role: 'member' });
  assert.deepEqual(memberActionsOnAnyone, []);
});

test('getGuildLevelInfo derives guild level deterministically from real activity XP', () => {
  assert.equal(getGuildLevelInfo(0).level, 1);
  assert.equal(getGuildLevelInfo(249).level, 1);
  assert.equal(getGuildLevelInfo(250).level, 2);
  assert.equal(getGuildLevelInfo(2500).level, 5);
  assert.equal(getGuildLevelInfo(50000).level, 10);
  assert.equal(getGuildLevelInfo(50000).progressPct, 100);
});

test('sortGuildMembers and verifyGuildInvariants enforce role order and single leader invariant', () => {
  const members: GuildMember[] = [
    {
      userId: 'u4',
      playerId: '444-444-444',
      username: 'MemberOne',
      avatar: 'avatar_ace',
      frame: 'frame_bronze',
      equippedBackground: 'bg_starter',
      level: 4,
      rankPoints: 100,
      likesCount: 2,
      role: 'member',
      activityPoints: 40,
      online: true,
      joinedAt: '2026-11-30T00:00:00Z',
    },
    {
      userId: 'u1',
      playerId: '111-111-111',
      username: 'LeaderOne',
      avatar: 'avatar_ace',
      frame: 'frame_bronze',
      equippedBackground: 'bg_starter',
      level: 12,
      rankPoints: 2000,
      likesCount: 15,
      role: 'leader',
      activityPoints: 200,
      online: true,
      joinedAt: '2026-11-29T00:00:00Z',
    },
  ];
  const sorted = sortGuildMembers(members);
  assert.equal(sorted[0].role, 'leader');

  const guild: GuildDetail = {
    id: 'g1',
    guildCode: '880123456',
    name: 'Zenn Royalty',
    tag: 'ZENN',
    emblemId: GUILD_EMBLEMS[0].id,
    slogan: 'Honor the felt',
    location: 'Indonesia',
    guildType: 'competitive',
    acceptanceMode: 'manual',
    minLevel: 1,
    minTier: 'Silver',
    leaderId: 'u1',
    capacity: 5,
    memberCount: 2,
    activityPoints: 240,
    createdAt: '2026-11-29T00:00:00Z',
    updatedAt: '2026-11-30T00:00:00Z',
    members: sorted,
    pendingRequests: [],
    activityLogs: [],
  };
  assert.deepEqual(verifyGuildInvariants(guild), {
    valid: true,
    leaderCount: 1,
    withinCapacity: true,
  });
});
