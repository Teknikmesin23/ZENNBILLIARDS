import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_FREE_OWNED_ITEMS,
  getCueStats,
  getEffectiveCueStats,
  getVenueMeta,
  isShopItemLockedByTier,
  RANKED_EQUALIZED_CUE_STATS,
  SHOP_CATALOG,
} from './constants.ts';
import { computeCalibratedMatchCoins } from './elo.ts';
import { applyCueShot } from './physics.ts';
import { createRackForVariant } from './rack.ts';
import { createEmptyPlayerStats } from './rank.ts';
import { applyLocalShopPurchase } from '../services/apiFallback.ts';
import type { UserProfile } from './types.ts';

test('SHOP_CATALOG includes all 7 requested premium tables plus tier tables with distinct materials', () => {
  const tables = SHOP_CATALOG.filter((i) => i.category === 'table');
  const tableNames = tables.map((i) => i.name);
  for (const expected of [
    'Royal Emerald',
    'Classic Walnut',
    'Obsidian Gold',
    'Pearl Marble',
    'Sapphire Ocean',
    'Crystal Lounge',
    'Carbon Elite',
  ]) {
    assert.ok(tableNames.includes(expected), `Missing table ${expected}`);
  }
  assert.equal(tables.find((i) => i.id === 'table_obsidian_gold')?.tableMeta?.texture, 'obsidian');
  assert.equal(tables.find((i) => i.id === 'table_sapphire_ocean')?.tableMeta?.texture, 'sapphire');
  assert.equal(tables.find((i) => i.id === 'table_carbon_elite')?.tableMeta?.texture, 'carbon');
  assert.equal(tables.find((i) => i.id === 'table_tier_grandmaster')?.unlockTier, 'Grandmaster');
});

test('SHOP_CATALOG includes all 7 requested luxury cues plus 6 Ranked tier cues including 100/100/100/100 Grandmaster', () => {
  const cues = SHOP_CATALOG.filter((i) => i.category === 'cue');
  const cueNames = cues.map((i) => i.name);
  for (const expected of [
    'Emerald Elite',
    'Royal Gold',
    'Carbon Precision',
    'Titanium Pro',
    'Sapphire Luxe',
    'Walnut Heritage',
    'Oceanic Pearl',
    'Imperial Don Supreme',
  ]) {
    assert.ok(cueNames.includes(expected), `Missing cue ${expected}`);
  }

  for (const cue of cues) {
    assert.ok(cue.cueStats, `Missing cueStats for ${cue.name}`);
    for (const stat of [cue.cueStats.force, cue.cueStats.aim, cue.cueStats.spin, cue.cueStats.control]) {
      assert.ok(stat >= 50 && stat <= 100, `Out of balance stat on ${cue.name}: ${stat}`);
    }
  }
  assert.equal(getCueStats('cue_emerald_elite').tier, 'Pro');
  assert.equal(cues.find((i) => i.id === 'cue_walnut_heritage')?.cueStyle, 'burl');
  assert.equal(cues.find((i) => i.id === 'cue_oceanic_pearl')?.cueStyle, 'pearl');

  const gmCue = cues.find((i) => i.id === 'cue_tier_grandmaster');
  assert.ok(gmCue);
  assert.equal(gmCue.rarity, 'Limited Edition');
  assert.equal(gmCue.isLimitedEdition, true);
  assert.equal(gmCue.unlockTier, 'Grandmaster');
  assert.equal(gmCue.price, 0);
  assert.deepEqual(gmCue.cueStats, {
    force: 100,
    aim: 100,
    spin: 100,
    control: 100,
    tier: 'Grandmaster',
  });
});

test('SHOP_CATALOG enforces 4 tiered Shop pricing bands and locks tier-reward items from coin purchase', () => {
  const paidItems = SHOP_CATALOG.filter((i) => i.price > 0);
  assert.ok(paidItems.some((i) => i.price >= 5000 && i.price <= 15000 && i.rarity === 'Standard'));
  assert.ok(paidItems.some((i) => i.price >= 25000 && i.price <= 60000 && i.rarity === 'Premium'));
  assert.ok(paidItems.some((i) => i.price >= 80000 && i.price <= 180000 && i.rarity === 'Elite'));
  assert.ok(paidItems.some((i) => i.price >= 250000 && i.price <= 500000 && i.rarity === 'Legendary'));

  const tierItems = SHOP_CATALOG.filter((i) => Boolean(i.unlockTier));
  assert.ok(tierItems.length >= 16);
  for (const item of tierItems) {
    assert.equal(item.price, 0, `Tier reward ${item.id} must not be purchasable with coins`);
    assert.equal(DEFAULT_FREE_OWNED_ITEMS.includes(item.id), false, `Tier reward ${item.id} cannot be free starter`);
    assert.equal(isShopItemLockedByTier(item, DEFAULT_FREE_OWNED_ITEMS, item.id), true);
  }
});

test('SHOP_CATALOG includes all 7 core venues plus tier venues with Premium Billiard Café as free starter', () => {
  const venues = SHOP_CATALOG.filter((i) => i.category === 'venue');
  assert.equal(venues.length, 9);
  assert.ok(DEFAULT_FREE_OWNED_ITEMS.includes('venue_billiard_cafe'));

  for (const name of [
    'Premium Billiard Café',
    'Tropical Beach Sunset',
    'Rooftop at Night',
    'Classic Billiard Club',
    'Emerald Palace',
    'Modern Neon Lounge',
    'Mountain View Retreat',
    'Master Crimson Sanctum',
    'Grandmaster Imperial Citadel',
  ]) {
    assert.ok(venues.some((v) => v.name === name), `Missing venue ${name}`);
  }

  assert.equal(getVenueMeta('venue_tropical_beach').backdropClass, 'venue-tropical-beach');
  assert.equal(getVenueMeta('venue_neon_lounge').backdropClass, 'venue-neon-lounge');
  assert.equal(getVenueMeta('venue_mountain_retreat').backdropClass, 'venue-mountain-retreat');
  assert.equal(getVenueMeta('venue_tier_grandmaster').backdropClass, 'venue-grandmaster-citadel');
  assert.equal(getVenueMeta(undefined).id, 'venue_billiard_cafe');
});

test('applyCueShot applies balanced cueStats in casual/practice and equalizes stats in Ranked', () => {
  const rackA = createRackForVariant('8ball');
  const rackB = createRackForVariant('8ball');
  assert.equal(
    applyCueShot(rackA, { angle: 0, power: 1, spinX: 0, spinY: 0, cueId: 'cue_basic' }, true, undefined, false),
    true,
  );
  assert.equal(
    applyCueShot(rackB, { angle: 0, power: 1, spinX: 0, spinY: 0, cueId: 'cue_tier_grandmaster' }, true, undefined, false),
    true,
  );

  const speedA = Math.hypot(rackA[0].vx, rackA[0].vy);
  const speedB = Math.hypot(rackB[0].vx, rackB[0].vy);
  assert.ok(Number.isFinite(speedA) && Number.isFinite(speedB));
  assert.ok(speedB > speedA && speedB / speedA < 1.25, 'Non-ranked cue stat advantage remains balanced');

  assert.deepEqual(getEffectiveCueStats('cue_tier_grandmaster', true), RANKED_EQUALIZED_CUE_STATS);
  const rankedBasic = createRackForVariant('8ball');
  const rankedGm = createRackForVariant('8ball');
  applyCueShot(rankedBasic, { angle: 0, power: 1, spinX: 0, spinY: 0, cueId: 'cue_basic' }, true, undefined, true);
  applyCueShot(rankedGm, { angle: 0, power: 1, spinX: 0, spinY: 0, cueId: 'cue_tier_grandmaster' }, true, undefined, true);
  assert.equal(Math.hypot(rankedBasic[0].vx, rankedBasic[0].vy), Math.hypot(rankedGm[0].vx, rankedGm[0].vy));
});

test('computeCalibratedMatchCoins scales meaningfully for the 5k-500k economy', () => {
  const rankedWin = computeCalibratedMatchCoins({
    won: true,
    entryFee: 0,
    shots: 10,
    gameMode: 'online_ranked',
    isBotOpponent: false,
  });
  const practiceWin = computeCalibratedMatchCoins({
    won: true,
    entryFee: 0,
    shots: 8,
    gameMode: 'practice',
  });
  assert.ok(rankedWin > practiceWin && rankedWin >= 1600);
  const stakedPrivateWin = computeCalibratedMatchCoins({
    won: true,
    entryFee: 5000,
    shots: 5,
    gameMode: 'private_room',
  });
  assert.ok(stakedPrivateWin >= 10800 && stakedPrivateWin <= 11000);
});

test('applyLocalShopPurchase enforces coins, blocks tier-locked items, and persists calibrated purchases', () => {
  const baseProfile: UserProfile = {
    uid: 'user_catalog_test',
    playerId: '482731605',
    username: 'CueTester',
    avatar: 'avatar_ace',
    frame: 'frame_bronze',
    equippedCue: 'cue_basic',
    equippedTable: 'table_tournament_blue',
    equippedVenue: 'venue_billiard_cafe',
    equippedEffect: 'effect_classic',
    ownedItems: [...DEFAULT_FREE_OWNED_ITEMS],
    level: 1,
    xp: 0,
    coins: 500,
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
  };

  // Locked paid item must fail when coins are insufficient
  const rejected = applyLocalShopPurchase(baseProfile, 'table_carbon_elite');
  assert.equal(rejected.ok, false);

  // Tier-exclusive item cannot be bought with coins even with huge balance
  const wealthy = { ...baseProfile, coins: 999999 };
  const tierLocked = applyLocalShopPurchase(wealthy, 'cue_tier_grandmaster');
  assert.equal(tierLocked.ok, false);

  // Calibrated purchases deduct exact listed coins and equip cleanly
  const boughtVenue = applyLocalShopPurchase(wealthy, 'venue_tropical_beach');
  assert.equal(boughtVenue.ok, true);
  if (boughtVenue.ok) {
    assert.equal(boughtVenue.profile.coins, 999999 - 12000);
    assert.equal(boughtVenue.profile.equippedVenue, 'venue_tropical_beach');
    assert.ok(boughtVenue.profile.ownedItems.includes('venue_tropical_beach'));

    const boughtTable = applyLocalShopPurchase(boughtVenue.profile, 'table_carbon_elite');
    assert.equal(boughtTable.ok, true);
    if (boughtTable.ok) {
      assert.equal(boughtTable.profile.coins, 999999 - 12000 - 380000);
      assert.equal(boughtTable.profile.equippedTable, 'table_carbon_elite');
      assert.ok(boughtTable.profile.ownedItems.includes('table_carbon_elite'));
    }
  }
});
