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
}

/**
 * Calibrated match coin payouts designed for the 5,000–500,000 Shop economy.
 * Keeps progression rewarding across Practice, Quick Match, Private Room & Ranked
 * without altering existing player wallets.
 */
export function computeCalibratedMatchCoins({
  won,
  entryFee,
  shots,
  gameMode,
  isBotOpponent = false,
}: CalibratedCoinRewardInput): number {
  const cleanEntry = Math.max(0, Math.floor(entryFee || 0));
  const skillBonus = Math.min(180, Math.max(0, Math.floor(shots || 0)) * 12);

  if (cleanEntry > 0) {
    return won ? cleanEntry * 2 : 0;
  }

  if (gameMode === 'online_ranked') {
    if (won) {
      return (isBotOpponent ? 750 : 1200) + skillBonus;
    }
    return isBotOpponent ? 180 : 300;
  }

  if (gameMode === 'quick_match') {
    return won ? (isBotOpponent ? 550 : 850) + Math.round(skillBonus * 0.6) : 140;
  }

  if (gameMode === 'private_room') {
    return won ? 650 : 150;
  }

  // Practice / vs AI
  return won ? 450 + Math.round(skillBonus * 0.5) : 120;
}

export function computeMatchRewards(
  won: boolean,
  entryFee: number,
  shots: number,
  gameMode: CalibratedCoinRewardInput['gameMode'] = 'practice',
  isBotOpponent: boolean = false,
): { coinsEarned: number; xpEarned: number } {
  const coinsEarned = computeCalibratedMatchCoins({
    won,
    entryFee,
    shots,
    gameMode,
    isBotOpponent,
  });
  if (won) {
    const skillXpBonus = Math.min(75, shots * 5);
    return {
      coinsEarned,
      xpEarned: 80 + skillXpBonus,
    };
  }
  return {
    coinsEarned,
    xpEarned: 30 + Math.min(30, shots * 3),
  };
}

