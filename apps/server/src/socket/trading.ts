import { tileState, roundMoney, isPropertyTradable } from '@monopoly/shared';
import { checkBalance, sendToLog, processLoanPayment, settleDebt } from '../game';
import { getRoom, getSocketPlayerId } from '../rooms';
import type { AppServer, AppSocket } from './types';
import { syncTurnTimer } from './auction';

const isValidTileId = (tileID: unknown): tileID is number =>
  typeof tileID === 'number' && Number.isInteger(tileID) && tileID >= 0 && tileID < 40;

const isPositiveFinitePrice = (price: unknown): price is number =>
  typeof price === 'number' && Number.isFinite(price) && price > 0;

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
    if (!state.boardState.gameStarted || state.boardState.winner) return;
    const tile = Number(item);
    if (!isValidTileId(tile)) return;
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
    if (!state.boardState.gameStarted || state.boardState.winner) return;
    const tile = Number(item);
    if (!isValidTileId(tile)) return;
    const playerId = getSocketPlayerId(socket);
    if (!state.boardState.openMarket[tile] || !state.players[playerId]) return;
    const {
      seller, price, sellerName, tileName,
    } = state.boardState.openMarket[tile];
    // Can't buy your own listing, and you must be able to afford it.
    if (seller === playerId) return;
    if (state.boardState.currentPlayer.id === playerId && state.turnInfo.pendingLoanPayment) return;
    if (state.turnInfo.pendingDebtResolution?.debtorId === playerId) return;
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
      if (!state.turnInfo.pendingDebtResolution) {
        syncTurnTimer(io, room);
      }
    } else if (state.turnInfo.pendingLoanPayment && state.boardState.currentPlayer.id === seller) {
      processLoanPayment(state, seller, { silentOnInsufficient: true });
      if (!state.turnInfo.pendingLoanPayment) {
        syncTurnTimer(io, room);
      }
    }
    checkBalance(state, true);
    io.to(room.id).emit('update', state);
  });

  // Make a private offer to a property owner.
  socket.on('make offer', (item) => {
    const room = getRoom(socket.data.roomId);
    if (!room || !item || typeof item !== 'object') return;
    const { state } = room;
    if (!state.boardState.gameStarted || state.boardState.winner) return;
    const { tileID, price } = item;
    if (!isValidTileId(tileID) || !isPositiveFinitePrice(price)) return;
    // The buyer is always the socket making the offer — never trust a
    // client-supplied playerId, which could be spoofed to impersonate someone.
    const buyerId = getSocketPlayerId(socket);
    if (state.boardState.currentPlayer.id === buyerId && state.turnInfo.pendingLoanPayment) return;
    if (state.turnInfo.pendingDebtResolution?.debtorId === buyerId) return;
    const buyerName = state.players[buyerId]?.name;
    const tileOwner = state.boardState.ownedProps[tileID]?.id;
    if (!buyerName || !tileOwner) return;
    const tileName = tileState[tileID].streetName;
    io.to(tileOwner).emit('offer on prop', {
      ...item, price: roundMoney(price), playerId: buyerId, buyerName, tileName,
    });
  });

  // Owner declines a private offer.
  socket.on('decline offer', (offer) => {
    const room = getRoom(socket.data.roomId);
    if (!room || !offer || typeof offer !== 'object') return;
    const { state } = room;
    if (!state.boardState.gameStarted || state.boardState.winner) return;
    const {
      playerId, tileID, price, tileName,
    } = offer;
    if (!isValidTileId(tileID)) return;
    const ownerID = state.boardState.ownedProps[tileID]?.id;
    // Only the property's owner may decline an offer for it.
    if (!ownerID || ownerID !== getSocketPlayerId(socket)) return;
    const ownerName = state.players[ownerID].name;
    io.to(playerId).emit('offer declined', { tileName, price, ownerName });
  });

  // Owner accepts a private offer.
  socket.on('accept offer', (offer) => {
    const room = getRoom(socket.data.roomId);
    if (!room || !offer || typeof offer !== 'object') return;
    const { state } = room;
    if (!state.boardState.gameStarted || state.boardState.winner) return;
    const {
      playerId, tileID, tileName,
    } = offer;
    const rawPrice = offer.price;
    if (!isValidTileId(tileID) || !isPositiveFinitePrice(rawPrice)) return;
    const price = roundMoney(rawPrice);
    const ownerID = state.boardState.ownedProps[tileID]?.id;
    // Only the property's owner may accept, and the buyer must still exist.
    if (!ownerID || ownerID !== getSocketPlayerId(socket) || !state.players[playerId]) return;
    const ownerName = state.players[ownerID].name;
    const buyerName = state.players[playerId].name;
    // The buyer must still be able to afford the agreed price.
    if (state.players[playerId].accountBalance < price) {
      sendToLog(state, `${buyerName} больше не может оплатить покупку ${tileName}.`);
      io.to(room.id).emit('update', state);
      return;
    }
    state.players[ownerID].accountBalance = roundMoney(state.players[ownerID].accountBalance + price);
    state.players[playerId].accountBalance = roundMoney(state.players[playerId].accountBalance - price);
    state.boardState.ownedProps[tileID].id = playerId;
    state.boardState.ownedProps[tileID].color = state.players[playerId].color;
    sendToLog(state, `${buyerName} купил ${tileName} у игрока ${ownerName} за $${price}.`);
    io.to(playerId).emit('offer accepted', { tileName, price, ownerName });

    if (state.boardState.openMarket[tileID]) delete state.boardState.openMarket[tileID];
    if (state.turnInfo.pendingDebtResolution?.debtorId === ownerID) {
      settleDebt(state, ownerID, { silentOnInsufficient: true });
      if (!state.turnInfo.pendingDebtResolution) {
        syncTurnTimer(io, room);
      }
    } else if (state.turnInfo.pendingLoanPayment && state.boardState.currentPlayer.id === ownerID) {
      processLoanPayment(state, ownerID, { silentOnInsufficient: true });
      if (!state.turnInfo.pendingLoanPayment) {
        syncTurnTimer(io, room);
      }
    }
    checkBalance(state, true);
    io.to(room.id).emit('update', state);
  });
}
