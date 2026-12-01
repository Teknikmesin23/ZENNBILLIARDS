import { getRankFromPoints } from './rank.ts';
import type { MatchFormat, RankTier } from './types.ts';

export function calculateEloDelta(
  playerRating: number,
  opponentRating: number,
  won: boolean,
  kFactor: number = 32,
): number {
  const expected = 1 / (1 + Math.pow(10, (opponentRating - playerRating) / 400));
  const actual = won ? 1 : 0;
  return Math.round(kFactor * (actual - expected));
}

export function xpRequiredForLevel(level: number): number {
  return 100 + (level - 1) * 75;
}

export function applyXpProgress(
  currentLevel: number,
  currentXp: number,
  earnedXp: number,
): { level: number; xp: number } {
  let level = currentLevel;
  let xp = currentXp + earnedXp;
  while (xp >= xpRequiredForLevel(level) && level < 500) {
    xp -= xpRequiredForLevel(level);
    level += 1;
  }
  return { level, xp };
}

export interface CalibratedCoinRewardInput {
  won: boolean;
  entryFee: number;
  shots: number;
  gameMode: 'practice' | 'quick_match' | 'private_room' | 'online_ranked';
  isBotOpponent?: boolean;
  rankPoints?: number;
  matchFormat?: MatchFormat;
  aborted?: boolean;
}

export interface CalibratedMatchBreakdown {
  baseCoinsEarned: number;
  betPotWon: number;
  totalCoinsEarned: number;
  xpEarned: number;
}

const RANKED_TIER_COIN_BONUS: Record<RankTier, number> = {
  Silver: 0,
  Gold: 150,
  Platinum: 300,
  Diamond: 500,
  Master: 750,
  Grandmaster: 1000,
};

/**
 * Calibrated match coin breakdown separating base match activity reward
 * from escrowed stake pot winnings:
 * - Aborted / 0-shot matches: 0 base coins
 * - Normal completed matches (Practice, Quick Match, Friend Match): 200–1,000 coins
 * - Ranked completed matches: 1,000–2,900+ coins scaled by tier & shots
 * - Escrowed Bet Pot: 2x stake (1v1) or 4x stake (2v2) on victory, strictly additive
 */
export function computeCalibratedMatchBreakdown({
  won,
  entryFee,
  shots,
  gameMode,
  isBotOpponent = false,
  rankPoints = 0,
  matchFormat = '1v1',
  aborted = false,
}: CalibratedCoinRewardInput): CalibratedMatchBreakdown {
  const cleanEntry = Math.max(0, Math.floor(entryFee || 0));
  const safeShots = Math.max(0, Math.floor(shots || 0));
  const potMultiplier = matchFormat === '2v2' ? 4 : 2;
  const betPotWon = won && cleanEntry > 0 && !aborted ? cleanEntry * potMultiplier : 0;

  if (aborted || safeShots <= 0) {
    return {
      baseCoinsEarned: 0,
      betPotWon: 0,
      totalCoinsEarned: 0,
      xpEarned: 0,
    };
  }

  let baseCoinsEarned = 0;

  if (gameMode === 'online_ranked') {
    const tier = getRankFromPoints(Math.max(0, Math.floor(rankPoints || 0))).tier;
    const tierBonus = RANKED_TIER_COIN_BONUS[tier] ?? 0;
    if (won) {
      const shotBonus = Math.min(300, safeShots * 20);
      baseCoinsEarned = (isBotOpponent ? 1400 : 1600) + tierBonus + shotBonus;
    } else {
      const shotBonus = Math.min(200, safeShots * 10);
      baseCoinsEarned = 1000 + Math.round(tierBonus * 0.4) + shotBonus;
    }
  } else if (gameMode === 'private_room') {
    if (won) {
      baseCoinsEarned = 800 + Math.min(200, safeShots * 15);
    } else {
      baseCoinsEarned = 250 + Math.min(150, safeShots * 10);
    }
  } else if (gameMode === 'quick_match') {
    if (won) {
      baseCoinsEarned = (isBotOpponent ? 650 : 800) + Math.min(200, safeShots * 15);
    } else {
      baseCoinsEarned = 220 + Math.min(130, safeShots * 10);
    }
  } else {
    // Practice / vs AI
    if (won) {
      baseCoinsEarned = 550 + Math.min(200, safeShots * 15);
    } else {
      baseCoinsEarned = 200 + Math.min(100, safeShots * 8);
    }
  }

  const xpEarned = won
    ? 80 + Math.min(75, safeShots * 5)
    : 30 + Math.min(30, safeShots * 3);

  return {
    baseCoinsEarned,
    betPotWon,
    totalCoinsEarned: baseCoinsEarned + betPotWon,
    xpEarned,
  };
}

export function computeCalibratedMatchCoins(input: CalibratedCoinRewardInput): number {
  return computeCalibratedMatchBreakdown(input).totalCoinsEarned;
}

export function computeMatchRewards(
  won: boolean,
  entryFee: number,
  shots: number,
  gameMode: CalibratedCoinRewardInput['gameMode'] = 'practice',
  isBotOpponent: boolean = false,
  rankPoints: number = 0,
  matchFormat: MatchFormat = '1v1',
  aborted: boolean = false,
): {
  coinsEarned: number;
  baseCoinsEarned: number;
  betPotWon: number;
  xpEarned: number;
} {
  const breakdown = computeCalibratedMatchBreakdown({
    won,
    entryFee,
    shots,
    gameMode,
    isBotOpponent,
    rankPoints,
    matchFormat,
    aborted,
  });
  return {
    coinsEarned: breakdown.totalCoinsEarned,
    baseCoinsEarned: breakdown.baseCoinsEarned,
    betPotWon: breakdown.betPotWon,
    xpEarned: breakdown.xpEarned,
  };
}
