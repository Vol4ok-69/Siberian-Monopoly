import { takeLoan, repayLoan, settleDebt } from '../game';
import { getRoom, getSocketPlayerId, isGameActive } from '../rooms';
import type { AppServer, AppSocket } from './types';
import { syncTurnTimer } from './auction';

export function registerCreditHandlers(io: AppServer, socket: AppSocket): void {
  socket.on('take loan', (payload) => {
    const room = getRoom(socket.data.roomId);
    if (!room || !isGameActive(room.state)) return;
    if (!payload || typeof payload.amount !== 'number' || typeof payload.term !== 'number') return;

    const playerId = getSocketPlayerId(socket);
    const result = takeLoan(room.state, playerId, payload.amount, payload.term);
    if (!result.success) return;

    if (room.state.turnInfo.pendingDebtResolution?.debtorId === playerId) {
      settleDebt(room.state, playerId, { silentOnInsufficient: true });
    }
    syncTurnTimer(io, room);
    io.to(room.id).emit('update', room.state);
  });

  socket.on('repay loan', () => {
    const room = getRoom(socket.data.roomId);
    if (!room || !isGameActive(room.state)) return;

    const result = repayLoan(room.state, getSocketPlayerId(socket));
    if (!result.success) return;

    syncTurnTimer(io, room);
    io.to(room.id).emit('update', room.state);
  });
}
