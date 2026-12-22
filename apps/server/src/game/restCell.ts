import {
  tileState,
  REST_TILE_INDEX,
  CASINO_STAKE,
  CASINO_PAYOUTS,
  PORTAL_MIN_POOL,
  PORTAL_MAX_POOL,
  calculatePortalCost,
  calculateUrgentBuyoutPayout,
  getEligibleBuyoutTiles,
  roundMoney,
  type GameState,
  type RestActionPayload,
} from '@monopoly/shared';
import { sendToLog } from './text';
import { checkBalance, nextTurn } from './turn';
import { resolveTile } from './tiles';

export interface RestActionResult {
  success: boolean;
  error?: string;
  action?: RestActionPayload['action'];
  payout?: number;
  die?: number;
  won?: boolean;
  portalPool?: number[];
  cost?: number;
  targetTileIndex?: number;
}

const generateRandomPortalPool = (poolSize: number): number[] => {
  const candidates: number[] = [];
  for (let i = 0; i < 40; i += 1) {
    if (i !== REST_TILE_INDEX) candidates.push(i);
  }
  for (let i = candidates.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }
  return candidates.slice(0, poolSize).sort((a, b) => a - b);
};

export const resolveRestAction = (
  state: GameState,
  playerId: string,
  payload: RestActionPayload,
  options?: { mockDie?: number; mockPool?: number[] },
): RestActionResult => {
  if (!state.boardState.gameStarted || state.boardState.winner) {
    return { success: false, error: 'Игра не запущена' };
  }
  if (!state.turnInfo.pendingRestAction) {
    return { success: false, error: 'Действие на клетке «Отдых» не ожидается' };
  }
  if (state.boardState.currentPlayer.id !== playerId) {
    return { success: false, error: 'Сейчас не ваш ход' };
  }
  const player = state.players[playerId];
  if (!player || player.currentTile !== REST_TILE_INDEX) {
    return { success: false, error: 'Игрок не находится на клетке «Отдых»' };
  }

  // Once portalPool is generated, only portal_select is allowed.
  if (state.turnInfo.portalPool && payload.action !== 'portal_select') {
    return { success: false, error: 'Пул портала уже сформирован, выберите целевую клетку' };
  }

  switch (payload.action) {
    case 'kubyshka': {
      const payout = roundMoney(state.boardState.restFund);
      player.accountBalance = roundMoney(player.accountBalance + payout);
      state.boardState.restFund = 0;
      state.turnInfo.pendingRestAction = false;
      sendToLog(state, `${player.name} забрал Кубышку: +$${payout}.`);
      nextTurn(state);
      return { success: true, action: 'kubyshka', payout };
    }

    case 'casino': {
      const { chosenNumbers } = payload;
      if (
        !Array.isArray(chosenNumbers)
        || chosenNumbers.length < 1
        || chosenNumbers.length > 3
        || chosenNumbers.some((n) => !Number.isInteger(n) || n < 1 || n > 6)
        || new Set(chosenNumbers).size !== chosenNumbers.length
      ) {
        return { success: false, error: 'Выберите от 1 до 3 уникальных чисел от 1 до 6' };
      }
      if (player.accountBalance < CASINO_STAKE) {
        return { success: false, error: 'Недостаточно средств для игры в Казино ($100)' };
      }

      player.accountBalance = roundMoney(player.accountBalance - CASINO_STAKE);
      const die = options?.mockDie ?? (Math.floor(Math.random() * 6) + 1);
      const won = chosenNumbers.includes(die as 1 | 2 | 3 | 4 | 5 | 6);

      let payout = 0;
      if (won) {
        payout = CASINO_PAYOUTS[chosenNumbers.length as 1 | 2 | 3];
        player.accountBalance = roundMoney(player.accountBalance + payout);
        sendToLog(
          state,
          `${player.name} выиграл в Казино! Выпало ${die} (ставка на [${chosenNumbers.join(', ')}]). Выигрыш $${payout}.`,
        );
      } else {
        state.boardState.restFund = roundMoney(state.boardState.restFund + CASINO_STAKE);
        sendToLog(
          state,
          `${player.name} проиграл в Казино! Выпало ${die} (ставка на [${chosenNumbers.join(', ')}]). $${CASINO_STAKE} ушло в Кубышку.`,
        );
      }

      state.turnInfo.pendingRestAction = false;
      checkBalance(state);
      nextTurn(state);
      return { success: true, action: 'casino', die, won, payout };
    }

    case 'portal_generate': {
      const { poolSize } = payload;
      if (!Number.isInteger(poolSize) || poolSize < PORTAL_MIN_POOL || poolSize > PORTAL_MAX_POOL) {
        return { success: false, error: 'Размер пула Портала должен быть от 3 до 10' };
      }
      const cost = calculatePortalCost(poolSize);
      if (player.accountBalance < cost) {
        return { success: false, error: `Недостаточно средств для Портала ($${cost})` };
      }

      if (cost > 0) {
        player.accountBalance = roundMoney(player.accountBalance - cost);
      }
      const pool = options?.mockPool
        ? options.mockPool.filter((idx) => idx !== REST_TILE_INDEX).slice(0, poolSize).sort((a, b) => a - b)
        : generateRandomPortalPool(poolSize);

      state.turnInfo.portalPool = pool;
      sendToLog(
        state,
        `${player.name} открыл Портал (${poolSize} клеток${cost > 0 ? `, стоимость $${cost}` : ', бесплатно'}).`,
      );
      return { success: true, action: 'portal_generate', portalPool: pool, cost };
    }

    case 'portal_select': {
      const { portalPool } = state.turnInfo;
      if (!Array.isArray(portalPool) || portalPool.length === 0) {
        return { success: false, error: 'Пул Портала ещё не сформирован' };
      }
      const { targetTileIndex } = payload;
      if (
        !Number.isInteger(targetTileIndex)
        || targetTileIndex === REST_TILE_INDEX
        || !portalPool.includes(targetTileIndex)
      ) {
        return { success: false, error: 'Выбранная клетка отсутствует в пуле Портала' };
      }

      state.turnInfo.pendingRestAction = false;
      delete state.turnInfo.portalPool;
      player.currentTile = targetTileIndex;
      const currentDiceSum = (state.boardState.diceValue.dice1 ?? 0) + (state.boardState.diceValue.dice2 ?? 0);
      sendToLog(
        state,
        `${player.name} переместился через Портал на клетку ${tileState[targetTileIndex]?.streetName ?? targetTileIndex}.`,
      );
      resolveTile(state, playerId, currentDiceSum);
      return { success: true, action: 'portal_select', targetTileIndex };
    }

    case 'buyout': {
      const { tileIndex } = payload;
      const eligible = getEligibleBuyoutTiles(state, playerId);
      if (!eligible.includes(tileIndex)) {
        return { success: false, error: 'Выбранная компания недоступна для Срочного выкупа' };
      }
      const tile = tileState[tileIndex];
      const owned = state.boardState.ownedProps[tileIndex];
      if (!tile || !owned) {
        return { success: false, error: 'Компания не найдена' };
      }
      const payout = calculateUrgentBuyoutPayout(tile.price ?? 0, Boolean(owned.mortgaged));
      delete state.boardState.ownedProps[tileIndex];
      if (state.boardState.openMarket[tileIndex]) {
        delete state.boardState.openMarket[tileIndex];
      }
      player.accountBalance = roundMoney(player.accountBalance + payout);
      state.turnInfo.pendingRestAction = false;
      sendToLog(state, `${player.name} продал ${tile.streetName} банку по Срочному выкупу за $${payout}.`);
      nextTurn(state);
      return { success: true, action: 'buyout', payout };
    }

    default:
      return { success: false, error: 'Неизвестное действие на клетке «Отдых»' };
  }
};

export const resolveRestTimeout = (state: GameState, playerId: string): RestActionResult => {
  if (state.turnInfo.portalPool && state.turnInfo.portalPool.length > 0) {
    return resolveRestAction(state, playerId, {
      action: 'portal_select',
      targetTileIndex: state.turnInfo.portalPool[0],
    });
  }
  return resolveRestAction(state, playerId, { action: 'kubyshka' });
};
