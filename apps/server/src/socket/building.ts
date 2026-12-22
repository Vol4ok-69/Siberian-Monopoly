import {
  buildHouse,
  sellHouse,
  mortgageProperty,
  unmortgageProperty,
  processLoanPayment,
  settleDebt,
} from '../game';
import { getRoom, getSocketPlayerId } from '../rooms';
import type { AppServer, AppSocket } from './types';
import { syncTurnTimer } from './auction';

export function registerBuildingHandlers(io: AppServer, socket: AppSocket): void {
  // Build a house/hotel on a monopolised property (owner only).
  socket.on('build house', (tileID) => {
    const room = getRoom(socket.data.roomId);
    if (!room) return;
    const { state } = room;
    if (!state.boardState.gameStarted || state.boardState.winner) return;
    const playerId = getSocketPlayerId(socket);
    if (state.boardState.currentPlayer.id === playerId && state.turnInfo.pendingLoanPayment) return;
    if (state.turnInfo.pendingDebtResolution?.debtorId === playerId) return;
    if (typeof tileID !== 'number') return;
    buildHouse(state, playerId, tileID);
    io.to(room.id).emit('update', state);
  });

  // Sell a house/hotel back to the bank (owner only).
  socket.on('sell house', (tileID) => {
    const room = getRoom(socket.data.roomId);
    if (!room) return;
    const { state } = room;
    if (!state.boardState.gameStarted || state.boardState.winner) return;
    if (typeof tileID !== 'number') return;
    const playerId = getSocketPlayerId(socket);
    sellHouse(state, playerId, tileID);
    if (state.turnInfo.pendingDebtResolution?.debtorId === playerId) {
      settleDebt(state, playerId, { silentOnInsufficient: true });
      if (!state.turnInfo.pendingDebtResolution) {
        syncTurnTimer(io, room);
      }
    } else if (state.turnInfo.pendingLoanPayment && state.boardState.currentPlayer.id === playerId) {
      processLoanPayment(state, playerId, { silentOnInsufficient: true });
      if (!state.turnInfo.pendingLoanPayment) {
        syncTurnTimer(io, room);
      }
    }
    io.to(room.id).emit('update', state);
  });

  // Mortgage a property for half its price (owner only).
  socket.on('mortgage property', (tileID) => {
    const room = getRoom(socket.data.roomId);
    if (!room) return;
    const { state } = room;
    if (!state.boardState.gameStarted || state.boardState.winner) return;
    if (typeof tileID !== 'number') return;
    const playerId = getSocketPlayerId(socket);
    mortgageProperty(state, playerId, tileID);
    if (state.turnInfo.pendingDebtResolution?.debtorId === playerId) {
      settleDebt(state, playerId, { silentOnInsufficient: true });
      if (!state.turnInfo.pendingDebtResolution) {
        syncTurnTimer(io, room);
      }
    } else if (state.turnInfo.pendingLoanPayment && state.boardState.currentPlayer.id === playerId) {
      processLoanPayment(state, playerId, { silentOnInsufficient: true });
      if (!state.turnInfo.pendingLoanPayment) {
        syncTurnTimer(io, room);
      }
    }
    io.to(room.id).emit('update', state);
  });

  // Lift a mortgage (owner only).
  socket.on('unmortgage property', (tileID) => {
    const room = getRoom(socket.data.roomId);
    if (!room) return;
    const { state } = room;
    if (!state.boardState.gameStarted || state.boardState.winner) return;
    const playerId = getSocketPlayerId(socket);
    if (state.boardState.currentPlayer.id === playerId && state.turnInfo.pendingLoanPayment) return;
    if (state.turnInfo.pendingDebtResolution?.debtorId === playerId) return;
    if (typeof tileID !== 'number') return;
    unmortgageProperty(state, playerId, tileID);
    io.to(room.id).emit('update', state);
  });
}
