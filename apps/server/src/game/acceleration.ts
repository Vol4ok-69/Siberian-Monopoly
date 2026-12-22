import {
  ACCELERATION_TIERS,
  getAccelerationTier,
  roundMoney,
  type AccelerationNotification,
  type AccelerationTierConfig,
  type GameState,
} from '@monopoly/shared';
import { sendToLog } from './text';

export const getCurrentAcceleration = (state: GameState, nowMs?: number): AccelerationTierConfig => {
  if (typeof nowMs === 'number' && typeof state.boardState.gameStartTime === 'number') {
    return getAccelerationTier(Math.max(0, nowMs - state.boardState.gameStartTime));
  }
  const tierIdx = state.boardState.accelerationTier ?? 0;
  return ACCELERATION_TIERS[Math.min(ACCELERATION_TIERS.length - 1, Math.max(0, tierIdx))];
};

export const updateAccelerationTier = (
  state: GameState,
  nowMs = Date.now(),
): { changed: boolean; tier: AccelerationTierConfig } => {
  if (typeof state.boardState.gameStartTime !== 'number') {
    return { changed: false, tier: ACCELERATION_TIERS[0] };
  }
  const elapsedMs = Math.max(0, nowMs - state.boardState.gameStartTime);
  const next = getAccelerationTier(elapsedMs);
  const prevTier = state.boardState.accelerationTier ?? 0;
  if (next.tier !== prevTier) {
    state.boardState.accelerationTier = next.tier;
    state.boardState.currentRentTax = next.rentTax;
    sendToLog(
      state,
      `Ускорение партии (ступень ${next.tier}): налог на аренду ${Math.round(next.rentTax * 100)}%, проход «Старта» $${next.passStart}, точный «Старт» $${next.exactStart}.`,
    );
    return { changed: true, tier: next };
  }
  return { changed: false, tier: next };
};

export const checkAccelerationWarning = (
  state: GameState,
  nowMs: number,
  warnedTiers: Set<number>,
): AccelerationNotification | null => {
  if (typeof state.boardState.gameStartTime !== 'number') return null;
  const elapsedMs = Math.max(0, nowMs - state.boardState.gameStartTime);
  const current = getAccelerationTier(elapsedMs);
  const nextCfg = ACCELERATION_TIERS[current.tier + 1];
  if (!nextCfg || warnedTiers.has(nextCfg.tier)) return null;

  const msUntilNext = nextCfg.minMinutes * 60_000 - elapsedMs;
  if (msUntilNext > 0 && msUntilNext <= 60_000) {
    warnedTiers.add(nextCfg.tier);
    return {
      nextTier: nextCfg.tier,
      secondsUntilChange: Math.ceil(msUntilNext / 1000),
      nextPassStart: nextCfg.passStart,
      nextExactStart: nextCfg.exactStart,
      nextRentTax: nextCfg.rentTax,
    };
  }
  return null;
};

export const applyStartBonus = (state: GameState, playerId: string, exact: boolean): number => {
  const player = state.players[playerId];
  if (!player) return 0;
  const cfg = getCurrentAcceleration(state);
  const bonus = exact ? cfg.exactStart : cfg.passStart;
  if (bonus > 0) {
    player.accountBalance = roundMoney(player.accountBalance + bonus);
  }
  return bonus;
};
