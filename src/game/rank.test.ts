import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyCompletedMatchToStats,
  areRanksMatchmakingCompatible,
  computeBotRankedDelta,
  computeHumanRankedDelta,
  createEmptyPlayerStats,
  getBotConfigForRank,
  getRankFromPoints,
  RANK_STEPS,
  RANK_TIER_GROUPS,
} from './rank.ts';

test('rank progression starts at Silver I and ascends through all 28 divisions to Grandmaster MAX', () => {
  assert.equal(RANK_STEPS.length, 28);
  assert.equal(RANK_TIER_GROUPS.length, 6);

  assert.equal(getRankFromPoints(0).label, 'Silver I');
  assert.equal(getRankFromPoints(-50).label, 'Silver I');
  assert.equal(getRankFromPoints(100).label, 'Silver II');
  assert.equal(getRankFromPoints(200).label, 'Silver III');
  assert.equal(getRankFromPoints(300).label, 'Gold I');
  assert.equal(getRankFromPoints(750).label, 'Gold IV');
  assert.equal(getRankFromPoints(900).label, 'Platinum I');
  assert.equal(getRankFromPoints(1700).label, 'Platinum V');
  assert.equal(getRankFromPoints(1900).label, 'Diamond I');
  assert.equal(getRankFromPoints(2900).label, 'Diamond V');
  assert.equal(getRankFromPoints(3150).label, 'Master I');
  assert.equal(getRankFromPoints(5850).label, 'Master X');

  const maxRank = getRankFromPoints(6500);
  assert.equal(maxRank.tier, 'Grandmaster');
  assert.equal(maxRank.division, 'MAX');
  assert.equal(maxRank.label, 'Grandmaster MAX');
  assert.equal(maxRank.isMaxRank, true);
  assert.equal(maxRank.progressPct, 100);
});

test('tier group counts match Silver I-III, Gold I-IV, Platinum I-V, Diamond I-V, Master I-X, Grandmaster MAX', () => {
  const counts = Object.fromEntries(RANK_TIER_GROUPS.map((g) => [g.tier, g.steps.length]));
  assert.deepEqual(counts, {
    Silver: 3,
    Gold: 4,
    Platinum: 5,
    Diamond: 5,
    Master: 10,
    Grandmaster: 1,
  });

  for (let i = 1; i < RANK_STEPS.length; i++) {
    assert.ok(
      RANK_STEPS[i].minPoints > RANK_STEPS[i - 1].minPoints,
      `Step ${RANK_STEPS[i].label} minPoints must exceed previous`,
    );
  }
  const mid = getRankFromPoints(50);
  assert.equal(mid.tier, 'Silver');
  assert.equal(mid.division, 'I');
  assert.equal(mid.pointsInDivision, 50);
  assert.equal(mid.pointsToNext, 50);
  assert.equal(mid.progressPct, 50);
});

test('Ranked matchmaking pairs same tier immediately and widens to adjacent tier after wait', () => {
  assert.equal(areRanksMatchmakingCompatible(20, 220, 0.5), true); // Both Silver
  assert.equal(areRanksMatchmakingCompatible(20, 400, 0.5), false); // Silver vs Gold too early
  assert.equal(areRanksMatchmakingCompatible(20, 400, 3.0), true); // Silver vs Gold after wait
  assert.equal(areRanksMatchmakingCompatible(20, 1000, 5.0), false); // Silver vs Platinum never directly paired
  assert.equal(areRanksMatchmakingCompatible(5900, 6500, 3.0), true); // Master X vs Grandmaster after wait
});

test('Ranked bot skill scales by tier and bot RP gains taper cleanly up to Grandmaster', () => {
  const silverBot = getBotConfigForRank(50);
  const goldBot = getBotConfigForRank(400);
  const diamondBot = getBotConfigForRank(2000);
  const gmBot = getBotConfigForRank(6500);

  assert.equal(silverBot.aiDifficulty, 'club');
  assert.equal(goldBot.aiDifficulty, 'semipro');
  assert.equal(diamondBot.aiDifficulty, 'pro');
  assert.equal(gmBot.tierLabel, 'Grandmaster');
  assert.ok(silverBot.username.includes('Bot'));

  const silverWin = computeBotRankedDelta(50, true);
  const masterWin = computeBotRankedDelta(3200, true);
  const gmWin = computeBotRankedDelta(6500, true);
  assert.ok(silverWin > masterWin && masterWin > gmWin, 'Higher-tier bot wins give fewer RP than low-tier');
  assert.equal(computeBotRankedDelta(5, false), -5, 'RP cannot drop below 0');

  const humanWinUp = computeHumanRankedDelta(100, 1000, true);
  const humanWinEven = computeHumanRankedDelta(100, 100, true);
  assert.ok(humanWinUp > humanWinEven);
});

test('Completed match stats track 8 Ball, 9 Ball, Ranked, vs Players, and vs Bots independently', () => {
  let stats = createEmptyPlayerStats();
  stats = applyCompletedMatchToStats(stats, {
    variant: '8ball',
    isRanked: true,
    isBotOpponent: true,
    won: true,
  });
  stats = applyCompletedMatchToStats(stats, {
    variant: '9ball',
    isRanked: false,
    isBotOpponent: false,
    won: false,
  });

  assert.equal(stats.eightBall.wins, 1);
  assert.equal(stats.nineBall.losses, 1);
  assert.equal(stats.ranked.matches, 1);
  assert.equal(stats.ranked.wins, 1);
  assert.equal(stats.vsBots.wins, 1);
  assert.equal(stats.vsPlayers.losses, 1);
});

import {
  applyClaimTierReward,
  computeAntiFarmDampenedDelta,
  formatRankedRpReason,
  formatRankTierRange,
  getClaimableTierRewardsCount,
  getDivisionProgressState,
  getGrandmasterCatchupPack,
  getNextRankStep,
  getRankedWinRatePct,
  getTierRewardItemIds,
  getTierRewardStatus,
  RANK_TIER_REWARDS,
  RANKED_MAX_LOSS_DELTA,
  RANKED_MAX_WIN_DELTA,
} from './rank.ts';
import type { UserProfile } from './types.ts';

test('Rank Hub helpers resolve division state, next step, tier ranges, and ranked win rate', () => {
  assert.equal(getDivisionProgressState(0, RANK_STEPS[0]), 'current');
  assert.equal(getDivisionProgressState(0, RANK_STEPS[1]), 'locked');
  assert.equal(getDivisionProgressState(350, RANK_STEPS[0]), 'completed');
  assert.equal(getDivisionProgressState(350, RANK_STEPS[3]), 'current');
  assert.equal(getDivisionProgressState(350, RANK_STEPS[4]), 'locked');

  assert.equal(getNextRankStep(0)?.label, 'Silver II');
  assert.equal(getNextRankStep(5850)?.label, 'Grandmaster MAX');
  assert.equal(getNextRankStep(6200), null);

  assert.equal(formatRankTierRange(RANK_TIER_GROUPS[0]), '0 – 299 RP');
  assert.equal(formatRankTierRange(RANK_TIER_GROUPS[5]), '6,200+ RP');

  assert.equal(getRankedWinRatePct(null), 0);
  assert.equal(
    getRankedWinRatePct({
      ...createEmptyPlayerStats(),
      ranked: { matches: 10, wins: 7, losses: 3 },
    }),
    70,
  );
});

test('Tier Promotion Rewards verify peak RP eligibility, grant cue + extras + coins + avatar + frame, and block duplicates', () => {
  assert.equal(RANK_TIER_REWARDS.length, 6);
  for (const reward of RANK_TIER_REWARDS) {
    assert.ok(reward.cueId, `Missing cueId for ${reward.tier}`);
    assert.ok(getTierRewardItemIds(reward.tier).length >= 3, `${reward.tier} must unlock cue + avatar + frame + extras`);
  }

  const baseProfile: UserProfile = {
    uid: 'u_test',
    playerId: '123456789',
    username: 'ZennPlayer',
    avatar: 'avatar_ace',
    frame: 'frame_bronze',
    equippedCue: 'cue_basic',
    equippedTable: 'table_tournament_blue',
    equippedEffect: 'effect_classic',
    ownedItems: ['cue_basic', 'table_tournament_blue', 'avatar_ace', 'frame_bronze'],
    ownedBackgrounds: ['bg_starter'],
    equippedBackground: 'bg_starter',
    level: 1,
    xp: 0,
    coins: 1000,
    rating: 1200,
    rankPoints: 350,
    highestRankPoints: 950,
    claimedTierRewards: [],
    wins: 0,
    losses: 0,
    matches: 0,
    stats: createEmptyPlayerStats(),
    dailyStreak: 0,
    lastDailyClaim: '',
    createdAt: '',
    updatedAt: '',
  };

  assert.equal(getTierRewardStatus(baseProfile, 'Silver'), 'claimable');
  assert.equal(getTierRewardStatus(baseProfile, 'Gold'), 'claimable');
  assert.equal(getTierRewardStatus(baseProfile, 'Platinum'), 'claimable');
  assert.equal(getTierRewardStatus(baseProfile, 'Diamond'), 'locked');
  assert.equal(getClaimableTierRewardsCount(baseProfile), 3);

  const lockedAttempt = applyClaimTierReward(baseProfile, 'Diamond');
  assert.equal(lockedAttempt.ok, false);

  const platClaim = applyClaimTierReward(baseProfile, 'Platinum');
  assert.equal(platClaim.ok, true);
  if (platClaim.ok) {
    assert.equal(platClaim.profile.coins, 15000);
    assert.ok(platClaim.profile.ownedItems.includes('cue_tier_platinum'));
    assert.ok(platClaim.profile.ownedItems.includes('effect_tier_platinum'));
    assert.ok(platClaim.profile.ownedItems.includes('avatar_tier_platinum'));
    assert.ok(platClaim.profile.ownedItems.includes('frame_platinum_prism'));
    assert.ok(platClaim.profile.ownedBackgrounds?.includes('bg_platinum'));
    assert.deepEqual(platClaim.profile.claimedTierRewards, ['Platinum']);
    assert.equal(getClaimableTierRewardsCount(platClaim.profile), 2);

    const dupAttempt = applyClaimTierReward(platClaim.profile, 'Platinum');
    assert.equal(dupAttempt.ok, false);
  }
});

test('Reaching Grandmaster grants 7-category Limited Edition package plus all unowned lower-tier rewards FREE without duplicates', () => {
  const gmProfile: UserProfile = {
    uid: 'u_gm',
    playerId: '987654321',
    username: 'GrandZenn',
    avatar: 'avatar_ace',
    frame: 'frame_bronze',
    equippedCue: 'cue_basic',
    equippedTable: 'table_tournament_blue',
    equippedEffect: 'effect_classic',
    ownedItems: ['cue_basic', 'cue_tier_silver', 'avatar_tier_silver', 'frame_silver_crest'],
    ownedBackgrounds: ['bg_starter', 'bg_silver'],
    equippedBackground: 'bg_silver',
    level: 20,
    xp: 0,
    coins: 20000,
    rating: 2100,
    rankPoints: 6250,
    highestRankPoints: 6250,
    claimedTierRewards: ['Silver'],
    wins: 50,
    losses: 10,
    matches: 60,
    stats: createEmptyPlayerStats(),
    dailyStreak: 1,
    lastDailyClaim: '',
    createdAt: '',
    updatedAt: '',
  };

  const res = applyClaimTierReward(gmProfile, 'Grandmaster');
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.profile.coins, 170000);
    const fullPack = getGrandmasterCatchupPack();
    for (const id of fullPack.itemIds) {
      assert.ok(res.profile.ownedItems.includes(id), `Missing catch-up or GM item ${id}`);
    }
    for (const bg of fullPack.backgroundIds) {
      assert.ok(res.profile.ownedBackgrounds?.includes(bg), `Missing catch-up or GM bg ${bg}`);
    }
    // Silver items already owned should not appear in catchupItemIds
    assert.equal(res.catchupItemIds.includes('cue_tier_silver'), false);
    assert.ok(res.catchupItemIds.includes('cue_tier_gold'));
    assert.ok(res.catchupItemIds.includes('table_tier_diamond'));
    assert.ok(res.catchupItemIds.includes('venue_tier_master'));
    assert.equal(new Set(res.profile.ownedItems).size, res.profile.ownedItems.length, 'No duplicate ownedItems');
  }
});

test('Human RP bounds, anti-farm dampening, and RP breakdown strings remain balanced', () => {
  const giantWin = computeHumanRankedDelta(0, 6500, true);
  const giantLoss = computeHumanRankedDelta(6500, 0, false);
  assert.ok(giantWin <= RANKED_MAX_WIN_DELTA && giantWin >= 12);
  assert.ok(giantLoss >= RANKED_MAX_LOSS_DELTA && giantLoss < 0);

  assert.equal(computeAntiFarmDampenedDelta(30, 1), 30);
  assert.ok(computeAntiFarmDampenedDelta(30, 2) < 30);
  assert.equal(computeAntiFarmDampenedDelta(30, 5), 0);
  assert.equal(computeAntiFarmDampenedDelta(-20, 5), -20, 'Losses are never dampened');

  const unverifiedReason = formatRankedRpReason({
    won: true,
    rpDelta: 0,
    playerRankBefore: 300,
    serverVerified: false,
    language: 'en',
  });
  assert.ok(unverifiedReason.includes('not server-verified'));
});
