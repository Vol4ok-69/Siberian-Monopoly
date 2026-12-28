import { COUNTER_OFFER_TIMEOUT_SECONDS } from '@monopoly/shared';
import {
  createTradeOffer,
  counterTradeOffer,
  acceptTradeOffer,
  declineTradeOffer,
  settleDebt,
  declareBankruptcy,
} from '../game';
import { getRoom, getSocketPlayerId, isGameActive, type Room } from '../rooms';
import type { AppServer, AppSocket } from './types';
import { pauseTurnTimer, syncTurnTimer } from './auction';

export const clearTradeTimer = (room: Room, tradeId: string): void => {
  const handle = room.tradeTimers?.get(tradeId);
  if (handle) {
    clearTimeout(handle);
    room.tradeTimers?.delete(tradeId);
  }
};

export const clearAllTradeTimers = (room: Room): void => {
  if (!room.tradeTimers) return;
  for (const handle of room.tradeTimers.values()) {
    clearTimeout(handle);
  }
  room.tradeTimers.clear();
};

export const scheduleTradeTimeout = (
  io: AppServer,
  room: Room,
  tradeId: string,
): void => {
  clearTradeTimer(room, tradeId);
  if (!room.tradeTimers) {
    room.tradeTimers = new Map();
  }
  const timeout = setTimeout(() => {
    room.tradeTimers?.delete(tradeId);
    const active = room.state.activeTrades?.[tradeId];
    if (!active || (active.status !== 'pending' && active.status !== 'countered')) return;
    const res = declineTradeOffer(room.state, active.responderId, tradeId, true);
    if (res.success && res.initiatorId && res.targetId) {
      const details = {
        tradeId,
        status: 'expired' as const,
        initiatorId: res.initiatorId,
        targetId: res.targetId,
        isDebtBuyout: res.isDebtBuyout,
      };
      io.to(res.initiatorId).emit('trade resolved', details);
      io.to(res.targetId).emit('trade resolved', details);
      if (Object.keys(room.state.activeTrades ?? {}).length === 0) {
        syncTurnTimer(io, room);
      }
      io.to(room.id).emit('update', room.state);
    }
  }, COUNTER_OFFER_TIMEOUT_SECONDS * 1000);
  room.tradeTimers.set(tradeId, timeout);
};

export function registerTradeAndDebtHandlers(io: AppServer, socket: AppSocket): void {
  socket.on('trade offer', (payload) => {
    const room = getRoom(socket.data.roomId);
    if (!room || !payload || typeof payload !== 'object') return;
    if (!isGameActive(room.state) || room.state.boardState.auction) return;
    const res = createTradeOffer(room.state, getSocketPlayerId(socket), payload);
    if (!res.success || !res.trade) return;
    pauseTurnTimer(room);
    scheduleTradeTimeout(io, room, res.trade.id);
    io.to(res.trade.responderId).emit('trade requested', res.trade);
    io.to(room.id).emit('update', room.state);
  });

  socket.on('trade counter', (payload) => {
    const room = getRoom(socket.data.roomId);
    if (!room || !payload || typeof payload !== 'object' || typeof payload.tradeId !== 'string') return;
    if (!isGameActive(room.state) || room.state.boardState.auction) return;
    const res = counterTradeOffer(room.state, getSocketPlayerId(socket), payload);
    if (!res.success || !res.trade) return;
    pauseTurnTimer(room);
    scheduleTradeTimeout(io, room, res.trade.id);
    io.to(res.trade.responderId).emit('trade requested', res.trade);
    io.to(room.id).emit('update', room.state);
  });

  socket.on('trade accept', (tradeId) => {
    const room = getRoom(socket.data.roomId);
    if (!room || typeof tradeId !== 'string') return;
    if (!isGameActive(room.state)) return;
    const res = acceptTradeOffer(room.state, getSocketPlayerId(socket), tradeId);
    if (!res.success) {
      io.to(room.id).emit('update', room.state);
      return;
    }
    clearTradeTimer(room, tradeId);
    if (res.initiatorId && res.targetId) {
      const details = {
        tradeId,
        status: 'accepted' as const,
        initiatorId: res.initiatorId,
        targetId: res.targetId,
        isDebtBuyout: res.isDebtBuyout,
      };
      io.to(res.initiatorId).emit('trade resolved', details);
      io.to(res.targetId).emit('trade resolved', details);
    }
    // If one of the participants was a debtor in pendingDebtResolution and raised enough cash, auto-settle.
    const debt = room.state.turnInfo.pendingDebtResolution;
    if (debt && (debt.debtorId === res.initiatorId || debt.debtorId === res.targetId)) {
      settleDebt(room.state, debt.debtorId, { silentOnInsufficient: true });
    }
    syncTurnTimer(io, room);
    io.to(room.id).emit('update', room.state);
  });

  socket.on('trade decline', (tradeId) => {
    const room = getRoom(socket.data.roomId);
    if (!room || typeof tradeId !== 'string') return;
    if (!isGameActive(room.state)) return;
    const res = declineTradeOffer(room.state, getSocketPlayerId(socket), tradeId, false);
    if (!res.success) return;
    clearTradeTimer(room, tradeId);
    if (res.initiatorId && res.targetId) {
      const details = {
        tradeId,
        status: 'declined' as const,
        initiatorId: res.initiatorId,
        targetId: res.targetId,
        isDebtBuyout: res.isDebtBuyout,
      };
      io.to(res.initiatorId).emit('trade resolved', details);
      io.to(res.targetId).emit('trade resolved', details);
    }
    if (Object.keys(room.state.activeTrades ?? {}).length === 0) {
      syncTurnTimer(io, room);
    }
    io.to(room.id).emit('update', room.state);
  });

  socket.on('pay debt', () => {
    const room = getRoom(socket.data.roomId);
    if (!room || !isGameActive(room.state)) return;
    const res = settleDebt(room.state, getSocketPlayerId(socket));
    if (!res.success) return;
    syncTurnTimer(io, room);
    io.to(room.id).emit('update', room.state);
  });

  socket.on('declare bankruptcy', () => {
    const room = getRoom(socket.data.roomId);
    if (!room || !isGameActive(room.state)) return;
    const res = declareBankruptcy(room.state, getSocketPlayerId(socket));
    if (!res.success) return;
    syncTurnTimer(io, room);
    io.to(room.id).emit('update', room.state);
  });
}
