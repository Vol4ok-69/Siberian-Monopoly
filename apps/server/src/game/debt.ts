import {
  JAIL_TILE_INDEX,
  roundMoney,
  type DebtCreditorType,
  type DebtReason,
  type DebtResolutionInfo,
  type GameState,
  type PendingRentPayment,
} from '@monopoly/shared';
import { sendToLog } from './text';
import { checkWinner, nextTurn } from './turn';
import { resolveTile } from './tiles';
import { addSkipTurnEffect, applyGamedevWipe } from './rareTraits';
import { recordJailVisit, recordRentEarned } from './stats';

export interface CreateDebtInput {
  debtorId: string;
  creditorType: DebtCreditorType;
  creditorId?: string;
  amount: number;
  reason: DebtReason;
  tileIndex?: number;
  resumeNextTurn: boolean;
  afterEffect?: 'restaurant_food_poisoning' | 'gamedev_wipe';
  pendingRentAfterDebt?: PendingRentPayment;
}

export interface DebtActionResult {
  success: boolean;
  error?: string;
  settled?: boolean;
  amount?: number;
  reason?: DebtReason;
}

export const clearPlayerTrades = (state: GameState, playerId: string): void => {
  if (!state.activeTrades) return;
  for (const [id, trade] of Object.entries(state.activeTrades)) {
    if (trade.initiatorId === playerId || trade.targetId === playerId) {
      delete state.activeTrades[id];
    }
  }
};

export const createDebtResolution = (
  state: GameState,
  input: CreateDebtInput,
): DebtResolutionInfo => {
  const amount = roundMoney(Math.max(0, input.amount));
  const info: DebtResolutionInfo = {
    debtorId: input.debtorId,
    creditorType: input.creditorType,
    creditorId: input.creditorType === 'player' ? input.creditorId : undefined,
    amount,
    reason: input.reason,
    tileIndex: input.tileIndex,
    buyoutOffersUsed: 0,
    resumeNextTurn: input.resumeNextTurn,
    afterEffect: input.afterEffect,
    pendingRentAfterDebt: input.pendingRentAfterDebt,
  };
  state.turnInfo.pendingDebtResolution = info;
  if (input.reason === 'loan') {
    state.turnInfo.pendingLoanPayment = true;
  }

  const debtorName = state.players[input.debtorId]?.name ?? input.debtorId;
  let creditorLabel = 'Банк';
  if (input.creditorType === 'restFund') {
    creditorLabel = 'фонд «Отдых»';
  } else if (input.creditorType === 'player' && input.creditorId) {
    creditorLabel = state.players[input.creditorId]?.name ?? input.creditorId;
  }
  sendToLog(
    state,
    `${debtorName} не хватает средств для оплаты $${amount} (${creditorLabel}). Открыто урегулирование долга.`,
  );
  return info;
};

export const clearDebtFlags = (state: GameState, reason?: DebtReason): void => {
  delete state.turnInfo.pendingDebtResolution;
  if (reason === 'loan') {
    state.turnInfo.pendingLoanPayment = false;
  }
  if (reason === 'bookmaker_bet' || reason === 'bookmaker_payout') {
    state.turnInfo.pendingBookmakerBet = false;
    delete state.turnInfo.bookmakerDiceRoll;
    delete state.turnInfo.bookmakerTargetSum;
  }
};

export const settleDebt = (
  state: GameState,
  playerId: string,
  options?: { silentOnInsufficient?: boolean },
): DebtActionResult => {
  const debt = state.turnInfo.pendingDebtResolution;
  if (!debt) {
    return { success: false, error: 'Активный долг отсутствует' };
  }
  if (debt.debtorId !== playerId) {
    return { success: false, error: 'Этот долг принадлежит другому игроку' };
  }
  const debtor = state.players[playerId];
  if (!debtor) {
    return { success: false, error: 'Игрок-должник не найден' };
  }
  if (debtor.accountBalance < debt.amount) {
    if (!options?.silentOnInsufficient) {
      sendToLog(
        state,
        `${debtor.name} всё ещё недостаточно средств для погашения долга ($${debt.amount}).`,
      );
    }
    return {
      success: false,
      error: `Недостаточно средств для погашения долга ($${debt.amount})`,
      amount: debt.amount,
    };
  }

  debtor.accountBalance = roundMoney(debtor.accountBalance - debt.amount);

  if (debt.creditorType === 'player' && debt.creditorId && state.players[debt.creditorId]) {
    const creditor = state.players[debt.creditorId];
    if (debt.reason === 'rent') {
      if (creditor.isJail) {
        state.boardState.restFund = roundMoney(state.boardState.restFund + debt.amount);
        sendToLog(
          state,
          `${debtor.name} погасил долг по аренде $${debt.amount}, но ${creditor.name} в тюрьме (средства переведены в фонд «Отдых»).`,
        );
      } else {
        const taxRate = state.boardState.currentRentTax ?? 0;
        const netPayout = taxRate > 0 ? roundMoney(debt.amount * (1 - taxRate)) : debt.amount;
        creditor.accountBalance = roundMoney(creditor.accountBalance + netPayout);
        recordRentEarned(state, debt.creditorId, debt.tileIndex, netPayout);
        if (taxRate > 0) {
          const burned = roundMoney(debt.amount - netPayout);
          sendToLog(
            state,
            `${debtor.name} погасил долг по аренде $${debt.amount} перед ${creditor.name} (получено $${netPayout}, дефляционный налог $${burned} сгорел).`,
          );
        } else {
          sendToLog(state, `${debtor.name} погасил долг $${debt.amount} перед ${creditor.name}.`);
        }
      }
    } else {
      creditor.accountBalance = roundMoney(creditor.accountBalance + debt.amount);
      sendToLog(state, `${debtor.name} погасил долг $${debt.amount} перед ${creditor.name}.`);
    }
  } else if (debt.creditorType === 'restFund') {
    state.boardState.restFund = roundMoney(state.boardState.restFund + debt.amount);
    sendToLog(state, `${debtor.name} погасил долг $${debt.amount} в фонд «Отдых».`);
  } else {
    // Bank (including scheduled loan payment)
    if (debt.reason === 'loan' && debtor.activeLoan) {
      const loan = debtor.activeLoan;
      loan.remainingBalance = roundMoney(loan.remainingBalance - debt.amount);
      loan.remainingTurns -= 1;
      if (loan.remainingTurns <= 0 || loan.remainingBalance <= 0) {
        debtor.activeLoan = null;
        sendToLog(state, `${debtor.name} погасил задолженность и полностью закрыл кредит ($${debt.amount}).`);
      } else {
        sendToLog(
          state,
          `${debtor.name} внёс просроченный платёж по кредиту $${debt.amount} (остаток: $${loan.remainingBalance}, ходов: ${loan.remainingTurns}).`,
        );
      }
    } else {
      sendToLog(state, `${debtor.name} погасил долг $${debt.amount} перед Банком.`);
    }
  }

  // Handle jail release on 3rd failed roll fine settlement
  const isJailFineRelease = Boolean(debt.reason === 'jail_fine' && debtor.isJail);
  let jailFineDiceSum = 0;
  if (isJailFineRelease) {
    jailFineDiceSum = (state.boardState.diceValue.dice1 ?? 0) + (state.boardState.diceValue.dice2 ?? 0);
    debtor.isJail = false;
    debtor.jailRounds = 0;
    debtor.currentTile = (JAIL_TILE_INDEX + jailFineDiceSum) % 40;
    state.boardState.currentPlayer.hasMoved = true;
    sendToLog(state, `${debtor.name} оплатил тюремный штраф $${debt.amount} и вышел на свободу.`);
  }

  const { resumeNextTurn, reason, amount, afterEffect, pendingRentAfterDebt } = debt;
  clearDebtFlags(state, reason);
  if (afterEffect === 'restaurant_food_poisoning') {
    debtor.isJail = true;
    debtor.jailRounds = 0;
    debtor.currentTile = JAIL_TILE_INDEX;
    recordJailVisit(state, playerId);
    addSkipTurnEffect(state, playerId, 1, 'Пищевое отравление');
  } else if (afterEffect === 'gamedev_wipe') {
    applyGamedevWipe(state, playerId);
  }
  if (pendingRentAfterDebt && !state.boardState.winner) {
    state.turnInfo.pendingRentPayment = pendingRentAfterDebt;
    sendToLog(state, `${state.players[pendingRentAfterDebt.payerId]?.name ?? pendingRentAfterDebt.payerId} теперь должен оплатить аренду $${pendingRentAfterDebt.amount} за ${pendingRentAfterDebt.tileName}.`);
  } else if (isJailFineRelease && !state.boardState.winner) {
    resolveTile(state, playerId, jailFineDiceSum);
  } else if (resumeNextTurn && !state.boardState.winner) {
    nextTurn(state);
  }
  return { success: true, settled: true, amount, reason };
};

export const declareBankruptcy = (
  state: GameState,
  playerId: string,
  options?: { forceByHost?: boolean; skipNextTurn?: boolean },
): DebtActionResult => {
  if (!state.boardState.gameStarted || state.boardState.winner) {
    return { success: false, error: 'Игра не активна' };
  }
  const debtor = state.players[playerId];
  if (!debtor) {
    return { success: false, error: 'Игрок не найден' };
  }

  const debt = state.turnInfo.pendingDebtResolution;
  const isDebtor = Boolean(debt && debt.debtorId === playerId);
  if (!options?.forceByHost) {
    if (debt && !isDebtor) {
      return { success: false, error: 'Сейчас другой игрок урегулирует долг' };
    }
    const isOwnTurn = state.boardState.currentPlayer.id === playerId;
    if (!isDebtor && !isOwnTurn) {
      return { success: false, error: 'Объявить банкротство можно при активном долге или в свой ход' };
    }
  }

  const wasCurrentPlayer = state.boardState.currentPlayer.id === playerId;
  const oldPlayersOrder = [...state.boardState.players];
  const oldIndex = oldPlayersOrder.indexOf(playerId);

  // If the kicked player was the creditor of an active debt, redirect debt to bank.
  if (options?.forceByHost && debt && !isDebtor && debt.creditorId === playerId) {
    debt.creditorType = 'bank';
    debt.creditorId = undefined;
  }

  let clearedOwnerRent = false;
  if (state.turnInfo.pendingRentPayment?.payerId === playerId) {
    delete state.turnInfo.pendingRentPayment;
  } else if (state.turnInfo.pendingRentPayment?.ownerId === playerId) {
    delete state.turnInfo.pendingRentPayment;
    clearedOwnerRent = true;
  }

  // Transfer remaining cash to player creditor (if applicable).
  if (
    isDebtor
    && debt
    && debt.creditorType === 'player'
    && debt.creditorId
    && state.players[debt.creditorId]
    && debtor.accountBalance > 0
  ) {
    const transfer = roundMoney(debtor.accountBalance);
    state.players[debt.creditorId].accountBalance = roundMoney(
      state.players[debt.creditorId].accountBalance + transfer,
    );
    sendToLog(
      state,
      `${debtor.name} объявил банкротство. Остаток $${transfer} передан игроку ${state.players[debt.creditorId].name}.`,
    );
  } else if (!options?.forceByHost) {
    sendToLog(
      state,
      `${debtor.name} объявил банкротство и выбывает из игры!`,
    );
  }

  debtor.accountBalance = 0;
  debtor.activeLoan = null;

  clearPlayerTrades(state, playerId);

  if (isDebtor && debt) {
    clearDebtFlags(state, debt.reason);
  }
  if (wasCurrentPlayer) {
    state.turnInfo.pendingRestAction = false;
    delete state.turnInfo.portalPool;
    state.turnInfo.canBuyProp = false;
    state.turnInfo.pendingBookmakerBet = false;
    delete state.turnInfo.bookmakerDiceRoll;
    delete state.turnInfo.bookmakerTargetSum;
    state.turnInfo.pendingLoanPayment = false;
    delete state.turnInfo.pendingRentPayment;
  }

  // Move player to finishedPlayers and release properties/listings.
  state.boardState.finishedPlayers[playerId] = {
    name: debtor.name,
    color: debtor.color,
  };
  delete state.players[playerId];
  state.boardState.players = oldPlayersOrder.filter((id) => id !== playerId && Boolean(state.players[id]));

  for (let i = 0; i < 40; i += 1) {
    if (state.boardState.ownedProps[i]?.id === playerId) {
      delete state.boardState.ownedProps[i];
    }
    if (state.boardState.openMarket[i]?.seller === playerId) {
      delete state.boardState.openMarket[i];
    }
  }

  checkWinner(state);

  if (!state.boardState.winner && state.boardState.players.length > 0 && !options?.skipNextTurn) {
    if (wasCurrentPlayer) {
      // Point currentPlayer to the slot right before where the bankrupt player stood
      // so `nextTurn` lands cleanly on the player who followed them.
      const remaining = state.boardState.players;
      if (oldIndex > 0) {
        const prevSlot = Math.min(oldIndex - 1, remaining.length - 1);
        state.boardState.currentPlayer.id = remaining[prevSlot];
      } else {
        state.boardState.currentPlayer.id = remaining[remaining.length - 1];
      }
      state.boardState.currentPlayer.hasMoved = false;
      nextTurn(state);
    } else if ((isDebtor && debt?.resumeNextTurn) || (clearedOwnerRent && !state.turnInfo.pendingDebtResolution)) {
      nextTurn(state);
    }
  }

  return { success: true, settled: true };
};
