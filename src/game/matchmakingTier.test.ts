import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCalibratedRankedBotParticipant,
  evaluateRankedMatchWindow,
} from './matchmakingTier.ts';

test('Ranked matchmaking prioritizes exact same tier before wait threshold and opens ±1 tier afterward', () => {
  // Silver I (50 RP) vs Gold I (350 RP)
  const strictWindow = evaluateRankedMatchWindow(50, 350, 2);
  assert.equal(strictWindow.sameTier, false);
  assert.equal(strictWindow.adjacentTierAllowed, false);
  assert.equal(strictWindow.compatible, false);

  const widenedWindow = evaluateRankedMatchWindow(50, 350, 7);
  assert.equal(widenedWindow.sameTier, false);
  assert.equal(widenedWindow.adjacentTierAllowed, true);
  assert.equal(widenedWindow.compatible, true);

  // Silver I (50 RP) vs Diamond I (2000 RP) stays incompatible even after wait
  const farTier = evaluateRankedMatchWindow(50, 2000, 12);
  assert.equal(farTier.compatible, false);
});

test('Calibrated Ranked Bot explicitly marks isBot true and mirrors tier range', () => {
  const silverBot = buildCalibratedRankedBotParticipant(40);
  assert.equal(silverBot.isBot, true);
  assert.equal(silverBot.aiDifficulty, 'club');
  assert.match(silverBot.username, /Silver/i);

  const masterBot = buildCalibratedRankedBotParticipant(3400);
  assert.equal(masterBot.isBot, true);
  assert.equal(masterBot.aiDifficulty, 'pro');
  assert.match(masterBot.username, /Master/i);
});
