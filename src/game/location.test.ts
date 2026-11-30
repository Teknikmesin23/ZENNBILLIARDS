import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeDistanceKm,
  evaluatePlayerProximity,
  formatDistanceLabel,
  isRealRegisteredPlayer,
  roundCoarseCoord,
  sanitizePlayerLocation,
  sortPlayersByProximity,
} from './location.ts';

test('isRealRegisteredPlayer rejects guests, local guests, bots, QA/tester accounts, and fake guest usernames', () => {
  assert.equal(isRealRegisteredPlayer({ uid: 'guest_1234abcd', authProvider: 'guest', username: 'Guest_2324' }), false);
  assert.equal(isRealRegisteredPlayer({ uid: 'local_guest_9999', username: 'Guest_9999' }), false);
  assert.equal(isRealRegisteredPlayer({ uid: 'bot_ranked_silver_i', isBot: true, username: 'Zenn Bot · Silver I' }), false);
  assert.equal(isRealRegisteredPlayer({ uid: 'ranked_bot_gold_ii', username: 'Zenn Bot · Gold II' }), false);
  assert.equal(isRealRegisteredPlayer({ uid: 'firebaseUid123', username: 'Guest_2601' }), false);

  // Explicit QA / tester / diagnostic / bot usernames rejected even if authProvider is 'email'
  assert.equal(isRealRegisteredPlayer({ uid: '574030453', authProvider: 'email', username: 'ChatInspect' }), false);
  assert.equal(isRealRegisteredPlayer({ uid: '024040551', authProvider: 'email', username: 'HostChatCheck' }), false);
  assert.equal(isRealRegisteredPlayer({ uid: '494452662', authProvider: 'email', username: 'ZennVerify' }), false);
  assert.equal(isRealRegisteredPlayer({ uid: '402953082', authProvider: 'email', username: 'HostRoomA' }), false);
  assert.equal(isRealRegisteredPlayer({ uid: '145462402', authProvider: 'email', username: 'SKYLINE OPPONENT B' }), false);
  assert.equal(isRealRegisteredPlayer({ uid: '630016613', authProvider: 'email', username: 'ZENN PLAYER A' }), false);
  assert.equal(isRealRegisteredPlayer({ uid: 'u_room_chk', authProvider: 'email', username: 'RoomCheck' }), false);
  assert.equal(isRealRegisteredPlayer({ uid: 'u_auth_vrf', authProvider: 'email', username: 'AuthVerify' }), false);
  assert.equal(isRealRegisteredPlayer({ uid: 'u_anon_1', authProvider: 'email', username: 'Anonymous' }), false);
  assert.equal(isRealRegisteredPlayer({ uid: '631368661', authProvider: 'email', username: 'TestPlayer' }), false);
  assert.equal(isRealRegisteredPlayer({ uid: '182236812', authProvider: 'email', username: 'ZennTester' }), false);
  assert.equal(isRealRegisteredPlayer({ uid: '029977782', authProvider: 'email', username: 'ZennTester2' }), false);
  assert.equal(isRealRegisteredPlayer({ uid: 'u_test_1', authProvider: 'email', username: 'test_user' }), false);
  assert.equal(isRealRegisteredPlayer({ uid: 'u_qa_1', authProvider: 'email', username: 'qa_bot' }), false);
  assert.equal(isRealRegisteredPlayer({ uid: 'u_guest_1', authProvider: 'email', username: 'Guest_9911' }), false);

  // Legitimate real human accounts
  assert.equal(isRealRegisteredPlayer({ uid: 'abcUserGoogle', authProvider: 'google', username: 'Giga Alfais' }), true);
  assert.equal(isRealRegisteredPlayer({ uid: 'abcUserEmail', authProvider: 'email', username: 'Daffa Zain' }), true);
  assert.equal(isRealRegisteredPlayer({ uid: '424070591', authProvider: 'email', username: 'SKYLINE PROJECT' }), true);
  assert.equal(isRealRegisteredPlayer({ uid: '399403679', authProvider: 'email', username: 'ZENN BILLIARD' }), true);
  assert.equal(isRealRegisteredPlayer({ uid: 'u_fast', authProvider: 'email', username: 'FastestCue' }), true);
  assert.equal(isRealRegisteredPlayer({ uid: 'u_checkmate', authProvider: 'email', username: 'CheckmatePro' }), true);
  assert.equal(isRealRegisteredPlayer({ uid: 'u_contestant', authProvider: 'email', username: 'Contestant01' }), true);
  assert.equal(isRealRegisteredPlayer({ uid: 'legacyRealUid', username: 'Raka Billiard' }), true);
});

test('roundCoarseCoord limits precision to ~1.1km privacy boundary and sanitizePlayerLocation validates ranges', () => {
  assert.equal(roundCoarseCoord(-6.208763), -6.21);
  assert.equal(roundCoarseCoord(106.845599), 106.85);

  const clean = sanitizePlayerLocation({
    lat: -6.208763,
    lng: 106.845599,
    city: 'Jakarta',
    region: 'Asia',
    timezone: 'Asia/Jakarta',
  });
  assert.ok(clean);
  assert.equal(clean.lat, -6.21);
  assert.equal(clean.lng, 106.85);
  assert.equal(clean.city, 'Jakarta');

  const invalidLat = sanitizePlayerLocation({ lat: 199, lng: 106.8 });
  assert.equal(invalidLat, undefined);
});

test('computeDistanceKm and sortPlayersByProximity order closest real players first', () => {
  const selfLoc = { lat: -6.21, lng: 106.85, city: 'Jakarta', region: 'Asia', timezone: 'Asia/Jakarta' };
  const bandungKm = computeDistanceKm(selfLoc, { lat: -6.91, lng: 107.61 });
  const bekasiKm = computeDistanceKm(selfLoc, { lat: -6.24, lng: 107.0 });

  assert.ok(bekasiKm < bandungKm, `Expected Bekasi (${bekasiKm}km) < Bandung (${bandungKm}km)`);

  const pFar = evaluatePlayerProximity(
    { uid: 'u1', username: 'BandungPro', online: true, location: { lat: -6.91, lng: 107.61, city: 'Bandung' } },
    selfLoc,
  );
  const pNear = evaluatePlayerProximity(
    { uid: 'u2', username: 'BekasiCue', online: false, location: { lat: -6.24, lng: 107.0, city: 'Bekasi' } },
    selfLoc,
  );
  const pRegionOnly = evaluatePlayerProximity(
    { uid: 'u3', username: 'JakartaGuest', online: true, location: { city: 'Jakarta', region: 'Asia' } },
    selfLoc,
  );
  const pOther = evaluatePlayerProximity({ uid: 'u4', username: 'TokyoCue', online: true }, selfLoc);

  const sorted = sortPlayersByProximity([pOther, pFar, pRegionOnly, pNear]);
  assert.deepEqual(
    sorted.map((s) => s.uid),
    ['u2', 'u1', 'u3', 'u4'],
  );

  assert.match(formatDistanceLabel(pNear.distanceKm, pNear.location, 'id'), /km dari Anda/);
  assert.match(formatDistanceLabel(pNear.distanceKm, pNear.location, 'en'), /km away/);
});
