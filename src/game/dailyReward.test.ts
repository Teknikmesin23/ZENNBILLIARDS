import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDailyStreakCalendar,
  calculateDailyRewardCoins,
  evaluateDailyRewardClaim,
  formatCountdownHms,
  getMakassarDateKey,
  getMakassarYesterdayKey,
  getMsUntilMakassarMidnight,
} from './dailyReward.ts';

test('calculateDailyRewardCoins applies unlimited +1,000/day progression starting from 5,000', () => {
  assert.equal(calculateDailyRewardCoins(1), 5000);
  assert.equal(calculateDailyRewardCoins(2), 6000);
  assert.equal(calculateDailyRewardCoins(7), 11000);
  assert.equal(calculateDailyRewardCoins(30), 34000);
  assert.equal(calculateDailyRewardCoins(31), 35000);
  assert.equal(calculateDailyRewardCoins(100), 104000);
  assert.equal(calculateDailyRewardCoins(365), 369000);
});

test('Asia/Makassar timezone date boundaries reset strictly at Makassar midnight', () => {
  // 2026-12-01 15:59:30Z == 2026-12-01 23:59:30 Asia/Makassar (UTC+8)
  const beforeMidnight = new Date('2026-12-01T15:59:30.000Z');
  assert.equal(getMakassarDateKey(beforeMidnight), '2026-12-01');
  assert.equal(getMakassarYesterdayKey(beforeMidnight), '2026-11-30');
  const msLeft = getMsUntilMakassarMidnight(beforeMidnight);
  assert.ok(msLeft >= 29000 && msLeft <= 31000);
  assert.equal(formatCountdownHms(msLeft), '00:00:30');

  // 31 seconds later: 2026-12-01 16:00:01Z == 2026-12-02 00:00:01 Asia/Makassar
  const afterMidnight = new Date('2026-12-01T16:00:01.000Z');
  assert.equal(getMakassarDateKey(afterMidnight), '2026-12-02');
  assert.equal(getMakassarYesterdayKey(afterMidnight), '2026-12-01');
});

test('evaluateDailyRewardClaim blocks duplicate same-day claims, increments unlimited streaks, and resets after missed day', () => {
  const today = new Date('2026-12-02T03:00:00.000Z'); // 11:00 WITA on 2026-12-02

  // First claim ever
  const first = evaluateDailyRewardClaim('', 0, today);
  assert.equal(first.canClaim, true);
  assert.equal(first.nextStreak, 1);
  assert.equal(first.nextRewardCoins, 5000);
  assert.equal(first.streakReset, false);

  // Claimed yesterday -> Day 31 continues without capping at 7 or 30
  const day31 = evaluateDailyRewardClaim('2026-12-01', 30, today);
  assert.equal(day31.canClaim, true);
  assert.equal(day31.nextStreak, 31);
  assert.equal(day31.nextRewardCoins, 35000);
  assert.equal(day31.streakReset, false);

  // Already claimed today -> blocked
  const already = evaluateDailyRewardClaim('2026-12-02', 31, today);
  assert.equal(already.canClaim, false);
  assert.equal(already.alreadyClaimed, true);
  assert.equal(already.currentStreak, 31);

  // Missed one full Makassar day -> resets back to Day 1 (5,000 coins)
  const missed = evaluateDailyRewardClaim('2026-11-30', 30, today);
  assert.equal(missed.canClaim, true);
  assert.equal(missed.nextStreak, 1);
  assert.equal(missed.nextRewardCoins, 5000);
  assert.equal(missed.streakReset, true);
});

test('buildDailyStreakCalendar slides cleanly past day 30 and 100', () => {
  const evalObj = evaluateDailyRewardClaim('2026-12-01', 99, new Date('2026-12-02T03:00:00.000Z'));
  const cal = buildDailyStreakCalendar(evalObj, 7);
  assert.equal(cal.length, 7);
  const day100 = cal.find((d) => d.day === 100);
  assert.ok(day100);
  assert.equal(day100?.coins, 104000);
  assert.equal(day100?.status, 'available');
});
