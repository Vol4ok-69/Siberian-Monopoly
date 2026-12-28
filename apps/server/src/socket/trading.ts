import { tileState, roundMoney, isPropertyTradable } from '@monopoly/shared';
import { checkBalance, sendToLog, processLoanPayment, settleDebt } from '../game';
import { getRoom, getSocketPlayerId, isGameActive } from '../rooms';
import type { AppServer, AppSocket } from './types';
import { syncTurnTimer } from './auction';

const isValidTileId = (tileID: unknown): tileID is number =>
  typeof tileID === 'number' && Number.isInteger(tileID) && tileID >= 0 && tileID < 40;

const parseTileId = (raw: unknown): number | null => {
  if (typeof raw === 'number') {
    return isValidTileId(raw) ? raw : null;
  }
  if (typeof raw === 'string' && /^\d+$/.test(raw)) {
    const parsed = Number(raw);
    return isValidTileId(parsed) ? parsed : null;
  }
  return null;
};

const isPositiveFinitePrice = (price: unknown): price is number =>
  typeof price === 'number' && Number.isFinite(price) && roundMoney(price) >= 1;

export function registerTradingHandlers(io: AppServer, socket: AppSocket): void {
  // List a property on the open market.
  socket.on('put on open market', (saleInfo) => {
    const room = getRoom(socket.data.roomId);
    if (!room || !saleInfo || typeof saleInfo !== 'object') return;
    const { state } = room;
    if (!state.boardState.gameStarted || state.boardState.winner) return;
    const { tileID, price } = saleInfo;
    if (!isValidTileId(tileID) || !isPositiveFinitePrice(price)) return;
    const tileName = tileState[tileID].streetName;
    const playerId = getSocketPlayerId(socket);
    const sellerName = state.players[playerId]?.name;
    // Only the tile's owner may list it, and it must have no buildings in its color group.
    if (!sellerName || !isPropertyTradable(state, playerId, tileID)) return;
    state.boardState.openMarket[tileID] = {
      seller: playerId,
      price: roundMoney(price),
      sellerName,
      tileName,
    };
    io.to(room.id).emit('update', state);
  });

  // Remove a property listing (only the seller may).
  socket.on('remove sale', (item) => {
    const room = getRoom(socket.data.roomId);
    if (!room) return;
    const { state } = room;
    if (!isGameActive(state)) return;
    const tile = parseTileId(item);
    if (tile === null) return;
    if (!state.boardState.openMarket[tile]) return;
    const playerId = getSocketPlayerId(socket);
    if (state.boardState.openMarket[tile].seller !== playerId) return;
    const { tileName } = state.boardState.openMarket[tile];
    delete state.boardState.openMarket[tile];
    const playerName = state.players[playerId]?.name ?? 'Игрок';
    sendToLog(state, `${playerName} снял ${tileName} с открытого рынка.`);
    io.to(room.id).emit('update', state);
  });

  // Buy a property from the open market.
  socket.on('make sale', (item) => {
    const room = getRoom(socket.data.roomId);
    if (!room) return;
    const { state } = room;
    if (!isGameActive(state) || state.boardState.auction) return;
    const tile = parseTileId(item);
    if (tile === null) return;
    const playerId = getSocketPlayerId(socket);
    if (!state.boardState.openMarket[tile] || !state.players[playerId]) return;
    const {
      seller, price, sellerName, tileName,
    } = state.boardState.openMarket[tile];
    // Can't buy your own listing, and you must be able to afford it.
    if (seller === playerId) return;
    if (state.boardState.currentPlayer.id === playerId && state.turnInfo.pendingLoanPayment) return;
    if (state.turnInfo.pendingDebtResolution?.debtorId === playerId) return;
    if (!state.boardState.ownedProps[tile] || !isPropertyTradable(state, seller, tile)) {
      delete state.boardState.openMarket[tile];
      sendToLog(state, `Лот ${tileName} снят с открытого рынка: компания недоступна для продажи.`);
      io.to(room.id).emit('update', state);
      return;
    }
    if (state.players[playerId].accountBalance < price) {
      sendToLog(state, `${state.players[playerId].name} недостаточно средств для покупки ${tileName}.`);
      io.to(room.id).emit('update', state);
      return;
    }
    const buyerName = state.players[playerId].name;
    if (state.players[seller]) state.players[seller].accountBalance = roundMoney(state.players[seller].accountBalance + price);
    state.players[playerId].accountBalance = roundMoney(state.players[playerId].accountBalance - price);
    state.boardState.ownedProps[tile].id = playerId;
    state.boardState.ownedProps[tile].color = state.players[playerId].color;
    delete state.boardState.openMarket[tile];
    sendToLog(state, `${buyerName} купил ${tileName} у игрока ${sellerName}.`);
    if (state.turnInfo.pendingDebtResolution?.debtorId === seller) {
      settleDebt(state, seller, { silentOnInsufficient: true });
    } else if (state.turnInfo.pendingLoanPayment && state.boardState.currentPlayer.id === seller) {
      processLoanPayment(state, seller, { silentOnInsufficient: true });
    }
    checkBalance(state, true);
    syncTurnTimer(io, room);
    io.to(room.id).emit('update', state);
  });
}
