import { randomUUID } from 'node:crypto';
import { PLAYER_COLORS } from '@monopoly/shared';
import {
  sanitizeName,
  sendToLog,
  clearPlayerTrades,
  declareBankruptcy,
  getNextAuctionTurn,
  passAuctionBid,
  payPendingRent,
  resolveBookmakerTimeout,
  resolveRestTimeout,
  nextTurn,
} from '../game';
import {
  DEBT_DISCONNECT_GRACE_MS,
  EMPTY_ROOM_CLEANUP_MS,
  getOrCreateRoom,
  getRoom,
  deleteRoom,
  normalizeRoomId,
  getSocketPlayerId,
  isGameActive,
} from '../rooms';
import type { AppServer, AppSocket } from './types';
import {
  beginAuction,
  clearAllGameTimers,
  endAuction,
  getPartyTurnDuration,
  syncTurnTimer,
} from './auction';

export function registerPlayerHandlers(io: AppServer, socket: AppSocket): void {
  // A player joins a room. This is the only handler that runs before the socket
  // has a room; every other handler resolves the room from `socket.data.roomId`.
  socket.on('new player', (rawName, rawRoomId) => {
    // Ignore repeat joins from an already attached socket (prevents room-switch hijack).
    if (socket.data.roomId) return;

    const { id } = socket;
    const roomId = normalizeRoomId(rawRoomId);
    const room = getOrCreateRoom(roomId);
    const { state } = room;

    // Ignore duplicate registrations from the same socket (e.g. a resend).
    if (state.players[id]) {
      io.to(roomId).emit('update', state);
      return;
    }

    // Refuse late joiners or players beyond the 6-player limit without joining the room or logging.
    if (state.boardState.gameStarted || Object.keys(state.players).length >= 6) {
      return;
    }

    // `join` may return a promise; we don't need to await it before continuing.
    void socket.join(roomId);
    void socket.join(id);
    socket.data.roomId = roomId;
    socket.data.playerId = id;

    const newName = sanitizeName(rawName) || 'Игрок';
    if (!room.hostId) {
      room.hostId = id;
    }
    state.boardState.hostId = room.hostId;
    const color = room.colors.pop() ?? 'grey';
    state.players[id] = {
      name: newName,
      currentTile: 0,
      color,
      accountBalance: 1500,
      isJail: false,
      jailRounds: 0,
      getOutOfJailCards: 0,
      activeLoan: null,
      connected: true,
      temporaryEffects: [],
    };
    if (!room.sessions) room.sessions = new Map();
    const sessionToken = randomUUID();
    room.sessions.set(sessionToken, {
      sessionToken,
      playerId: id,
      socketId: id,
      roomId,
      name: newName,
      color,
      connected: true,
    });
    socket.emit('session assigned', { sessionToken, playerId: id, roomId });
    sendToLog(state, `${newName} присоединился к игре (цвет: ${color}).`);
    state.boardState.players = Object.keys(state.players);
    io.to(roomId).emit('update', state);
  });

  // Select a free token color while in the lobby.
  socket.on('select color', (color) => {
    const room = getRoom(socket.data.roomId);
    if (!room) return;
    const { state } = room;
    if (state.boardState.gameStarted) return;
    if (typeof color !== 'string') return;
    if (!(PLAYER_COLORS as readonly string[]).includes(color)) return;
    const playerId = getSocketPlayerId(socket);
    const player = state.players[playerId];
    if (!player) return;
    if (player.color === color) return;
    const colorTaken = Object.entries(state.players).some(
      ([id, p]) => id !== playerId && p.color === color,
    );
    if (colorTaken) return;

    const oldColor = player.color;
    room.colors = room.colors.filter((c) => c !== color);
    if ((PLAYER_COLORS as readonly string[]).includes(oldColor) && !room.colors.includes(oldColor)) {
      room.colors.push(oldColor);
    }
    player.color = color;
    if (room.sessions) {
      for (const session of room.sessions.values()) {
        if (session.playerId === playerId) {
          session.color = color;
        }
      }
    }
    io.to(room.id).emit('update', state);
  });

  // Host-only: force skip the turn/decision of a disconnected player.
  socket.on('host force skip', (targetPlayerId) => {
    const room = getRoom(socket.data.roomId);
    if (!room) return;
    const { state } = room;
    if (!isGameActive(state)) return;
    if (room.hostId !== getSocketPlayerId(socket)) return;
    if (typeof targetPlayerId !== 'string' || !Object.prototype.hasOwnProperty.call(state.players, targetPlayerId)) {
      return;
    }
    if (state.players[targetPlayerId].connected !== false) return;

    const targetName = state.players[targetPlayerId].name;
    if (state.boardState.auction?.currentTurn === targetPlayerId) {
      if (room.disconnectActionTimer) {
        clearTimeout(room.disconnectActionTimer);
        room.disconnectActionTimer = undefined;
      }
      const res = passAuctionBid(state, targetPlayerId, getPartyTurnDuration(state, room));
      sendToLog(state, `Хост пропустил ход отключённого игрока ${targetName}.`);
      if (res.shouldEndAuction) {
        endAuction(io, room);
        return;
      }
      io.to(room.id).emit('update', state);
      return;
    }

    if (state.boardState.currentPlayer.id === targetPlayerId) {
      if (room.disconnectActionTimer) {
        clearTimeout(room.disconnectActionTimer);
        room.disconnectActionTimer = undefined;
      }
      if (state.turnInfo.pendingBookmakerBet) {
        resolveBookmakerTimeout(state, targetPlayerId);
      } else if (state.turnInfo.pendingRentPayment) {
        payPendingRent(state, targetPlayerId);
      } else if (state.turnInfo.pendingRestAction) {
        resolveRestTimeout(state, targetPlayerId);
      } else if (state.turnInfo.canBuyProp) {
        sendToLog(state, `Хост пропустил ход отключённого игрока ${targetName}.`);
        beginAuction(io, room, state.players[targetPlayerId].currentTile, targetPlayerId);
        return;
      } else if (!state.turnInfo.pendingDebtResolution) {
        nextTurn(state);
      }
      sendToLog(state, `Хост пропустил ход отключённого игрока ${targetName}.`);
      syncTurnTimer(io, room);
      io.to(room.id).emit('update', state);
    }
  });

  // Host-only: kick a disconnected player from an active game (bankruptcy).
  socket.on('host kick player', (targetPlayerId) => {
    const room = getRoom(socket.data.roomId);
    if (!room) return;
    const { state } = room;
    if (!isGameActive(state)) return;
    if (room.hostId !== getSocketPlayerId(socket)) return;
    if (typeof targetPlayerId !== 'string' || !Object.prototype.hasOwnProperty.call(state.players, targetPlayerId)) {
      return;
    }
    if (state.players[targetPlayerId].connected !== false) return;

    const targetName = state.players[targetPlayerId].name;
    const wasAuctionTurn = state.boardState.auction?.currentTurn === targetPlayerId;
    let shouldFinishAuction = false;
    if (state.boardState.auction) {
      const { auction } = state.boardState;
      const nextTurnAfterKick = wasAuctionTurn
        ? getNextAuctionTurn(
          state.boardState.players,
          targetPlayerId,
          auction.active.filter((id) => id !== targetPlayerId),
        )
        : auction.currentTurn;
      auction.active = auction.active.filter((id) => id !== targetPlayerId);
      auction.passed = auction.passed.filter((id) => id !== targetPlayerId);
      if (auction.highestBidder === targetPlayerId) {
        auction.highestBidder = null;
        auction.highestBidderName = null;
        auction.highestBid = 0;
      }
      if (
        auction.active.length === 0
        || (auction.highestBidder && auction.active.length === 1 && auction.active[0] === auction.highestBidder)
      ) {
        shouldFinishAuction = true;
      } else {
        auction.currentTurn = nextTurnAfterKick;
      }
    }

    if (room.debtGraceTimer && state.turnInfo.pendingDebtResolution?.debtorId === targetPlayerId) {
      clearTimeout(room.debtGraceTimer);
      room.debtGraceTimer = undefined;
    }
    if (
      room.disconnectActionTimer
      && (state.boardState.currentPlayer.id === targetPlayerId || wasAuctionTurn)
    ) {
      clearTimeout(room.disconnectActionTimer);
      room.disconnectActionTimer = undefined;
    }

    declareBankruptcy(state, targetPlayerId, { forceByHost: true, skipNextTurn: shouldFinishAuction });
    if (state.boardState.winner) {
      state.boardState.auction = null;
    }
    sendToLog(state, `Хост исключил отключённого игрока ${targetName} из партии.`);
    if (!state.boardState.winner && shouldFinishAuction && state.boardState.auction) {
      endAuction(io, room);
      return;
    }
    syncTurnTimer(io, room);
    io.to(room.id).emit('update', state);
  });

  // Reconnect a player using their server-issued sessionToken.
  socket.on('reconnect player', (payload) => {
    if (!payload || typeof payload.sessionToken !== 'string' || typeof payload.roomId !== 'string') return;
    const roomId = normalizeRoomId(payload.roomId);
    const room = getRoom(roomId);
    if (!room) return;
    const session = room.sessions?.get(payload.sessionToken);
    if (!session) return;
    const player = room.state.players[session.playerId];
    if (!player) return;

    // Detach/disconnect previous socket when reclaiming the session (e.g. duplicated browser tab).
    const prevSocketId = session.socketId;
    session.socketId = socket.id;
    session.connected = true;
    delete session.disconnectedAt;
    if (prevSocketId && prevSocketId !== socket.id) {
      const prevSocket = io.sockets.sockets.get(prevSocketId);
      if (prevSocket) {
        prevSocket.data.roomId = undefined;
        prevSocket.data.playerId = undefined;
        prevSocket.disconnect(true);
      }
    }

    socket.data.roomId = room.id;
    socket.data.playerId = session.playerId;
    void socket.join(room.id);
    void socket.join(session.playerId);

    player.connected = true;
    if (room.emptyRoomTimer) {
      clearTimeout(room.emptyRoomTimer);
      room.emptyRoomTimer = undefined;
    }
    if (room.debtGraceTimer && room.state.turnInfo.pendingDebtResolution?.debtorId === session.playerId) {
      clearTimeout(room.debtGraceTimer);
      room.debtGraceTimer = undefined;
    }
    if (
      room.disconnectActionTimer
      && (room.state.boardState.currentPlayer.id === session.playerId
        || room.state.boardState.auction?.currentTurn === session.playerId)
    ) {
      clearTimeout(room.disconnectActionTimer);
      room.disconnectActionTimer = undefined;
    }
    sendToLog(room.state, `${player.name} переподключился к игре.`);
    socket.emit('session assigned', {
      sessionToken: session.sessionToken,
      playerId: session.playerId,
      roomId: room.id,
    });
    io.to(room.id).emit('update', room.state);
  });

  // A player disconnects.
  socket.on('disconnect', () => {
    const room = getRoom(socket.data.roomId);
    if (!room) return;
    const { state } = room;
    const playerId = getSocketPlayerId(socket);

    // During an active game, preserve player slot and properties for session reconnect.
    if (state.boardState.gameStarted && !state.boardState.winner && state.players[playerId]) {
      // Ignore disconnects from superseded sockets after session moved to another tab.
      if (room.sessions) {
        let isStaleSocket = false;
        for (const session of room.sessions.values()) {
          if (session.playerId === playerId && session.socketId !== socket.id) {
            isStaleSocket = true;
            break;
          }
        }
        if (isStaleSocket) return;
      }

      state.players[playerId].connected = false;
      if (room.sessions) {
        for (const session of room.sessions.values()) {
          if (session.playerId === playerId) {
            session.connected = false;
            session.disconnectedAt = Date.now();
          }
        }
      }
      sendToLog(state, `${state.players[playerId].name} отключился (слот сохранён для переподключения).`);

      // Schedule room cleanup if every living player has disconnected.
      const allDisconnected = Object.values(state.players).every((p) => p.connected === false);
      if (allDisconnected) {
        if (room.emptyRoomTimer) clearTimeout(room.emptyRoomTimer);
        room.emptyRoomTimer = setTimeout(() => {
          room.emptyRoomTimer = undefined;
          const stillAllOff = Object.values(room.state.players).every((p) => p.connected === false);
          if (stillAllOff) {
            clearAllGameTimers(room);
            deleteRoom(room.id);
          }
        }, EMPTY_ROOM_CLEANUP_MS);
      }

      if (state.turnInfo.pendingDebtResolution?.debtorId === playerId) {
        if (room.debtGraceTimer) {
          clearTimeout(room.debtGraceTimer);
        }
        room.debtGraceTimer = setTimeout(() => {
          room.debtGraceTimer = undefined;
          if (!room.state.boardState.gameStarted || room.state.boardState.winner) return;
          if (room.state.turnInfo.pendingDebtResolution?.debtorId !== playerId) return;
          if (room.state.players[playerId]?.connected !== false) return;
          const res = declareBankruptcy(room.state, playerId);
          if (res.success) {
            syncTurnTimer(io, room);
            io.to(room.id).emit('update', room.state);
          }
        }, DEBT_DISCONNECT_GRACE_MS);
      } else if (
        getPartyTurnDuration(state, room) === 0
        && (state.boardState.currentPlayer.id === playerId || state.boardState.auction?.currentTurn === playerId)
      ) {
        if (room.disconnectActionTimer) clearTimeout(room.disconnectActionTimer);
        room.disconnectActionTimer = setTimeout(() => {
          room.disconnectActionTimer = undefined;
          if (!room.state.boardState.gameStarted || room.state.boardState.winner) return;
          if (room.state.players[playerId]?.connected !== false) return;
          if (room.state.boardState.auction?.currentTurn === playerId) {
            const res = passAuctionBid(room.state, playerId, 0);
            if (res.shouldEndAuction) {
              endAuction(io, room);
              return;
            }
            io.to(room.id).emit('update', room.state);
            return;
          }
          if (room.state.boardState.currentPlayer.id === playerId) {
            nextTurn(room.state);
            syncTurnTimer(io, room);
            io.to(room.id).emit('update', room.state);
          }
        }, DEBT_DISCONNECT_GRACE_MS);
      }

      io.to(room.id).emit('update', state);
      return;
    }

    if (state.players[playerId]) {
      const playerName = state.players[playerId].name;
      room.colors.push(state.players[playerId].color);
      sendToLog(state, `${playerName} покинул игру.`);
      delete state.players[playerId];
      for (let i = 0; i < 40; i++) {
        if (state.boardState.ownedProps[i] && state.boardState.ownedProps[i].id === playerId) {
          delete state.boardState.ownedProps[i];
        }
        if (state.boardState.openMarket[i] && state.boardState.openMarket[i].seller === playerId) {
          delete state.boardState.openMarket[i];
        }
      }
    }
    if (state.boardState.finishedPlayers[playerId]) {
      room.colors.push(state.boardState.finishedPlayers[playerId].color);
      delete state.boardState.finishedPlayers[playerId];
    }
    if (room.sessions) {
      for (const [token, session] of room.sessions.entries()) {
        if (session.playerId === playerId) {
          room.sessions.delete(token);
        }
      }
    }
    state.boardState.players = Object.keys(state.players);
    clearPlayerTrades(state, playerId);
    if (room.hostId === playerId) {
      room.hostId = state.boardState.players[0];
      state.boardState.hostId = room.hostId;
    }

    // Drop the room entirely once no players remain.
    if (state.boardState.players.length === 0) {
      clearAllGameTimers(room);
      deleteRoom(room.id);
      return;
    }

    // Remove the departed player from any running auction; end it if it collapses.
    const { auction } = state.boardState;
    if (auction) {
      auction.active = auction.active.filter((activeId) => activeId !== playerId);
      auction.passed = auction.passed.filter((passedId) => passedId !== playerId);
      if (auction.highestBidder === playerId) {
        // The leader left: drop their bid and re-open the floor.
        auction.highestBidder = null;
        auction.highestBidderName = null;
        auction.highestBid = 0;
        auction.passed = [];
      }
      const stillToAct = auction.active.filter(
        (id) => id !== auction.highestBidder && !auction.passed.includes(id),
      );
      if (auction.active.length <= 1 || stillToAct.length === 0) {
        endAuction(io, room);
        return;
      }
    }
    io.to(room.id).emit('update', state);
  });
}
