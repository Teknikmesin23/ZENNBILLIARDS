import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveMatchOutcomeByIdentity,
  resolveViewerPlacementById,
  stripVictoryToneForLoser,
} from './matchResult';

test('1v1 PvP: winner and loser receive distinct outcomes from the same winnerId', () => {
  const sharedMatch = {
    winnerId: 'user-a-uuid',
    playerAId: 'user-a-uuid',
    playerBId: 'user-b-uuid',
    requireVerifiedWinnerId: true,
  };

  const viewForA = resolveMatchOutcomeByIdentity({
    ...sharedMatch,
    currentUserId: 'user-a-uuid',
  });
  assert.equal(viewForA.status, 'win');
  assert.equal(viewForA.verified, true);
  assert.equal(viewForA.winningTeam, 'A');
  assert.equal(viewForA.viewerTeam, 'A');

  const viewForB = resolveMatchOutcomeByIdentity({
    ...sharedMatch,
    currentUserId: 'user-b-uuid',
  });
  assert.equal(viewForB.status, 'lose');
  assert.equal(viewForB.verified, true);
  assert.equal(viewForB.winningTeam, 'A');
  assert.equal(viewForB.viewerTeam, 'B');
});

test('1v1 PvP when Player B wins: Player B wins and Player A loses regardless of local turn', () => {
  const sharedMatch = {
    winnerId: 'user-b-uuid',
    winningTeam: 'A' as const, // Stale/conflicting local value must NOT override winnerId
    playerAId: 'user-a-uuid',
    playerBId: 'user-b-uuid',
    requireVerifiedWinnerId: true,
  };

  const viewForA = resolveMatchOutcomeByIdentity({
    ...sharedMatch,
    currentUserId: 'user-a-uuid',
  });
  assert.equal(viewForA.status, 'lose');
  assert.equal(viewForA.winningTeam, 'B');

  const viewForB = resolveMatchOutcomeByIdentity({
    ...sharedMatch,
    currentUserId: 'user-b-uuid',
  });
  assert.equal(viewForB.status, 'win');
  assert.equal(viewForB.winningTeam, 'B');
});

test('Pending verification when winnerId is missing in online PvP', () => {
  const res = resolveMatchOutcomeByIdentity({
    currentUserId: 'user-b-uuid',
    winnerId: '',
    winningTeam: 'B',
    playerAId: 'user-a-uuid',
    playerBId: 'user-b-uuid',
    requireVerifiedWinnerId: true,
  });

  assert.equal(res.status, 'pending');
  assert.equal(res.verified, false);
  assert.equal(res.winningTeam, null);
  assert.equal(res.viewerTeam, 'B');
});

test('Pending verification when winnerId does not belong to any match participant', () => {
  const res = resolveMatchOutcomeByIdentity({
    currentUserId: 'user-a-uuid',
    winnerId: 'foreign-user-uuid',
    playerAId: 'user-a-uuid',
    playerBId: 'user-b-uuid',
    requireVerifiedWinnerId: true,
  });

  assert.equal(res.status, 'pending');
  assert.equal(res.verified, false);
  assert.equal(res.winningTeam, null);
});

test('2v2 PvP: teammates share win/lose based on winning team IDs', () => {
  const match2v2 = {
    winnerId: 'b2-uuid',
    playerAId: 'a1-uuid',
    playerA2Id: 'a2-uuid',
    playerBId: 'b1-uuid',
    playerB2Id: 'b2-uuid',
    requireVerifiedWinnerId: true,
  };

  assert.equal(
    resolveMatchOutcomeByIdentity({ ...match2v2, currentUserId: 'a1-uuid' }).status,
    'lose',
  );
  assert.equal(
    resolveMatchOutcomeByIdentity({ ...match2v2, currentUserId: 'a2-uuid' }).status,
    'lose',
  );
  assert.equal(
    resolveMatchOutcomeByIdentity({ ...match2v2, currentUserId: 'b1-uuid' }).status,
    'win',
  );
  assert.equal(
    resolveMatchOutcomeByIdentity({ ...match2v2, currentUserId: 'b2-uuid' }).status,
    'win',
  );
});

test('vs Bot match resolves win for human and lose when bot wins', () => {
  const playerWin = resolveMatchOutcomeByIdentity({
    currentUserId: 'human-uuid',
    winnerId: 'human-uuid',
    playerAId: 'human-uuid',
    playerBId: 'bot_calibrated_1',
    requireVerifiedWinnerId: true,
  });
  assert.equal(playerWin.status, 'win');
  assert.equal(playerWin.winningTeam, 'A');
  assert.equal(playerWin.viewerTeam, 'A');

  const botWin = resolveMatchOutcomeByIdentity({
    currentUserId: 'human-uuid',
    winnerId: 'bot_calibrated_1',
    playerAId: 'human-uuid',
    playerBId: 'bot_calibrated_1',
    requireVerifiedWinnerId: true,
  });
  assert.equal(botWin.status, 'lose');
  assert.equal(botWin.winningTeam, 'B');
  assert.equal(botWin.viewerTeam, 'A');
});

test('Local pass-and-play resolves to local_pass without single-viewer bias', () => {
  const localRes = resolveMatchOutcomeByIdentity({
    currentUserId: 'human-uuid',
    winningTeam: 'B',
    playerAId: 'human-uuid',
    playerBId: 'practice_p2',
    isLocalPassPlay: true,
  });
  assert.equal(localRes.status, 'local_pass');
  assert.equal(localRes.verified, true);
  assert.equal(localRes.winningTeam, 'B');
  assert.equal(localRes.viewerTeam, null);
});

test('resolveViewerPlacementById overrides stale serialized slot with actual user ID match', () => {
  const placement = resolveViewerPlacementById({
    currentUserId: 'b2-uuid',
    playerAId: 'a1-uuid',
    playerA2Id: 'a2-uuid',
    playerBId: 'b1-uuid',
    playerB2Id: 'b2-uuid',
    fallbackSlot: 'A',
    fallbackSeat: 0,
  });
  assert.deepEqual(placement, { slot: 'B', seatIndex: 3, matchedByUserId: true });
});

test('stripVictoryToneForLoser removes celebratory victory words for losers', () => {
  assert.equal(stripVictoryToneForLoser('Legal 8 ball pocket! Victory!'), 'Legal 8 ball pocket');
  assert.equal(
    stripVictoryToneForLoser('9 Ball pocketed on a legal break! Victory!'),
    '9 Ball pocketed on a legal break',
  );
  assert.equal(stripVictoryToneForLoser('Opponent conceded the match.'), 'Opponent conceded the match.');
});

test('Winner and loser see opposite verified outcomes even when winReason mentions winner glory', () => {
  const winnerView = resolveMatchOutcomeByIdentity({
    currentUserId: 'player-b-id',
    winnerId: 'player-b-id',
    playerAId: 'player-a-id',
    playerBId: 'player-b-id',
    requireVerifiedWinnerId: true,
  });
  const loserView = resolveMatchOutcomeByIdentity({
    currentUserId: 'player-a-id',
    winnerId: 'player-b-id',
    playerAId: 'player-a-id',
    playerBId: 'player-b-id',
    requireVerifiedWinnerId: true,
  });
  assert.equal(winnerView.status, 'win');
  assert.equal(loserView.status, 'lose');
  assert.equal(winnerView.winningTeam, 'B');
  assert.equal(loserView.winningTeam, 'B');
});

