import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyLevelMilestonesToProfile,
  applyRankedXpProgress,
  assertMilestonesExcludedFromShop,
  calculateRankedMatchXp,
  getCumulativeXpForLevel,
  getLegacyCatchupMilestones,
  getLevelFromLifetimeXp,
  getLevelProgressFromLifetimeXp,
  getNewlyUnlockedLevelMilestones,
  getXpNeededForNextLevel,
  LEVEL_MILESTONES,
  MAX_ACCOUNT_LEVEL,
  resolveLifetimeXpFromProfile,
} from './level.ts';
import { createEmptyPlayerStats } from './rank.ts';
import type { UserProfile } from './types.ts';

test('Account Level curve matches exact thresholds and hard-caps at MAX LEVEL 100', () => {
  assert.equal(MAX_ACCOUNT_LEVEL, 100);
  assert.equal(getXpNeededForNextLevel(1), 150);
  assert.equal(getXpNeededForNextLevel(2), 250);
  assert.equal(getXpNeededForNextLevel(99), 9950);
  assert.equal(getXpNeededForNextLevel(100), 0);
  assert.equal(getXpNeededForNextLevel(150), 0);

  assert.equal(getCumulativeXpForLevel(1), 0);
  assert.equal(getCumulativeXpForLevel(2), 150);
  assert.equal(getCumulativeXpForLevel(25), 31200);
  assert.equal(getCumulativeXpForLevel(50), 124950);
  assert.equal(getCumulativeXpForLevel(75), 281200);
  assert.equal(getCumulativeXpForLevel(100), 499950);

  assert.equal(getLevelFromLifetimeXp(0), 1);
  assert.equal(getLevelFromLifetimeXp(149), 1);
  assert.equal(getLevelFromLifetimeXp(150), 2);
  assert.equal(getLevelFromLifetimeXp(31199), 24);
  assert.equal(getLevelFromLifetimeXp(31200), 25);
  assert.equal(getLevelFromLifetimeXp(124950), 50);
  assert.equal(getLevelFromLifetimeXp(281200), 75);
  assert.equal(getLevelFromLifetimeXp(499949), 99);
  assert.equal(getLevelFromLifetimeXp(499950), 100);
  assert.equal(getLevelFromLifetimeXp(2500000), 100);

  const maxProg = getLevelProgressFromLifetimeXp(850000);
  assert.equal(maxProg.level, 100);
  assert.equal(maxProg.isMaxLevel, true);
  assert.equal(maxProg.lifetimeXp, 850000);
  assert.equal(maxProg.nextLevelXp, null);
  assert.equal(maxProg.xpRequiredForNext, 0);
  assert.equal(maxProg.progressPct, 100);
});

test('Ranked-Only XP strictly grants 0 XP outside verified online_ranked matches', () => {
  for (const mode of ['quick_match', 'private_room', 'practice', 'offline_ai', 'friend_match']) {
    assert.equal(
      calculateRankedMatchXp({ won: true, shots: 12, gameMode: mode, serverVerified: true }),
      0,
    );
  }
  assert.equal(
    calculateRankedMatchXp({ won: true, shots: 12, gameMode: 'online_ranked', serverVerified: false }),
    0,
  );
  assert.equal(
    calculateRankedMatchXp({ won: true, shots: 0, gameMode: 'online_ranked', serverVerified: true }),
    0,
  );
  assert.equal(
    calculateRankedMatchXp({ won: true, shots: 8, gameMode: 'online_ranked', serverVerified: true, aborted: true }),
    0,
  );
  assert.ok(
    calculateRankedMatchXp({ won: true, shots: 8, gameMode: 'online_ranked', serverVerified: true }) > 0,
  );
  assert.ok(
    calculateRankedMatchXp({ won: false, shots: 6, gameMode: 'online_ranked', serverVerified: true }) > 0,
  );
});

test('Lifetime XP accumulates monotonically without reset and detects multi-level milestone jumps', () => {
  const step1 = applyRankedXpProgress(31100, 150);
  assert.equal(step1.previousLevel, 24);
  assert.equal(step1.nextLevel, 25);
  assert.equal(step1.nextLifetimeXp, 31250);
  assert.deepEqual(
    step1.newlyReachedMilestones.map((m) => m.level),
    [25],
  );

  // Beyond Level 100: Lifetime XP still increases while level stays 100 and no level 101 exists
  const atMax = applyRankedXpProgress(499900, 5000);
  assert.equal(atMax.previousLevel, 99);
  assert.equal(atMax.nextLevel, 100);
  assert.equal(atMax.nextLifetimeXp, 504900);
  assert.deepEqual(
    atMax.newlyReachedMilestones.map((m) => m.level),
    [100],
  );

  const postMax = applyRankedXpProgress(504900, 300);
  assert.equal(postMax.nextLevel, 100);
  assert.equal(postMax.nextLifetimeXp, 505200);
  assert.equal(postMax.newlyReachedMilestones.length, 0);
});

test('Milestone rewards at 25/50/75/100 unlock without overwriting equipped items and never appear in Shop', () => {
  assert.equal(assertMilestonesExcludedFromShop(), true);
  assert.deepEqual(
    LEVEL_MILESTONES.map((m) => m.level),
    [25, 50, 75, 100],
  );

  assert.deepEqual(
    getNewlyUnlockedLevelMilestones(55, [25]).map((m) => m.level),
    [50],
  );

  const legacyProfile: UserProfile = {
    uid: 'u_legacy_75',
    playerId: '123-456-789',
    username: 'VeteranAce',
    avatar: 'avatar_shark',
    frame: 'frame_royal_gold',
    equippedBackground: 'bg_gold',
    ownedBackgrounds: ['bg_starter', 'bg_gold'],
    equippedCue: 'cue_legendary',
    equippedTable: 'table_tournament_blue',
    equippedEffect: 'effect_gold_spark',
    ownedItems: ['cue_basic', 'avatar_shark', 'frame_royal_gold'],
    level: 75,
    xp: 281200,
    lifetimeXp: 281200,
    claimedLevelMilestones: [],
    coins: 99000,
    rating: 1800,
    rankPoints: 1200,
    highestRankPoints: 1200,
    claimedTierRewards: [],
    wins: 100,
    losses: 20,
    matches: 120,
    stats: createEmptyPlayerStats(),
    dailyStreak: 4,
    lastDailyClaim: '2026-12-01',
    createdAt: '',
    updatedAt: '',
  };

  assert.deepEqual(
    getLegacyCatchupMilestones(legacyProfile).map((m) => m.level),
    [25, 50, 75],
  );

  const applied = applyLevelMilestonesToProfile(legacyProfile);
  assert.deepEqual(
    applied.unlockedMilestones.map((m) => m.level),
    [25, 50, 75],
  );
  // Equipped items and coins remain untouched!
  assert.equal(applied.profile.avatar, 'avatar_shark');
  assert.equal(applied.profile.equippedBackground, 'bg_gold');
  assert.equal(applied.profile.coins, 99000);
  // Milestone avatars & backgrounds are added idempotently
  assert.ok(applied.profile.ownedItems.includes('avatar_level_25'));
  assert.ok(applied.profile.ownedItems.includes('avatar_level_50'));
  assert.ok(applied.profile.ownedItems.includes('avatar_level_75'));
  assert.ok(!applied.profile.ownedItems.includes('avatar_level_100'));
  assert.ok(applied.profile.ownedBackgrounds?.includes('bg_level_75'));
  assert.deepEqual(applied.profile.claimedLevelMilestones, [25, 50, 75]);

  // Idempotent on second call
  const second = applyLevelMilestonesToProfile(applied.profile);
  assert.equal(second.unlockedMilestones.length, 0);

  // Legacy profile resolution respects cap 100
  assert.equal(resolveLifetimeXpFromProfile({ level: 120, xp: 0 }), 499950);
});
