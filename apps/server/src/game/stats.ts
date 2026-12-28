import { roundMoney, type GameState, type GameStats } from '@monopoly/shared';

export const ensureGameStats = (state: GameState): GameStats => {
  if (!state.boardState.stats) {
    state.boardState.stats = {
      rentEarnedByPlayer: {},
      jailCountByPlayer: {},
      tileRentEarned: {},
    };
  }
  return state.boardState.stats;
};

export const recordRentEarned = (
  state: GameState,
  ownerId: string,
  tileIndex: number | undefined,
  amount: number,
): void => {
  if (amount <= 0) return;
  const stats = ensureGameStats(state);
  const owner = state.players[ownerId];
  const existing = stats.rentEarnedByPlayer[ownerId];
  stats.rentEarnedByPlayer[ownerId] = {
    name: owner?.name ?? existing?.name ?? ownerId,
    color: owner?.color ?? existing?.color ?? 'grey',
    amount: roundMoney((existing?.amount ?? 0) + amount),
  };
  if (typeof tileIndex === 'number' && Number.isInteger(tileIndex) && tileIndex >= 0 && tileIndex < 40) {
    stats.tileRentEarned[tileIndex] = roundMoney((stats.tileRentEarned[tileIndex] ?? 0) + amount);
  }
};

export const recordJailVisit = (
  state: GameState,
  playerId: string,
): void => {
  const stats = ensureGameStats(state);
  const player = state.players[playerId];
  const existing = stats.jailCountByPlayer[playerId];
  stats.jailCountByPlayer[playerId] = {
    name: player?.name ?? existing?.name ?? playerId,
    color: player?.color ?? existing?.color ?? 'grey',
    count: (existing?.count ?? 0) + 1,
  };
};
