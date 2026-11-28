import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_FREE_OWNED_ITEMS,
  getCueStats,
  getVenueMeta,
  SHOP_CATALOG,
} from './constants.ts';
import { applyCueShot } from './physics.ts';
import { createRackForVariant } from './rack.ts';
import { createEmptyPlayerStats } from './rank.ts';
import { applyLocalShopPurchase } from '../services/apiFallback.ts';
import type { UserProfile } from './types.ts';

test('SHOP_CATALOG includes all 7 requested premium tables with distinct materials', () => {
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
});

test('SHOP_CATALOG includes all 7 requested luxury cues with balanced specs and craft styles', () => {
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
});

test('SHOP_CATALOG includes all 7 venue themes with Premium Billiard Café as free starter', () => {
  const venues = SHOP_CATALOG.filter((i) => i.category === 'venue');
  assert.equal(venues.length, 7);
  assert.ok(DEFAULT_FREE_OWNED_ITEMS.includes('venue_billiard_cafe'));

  for (const name of [
    'Premium Billiard Café',
    'Tropical Beach Sunset',
    'Rooftop at Night',
    'Classic Billiard Club',
    'Emerald Palace',
    'Modern Neon Lounge',
    'Mountain View Retreat',
  ]) {
    assert.ok(venues.some((v) => v.name === name), `Missing venue ${name}`);
  }

  assert.equal(getVenueMeta('venue_tropical_beach').backdropClass, 'venue-tropical-beach');
  assert.equal(getVenueMeta('venue_neon_lounge').backdropClass, 'venue-neon-lounge');
  assert.equal(getVenueMeta('venue_mountain_retreat').backdropClass, 'venue-mountain-retreat');
  assert.equal(getVenueMeta(undefined).id, 'venue_billiard_cafe');
});

test('applyCueShot applies balanced cueStats scaling across starter and grandmaster cues', () => {
  const rackA = createRackForVariant('8ball');
  const rackB = createRackForVariant('8ball');
  assert.equal(
    applyCueShot(rackA, { angle: 0, power: 1, spinX: 0, spinY: 0, cueId: 'cue_basic' }, true),
    true,
  );
  assert.equal(
    applyCueShot(rackB, { angle: 0, power: 1, spinX: 0, spinY: 0, cueId: 'cue_sapphire_luxe' }, true),
    true,
  );

  const speedA = Math.hypot(rackA[0].vx, rackA[0].vy);
  const speedB = Math.hypot(rackB[0].vx, rackB[0].vy);
  assert.ok(Number.isFinite(speedA) && Number.isFinite(speedB));
  assert.ok(speedB > speedA && speedB / speedA < 1.25, 'Balanced cue advantage stays fair');
});

test('applyLocalShopPurchase enforces coins/ownership and persists table, cue, and venue', () => {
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

  // When player has enough coins, buying unlocks, deducts coins, and equips cleanly
  const funded = { ...baseProfile, coins: 6000 };
  const boughtVenue = applyLocalShopPurchase(funded, 'venue_tropical_beach');
  assert.equal(boughtVenue.ok, true);
  if (boughtVenue.ok) {
    assert.equal(boughtVenue.profile.coins, 5100);
    assert.equal(boughtVenue.profile.equippedVenue, 'venue_tropical_beach');
    assert.ok(boughtVenue.profile.ownedItems.includes('venue_tropical_beach'));

    const boughtTable = applyLocalShopPurchase(boughtVenue.profile, 'table_carbon_elite');
    assert.equal(boughtTable.ok, true);
    if (boughtTable.ok) {
      assert.equal(boughtTable.profile.equippedTable, 'table_carbon_elite');
      assert.ok(boughtTable.profile.ownedItems.includes('table_carbon_elite'));
    }
  }
});
