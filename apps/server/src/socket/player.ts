import { randomUUID } from 'node:crypto';
import { sanitizeName, sendToLog, clearPlayerTrades, declareBankruptcy } from '../game';
import {
  DEBT_DISCONNECT_GRACE_MS,
  getOrCreateRoom,
  getRoom,
  deleteRoom,
  normalizeRoomId,
  getSocketPlayerId,
} from '../rooms';
import type { AppServer, AppSocket } from './types';
import { clearAllGameTimers, endAuction, syncTurnTimer } from './auction';

export function registerPlayerHandlers(io: AppServer, socket: AppSocket): void {
  // A player joins a room. This is the only handler that runs before the socket
  // has a room; every other handler resolves the room from `socket.data.roomId`.
  socket.on('new player', (rawName, rawRoomId) => {
    const { id } = socket;
    const roomId = normalizeRoomId(rawRoomId);
    // `join` may return a promise; we don't need to await it before continuing.
    void socket.join(roomId);
    void socket.join(id);
    socket.data.roomId = roomId;
    socket.data.playerId = id;
    const room = getOrCreateRoom(roomId);
    const { state } = room;

    // Ignore duplicate registrations from the same socket (e.g. a resend).
    if (state.players[id]) {
      io.to(roomId).emit('update', state);
      return;
    }

    const newName = sanitizeName(rawName) || 'Player';
    if (!state.boardState.gameStarted) {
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
    } else {
      sendToLog(state, `${newName}, игра уже началась — присоединиться нельзя!`);
    }
    io.to(roomId).emit('update', state);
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

    session.socketId = socket.id;
    session.connected = true;
    delete session.disconnectedAt;
    socket.data.roomId = room.id;
    socket.data.playerId = session.playerId;
    void socket.join(room.id);
    void socket.join(session.playerId);

    player.connected = true;
    if (room.debtGraceTimer && room.state.turnInfo.pendingDebtResolution?.debtorId === session.playerId) {
      clearTimeout(room.debtGraceTimer);
      room.debtGraceTimer = undefined;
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
