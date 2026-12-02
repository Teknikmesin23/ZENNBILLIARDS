import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRefereeActionPayload,
  canSettleRankedMatchRp,
  createRefereeActionId,
  extractShotInputFromRefereeAction,
  formatRankedRefereeErrorMessage,
  isSequenceConflictCode,
  isTransientRefereeError,
  parseRankedRefereeResponse,
} from './rankedReferee.ts';

test('buildRefereeActionPayload enforces match_id, expected_seq, and action_id rules', () => {
  const statePayload = buildRefereeActionPayload('state', { matchId: 'match-123' });
  assert.deepEqual(statePayload, { action: 'state', match_id: 'match-123' });

  const actionId = createRefereeActionId();
  assert.ok(actionId.length >= 32);

  const shotPayload = buildRefereeActionPayload('shot', {
    matchId: 'match-123',
    expectedSeq: 4,
    actionId,
    shot: {
      angle: 0.75,
      power: 0.85,
      spinX: 0.1,
      spinY: -0.2,
      cueBallPos: { x: 250, y: 250 },
    },
  });
  assert.deepEqual(shotPayload, {
    action: 'shot',
    match_id: 'match-123',
    expected_seq: 4,
    action_id: actionId,
    shot: {
      angle: 0.75,
      power: 0.85,
      spinX: 0.1,
      spinY: -0.2,
      cueBallPos: { x: 250, y: 250 },
    },
    angle: 0.75,
    power: 0.85,
    spinX: 0.1,
    spinY: -0.2,
    cueBallPos: { x: 250, y: 250 },
  });

  const extracted = extractShotInputFromRefereeAction(shotPayload);
  assert.deepEqual(extracted, {
    angle: 0.75,
    power: 0.85,
    spinX: 0.1,
    spinY: -0.2,
    cueBallPos: { x: 250, y: 250 },
  });

  // Missing expected_seq must throw for mutating actions
  assert.throws(() =>
    buildRefereeActionPayload('bot_step', { matchId: 'match-123' }),
  );
  assert.throws(() =>
    buildRefereeActionPayload('concede', { matchId: 'match-123' }),
  );
});

test('parseRankedRefereeResponse normalizes seq, server_verified, bot_next, and deadlines', () => {
  const res = parseRankedRefereeResponse({
    ok: true,
    match: {
      match_id: 'm-1',
      seq: 9,
      status: 'active',
      current_turn: 'B',
      server_verified: true,
      rules: {
        variant: '8ball',
        phase: 'open',
        currentTurn: 'B',
        playerGroup: { A: null, B: null },
        ballInHand: false,
        foulOnLastShot: false,
        foulReason: '',
        winner: null,
        winReason: '',
        shotNumber: 3,
        turnDeadlineAt: 1700000030000,
        lastPocketedIds: [2],
        isBreakShot: false,
        nineBallTarget: 1,
        tableFormat: '1v1',
        teamNames: { A: 'Player A', B: 'Bot' },
      },
      balls: [{ id: 0, x: 250, y: 250, vx: 0, vy: 0, spinX: 0, spinY: 0, pocketed: false }],
    },
    bot_next: true,
    server_now: 1700000000000,
    turn_deadline_at: 1700000030000,
  });

  assert.equal(res.ok, true);
  assert.equal(res.matchId, 'm-1');
  assert.equal(res.seq, 9);
  assert.equal(res.status, 'active');
  assert.equal(res.currentTurn, 'B');
  assert.equal(res.serverVerified, true);
  assert.equal(res.botNext, true);
  assert.equal(res.turnDeadlineAt, 1700000030000);
  assert.equal(res.serverNow, 1700000000000);
  assert.equal(res.balls?.length, 1);
});

test('sequence conflicts, transient errors, and RP settlement gate are classified accurately', () => {
  assert.equal(isSequenceConflictCode('SEQUENCE_CONFLICT', 'Expected seq 5'), true);
  assert.equal(isTransientRefereeError('SEQUENCE_CONFLICT', 'Expected seq 5'), false);
  assert.equal(isTransientRefereeError('', 'TypeError: Failed to fetch'), true);

  assert.equal(
    canSettleRankedMatchRp({ gameMode: 'online_ranked', status: 'completed', serverVerified: true }),
    true,
  );
  assert.equal(
    canSettleRankedMatchRp({ gameMode: 'online_ranked', status: 'completed', serverVerified: false }),
    false,
  );
  assert.equal(
    canSettleRankedMatchRp({ gameMode: 'quick_match', status: 'completed', serverVerified: true }),
    false,
  );

  assert.ok(
    formatRankedRefereeErrorMessage('NOT_YOUR_TURN', '', 'en').includes('not your turn'),
  );
  assert.ok(
    formatRankedRefereeErrorMessage('SEQUENCE_CONFLICT', '', 'id').includes('ranked-referee'),
  );

  // Snake_case shot payload extraction + TIMEOUT/ABORT transient handling
  const snakeExtracted = extractShotInputFromRefereeAction({
    shot: {
      angle: 1.25,
      power: 0.62,
      spin_x: -0.15,
      spin_y: 0.2,
      cue_ball_pos: { x: 240, y: 260 },
    },
  });
  assert.deepEqual(snakeExtracted, {
    angle: 1.25,
    power: 0.62,
    spinX: -0.15,
    spinY: 0.2,
    cueBallPos: { x: 240, y: 260 },
  });

  assert.equal(isTransientRefereeError('TIMEOUT', 'Request timed out'), true);
  assert.equal(isTransientRefereeError('ABORT', 'The operation was aborted'), true);
  assert.ok(formatRankedRefereeErrorMessage('TIMEOUT', '', 'en').toLowerCase().includes('timed out'));
  assert.ok(formatRankedRefereeErrorMessage('TIMEOUT', '', 'id').toLowerCase().includes('tepat waktu'));
});

