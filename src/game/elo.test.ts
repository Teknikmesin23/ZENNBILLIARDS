import test from 'node:test';
import assert from 'node:assert/strict';
import { computeCalibratedMatchBreakdown, computeMatchRewards } from './elo.ts';

test('normal completed matches grant 200-1000 base coins with winner strictly higher than loser', () => {
  const modes = ['practice', 'quick_match', 'private_room'] as const;
  for (const gameMode of modes) {
    const win = computeCalibratedMatchBreakdown({
      won: true,
      entryFee: 0,
      shots: 8,
      gameMode,
      isBotOpponent: true,
    });
    const loss = computeCalibratedMatchBreakdown({
      won: false,
      entryFee: 0,
      shots: 8,
      gameMode,
      isBotOpponent: true,
    });
    assert.ok(win.baseCoinsEarned >= 200 && win.baseCoinsEarned <= 1000, `${gameMode} win in 200-1000`);
    assert.ok(loss.baseCoinsEarned >= 200 && loss.baseCoinsEarned <= 1000, `${gameMode} loss in 200-1000`);
    assert.ok(win.baseCoinsEarned > loss.baseCoinsEarned, `${gameMode} winner > loser`);
    assert.equal(win.betPotWon, 0);
  }
});

test('ranked completed matches award >= 1000 base coins and scale by tier and shots', () => {
  const silverLoss = computeCalibratedMatchBreakdown({
    won: false,
    entryFee: 0,
    shots: 6,
    gameMode: 'online_ranked',
    rankPoints: 0,
  });
  const silverWin = computeCalibratedMatchBreakdown({
    won: true,
    entryFee: 0,
    shots: 6,
    gameMode: 'online_ranked',
    rankPoints: 0,
  });
  const gmWin = computeCalibratedMatchBreakdown({
    won: true,
    entryFee: 0,
    shots: 12,
    gameMode: 'online_ranked',
    rankPoints: 6200,
  });
  assert.ok(silverLoss.baseCoinsEarned >= 1000);
  assert.ok(silverWin.baseCoinsEarned >= 1600 && silverWin.baseCoinsEarned > silverLoss.baseCoinsEarned);
  assert.ok(gmWin.baseCoinsEarned >= 2600 && gmWin.baseCoinsEarned > silverWin.baseCoinsEarned);
});

test('staked matches keep base match reward separate from 2x/4x bet pot winnings and block 0-shot aborts', () => {
  const stakeWin1v1 = computeMatchRewards(true, 5000, 7, 'private_room', false, 1200, '1v1');
  assert.ok(stakeWin1v1.baseCoinsEarned >= 800 && stakeWin1v1.baseCoinsEarned <= 1000);
  assert.equal(stakeWin1v1.betPotWon, 10000);
  assert.equal(stakeWin1v1.coinsEarned, stakeWin1v1.baseCoinsEarned + 10000);

  const stakeWin2v2 = computeMatchRewards(true, 2500, 6, 'private_room', false, 1200, '2v2');
  assert.equal(stakeWin2v2.betPotWon, 10000);
  assert.equal(stakeWin2v2.coinsEarned, stakeWin2v2.baseCoinsEarned + 10000);

  const aborted = computeMatchRewards(true, 5000, 0, 'private_room', false, 0, '1v1', true);
  assert.equal(aborted.coinsEarned, 0);
  assert.equal(aborted.baseCoinsEarned, 0);
  assert.equal(aborted.betPotWon, 0);
  assert.equal(aborted.xpEarned, 0);
});

test('XP is strictly Ranked-Only (verified online_ranked) and 0 for Quick Match / Practice / Friend Match / unverified', () => {
  for (const mode of ['practice', 'quick_match', 'private_room'] as const) {
    const res = computeCalibratedMatchBreakdown({
      won: true,
      entryFee: 0,
      shots: 10,
      gameMode: mode,
      serverVerified: true,
    });
    assert.equal(res.xpEarned, 0, `${mode} must grant 0 XP`);
  }

  const unverifiedRanked = computeCalibratedMatchBreakdown({
    won: true,
    entryFee: 0,
    shots: 10,
    gameMode: 'online_ranked',
    serverVerified: false,
  });
  assert.equal(unverifiedRanked.xpEarned, 0, 'unverified online_ranked must grant 0 XP');

  const verifiedRanked = computeCalibratedMatchBreakdown({
    won: true,
    entryFee: 0,
    shots: 10,
    gameMode: 'online_ranked',
    serverVerified: true,
  });
  assert.ok(verifiedRanked.xpEarned > 0, 'verified online_ranked grants XP');
});
