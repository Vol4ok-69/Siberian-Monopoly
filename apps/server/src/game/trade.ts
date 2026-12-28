import {
  MAX_TRADE_OFFERS_PER_TURN,
  MAX_DEBT_BUYOUT_OFFERS,
  COUNTER_OFFER_TIMEOUT_SECONDS,
  isPropertyTradable,
  roundMoney,
  type ActiveTrade,
  type CounterTradeOfferPayload,
  type CreateTradeOfferPayload,
  type GameState,
} from '@monopoly/shared';
import { sendToLog } from './text';
import { clearDebtFlags } from './debt';
import { nextTurn } from './turn';

let tradeSeq = 0;
const nextTradeId = (): string => {
  tradeSeq += 1;
  return `trade-${Date.now()}-${tradeSeq}`;
};

export interface TradeActionResult {
  success: boolean;
  error?: string;
  trade?: ActiveTrade;
  tradeId?: string;
  status?: 'accepted' | 'declined' | 'expired';
  initiatorId?: string;
  targetId?: string;
  isDebtBuyout?: boolean;
}

const hasPlayer = (state: GameState, id: string): boolean =>
  typeof id === 'string' && Object.prototype.hasOwnProperty.call(state.players, id);

const validateTradeTerms = (
  state: GameState,
  initiatorId: string,
  targetId: string,
  offeredMoney: number,
  offeredProps: number[],
  requestedMoney: number,
  requestedProps: number[],
  isDebtBuyout: boolean,
): string | null => {
  if (!hasPlayer(state, initiatorId) || !hasPlayer(state, targetId)) {
    return 'Один из участников сделки не найден';
  }
  const initiator = state.players[initiatorId];
  const target = state.players[targetId];
  if (!initiator || !target) return 'Один из участников сделки не найден';

  if (
    typeof offeredMoney !== 'number'
    || typeof requestedMoney !== 'number'
    || !Number.isFinite(offeredMoney)
    || !Number.isFinite(requestedMoney)
    || offeredMoney < 0
    || requestedMoney < 0
  ) {
    return 'Некорректная сумма денег в сделке';
  }
  if (!Array.isArray(offeredProps) || !Array.isArray(requestedProps)) {
    return 'Некорректный список компаний в сделке';
  }
  if (offeredProps.length > 40 || requestedProps.length > 40) {
    return 'Слишком много компаний в сделке';
  }

  const offerCash = roundMoney(offeredMoney);
  const reqCash = roundMoney(requestedMoney);

  if (isDebtBuyout && (reqCash > 0 || requestedProps.length > 0)) {
    return 'В откупе имуществом нельзя запрашивать деньги или компании у кредитора';
  }

  if (offerCash === 0 && offeredProps.length === 0 && reqCash === 0 && requestedProps.length === 0) {
    return 'Сделка не может быть пустой';
  }

  if (new Set(offeredProps).size !== offeredProps.length || new Set(requestedProps).size !== requestedProps.length) {
    return 'Список компаний содержит дубликаты';
  }

  if (initiator.accountBalance < offerCash) {
    return 'У инициатора сделки недостаточно наличных средств';
  }
  if (target.accountBalance < reqCash) {
    return 'У получателя сделки недостаточно наличных средств';
  }

  for (const idx of offeredProps) {
    if (!isPropertyTradable(state, initiatorId, idx)) {
      return 'Одна из предлагаемых компаний недоступна для обмена (проверьте владение и постройки в отрасли)';
    }
  }
  for (const idx of requestedProps) {
    if (!isPropertyTradable(state, targetId, idx)) {
      return 'Одна из запрашиваемых компаний недоступна для обмена (проверьте владение и постройки в отрасли)';
    }
  }

  return null;
};

export const createTradeOffer = (
  state: GameState,
  initiatorId: string,
  payload: CreateTradeOfferPayload,
  nowMs = Date.now(),
): TradeActionResult => {
  if (!state.boardState.gameStarted || state.boardState.winner) {
    return { success: false, error: 'Игра не активна' };
  }
  const { targetPlayerId } = payload;
  if (!targetPlayerId || targetPlayerId === initiatorId) {
    return { success: false, error: 'Некорректный получатель предложения' };
  }
  const isDebtBuyout = Boolean(payload.isDebtBuyout);

  if (isDebtBuyout) {
    const debt = state.turnInfo.pendingDebtResolution;
    if (!debt || debt.debtorId !== initiatorId || debt.creditorType !== 'player' || debt.creditorId !== targetPlayerId) {
      return { success: false, error: 'Откуп имуществом доступен только должнику перед своим кредитором-игроком' };
    }
    if (debt.buyoutOffersUsed >= MAX_DEBT_BUYOUT_OFFERS) {
      return { success: false, error: `Исчерпан лимит предложений откупа (${MAX_DEBT_BUYOUT_OFFERS})` };
    }
  } else {
    if (state.turnInfo.pendingDebtResolution) {
      return { success: false, error: 'Нельзя начинать обычную сделку во время урегулирования долга' };
    }
    if (state.boardState.auction) {
      return { success: false, error: 'Нельзя начинать сделку во время аукциона' };
    }
    if (
      state.turnInfo.pendingRestAction
      || state.turnInfo.pendingBookmakerBet
      || state.turnInfo.pendingRentPayment
    ) {
      return { success: false, error: 'Сначала завершите обязательное действие текущего хода' };
    }
    if (state.boardState.currentPlayer.id !== initiatorId) {
      return { success: false, error: 'Инициировать сделку можно только в свой активный ход' };
    }
    if ((state.turnInfo.tradeOffersMadeThisTurn ?? 0) >= MAX_TRADE_OFFERS_PER_TURN) {
      return { success: false, error: `Исчерпан лимит сделок за ход (${MAX_TRADE_OFFERS_PER_TURN})` };
    }
  }

  const offeredMoney = roundMoney(payload.offeredMoney ?? 0);
  const requestedMoney = roundMoney(payload.requestedMoney ?? 0);
  const offeredPropertyIndices = [...(payload.offeredPropertyIndices ?? [])];
  const requestedPropertyIndices = [...(payload.requestedPropertyIndices ?? [])];

  const err = validateTradeTerms(
    state,
    initiatorId,
    targetPlayerId,
    offeredMoney,
    offeredPropertyIndices,
    requestedMoney,
    requestedPropertyIndices,
    isDebtBuyout,
  );
  if (err) return { success: false, error: err };

  if (!state.activeTrades) {
    state.activeTrades = {};
  }

  const trade: ActiveTrade = {
    id: nextTradeId(),
    initiatorId,
    targetId: targetPlayerId,
    proposerId: initiatorId,
    responderId: targetPlayerId,
    offeredMoney,
    offeredPropertyIndices,
    requestedMoney,
    requestedPropertyIndices,
    status: 'pending',
    counterCount: 0,
    isDebtBuyout,
    expiresAt: nowMs + COUNTER_OFFER_TIMEOUT_SECONDS * 1000,
    timer: COUNTER_OFFER_TIMEOUT_SECONDS,
  };
  state.activeTrades[trade.id] = trade;

  if (isDebtBuyout && state.turnInfo.pendingDebtResolution) {
    state.turnInfo.pendingDebtResolution.buyoutOffersUsed += 1;
  } else {
    state.turnInfo.tradeOffersMadeThisTurn = (state.turnInfo.tradeOffersMadeThisTurn ?? 0) + 1;
  }

  const initiatorName = state.players[initiatorId]?.name ?? initiatorId;
  const targetName = state.players[targetPlayerId]?.name ?? targetPlayerId;
  sendToLog(
    state,
    isDebtBuyout
      ? `${initiatorName} предложил откуп имуществом игроку ${targetName}.`
      : `${initiatorName} отправил предложение обмена игроку ${targetName}.`,
  );

  return { success: true, trade };
};

export const counterTradeOffer = (
  state: GameState,
  responderId: string,
  payload: CounterTradeOfferPayload,
  nowMs = Date.now(),
): TradeActionResult => {
  const trade = state.activeTrades?.[payload.tradeId];
  if (!trade) return { success: false, error: 'Сделка не найдена' };
  if (trade.status !== 'pending') return { success: false, error: 'На это предложение нельзя отправить контрпредложение' };
  if (trade.responderId !== responderId) return { success: false, error: 'Сейчас не ваша очередь отвечать' };
  if (trade.counterCount >= 1) return { success: false, error: 'Разрешено только одно встречное предложение' };

  const offeredMoney = roundMoney(payload.offeredMoney ?? 0);
  const requestedMoney = roundMoney(payload.requestedMoney ?? 0);
  const offeredPropertyIndices = [...(payload.offeredPropertyIndices ?? [])];
  const requestedPropertyIndices = [...(payload.requestedPropertyIndices ?? [])];

  const err = validateTradeTerms(
    state,
    trade.initiatorId,
    trade.targetId,
    offeredMoney,
    offeredPropertyIndices,
    requestedMoney,
    requestedPropertyIndices,
    Boolean(trade.isDebtBuyout),
  );
  if (err) return { success: false, error: err };

  trade.offeredMoney = offeredMoney;
  trade.offeredPropertyIndices = offeredPropertyIndices;
  trade.requestedMoney = requestedMoney;
  trade.requestedPropertyIndices = requestedPropertyIndices;
  trade.status = 'countered';
  trade.counterCount = 1;
  trade.proposerId = responderId;
  trade.responderId = trade.initiatorId;
  trade.expiresAt = nowMs + COUNTER_OFFER_TIMEOUT_SECONDS * 1000;
  trade.timer = COUNTER_OFFER_TIMEOUT_SECONDS;

  const responderName = state.players[responderId]?.name ?? responderId;
  const initiatorName = state.players[trade.initiatorId]?.name ?? trade.initiatorId;
  sendToLog(state, `${responderName} отправил встречное предложение игроку ${initiatorName} (30 с на ответ).`);

  return { success: true, trade };
};

export const acceptTradeOffer = (
  state: GameState,
  responderId: string,
  tradeId: string,
): TradeActionResult => {
  const trade = state.activeTrades?.[tradeId];
  if (!trade) return { success: false, error: 'Сделка не найдена' };
  if (trade.status !== 'pending' && trade.status !== 'countered') {
    return { success: false, error: 'Сделка уже завершена' };
  }
  if (trade.responderId !== responderId) {
    return { success: false, error: 'Только получатель текущей редакции может принять сделку' };
  }

  const err = validateTradeTerms(
    state,
    trade.initiatorId,
    trade.targetId,
    trade.offeredMoney,
    trade.offeredPropertyIndices,
    trade.requestedMoney,
    trade.requestedPropertyIndices,
    Boolean(trade.isDebtBuyout),
  );
  if (err) {
    delete state.activeTrades?.[tradeId];
    return { success: false, error: err };
  }

  const initiator = state.players[trade.initiatorId];
  const target = state.players[trade.targetId];
  if (!initiator || !target) {
    delete state.activeTrades?.[tradeId];
    return { success: false, error: 'Участник сделки вышел из игры' };
  }

  // Atomic money transfer.
  if (trade.offeredMoney > 0) {
    initiator.accountBalance = roundMoney(initiator.accountBalance - trade.offeredMoney);
    target.accountBalance = roundMoney(target.accountBalance + trade.offeredMoney);
  }
  if (trade.requestedMoney > 0) {
    target.accountBalance = roundMoney(target.accountBalance - trade.requestedMoney);
    initiator.accountBalance = roundMoney(initiator.accountBalance + trade.requestedMoney);
  }

  // Atomic property transfers (preserving mortgage status, removing from openMarket).
  for (const idx of trade.offeredPropertyIndices) {
    const owned = state.boardState.ownedProps[idx];
    if (owned) {
      owned.id = trade.targetId;
      owned.color = target.color;
    }
    if (state.boardState.openMarket[idx]) delete state.boardState.openMarket[idx];
  }
  for (const idx of trade.requestedPropertyIndices) {
    const owned = state.boardState.ownedProps[idx];
    if (owned) {
      owned.id = trade.initiatorId;
      owned.color = initiator.color;
    }
    if (state.boardState.openMarket[idx]) delete state.boardState.openMarket[idx];
  }

  delete state.activeTrades?.[tradeId];
  sendToLog(
    state,
    trade.isDebtBuyout
      ? `Откуп имуществом между ${initiator.name} и ${target.name} принят. Долг закрыт.`
      : `Сделка обмена между ${initiator.name} и ${target.name} успешно выполнена.`,
  );

  // If this was a debt buyout, clear pending debt and resume game turn if needed.
  if (trade.isDebtBuyout && state.turnInfo.pendingDebtResolution) {
    const debt = state.turnInfo.pendingDebtResolution;
    const { reason, resumeNextTurn } = debt;
    clearDebtFlags(state, reason);
    if (resumeNextTurn && !state.boardState.winner) {
      nextTurn(state);
    }
  }

  return {
    success: true,
    tradeId,
    status: 'accepted',
    initiatorId: trade.initiatorId,
    targetId: trade.targetId,
    isDebtBuyout: trade.isDebtBuyout,
  };
};

export const declineTradeOffer = (
  state: GameState,
  actorId: string,
  tradeId: string,
  expired = false,
): TradeActionResult => {
  const trade = state.activeTrades?.[tradeId];
  if (!trade) return { success: false, error: 'Сделка не найдена' };
  if (trade.status !== 'pending' && trade.status !== 'countered') {
    return { success: false, error: 'Сделка уже завершена' };
  }
  if (!expired && actorId !== trade.responderId && !(trade.status === 'pending' && actorId === trade.initiatorId)) {
    return { success: false, error: 'Нет прав для отклонения сделки' };
  }

  delete state.activeTrades?.[tradeId];
  const initiatorName = state.players[trade.initiatorId]?.name ?? trade.initiatorId;
  const targetName = state.players[trade.targetId]?.name ?? trade.targetId;
  sendToLog(
    state,
    expired
      ? `Время ответа на предложение между ${initiatorName} и ${targetName} истекло (30 с).`
      : `Предложение обмена между ${initiatorName} и ${targetName} отклонено.`,
  );

  return {
    success: true,
    tradeId,
    status: expired ? 'expired' : 'declined',
    initiatorId: trade.initiatorId,
    targetId: trade.targetId,
    isDebtBuyout: trade.isDebtBuyout,
  };
};
