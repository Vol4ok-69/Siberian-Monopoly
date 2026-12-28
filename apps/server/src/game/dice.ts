import type { GameState, DiceValue, Die } from '@monopoly/shared';
import { sendToLog } from './text';
import { applyStartBonus } from './acceleration';

// Roll two dice server-side (the only source of truth for a roll).
export const rollDice = (): DiceValue => {
  const rollOne = (): Die => Math.floor(Math.random() * 6) + 1;
  return { dice1: rollOne(), dice2: rollOne() };
};

// Advance a player `steps` tiles forward, granting the pass-GO / exact-GO bonus on wrap.
export const movePlayer = (state: GameState, playerId: string, steps: number): void => {
  const player = state.players[playerId];
  if (!player) return;
  const from = player.currentTile;
  if (from + steps < 40) {
    player.currentTile = from + steps;
  } else {
    player.currentTile = from + steps - 40;
    const isExact = player.currentTile === 0;
    const bonus = applyStartBonus(state, playerId, isExact);
    if (bonus > 0) {
      sendToLog(
        state,
        isExact
          ? `${player.name} остановился точно на клетке «Старт» и получил $${bonus}.`
          : `${player.name} прошёл клетку «Старт» и получил $${bonus}.`,
      );
    }
  }
};
