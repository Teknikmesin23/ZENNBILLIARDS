import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_FREE_OWNED_ITEMS } from './constants.ts';
import { computeQuickMatchClientSettlement, pickRandomQuickMatchOpponent, PRO_AI_CHALLENGERS } from './quickMatchAi.ts';
import { createEmptyPlayerStats } from './rank.ts';
import type { UserProfile } from './types.ts';

function makeProfile(overrides: Partial<UserProfile> = {}): UserProfile {
  return {
    uid: 'user_test_1',
    playerId: 'ZB-TST1',
    username: 'TestCueist',
    avatar: 'avatar_ace',
    frame: 'frame_bronze',
    equippedCue: 'cue_basic',
    equippedTable: 'table_tournament_blue',
    equippedEffect: 'effect_classic',
    ownedItems: [...DEFAULT_FREE_OWNED_ITEMS],
    level: 1,
    xp: 0,
    coins: 15000,
    rating: 1000,
    rankPoints: 0,
    highestRankPoints: 0,
    wins: 0,
    losses: 0,
    matches: 0,
    stats: createEmptyPlayerStats(),
    dailyStreak: 0,
    lastDailyClaim: '',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

test('pickRandomQuickMatchOpponent selects elite Pro AI challenger across rng range', () => {
  const first = pickRandomQuickMatchOpponent(() => 0);
  const last = pickRandomQuickMatchOpponent(() => 0.999);
  assert.equal(first.uid, PRO_AI_CHALLENGERS[0].uid);
  assert.equal(last.uid, PRO_AI_CHALLENGERS[PRO_AI_CHALLENGERS.length - 1].uid);
  assert.ok(first.rating >= 1900 && last.rating >= 1900);
  assert.equal(first.isBot, true);
});

test('computeQuickMatchClientSettlement awards net stake + base coins, positive Elo, and 0 XP (Ranked-only XP)', () => {
  const base = makeProfile({ coins: 15000, level: 1, xp: 60 });
  const res = computeQuickMatchClientSettlement(base, 2150, true, 1000, 8);
  assert.equal(res.betPotWon, 2000);
  assert.ok(res.baseCoinsEarned >= 650 && res.baseCoinsEarned <= 1000);
  assert.equal(res.coinsEarned, res.baseCoinsEarned + 2000);
  assert.equal(res.nextProfile.coins, 14000 + res.coinsEarned);
  assert.ok(res.ratingDelta >= 25);
  assert.equal(res.nextProfile.wins, 1);
  assert.equal(res.nextProfile.matches, 1);
  assert.equal(res.xpEarned, 0);
  assert.equal(res.nextProfile.level, 1);
  assert.equal(res.nextProfile.xp, 60);
});

test('computeQuickMatchClientSettlement deducts stake on loss while still awarding completed-match base coins', () => {
  const base = makeProfile({ coins: 15000 });
  const stakedLoss = computeQuickMatchClientSettlement(base, 2100, false, 2500, 4);
  assert.equal(stakedLoss.betPotWon, 0);
  assert.ok(stakedLoss.baseCoinsEarned >= 200 && stakedLoss.baseCoinsEarned <= 400);
  assert.equal(stakedLoss.nextProfile.coins, 15000 - 2500 + stakedLoss.baseCoinsEarned);
  assert.equal(stakedLoss.nextProfile.losses, 1);

  const freeLoss = computeQuickMatchClientSettlement(base, 2100, false, 0, 4);
  assert.equal(freeLoss.coinsEarned, freeLoss.baseCoinsEarned);
  assert.ok(freeLoss.coinsEarned >= 200 && freeLoss.coinsEarned <= 400);
  assert.equal(freeLoss.nextProfile.coins, 15000 + freeLoss.coinsEarned);
});
