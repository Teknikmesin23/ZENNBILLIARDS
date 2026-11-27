import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_KEY_BINDINGS } from '../game/controls.ts';
import type { UserSettings } from '../game/types.ts';
import {
  extractSupabaseErrorInfo,
  isSupabaseRoomCodeError,
  mapProfileRowToUserProfile,
  mapSettingsRowToUserSettings,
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

test('mapProfileRowToUserProfile converts Postgres snake_case columns and enforces safe defaults', () => {
  const mapped = mapProfileRowToUserProfile({
    uid: '11111111-1111-1111-1111-111111111111',
    player_id: '482-731-605',
    username: 'DaffaPro',
    auth_provider: 'google',
    custom_avatar_url: 'https://evil.example/xss.svg',
    equipped_cue: 'cue_gold',
    equipped_table: 'table_emerald',
    equipped_venue: 'venue_rooftop_skyline',
    equipped_effect: 'effect_plasma',
    owned_items: ['cue_gold'],
    coins: 24500,
    rank_points: 320,
    highest_rank_points: 450,
    wins: 14,
    losses: 6,
    matches: 20,
    daily_streak: 4,
    last_daily_claim: '2026-11-27',
  });

  assert.equal(mapped.uid, '11111111-1111-1111-1111-111111111111');
  assert.equal(mapped.playerId, '482-731-605');
  assert.equal(mapped.authProvider, 'google');
  assert.equal(mapped.customAvatarUrl, '');
  assert.equal(mapped.coins, 24500);
  assert.equal(mapped.rankPoints, 320);
  assert.equal(mapped.highestRankPoints, 450);
  assert.ok(mapped.ownedItems.includes('cue_basic'));
  assert.ok(mapped.ownedItems.includes('cue_gold'));

  const validBucket = mapProfileRowToUserProfile({
    uid: '22222222-2222-2222-2222-222222222222',
    custom_avatar_url: 'https://myproj.supabase.co/storage/v1/object/public/avatars/u1/avatar.jpg?v=12',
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
