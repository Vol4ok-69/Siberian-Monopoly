import {
  sendToLog,
  nextTurn,
  rollDice,
  movePlayer,
  resolveTile,
  payPendingRent,
  handleJailRoll,
  buyProperty,
  resolveBookmakerBet,
  recordJailVisit,
} from '../game';
import { getRoom, getSocketPlayerId, isGameActive, type Room } from '../rooms';
import type { AppServer, AppSocket } from './types';
import {
  clearAllGameTimers,
  startTurnTimer,
  syncTurnTimer,
  startAccelerationTimer,
} from './auction';
import { JAIL_TILE_INDEX, PLAYER_COLORS, type TurnTimerSetting } from '@monopoly/shared';

// Execute a server-authoritative dice roll for `playerId` (used both by socket 'roll dice'
// and by automatic roll on turn timer expiration).
export function executePlayerRoll(
  io: AppServer,
  room: Room,
  playerId: string,
  options?: { autoByTimer?: boolean },
): boolean {
  const { state } = room;
  const player = state.players[playerId];
  // Authority guards: game running, sender's turn, not already rolled, not blocked on pending action.
  if (!player) return false;
  if (!state.boardState.gameStarted || state.boardState.winner) return false;
  if (state.boardState.currentPlayer.id !== playerId) return false;
  if (state.boardState.currentPlayer.hasMoved) return false;
  if (state.turnInfo.pendingBookmakerBet) return false;
  if (state.turnInfo.pendingRentPayment) return false;
  if (state.turnInfo.pendingRestAction) return false;
  if (state.turnInfo.pendingLoanPayment) return false;
  if (state.turnInfo.pendingDebtResolution) return false;

  const dice = rollDice();
  const diceResult = dice.dice1 + dice.dice2;

  if (player.isJail) {
    handleJailRoll(state, playerId, dice);
    syncTurnTimer(io, room);
    io.to(room.id).emit('update', state);
    return true;
  }

  const isDouble = dice.dice1 === dice.dice2;
  if (isDouble) {
    const count = (state.turnInfo.consecutiveDoubles ?? 0) + 1;
    if (count >= 3) {
      state.boardState.diceValue = dice;
      player.currentTile = JAIL_TILE_INDEX;
      player.isJail = true;
      player.jailRounds = 0;
      recordJailVisit(state, playerId);
      state.turnInfo.pendingDoubleRoll = false;
      delete state.turnInfo.consecutiveDoubles;
      sendToLog(state, `${player.name} выбросил 3-й дубль подряд (${dice.dice1}+${dice.dice2}) и отправляется в тюрьму!`);
      nextTurn(state);
      syncTurnTimer(io, room);
      io.to(room.id).emit('update', state);
      return true;
    }
    state.turnInfo.consecutiveDoubles = count;
    state.turnInfo.pendingDoubleRoll = true;
  } else {
    state.turnInfo.pendingDoubleRoll = false;
  }

  state.boardState.diceValue = dice;
  state.boardState.currentPlayer.hasMoved = true;
  sendToLog(
    state,
    `${player.name} выбросил ${diceResult}${isDouble ? ' (дубль!)' : ''}${options?.autoByTimer ? ' (авто-бросок)' : ''}!`,
  );
  movePlayer(state, playerId, diceResult);
  resolveTile(state, playerId, diceResult);
  syncTurnTimer(io, room);
  io.to(room.id).emit('update', state);
  return true;
}

export function registerTurnHandlers(io: AppServer, socket: AppSocket): void {
  // Set party turn timer duration (host-only).
  socket.on('set turn timer', (duration: TurnTimerSetting) => {
    const room = getRoom(socket.data.roomId);
    if (!room) return;
    if (room.state.boardState.winner) return;
    if (room.hostId !== getSocketPlayerId(socket)) return;
    if (![0, 30, 60, 90, 120].includes(duration)) return;
    room.turnDuration = duration;
    room.state.boardState.turnDuration = duration;
    if (room.state.boardState.gameStarted && !room.state.boardState.auction) {
      syncTurnTimer(io, room);
    }
    io.to(room.id).emit('update', room.state);
  });

  // Start the game with optional party settings (host-only).
  socket.on('start game', (payload?: string | { turnDuration?: TurnTimerSetting }) => {
    const room = getRoom(socket.data.roomId);
    if (!room) return;
    if (room.hostId !== getSocketPlayerId(socket)) return;
    const { state } = room;
    if (state.boardState.gameStarted || state.boardState.winner) return;
    if (Object.keys(state.players).length < 2) return;

    if (payload && typeof payload === 'object' && typeof payload.turnDuration === 'number') {
      const dur = payload.turnDuration;
      if ([0, 30, 60, 90, 120].includes(dur)) {
        room.turnDuration = dur;
        state.boardState.turnDuration = dur;
      }
    } else if (typeof payload === 'string' && payload.trim() !== '') {
      try {
        const parsed: unknown = JSON.parse(payload);
        if (typeof parsed === 'object' && parsed !== null && 'turnDuration' in parsed) {
          const rawDuration = (parsed as Record<string, unknown>).turnDuration;
          if (typeof rawDuration === 'number' && [0, 30, 60, 90, 120].includes(rawDuration)) {
            room.turnDuration = rawDuration;
            state.boardState.turnDuration = rawDuration;
          }
        }
      } catch {
        const num = Number(payload);
        if ([0, 30, 60, 90, 120].includes(num)) {
          room.turnDuration = num;
          state.boardState.turnDuration = num;
        }
      }
    }

    state.boardState.gameStarted = true;
    state.boardState.gameStartTime = Date.now();
    state.boardState.accelerationTier = 0;
    state.boardState.currentRentTax = 0;
    state.boardState.roundCount = 0;
    // Fisher-Yates shuffle for fair random turn order (spec section 8.9).
    const order = [...Object.keys(state.players)];
    for (let i = order.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    state.boardState.players = order;
    sendToLog(state, 'Игра началась! Удачи игрокам!');
    nextTurn(state);
    startTurnTimer(io, room);
    startAccelerationTimer(io, room);
    io.to(room.id).emit('update', state);
  });

  // Restart a finished game back to the lobby (host-only rematch).
  socket.on('restart game', () => {
    const room = getRoom(socket.data.roomId);
    if (!room) return;
    if (room.hostId !== getSocketPlayerId(socket)) return;
    const { state } = room;
    if (!state.boardState.winner) return;

    clearAllGameTimers(room);
    room.warnedAccelerationTiers?.clear();

    // Reset living players.
    for (const player of Object.values(state.players)) {
      player.accountBalance = 1500;
      player.currentTile = 0;
      player.isJail = false;
      player.jailRounds = 0;
      player.getOutOfJailCards = 0;
      player.activeLoan = null;
      player.temporaryEffects = [];
    }

    // Restore eliminated players who still have an active connected session.
    if (room.sessions) {
      for (const session of room.sessions.values()) {
        if (!session.connected) continue;
        const finished = state.boardState.finishedPlayers[session.playerId];
        if (!finished || state.players[session.playerId]) continue;
        state.players[session.playerId] = {
          name: finished.name,
          currentTile: 0,
          color: finished.color,
          accountBalance: 1500,
          isJail: false,
          jailRounds: 0,
          getOutOfJailCards: 0,
          activeLoan: null,
          connected: true,
          temporaryEffects: [],
        };
      }
    }

    const usedColors = new Set(Object.values(state.players).map((p) => p.color));
    room.colors = PLAYER_COLORS.filter((c) => !usedColors.has(c));

    state.boardState.roomId = room.id;
    state.boardState.hostId = room.hostId;
    state.boardState.gameStarted = false;
    state.boardState.winner = null;
    state.boardState.ownedProps = {};
    state.boardState.openMarket = {};
    state.boardState.auction = null;
    state.boardState.restFund = 0;
    state.boardState.activeGlobalEvent = null;
    state.boardState.accelerationTier = 0;
    state.boardState.currentRentTax = 0;
    state.boardState.roundCount = 0;
    state.boardState.turnEndsAt = null;
    state.boardState.gameStartTime = undefined;
    state.boardState.stats = undefined;
    state.boardState.diceValue = { dice1: 0, dice2: 0 };
    state.boardState.currentPlayer = { id: '', hasMoved: false };
    state.boardState.finishedPlayers = {};
    state.boardState.players = Object.keys(state.players);
    state.turnInfo = {};
    state.activeTrades = {};

    sendToLog(state, 'Хост запустил новую игру (реванш). Ожидание старта в лобби.');
    io.to(room.id).emit('update', state);
  });

  // Roll the dice (server-authoritative). The server generates the dice, moves
  // the player, and resolves the landed tile — the client only asks to roll.
  socket.on('roll dice', () => {
    const room = getRoom(socket.data.roomId);
    if (!room) return;
    executePlayerRoll(io, room, getSocketPlayerId(socket));
  });

  // Buy the property the player is standing on. Only the current player may buy,
  // only on a tile flagged buyable this turn, and only if they can afford it.
  socket.on('buy property', () => {
    const room = getRoom(socket.data.roomId);
    if (!room) return;
    const { state } = room;
    if (!isGameActive(state)) return;
    const playerId = getSocketPlayerId(socket);
    const player = state.players[playerId];
    if (!player) return;
    if (state.boardState.currentPlayer.id !== playerId) return;
    if (state.turnInfo.pendingBookmakerBet) return;
    if (state.turnInfo.pendingRentPayment) return;
    if (state.turnInfo.pendingRestAction) return;
    if (state.turnInfo.pendingLoanPayment) return;
    if (state.turnInfo.pendingDebtResolution) return;
    const result = buyProperty(state, playerId);
    if (!result.success) {
      io.to(room.id).emit('update', state);
      return;
    }
    syncTurnTimer(io, room);
    io.to(room.id).emit('update', state);
  });

  // Manual rent confirmation by the current player.
  socket.on('pay rent', () => {
    const room = getRoom(socket.data.roomId);
    if (!room) return;
    const { state } = room;
    const id = getSocketPlayerId(socket);
    if (!state.boardState.gameStarted || state.boardState.winner) return;
    if (state.boardState.currentPlayer.id !== id) return;
    if (!state.turnInfo.pendingRentPayment) return;
    if (!payPendingRent(state, id)) return;
    syncTurnTimer(io, room);
    io.to(room.id).emit('update', state);
  });

  // Mandatory bet at a bookmaker (predicting dice sum 2..12).
  socket.on('bookmaker bet', (payload) => {
    const room = getRoom(socket.data.roomId);
    if (!room) return;
    const { state } = room;
    const id = getSocketPlayerId(socket);
    if (!state.boardState.gameStarted || state.boardState.winner) return;
    if (state.boardState.currentPlayer.id !== id) return;
    if (!state.turnInfo.pendingBookmakerBet) return;
    if (!payload || typeof payload.targetSum !== 'number') return;
    const hadExistingRoll = Boolean(state.turnInfo.bookmakerDiceRoll);
    const result = resolveBookmakerBet(state, id, payload.targetSum);
    if (!hadExistingRoll && result.dice) {
      const playerName = state.players[id]?.name ?? 'Игрок';
      const diceSum = result.diceSum ?? (result.dice.dice1 + result.dice.dice2);
      const summary = result.cancelled
        ? 'Редкая особенность – ставка отменена'
        : result.won
          ? `Выпало ${diceSum} – выигрыш $${result.payout ?? 0}`
          : `Выпало ${diceSum} – ставка $${result.betAmount ?? 0} проиграна`;
      io.to(room.id).emit('mini dice result', {
        kind: 'bookmaker',
        playerId: id,
        playerName,
        dice: [result.dice.dice1, result.dice.dice2],
        targetLabel: `Прогноз: ${payload.targetSum}`,
        won: Boolean(result.won),
        cancelled: Boolean(result.cancelled),
        summary,
      });
    }
    if (!result.success) {
      if (state.turnInfo.pendingDebtResolution) {
        syncTurnTimer(io, room);
        io.to(room.id).emit('update', state);
      }
      return;
    }
    syncTurnTimer(io, room);
    io.to(room.id).emit('update', state);
  });
}
