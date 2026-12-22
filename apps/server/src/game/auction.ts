import { tileState, roundMoney, type GameState } from '@monopoly/shared';
import { sendToLog } from './text';
import { nextTurn } from './turn';

// Helper: advance to the next active player in circular turn order starting after `fromPlayerId`.
export const getNextAuctionTurn = (
  playersOrder: string[],
  fromPlayerId: string,
  activeIds: string[],
): string | null => {
  if (activeIds.length === 0) return null;
  const fromIndex = playersOrder.indexOf(fromPlayerId);
  const start = fromIndex === -1 ? 0 : (fromIndex + 1) % playersOrder.length;
  for (let i = 0; i < playersOrder.length; i += 1) {
    const candidate = playersOrder[(start + i) % playersOrder.length];
    if (activeIds.includes(candidate)) {
      return candidate;
    }
  }
  return activeIds[0] ?? null;
};

// Start an auction for the tile the current player declined to buy.
// The declining player is permanently excluded from bidding and cannot enter active/passed.
// Order of decisions strictly follows state.boardState.players starting from the next eligible player after decliner.
// Bankrupts, finished/eliminated players and spectators are excluded.
export const startAuction = (
  state: GameState,
  tileID: number,
  decliningPlayerId?: string,
  turnDuration?: number,
): void => {
  const tile = tileState[tileID];
  if (!tile) return;
  state.turnInfo.canBuyProp = false;
  const startingPrice = Math.floor((tile.price ?? 0) * 0.8);

  const isEligible = (id: string): boolean => {
    if (id === decliningPlayerId) return false;
    if (state.boardState.finishedPlayers[id]) return false;
    const player = state.players[id];
    return !!player && player.accountBalance > 0;
  };

  const boardPlayers = state.boardState.players;
  const orderedActive: string[] = [];
  const declinerIndex = decliningPlayerId ? boardPlayers.indexOf(decliningPlayerId) : -1;

  if (declinerIndex !== -1) {
    // Traverse in boardPlayers circular order starting strictly after the declining player (i = 1 .. length - 1)
    for (let i = 1; i < boardPlayers.length; i += 1) {
      const candidateId = boardPlayers[(declinerIndex + i) % boardPlayers.length];
      if (isEligible(candidateId)) {
        orderedActive.push(candidateId);
      }
    }
  } else {
    for (const candidateId of boardPlayers) {
      if (isEligible(candidateId)) {
        orderedActive.push(candidateId);
      }
    }
  }

  if (orderedActive.length === 0) {
    sendToLog(state, `Нет правомочных участников для аукциона по ${tile.streetName}. Объект остается свободным.`);
    state.boardState.auction = null;
    nextTurn(state);
    return;
  }

  const currentTurn = orderedActive[0] ?? null;
  const duration = typeof turnDuration === 'number'
    ? turnDuration
    : (state.boardState.turnDuration ?? 90);

  state.boardState.auction = {
    tileID,
    tileName: tile.streetName,
    price: tile.price ?? 0,
    startingPrice,
    highestBid: 0,
    highestBidder: null,
    highestBidderName: null,
    active: orderedActive,
    passed: [],
    currentTurn,
    timer: duration,
  };
  const firstTurnPlayer = currentTurn ? state.players[currentTurn]?.name ?? currentTurn : '';
  sendToLog(
    state,
    `Аукцион начат за ${tile.streetName}! Начальная цена: $${startingPrice}. Шаг: $100. Очередь решения: ${firstTurnPlayer}.`,
  );
};

export interface PlaceBidResult {
  success: boolean;
  error?: string;
  shouldEndAuction?: boolean;
}

// Place a valid bid in the active sequential auction.
// First bid is 80% of nominal price; each subsequent bid increases by strictly $100.
// Bid calculation is performed strictly by the server.
export const placeAuctionBid = (
  state: GameState,
  playerId: string,
  turnDuration?: number,
): PlaceBidResult => {
  const { auction } = state.boardState;
  const player = state.players[playerId];
  if (!auction || !player) {
    return { success: false, error: 'Аукцион или игрок не найден' };
  }
  if (!auction.active.includes(playerId)) {
    return { success: false, error: 'Игрок не участвует в аукционе' };
  }
  if (auction.currentTurn !== playerId) {
    return { success: false, error: 'Сейчас не ваша очередь делать ставку' };
  }

  const startingPrice = auction.startingPrice ?? Math.floor((auction.price ?? 0) * 0.8);
  const nextBid = auction.highestBidder === null ? startingPrice : auction.highestBid + 100;

  if (nextBid > player.accountBalance) {
    return { success: false, error: 'Недостаточно средств' };
  }

  auction.highestBid = nextBid;
  auction.highestBidder = playerId;
  auction.highestBidderName = player.name;

  sendToLog(state, `${player.name} сделал ставку $${auction.highestBid} за ${auction.tileName}.`);

  // Single eligible participant rule: if only 1 participant in auction, their first valid bid immediately wins!
  if (auction.active.length === 1) {
    return { success: true, shouldEndAuction: true };
  }

  // Advance turn to the next active player in the circle
  auction.currentTurn = getNextAuctionTurn(state.boardState.players, playerId, auction.active);
  const duration = typeof turnDuration === 'number'
    ? turnDuration
    : (state.boardState.turnDuration ?? 90);
  auction.timer = duration;

  return { success: true, shouldEndAuction: false };
};

export interface PassBidResult {
  success: boolean;
  error?: string;
  shouldEndAuction?: boolean;
}

// Pass on bidding in the sequential auction (final exit from further bidding on this lot).
// If the current highest bidder passes, their current bid remains active and can win if others pass.
export const passAuctionBid = (
  state: GameState,
  playerId: string,
  turnDuration?: number,
): PassBidResult => {
  const { auction } = state.boardState;
  const player = state.players[playerId];
  if (!auction || !player) {
    return { success: false, error: 'Аукцион или игрок не найден' };
  }
  if (!auction.active.includes(playerId)) {
    return { success: false, error: 'Игрок не участвует в аукционе' };
  }
  if (auction.currentTurn !== playerId) {
    return { success: false, error: 'Сейчас не ваша очередь принимать решение' };
  }

  auction.active = auction.active.filter((id) => id !== playerId);
  if (!auction.passed.includes(playerId)) {
    auction.passed.push(playerId);
  }

  if (auction.highestBidder === playerId) {
    sendToLog(
      state,
      `${player.name} отказался от дальнейшего повышения цены за ${auction.tileName} (сохраняя ставку $${auction.highestBid}).`,
    );
  } else {
    sendToLog(state, `${player.name} отказался от участия в торгах за ${auction.tileName}.`);
  }

  // If no active participants left: all passed. If someone made a bid, leader wins; otherwise no winner.
  if (auction.active.length === 0) {
    return { success: true, shouldEndAuction: true };
  }

  // If there is a highest bidder and only 1 active participant remains who is the highest bidder,
  // everyone else has passed: leader wins!
  if (auction.highestBidder && auction.active.length === 1 && auction.active[0] === auction.highestBidder) {
    return { success: true, shouldEndAuction: true };
  }

  // Advance turn to next active participant
  auction.currentTurn = getNextAuctionTurn(state.boardState.players, playerId, auction.active);
  const duration = typeof turnDuration === 'number'
    ? turnDuration
    : (state.boardState.turnDuration ?? 90);
  auction.timer = duration;

  return { success: true, shouldEndAuction: false };
};

// Award the auctioned tile to the highest bidder (if any) and pass the turn on.
export const finalizeAuction = (state: GameState): void => {
  const auction = state.boardState.auction;
  if (!auction) return;
  if (auction.highestBidder && auction.highestBid > 0 && state.players[auction.highestBidder]) {
    const winner = state.players[auction.highestBidder];
    if (winner.accountBalance >= auction.highestBid) {
      winner.accountBalance = roundMoney(winner.accountBalance - auction.highestBid);
      state.boardState.ownedProps[auction.tileID] = {
        id: auction.highestBidder,
        color: winner.color,
        houses: 0,
        mortgaged: false,
      };
      sendToLog(state, `${auction.highestBidderName} выиграл аукцион за ${auction.tileName} со ставкой $${auction.highestBid}.`);
    } else {
      sendToLog(state, `${auction.highestBidderName} не смог оплатить ставку $${auction.highestBid}. Объект остается свободным.`);
    }
  } else {
    sendToLog(state, `Ставок за ${auction.tileName} не поступило; объект остается свободным.`);
  }
  state.boardState.auction = null;
  nextTurn(state);
};
