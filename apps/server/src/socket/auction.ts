import {
  checkBalance,
  finalizeAuction,
  startAuction,
  placeAuctionBid,
  passAuctionBid,
  nextTurn,
  resolveBookmakerTimeout,
  resolveRestTimeout,
  payPendingRent,
  sendToLog,
  updateAccelerationTier,
  checkAccelerationWarning,
} from '../game';
import type { Room } from '../rooms';
import { getRoom, getSocketPlayerId, isGameActive } from '../rooms';
import type { AppServer, AppSocket } from './types';
import type { GameState } from '@monopoly/shared';
import { clearAllTradeTimers } from './trade';
import { executePlayerRoll } from './turn';

const hasActiveTrades = (room: Room): boolean =>
  Object.keys(room.state.activeTrades ?? {}).length > 0;

// Helper: resolve party turn timer duration from room settings or board state (0 = disabled, 30, 60, 90, 120).
export const getPartyTurnDuration = (state: GameState, room?: Room): number => {
  if (room && typeof room.turnDuration === 'number') {
    return room.turnDuration;
  }
  if (typeof state.boardState.turnDuration === 'number') {
    return state.boardState.turnDuration;
  }
  return 90;
};

// Clear all active timer intervals for the room to guarantee no parallel execution.
export const clearRoomTimers = (room: Room): void => {
  if (room.turnTimer) {
    clearInterval(room.turnTimer);
    room.turnTimer = undefined;
  }
  if (room.auctionTimer) {
    clearInterval(room.auctionTimer);
    room.auctionTimer = undefined;
  }
  room.activeTurnPlayerId = undefined;
  room.state.boardState.turnEndsAt = null;
};

// Clear every timer in the room (used when the game ends or the room is deleted).
export const clearAllGameTimers = (room: Room): void => {
  clearRoomTimers(room);
  if (room.accelerationTimer) {
    clearInterval(room.accelerationTimer);
    room.accelerationTimer = undefined;
  }
  if (room.debtGraceTimer) {
    clearTimeout(room.debtGraceTimer);
    room.debtGraceTimer = undefined;
  }
  if (room.disconnectActionTimer) {
    clearTimeout(room.disconnectActionTimer);
    room.disconnectActionTimer = undefined;
  }
  if (room.emptyRoomTimer) {
    clearTimeout(room.emptyRoomTimer);
    room.emptyRoomTimer = undefined;
  }
  room.pausedTurnRemainingMs = undefined;
  room.pausedTurnPlayerId = undefined;
  clearAllTradeTimers(room);
};

export const startAccelerationTimer = (io: AppServer, room: Room): void => {
  if (room.accelerationTimer) {
    clearInterval(room.accelerationTimer);
    room.accelerationTimer = undefined;
  }
  if (!room.warnedAccelerationTiers) {
    room.warnedAccelerationTiers = new Set();
  }
  room.accelerationTimer = setInterval(() => {
    if (!room.state.boardState.gameStarted || room.state.boardState.winner) {
      if (room.accelerationTimer) {
        clearInterval(room.accelerationTimer);
        room.accelerationTimer = undefined;
      }
      return;
    }
    const now = Date.now();
    const warning = checkAccelerationWarning(room.state, now, room.warnedAccelerationTiers!);
    if (warning) {
      io.to(room.id).emit('acceleration warning', warning);
    }
    const updated = updateAccelerationTier(room.state, now);
    if (updated.changed) {
      io.to(room.id).emit('update', room.state);
    }
  }, 15_000);
};

// Start or restart the ordinary game turn timer.
export const startTurnTimer = (
  io: AppServer,
  room: Room,
  overrideDurationMs?: number,
): void => {
  clearRoomTimers(room);
  if (!room.state.boardState.gameStarted || room.state.boardState.winner || room.state.boardState.auction || hasActiveTrades(room)) {
    return;
  }
  if (room.state.turnInfo.pendingDebtResolution || room.state.turnInfo.pendingLoanPayment) {
    return;
  }
  room.activeTurnPlayerId = room.state.boardState.currentPlayer.id;
  const duration = getPartyTurnDuration(room.state, room);
  if (duration <= 0) {
    room.state.boardState.turnEndsAt = null;
    return;
  }
  const effectiveMs = typeof overrideDurationMs === 'number' && Number.isFinite(overrideDurationMs)
    ? Math.max(1000, Math.round(overrideDurationMs))
    : duration * 1000;
  room.pausedTurnRemainingMs = undefined;
  room.pausedTurnPlayerId = undefined;
  room.state.boardState.turnEndsAt = Date.now() + effectiveMs;

  room.turnTimer = setInterval(() => {
    if (room.state.boardState.auction || hasActiveTrades(room)) {
      pauseTurnTimer(room);
      return;
    }
    const currentId = room.state.boardState.currentPlayer.id;
    const player = room.state.players[currentId];
    if (player && room.state.turnInfo.canBuyProp) {
      // Current player timed out on buying an unowned property: auto-decline to launch auction
      beginAuction(io, room, player.currentTile, currentId);
      return;
    }
    if (player && room.state.turnInfo.pendingBookmakerBet) {
      // Current player timed out on mandatory bookmaker prediction:
      // Automatic loss of the mandatory bet without dice roll, paid directly to owner.
      const betResult = resolveBookmakerTimeout(room.state, currentId);
      if (betResult.success) {
        syncTurnTimer(io, room);
        io.to(room.id).emit('update', room.state);
        return;
      }
      // If bet cannot be resolved (e.g. insufficient funds), stop timer for this blocked pending action.
      // Do not loop infinitely, do not duplicate log messages, do not advance turn.
      clearRoomTimers(room);
      sendToLog(
        room.state,
        betResult.error
          ? `Таймер остановлен: ${betResult.error}. Ожидается разрешение обязательной ставки.`
          : 'Таймер остановлен: невозможно оплатить обязательную ставку в букмекерской конторе.',
      );
      io.to(room.id).emit('update', room.state);
      return;
    }
    if (player && room.state.turnInfo.pendingRentPayment) {
      payPendingRent(room.state, currentId);
      syncTurnTimer(io, room);
      io.to(room.id).emit('update', room.state);
      return;
    }
    if (player && room.state.turnInfo.pendingRestAction) {
      resolveRestTimeout(room.state, currentId);
      syncTurnTimer(io, room);
      io.to(room.id).emit('update', room.state);
      return;
    }
    if (player && (room.state.turnInfo.pendingLoanPayment || room.state.turnInfo.pendingDebtResolution)) {
      clearRoomTimers(room);
      io.to(room.id).emit('update', room.state);
      return;
    }
    if (player && !room.state.boardState.currentPlayer.hasMoved) {
      sendToLog(room.state, `Время на ход истекло – игра автоматически бросает кости за ${player.name}.`);
      clearRoomTimers(room);
      executePlayerRoll(io, room, currentId, { autoByTimer: true });
      return;
    }
    if (player) {
      sendToLog(room.state, `${player.name} не успел сделать ход – ход пропущен.`);
    }
    nextTurn(room.state);
    syncTurnTimer(io, room);
    io.to(room.id).emit('update', room.state);
  }, effectiveMs);
};

// Pause the ordinary game turn timer (saving remaining ms so trade completion resumes smoothly).
export const pauseTurnTimer = (room: Room): void => {
  if (room.turnTimer) {
    if (
      typeof room.state.boardState.turnEndsAt === 'number'
      && room.activeTurnPlayerId
    ) {
      room.pausedTurnRemainingMs = Math.max(1000, room.state.boardState.turnEndsAt - Date.now());
      room.pausedTurnPlayerId = room.activeTurnPlayerId;
    }
    clearInterval(room.turnTimer);
    room.turnTimer = undefined;
  }
  room.activeTurnPlayerId = undefined;
  room.state.boardState.turnEndsAt = null;
};

// Emit and clear any pending transient event/trait notifications so they are never duplicated.
export const flushGameNotifications = (io: AppServer, room: Room): void => {
  if (room.state.turnInfo.lastGlobalEventNotification) {
    io.to(room.id).emit('global event started', room.state.turnInfo.lastGlobalEventNotification);
    delete room.state.turnInfo.lastGlobalEventNotification;
  }
  if (room.state.turnInfo.lastRareTraitNotification) {
    io.to(room.id).emit('rare trait triggered', room.state.turnInfo.lastRareTraitNotification);
    delete room.state.turnInfo.lastRareTraitNotification;
  }
};

// Synchronise the ordinary turn timer with the current turn owner.
// Starts a fresh full interval only when the active turn has actually transitioned to another player
// (or restores remaining time after a trade pause for the same player).
export const syncTurnTimer = (io: AppServer, room: Room): void => {
  flushGameNotifications(io, room);
  if (!hasActiveTrades(room) && room.tradeTimers && room.tradeTimers.size > 0) {
    clearAllTradeTimers(room);
  }
  if (!room.state.boardState.gameStarted) {
    clearRoomTimers(room);
    return;
  }
  if (room.state.boardState.winner) {
    clearAllGameTimers(room);
    return;
  }
  if (room.state.boardState.auction) {
    pauseTurnTimer(room);
    return;
  }
  if (room.state.turnInfo.pendingDebtResolution || room.state.turnInfo.pendingLoanPayment) {
    pauseTurnTimer(room);
    return;
  }
  if (hasActiveTrades(room)) {
    pauseTurnTimer(room);
    return;
  }
  const currentId = room.state.boardState.currentPlayer.id;
  if (room.activeTurnPlayerId !== currentId) {
    if (
      room.pausedTurnPlayerId === currentId
      && typeof room.pausedTurnRemainingMs === 'number'
    ) {
      const remaining = room.pausedTurnRemainingMs;
      startTurnTimer(io, room, remaining);
    } else {
      startTurnTimer(io, room);
    }
  }
};

// Finalise the current auction, clear its countdown, and resume the normal game turn timer.
export const endAuction = (io: AppServer, room: Room): void => {
  clearRoomTimers(room);
  if (!room.state.boardState.auction) return;
  finalizeAuction(room.state);
  checkBalance(room.state, false);
  // Synchronize timer / global event / winner cleanup before broadcasting so clients receive fresh turnEndsAt.
  syncTurnTimer(io, room);
  io.to(room.id).emit('update', room.state);
};

// Ensure the auction countdown interval is running when duration > 0.
export const ensureAuctionTimer = (io: AppServer, room: Room): void => {
  if (room.auctionTimer) return;
  const { auction } = room.state.boardState;
  if (!auction) return;
  const duration = getPartyTurnDuration(room.state, room);
  if (duration <= 0) return;

  room.auctionTimer = setInterval(() => {
    const currentAuction = room.state.boardState.auction;
    if (!currentAuction) {
      clearRoomTimers(room);
      return;
    }

    currentAuction.timer -= 1;
    if (currentAuction.timer <= 0) {
      // Upon expiration of the active timer, execute permanent pass for the current participant.
      if (currentAuction.currentTurn) {
        // Dynamic duration: host updates during party/auction do not disrupt the current participant's
        // running countdown, but subsequent participants and rounds receive the updated room setting.
        const nextDuration = getPartyTurnDuration(room.state, room);
        const result = passAuctionBid(room.state, currentAuction.currentTurn, nextDuration);
        if (result.shouldEndAuction) {
          endAuction(io, room);
          return;
        }
        if (nextDuration <= 0 && room.auctionTimer) {
          clearInterval(room.auctionTimer);
          room.auctionTimer = undefined;
        }
      } else {
        endAuction(io, room);
        return;
      }
    }
    io.to(room.id).emit('update', room.state);
  }, 1000);
};

// Start a sequential auction for `tileID`.
// The regular turn timer is paused immediately to prevent parallel timers.
// Each participant receives the configured party duration (or no auto-pass if disabled).
export const beginAuction = (
  io: AppServer,
  room: Room,
  tileID: number,
  decliningPlayerId?: string,
): void => {
  // Clear any existing timers first to guarantee zero parallel timers.
  clearRoomTimers(room);

  const duration = getPartyTurnDuration(room.state, room);
  startAuction(room.state, tileID, decliningPlayerId, duration);

  if (!room.state.boardState.auction) {
    syncTurnTimer(io, room);
    io.to(room.id).emit('update', room.state);
    return;
  }

  io.to(room.id).emit('update', room.state);
  ensureAuctionTimer(io, room);
};

export function registerAuctionHandlers(io: AppServer, socket: AppSocket): void {
  // The current player declined to buy the tile they landed on — auction it.
  socket.on('decline property', () => {
    const room = getRoom(socket.data.roomId);
    if (!room) return;
    const { state } = room;
    if (!isGameActive(state)) return;
    const playerId = getSocketPlayerId(socket);
    const player = state.players[playerId];
    if (!player) return;
    if (state.boardState.currentPlayer.id !== playerId) return;
    if (!state.turnInfo.canBuyProp) return;
    if (state.boardState.auction) return;
    beginAuction(io, room, player.currentTile, playerId);
  });

  // Place a bid in the running sequential auction (current turn player only).
  socket.on('place bid', () => {
    const room = getRoom(socket.data.roomId);
    if (!room) return;
    const { state } = room;
    if (!isGameActive(state)) return;
    const duration = getPartyTurnDuration(state, room);
    const result = placeAuctionBid(state, getSocketPlayerId(socket), duration);
    if (!result.success) return;
    if (result.shouldEndAuction) {
      endAuction(io, room);
      return;
    }
    if (duration > 0 && !room.auctionTimer) {
      ensureAuctionTimer(io, room);
    } else if (duration <= 0 && room.auctionTimer) {
      clearInterval(room.auctionTimer);
      room.auctionTimer = undefined;
    }
    io.to(room.id).emit('update', state);
  });

  // Decline to bid (final refusal). The leader can also pass, keeping their highest bid.
  socket.on('pass bid', () => {
    const room = getRoom(socket.data.roomId);
    if (!room) return;
    const { state } = room;
    if (!isGameActive(state)) return;
    const duration = getPartyTurnDuration(state, room);
    const result = passAuctionBid(state, getSocketPlayerId(socket), duration);
    if (!result.success) return;
    if (result.shouldEndAuction) {
      endAuction(io, room);
      return;
    }
    if (duration > 0 && !room.auctionTimer) {
      ensureAuctionTimer(io, room);
    } else if (duration <= 0 && room.auctionTimer) {
      clearInterval(room.auctionTimer);
      room.auctionTimer = undefined;
    }
    io.to(room.id).emit('update', state);
  });
}
