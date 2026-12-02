import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canEquipProfileBackground,
  detectRankPromotionTransition,
  getBackgroundForTier,
  getProfileBackground,
  normalizeOwnedBackgrounds,
  PROFILE_BACKGROUNDS,
  resolveEquippedBackground,
  STARTER_BACKGROUND_ID,
} from './backgrounds.ts';
import { applyClaimTierReward, createEmptyPlayerStats, RANK_TIER_REWARDS } from './rank.ts';
import type { UserProfile } from './types.ts';

test('catalog defines all 11 profile backgrounds (7 rank/starter + 4 level milestones)', () => {
  assert.equal(PROFILE_BACKGROUNDS.length, 11);
  assert.deepEqual(
    PROFILE_BACKGROUNDS.map((b) => b.tierLabel),
    [
      'Starter',
      'Silver',
      'Gold',
      'Platinum',
      'Diamond',
      'Master',
      'Grandmaster',
      'Level 25',
      'Level 50',
      'Level 75',
      'Level 100',
    ],
  );
  assert.equal(STARTER_BACKGROUND_ID, 'bg_starter');
  assert.equal(getProfileBackground('non_existent').id, 'bg_starter');
  assert.equal(getBackgroundForTier('Gold').id, 'bg_gold');
  assert.equal(getBackgroundForTier('Grandmaster').id, 'bg_grandmaster');
});

test('starter background ownership is idempotent and equip guard rejects locked backgrounds', () => {
  assert.deepEqual(normalizeOwnedBackgrounds(undefined), ['bg_starter']);
  assert.deepEqual(normalizeOwnedBackgrounds(['bg_gold', 'bg_starter', 'bg_gold', 'bogus']), [
    'bg_starter',
    'bg_gold',
  ]);

  assert.equal(canEquipProfileBackground(['bg_starter'], 'bg_starter'), true);
  assert.equal(canEquipProfileBackground(['bg_starter'], 'bg_gold'), false);
  assert.equal(resolveEquippedBackground('bg_gold', ['bg_starter']), 'bg_starter');
  assert.equal(resolveEquippedBackground('bg_gold', ['bg_starter', 'bg_gold']), 'bg_gold');
});

test('detectRankPromotionTransition fires only on authentic upward tier promotions', () => {
  assert.equal(detectRankPromotionTransition(undefined, 350), null);
  assert.equal(detectRankPromotionTransition(null, 350), null);
  assert.equal(detectRankPromotionTransition(100, 220), null); // Silver II -> Silver III (same tier)
  assert.equal(detectRankPromotionTransition(350, 280), null); // Demotion

  const silverToGold = detectRankPromotionTransition(280, 310);
  assert.ok(silverToGold);
  assert.equal(silverToGold.previousTier, 'Silver');
  assert.equal(silverToGold.nextTier, 'Gold');
  assert.equal(silverToGold.unlockedBackground.id, 'bg_gold');

  const masterToGm = detectRankPromotionTransition(6000, 6220);
  assert.ok(masterToGm);
  assert.equal(masterToGm.previousTier, 'Master');
  assert.equal(masterToGm.nextTier, 'Grandmaster');
  assert.equal(masterToGm.unlockedBackground.id, 'bg_grandmaster');
});

test('claiming a rank tier reward unlocks its exclusive background once without duplication', () => {
  const baseProfile: UserProfile = {
    uid: 'u_bg_test',
    playerId: '482-731-605',
    username: 'SyndicateAce',
    avatar: 'avatar_ace',
    frame: 'frame_bronze',
    equippedBackground: 'bg_starter',
    ownedBackgrounds: ['bg_starter'],
    equippedCue: 'cue_basic',
    equippedTable: 'table_tournament_blue',
    equippedEffect: 'effect_classic',
    ownedItems: ['cue_basic', 'table_tournament_blue', 'avatar_ace', 'frame_bronze'],
    level: 1,
    xp: 0,
    coins: 15000,
    rating: 1000,
    rankPoints: 320,
    highestRankPoints: 320,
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

  assert.equal(RANK_TIER_REWARDS.find((r) => r.tier === 'Gold')?.backgroundId, 'bg_gold');

  const res = applyClaimTierReward(baseProfile, 'Gold');
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.ok(res.profile.ownedBackgrounds?.includes('bg_starter'));
    assert.ok(res.profile.ownedBackgrounds?.includes('bg_gold'));
    assert.equal(res.profile.coins, 21000);
    const secondTry = applyClaimTierReward(res.profile, 'Gold');
    assert.equal(secondTry.ok, false);
  }
});
