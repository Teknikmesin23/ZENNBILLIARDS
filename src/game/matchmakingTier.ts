import { areRanksMatchmakingCompatible, getBotConfigForRank, getRankFromPoints } from './rank.ts';
import type { OnlineParticipantMeta } from './types.ts';

export interface RankedWindowCheck {
  sameTier: boolean;
  adjacentTierAllowed: boolean;
  compatible: boolean;
  searchRadiusLabel: string;
}

/**
 * Evaluates whether two Ranked players may be matched based on current wait duration.
 * Initial 6s matches strict same tier, then widens cleanly to +-1 adjacent tier.
 */
export function evaluateRankedMatchWindow(
  selfRankPoints: number,
  candidateRankPoints: number,
  waitSeconds: number,
): RankedWindowCheck {
  const selfTier = getRankFromPoints(selfRankPoints).tier;
  const candidateTier = getRankFromPoints(candidateRankPoints).tier;
  const sameTier = selfTier === candidateTier;
  const adjacentTierAllowed = waitSeconds >= 6;
  const compatible = sameTier || (adjacentTierAllowed && areRanksMatchmakingCompatible(selfRankPoints, candidateRankPoints, waitSeconds));

  return {
    sameTier,
    adjacentTierAllowed,
    compatible,
    searchRadiusLabel: adjacentTierAllowed ? '±1 Tier' : selfTier,
  };
}

export function buildCalibratedRankedBotParticipant(selfRankPoints: number): OnlineParticipantMeta {
  const bot = getBotConfigForRank(selfRankPoints);
  return {
    uid: bot.uid,
    username: bot.username,
    avatar: bot.avatar,
    frame: bot.frame,
    level: bot.level,
    rating: bot.rating,
    rankPoints: bot.rankPoints,
    equippedCue: bot.equippedCue,
    equippedTable: bot.equippedTable,
    equippedEffect: bot.equippedEffect,
    connected: true,
    isBot: true,
    aiDifficulty: bot.aiDifficulty,
  };
}
