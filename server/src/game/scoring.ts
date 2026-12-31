import {
  MAX_SPEED_BONUS,
  MAX_STREAK_BONUS,
  STAGE_BASE_POINTS,
  STREAK_BONUS_STEP,
} from '@thai-song-race/shared';

export interface ScoreInput {
  stageIndex: number;
  reactionMs: number;
  maxReactionMs: number;
  priorStreak: number;
}

export interface ScoreBreakdown {
  total: number;
  basePoints: number;
  speedBonus: number;
  streakBonus: number;
}

export function getStageBasePoints(stageIndex: number): number {
  if (stageIndex < STAGE_BASE_POINTS.length) {
    return STAGE_BASE_POINTS[Math.max(0, stageIndex)];
  }
  return Math.max(100, 150 - (stageIndex - STAGE_BASE_POINTS.length + 1) * 25);
}

export function computeGuessScore(input: ScoreInput): ScoreBreakdown {
  const basePoints = getStageBasePoints(input.stageIndex);
  const clampedMax = Math.max(1000, input.maxReactionMs);
  const clampedReaction = Math.max(0, Math.min(clampedMax, input.reactionMs));
  const speedRatio = 1 - clampedReaction / clampedMax;
  const speedBonus = Math.round(MAX_SPEED_BONUS * Math.max(0, Math.min(1, speedRatio)));
  const streakBonus = Math.min(MAX_STREAK_BONUS, Math.max(0, input.priorStreak) * STREAK_BONUS_STEP);

  return {
    total: basePoints + speedBonus + streakBonus,
    basePoints,
    speedBonus,
    streakBonus,
  };
}
