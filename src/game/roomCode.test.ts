import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyRoomJoinError, extractRoomCode, isValidRoomCode } from './roomCode.ts';

test('extractRoomCode handles manual partial, 6-char, and Supabase 12-char hex typing', () => {
  assert.equal(extractRoomCode('k7m'), 'K7M');
  assert.equal(extractRoomCode('k7m-9p2'), 'K7M9P2');
  assert.equal(extractRoomCode('  ab34cd  '), 'AB34CD');
  assert.equal(extractRoomCode(' 091d41f953ca '), '091D41F953CA');
  assert.equal(isValidRoomCode('K7M9P2'), true);
  assert.equal(isValidRoomCode('091D41F953CA'), true);
  assert.equal(isValidRoomCode('K7M9P'), false);
});

test('extractRoomCode extracts 6-char and 12-char codes from full share URLs', () => {
  assert.equal(
    extractRoomCode('https://ais-pre-2j7yod6eiwmlzm37yhuxdr-173763439507.asia-southeast1.run.app/?room=P7UHFA'),
    'P7UHFA',
  );
  assert.equal(
    extractRoomCode('https://example.com/?foo=1&room=091d41f953ca#top'),
    '091D41F953CA',
  );
});

test('extractRoomCode extracts code from copied multi-line invitation text', () => {
  const inviteText =
    'Join my ZENN BILLIARD match! Room Code: QZABCD\nhttps://example.com/?room=QZABCD';
  assert.equal(extractRoomCode(inviteText), 'QZABCD');

  const supabaseInvite =
    'Join my ZENN BILLIARD match! Room Code: 091D41F953CA\nhttps://example.com/?room=091D41F953CA';
  assert.equal(extractRoomCode(supabaseInvite), '091D41F953CA');

  const proseOnly = 'Join my ZENN BILLIARD match! Room Code: ABCDEF';
  assert.equal(extractRoomCode(proseOnly), 'ABCDEF');
});

test('classifyRoomJoinError differentiates not found, full, expired, unauthenticated, offline, and server errors', () => {
  assert.equal(classifyRoomJoinError({ code: 'ROOM_NOT_FOUND', status: 404 }), 'ROOM_NOT_FOUND');
  assert.equal(classifyRoomJoinError({ code: 'ROOM_FULL', status: 409 }), 'ROOM_FULL');
  assert.equal(classifyRoomJoinError({ code: 'ROOM_EXPIRED', status: 410 }), 'ROOM_EXPIRED');
  assert.equal(classifyRoomJoinError({ isSignedIn: false }), 'NOT_SIGNED_IN');
  assert.equal(classifyRoomJoinError({ isBackendAvailable: false }), 'CONNECTION_FAILED');
  assert.equal(classifyRoomJoinError({ status: 503 }), 'SERVER_ERROR');
});
