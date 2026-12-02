import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_KEY_BINDINGS } from '../game/controls.ts';
import type { UserSettings } from '../game/types.ts';
import {
  extractSupabaseErrorInfo,
  isSupabaseRoomCodeError,
  mapProfileRowToUserProfile,
  mapSettingsRowToUserSettings,
  parseOAuthCallbackError,
  parseOnlineMatchSettlementPayload,
  resolveSupabaseAuthProvider,
} from './supabaseHelpers.ts';

const DEFAULT_SETTINGS: UserSettings = {
  musicEnabled: true,
  musicVolume: 0.45,
  sfxEnabled: true,
  vibrationEnabled: true,
  graphicsQuality: 'high',
  language: 'en',
  sensitivity: 1,
  aimGuide: 'pro',
  keyBindings: DEFAULT_KEY_BINDINGS,
};

test('resolveSupabaseAuthProvider detects anonymous, google, and email users accurately', () => {
  assert.equal(resolveSupabaseAuthProvider(null), 'guest');
  assert.equal(resolveSupabaseAuthProvider({ is_anonymous: true }), 'guest');
  assert.equal(
    resolveSupabaseAuthProvider({ is_anonymous: false, app_metadata: { provider: 'google' } }),
    'google',
  );
  assert.equal(
    resolveSupabaseAuthProvider({ is_anonymous: false, identities: [{ provider: 'google' }] }),
    'google',
  );
  assert.equal(
    resolveSupabaseAuthProvider({ is_anonymous: false, app_metadata: { provider: 'email' } }),
    'email',
  );
});

test('mapProfileRowToUserProfile converts live schema user_id, display_name, and walletCoins safely', () => {
  const mapped = mapProfileRowToUserProfile(
    {
      user_id: '11111111-1111-1111-1111-111111111111',
      player_id: '482731605',
      display_name: 'DaffaPro',
      avatar_url: 'https://evil.example/xss.svg',
      rank_tier: 'Gold',
      rank_division: 'I',
      rank_points: 320,
      created_at: '2026-11-28T00:00:00Z',
    },
    '',
    {
      walletCoins: 24500,
      authProvider: 'google',
      extras: {
        equippedCue: 'cue_gold',
        equippedTable: 'table_emerald',
        equippedVenue: 'venue_rooftop_skyline',
        equippedEffect: 'effect_plasma',
        ownedItems: ['cue_gold'],
        highestRankPoints: 450,
        wins: 14,
        losses: 6,
        matches: 20,
        dailyStreak: 4,
        lastDailyClaim: '2026-11-27',
      },
    },
  );

  assert.equal(mapped.uid, '11111111-1111-1111-1111-111111111111');
  assert.equal(mapped.playerId, '482-731-605');
  assert.equal(mapped.username, 'DaffaPro');
  assert.equal(mapped.authProvider, 'google');
  assert.equal(mapped.customAvatarUrl, '');
  assert.equal(mapped.coins, 24500);
  assert.equal(mapped.rankPoints, 320);
  assert.equal(mapped.highestRankPoints, 450);
  assert.ok(mapped.ownedItems.includes('cue_basic'));
  assert.ok(mapped.ownedItems.includes('cue_gold'));

  const validBucket = mapProfileRowToUserProfile({
    user_id: '22222222-2222-2222-2222-222222222222',
    avatar_url: 'https://myproj.supabase.co/storage/v1/object/public/avatars/u1/avatar.jpg?v=12',
  });
  assert.equal(
    validBucket.customAvatarUrl,
    'https://myproj.supabase.co/storage/v1/object/public/avatars/u1/avatar.jpg?v=12',
  );
});

test('mapSettingsRowToUserSettings converts Postgres snake_case columns and clamps ranges', () => {
  const mapped = mapSettingsRowToUserSettings(
    {
      music_enabled: false,
      music_volume: 1.5,
      sfx_enabled: false,
      vibration_enabled: true,
      graphics_quality: 'medium',
      language: 'id',
      sensitivity: 0.1,
      aim_guide: 'standard',
    },
    DEFAULT_SETTINGS,
  );
  assert.equal(mapped.musicEnabled, false);
  assert.equal(mapped.musicVolume, 1);
  assert.equal(mapped.sfxEnabled, false);
  assert.equal(mapped.graphicsQuality, 'medium');
  assert.equal(mapped.language, 'id');
  assert.equal(mapped.sensitivity, 0.2);
  assert.equal(mapped.aimGuide, 'standard');
});

test('isSupabaseRoomCodeError classifies SQL RPC errors and network errors cleanly', () => {
  assert.equal(isSupabaseRoomCodeError('ROOM_NOT_FOUND'), 'ROOM_NOT_FOUND');
  assert.equal(isSupabaseRoomCodeError('ROOM_FULL: table already seated'), 'ROOM_FULL');
  assert.equal(isSupabaseRoomCodeError('ROOM_EXPIRED'), 'ROOM_EXPIRED');
  assert.equal(isSupabaseRoomCodeError('ROOM_IN_PROGRESS'), 'ROOM_IN_PROGRESS');
  assert.equal(isSupabaseRoomCodeError('INSUFFICIENT_COINS'), 'INSUFFICIENT_COINS');
  assert.equal(isSupabaseRoomCodeError('TypeError: Failed to fetch'), 'CONNECTION_FAILED');
  assert.deepEqual(extractSupabaseErrorInfo({ code: 'PGRST116', message: 'No rows' }), {
    code: 'PGRST116',
    message: 'No rows',
  });
});

test('parseOAuthCallbackError flags Google 403 / access_denied errors and ignores clean URLs', () => {
  assert.equal(parseOAuthCallbackError('', ''), null);
  assert.equal(parseOAuthCallbackError('?room=091D41F953CA', ''), null);

  const g403 = parseOAuthCallbackError('?error=access_denied&error_code=403&error_description=Access+blocked', '');
  assert.ok(g403);
  assert.equal(g403.code, '403');
  assert.equal(g403.description, 'Access blocked');
  assert.equal(g403.isGoogle403, true);

  const hashErr = parseOAuthCallbackError('', '#error=server_error&error_description=Unable+to+exchange+external+code');
  assert.ok(hashErr);
  assert.equal(hashErr.isGoogle403, true);
});

test('parseOnlineMatchSettlementPayload handles paused Ranked settlement and verified settlement accurately', () => {
  const paused = parseOnlineMatchSettlementPayload({
    ok: false,
    code: 'RANKED_SETTLEMENT_UNAVAILABLE',
    server_verified: false,
    error: 'Ranked RP settlement requires server-verified match outcome.',
  });
  assert.equal(paused.ok, false);
  assert.equal(paused.code, 'RANKED_SETTLEMENT_UNAVAILABLE');
  assert.equal(paused.serverVerified, false);

  const verified = parseOnlineMatchSettlementPayload({
    ok: true,
    already_settled: false,
    server_verified: true,
    rank_points: 335,
    rank_points_delta: 25,
    coins: 5500,
    coins_delta: 500,
  });
  assert.equal(verified.ok, true);
  assert.equal(verified.serverVerified, true);
  assert.equal(verified.rankPoints, 335);
  assert.equal(verified.rankPointsDelta, 25);
  assert.equal(verified.coins, 5500);
  assert.equal(verified.coinsDelta, 500);
});

import {
  parseClaimTierRewardPayload,
  parseDailyRewardPayload,
  parseEnsureStarterStatePayload,
  parseEquipBackgroundPayload,
  parseShopMutationPayload,
} from './supabaseHelpers.ts';

test('new profile defaults to 15000 starter coins and Starter Background while preserving existing DB backgrounds', () => {
  const newPlayer = mapProfileRowToUserProfile({
    user_id: '33333333-3333-3333-3333-333333333333',
    display_name: 'FreshPlayer',
  });
  assert.equal(newPlayer.coins, 15000);
  assert.equal(newPlayer.equippedBackground, 'bg_starter');
  assert.deepEqual(newPlayer.ownedBackgrounds, ['bg_starter']);

  const promotedPlayer = mapProfileRowToUserProfile(
    {
      user_id: '44444444-4444-4444-4444-444444444444',
      display_name: 'GoldCapo',
      rank_points: 340,
      highest_rank_points: 340,
      active_background: 'bg_gold',
      owned_backgrounds: ['bg_starter', 'bg_gold'],
      claimed_tier_rewards: ['Gold'],
    },
    '',
    { walletCoins: 42000 },
  );
  assert.equal(promotedPlayer.coins, 42000);
  assert.equal(promotedPlayer.equippedBackground, 'bg_gold');
  assert.deepEqual(promotedPlayer.ownedBackgrounds, ['bg_starter', 'bg_gold']);
  assert.deepEqual(promotedPlayer.claimedTierRewards, ['Gold']);
  assert.ok(promotedPlayer.ownedItems.includes('cue_tier_gold'));
  assert.ok(promotedPlayer.ownedItems.includes('effect_tier_gold'));
  assert.ok(promotedPlayer.ownedItems.includes('avatar_tier_gold'));
  assert.ok(promotedPlayer.ownedItems.includes('frame_royal_gold'));
});

test('starter state, background equip, shop, daily, and tier reward RPC parsers enforce server validation', () => {
  const starter = parseEnsureStarterStatePayload({
    ok: true,
    coins: 15000,
    active_background: 'bg_starter',
    owned_backgrounds: ['bg_starter'],
    owned_items: ['cue_basic', 'cue_wooden'],
    equipped_cue: 'cue_wooden',
    highest_rank_points: 0,
    claimed_tier_rewards: [],
  });
  assert.equal(starter.ok, true);
  assert.equal(starter.coins, 15000);
  assert.equal(starter.activeBackground, 'bg_starter');
  assert.equal(starter.equippedCue, 'cue_wooden');

  const equipDenied = parseEquipBackgroundPayload({
    ok: false,
    code: 'BACKGROUND_NOT_OWNED',
    error: 'You have not unlocked this profile background yet.',
  });
  assert.equal(equipDenied.ok, false);
  assert.equal(equipDenied.code, 'BACKGROUND_NOT_OWNED');

  const claimDenied = parseClaimTierRewardPayload({
    ok: false,
    code: 'TIER_NOT_REACHED',
    error: 'Rank tier not reached yet.',
  });
  assert.equal(claimDenied.ok, false);
  assert.equal(claimDenied.code, 'TIER_NOT_REACHED');

  const claimOk = parseClaimTierRewardPayload({
    ok: true,
    tier: 'Grandmaster',
    background_id: 'bg_grandmaster',
    coins_awarded: 150000,
    coins: 165000,
    granted_items: ['cue_tier_grandmaster', 'table_tier_grandmaster'],
    catchup_items: ['cue_tier_gold'],
    owned_backgrounds: ['bg_starter', 'bg_grandmaster'],
    active_background: 'bg_starter',
    claimed_tier_rewards: ['Grandmaster'],
    highest_rank_points: 6250,
  });
  assert.equal(claimOk.ok, true);
  assert.equal(claimOk.backgroundId, 'bg_grandmaster');
  assert.equal(claimOk.coins, 165000);
  assert.deepEqual(claimOk.grantedItems, ['cue_tier_grandmaster', 'table_tier_grandmaster']);
  assert.deepEqual(claimOk.catchupItems, ['cue_tier_gold']);

  const shopOk = parseShopMutationPayload({
    ok: true,
    item_id: 'cue_royal_gold',
    coins: 40000,
    coins_spent: 60000,
    owned_items: ['cue_basic', 'cue_royal_gold'],
    equipped_cue: 'cue_royal_gold',
  });
  assert.equal(shopOk.ok, true);
  assert.equal(shopOk.coins, 40000);
  assert.equal(shopOk.equippedCue, 'cue_royal_gold');

  const dailyOk = parseDailyRewardPayload({
    ok: true,
    reward_coins: 5000,
    streak: 3,
    last_daily_claim: '2026-11-30',
    coins: 20000,
  });
  assert.equal(dailyOk.ok, true);
  assert.equal(dailyOk.rewardCoins, 5000);
  assert.equal(dailyOk.streak, 3);
  assert.equal(dailyOk.coins, 20000);
});

test('authoritative walletCoins ignores stale coinDelta and settlement/daily parsers preserve breakdown fields', () => {
  const mapped = mapProfileRowToUserProfile(
    {
      user_id: '55555555-5555-5555-5555-555555555555',
      display_name: 'RealWalletUser',
      daily_streak: 31,
      last_daily_claim: '2026-12-01',
    },
    '',
    {
      walletCoins: 42000,
      extras: {
        coinDelta: 999999,
        dailyStreak: 2,
        lastDailyClaim: '2026-11-01',
      },
    },
  );
  assert.equal(mapped.coins, 42000);
  assert.equal(mapped.dailyStreak, 31);
  assert.equal(mapped.lastDailyClaim, '2026-12-01');

  const settledWithPot = parseOnlineMatchSettlementPayload({
    ok: true,
    server_verified: true,
    rank_points: 1400,
    rank_points_delta: 28,
    coins: 24500,
    coins_delta: 3900,
    base_coins_delta: 1900,
    bet_pot_won: 2000,
  });
  assert.equal(settledWithPot.ok, true);
  assert.equal(settledWithPot.coinsDelta, 3900);
  assert.equal(settledWithPot.baseCoinsDelta, 1900);
  assert.equal(settledWithPot.betPotWon, 2000);

  const day31Daily = parseDailyRewardPayload({
    ok: true,
    reward_coins: 35000,
    streak: 31,
    streak_reset: false,
    last_daily_claim: '2026-12-01',
    coins: 77000,
  });
  assert.equal(day31Daily.rewardCoins, 35000);
  assert.equal(day31Daily.streak, 31);
  assert.equal(day31Daily.streakReset, false);

  const resetDaily = parseDailyRewardPayload({
    ok: true,
    streak: 1,
    streak_reset: true,
    last_daily_claim: '2026-12-01',
    coins: 20000,
  });
  assert.equal(resetDaily.rewardCoins, 5000);
  assert.equal(resetDaily.streakReset, true);
});

test('Level 100 cap, Lifetime XP, legacy milestone catchup (no equip overwrite), and settlement milestone payload parse cleanly', () => {
  const legacyCapped = mapProfileRowToUserProfile({
    user_id: '66666666-6666-6666-6666-666666666666',
    display_name: 'ZenithLegend',
    level: 108,
    xp: 650000,
    lifetime_xp: 650000,
    equipped_avatar: 'avatar_royale',
    active_background: 'bg_gold',
    owned_backgrounds: ['bg_starter', 'bg_gold'],
  });

  assert.equal(legacyCapped.level, 100);
  assert.equal(legacyCapped.lifetimeXp, 650000);
  // Existing equipped cosmetics must NEVER be overwritten on catch-up!
  assert.equal(legacyCapped.avatar, 'avatar_royale');
  assert.equal(legacyCapped.equippedBackground, 'bg_gold');
  // All 4 milestone packs granted
  assert.deepEqual(legacyCapped.claimedLevelMilestones, [25, 50, 75, 100]);
  assert.ok(legacyCapped.ownedItems.includes('avatar_level_25'));
  assert.ok(legacyCapped.ownedItems.includes('avatar_level_100'));
  assert.ok(legacyCapped.ownedBackgrounds?.includes('bg_level_25'));
  assert.ok(legacyCapped.ownedBackgrounds?.includes('bg_level_100'));

  const settledWithMilestone = parseOnlineMatchSettlementPayload({
    ok: true,
    server_verified: true,
    rank_points: 2000,
    rank_points_delta: 30,
    coins: 19500,
    coins_delta: 2500,
    base_coins_delta: 2500,
    bet_pot_won: 0,
    xp_earned: 240,
    lifetime_xp: 31300,
    previous_level: 24,
    level: 25,
    newly_unlocked_milestones: [25],
    claimed_level_milestones: [25],
    owned_items: ['cue_basic', 'avatar_level_25'],
    owned_backgrounds: ['bg_starter', 'bg_level_25'],
  });

  assert.equal(settledWithMilestone.xpEarned, 240);
  assert.equal(settledWithMilestone.lifetimeXp, 31300);
  assert.equal(settledWithMilestone.previousLevel, 24);
  assert.equal(settledWithMilestone.level, 25);
  assert.deepEqual(settledWithMilestone.newlyUnlockedMilestones, [25]);
  assert.deepEqual(settledWithMilestone.claimedLevelMilestones, [25]);
  assert.ok(settledWithMilestone.ownedItems?.includes('avatar_level_25'));
  assert.ok(settledWithMilestone.ownedBackgrounds?.includes('bg_level_25'));
});

test('already_settled replay returns recorded won, rpBefore, RP delta, XP, and coins without mutating breakdown', () => {
  const replay = parseOnlineMatchSettlementPayload({
    ok: true,
    already_settled: true,
    won: false,
    server_verified: true,
    rp_before: 1120,
    rank_points: 1104,
    rank_points_delta: -16,
    coins: 21000,
    coins_delta: 0,
    base_coins_delta: 0,
    bet_pot_won: 0,
    xp_earned: 45,
    lifetime_xp: 2245,
    level: 5,
  });

  assert.equal(replay.ok, true);
  assert.equal(replay.alreadySettled, true);
  assert.equal(replay.won, false);
  assert.equal(replay.rpBefore, 1120);
  assert.equal(replay.rankPoints, 1104);
  assert.equal(replay.rankPointsDelta, -16);
  assert.equal(replay.coins, 21000);
  assert.equal(replay.coinsDelta, 0);
  assert.equal(replay.xpEarned, 45);
  assert.equal(replay.level, 5);
});




