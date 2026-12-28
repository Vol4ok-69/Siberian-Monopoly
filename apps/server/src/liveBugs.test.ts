import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  COUNTER_OFFER_TIMEOUT_SECONDS,
  JAIL_TILE_INDEX,
  type GameState,
  type Player,
} from '@monopoly/shared';
import {
  handleJailRoll,
  settleDebt,
  createTradeOffer,
} from './game';
import { createServer } from './createServer';
import { registerSocketHandlers } from './socket';
import { getRoom, deleteRoom, type Room } from './rooms';
import { startTurnTimer, clearAllGameTimers } from './socket/auction';
import { scheduleTradeTimeout } from './socket/trade';
import { io as ioc, type Socket as ClientSocket } from 'socket.io-client';

const makePlayer = (name: string, overrides: Partial<Player> = {}): Player => ({
  name,
  color: name === 'p1' ? 'red' : 'blue',
  accountBalance: 1500,
  currentTile: 0,
  isJail: false,
  jailRounds: 0,
  getOutOfJailCards: 0,
  activeLoan: null,
  ...overrides,
});

const makeState = (players: Player[], currentId = players[0]?.name ?? ''): GameState => ({
  boardState: {
    gameStarted: true,
    players: players.map((p) => p.name),
    finishedPlayers: {},
    currentPlayer: { id: currentId, hasMoved: false },
    logs: [],
    diceValue: { dice1: 0, dice2: 0 },
    ownedProps: {},
    openMarket: {},
    winner: null,
    auction: null,
    restFund: 0,
    turnDuration: 30,
    accelerationTier: 0,
    currentRentTax: 0,
    roundCount: 0,
    activeGlobalEvent: null,
    chatMessages: [],
  },
  players: Object.fromEntries(players.map((p) => [p.name, p])),
  turnInfo: {},
  activeTrades: {},
  loaded: true,
});

describe('Live bug fixes', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('escapes jail strictly from tile #10 on doubles and sets hasMoved = true', () => {
    const p1 = makePlayer('p1', { isJail: true, jailRounds: 0, currentTile: 27 });
    const p2 = makePlayer('p2');
    const state = makeState([p1, p2], 'p1');

    // Roll 3+3 = 6 -> must exit to (10 + 6) % 40 = 16, NOT (27 + 6) % 40 = 33
    handleJailRoll(state, 'p1', { dice1: 3, dice2: 3 });

    expect(p1.isJail).toBe(false);
    expect(p1.jailRounds).toBe(0);
    expect(p1.currentTile).toBe(JAIL_TILE_INDEX + 6);
    expect(state.boardState.currentPlayer.hasMoved).toBe(true);
  });

  it('releases jailed debtor from tile #10 on jail_fine settlement and resolves landing tile', () => {
    const p1 = makePlayer('p1', { isJail: true, jailRounds: 2, currentTile: 3, accountBalance: 20 });
    const p2 = makePlayer('p2');
    const state = makeState([p1, p2], 'p1');

    // 3rd attempt non-double 1+2 = 3 with insufficient balance opens jail_fine debt
    handleJailRoll(state, 'p1', { dice1: 1, dice2: 2 });
    expect(state.turnInfo.pendingDebtResolution?.reason).toBe('jail_fine');
    expect(p1.currentTile).toBe(JAIL_TILE_INDEX);

    // Raise money and settle debt -> lands on tile 13 (unowned company -> canBuyProp)
    p1.accountBalance = 100;
    const res = settleDebt(state, 'p1');
    expect(res.success).toBe(true);
    expect(p1.isJail).toBe(false);
    expect(p1.currentTile).toBe(JAIL_TILE_INDEX + 3);
    expect(state.boardState.currentPlayer.hasMoved).toBe(true);
    expect(state.turnInfo.pendingDebtResolution).toBeUndefined();
    expect(state.turnInfo.canBuyProp).toBe(true);
  });

  it('sets expiresAt and timer on initial pending trade offer', () => {
    const p1 = makePlayer('p1');
    const p2 = makePlayer('p2');
    const state = makeState([p1, p2], 'p1');
    const now = 1_700_000_000_000;

    const res = createTradeOffer(
      state,
      'p1',
      {
        targetPlayerId: 'p2',
        offeredMoney: 100,
        offeredPropertyIndices: [],
        requestedMoney: 50,
        requestedPropertyIndices: [],
      },
      now,
    );

    expect(res.success).toBe(true);
    expect(res.trade?.status).toBe('pending');
    expect(res.trade?.timer).toBe(COUNTER_OFFER_TIMEOUT_SECONDS);
    expect(res.trade?.expiresAt).toBe(now + COUNTER_OFFER_TIMEOUT_SECONDS * 1000);
  });

  it('auto-rolls dice when turn timer expires instead of skipping the turn', () => {
    vi.useFakeTimers();
    const { server, io } = createServer();
    registerSocketHandlers(io);
    const roomId = 'AUTORL';
    const room: Room = {
      id: roomId,
      state: makeState([makePlayer('p1'), makePlayer('p2')], 'p1'),
      colors: ['green', 'yellow'],
      turnDuration: 30,
    };

    try {
      startTurnTimer(io, room);
      expect(room.turnTimer).toBeDefined();
      expect(room.state.players.p1.currentTile).toBe(0);

      // Force deterministic dice roll of 3 + 4 = 7 via Math.random
      vi.spyOn(Math, 'random').mockReturnValue(0.5);
      vi.advanceTimersByTime(30_000);

      expect(room.state.players.p1.currentTile).toBeGreaterThan(0);
      expect(room.state.boardState.logs.some((l) => l.includes('автоматически бросает кости'))).toBe(true);
    } finally {
      clearAllGameTimers(room);
      void io.close();
      server.close();
    }
  });

  it('pauses turn timer during pending trade and resumes after 30s expiry', () => {
    vi.useFakeTimers();
    const { server, io } = createServer();
    registerSocketHandlers(io);
    const roomId = 'TRDPAU';
    const room: Room = {
      id: roomId,
      state: makeState([makePlayer('p1'), makePlayer('p2')], 'p1'),
      colors: ['green', 'yellow'],
      turnDuration: 30,
    };

    try {
      startTurnTimer(io, room);
      expect(room.turnTimer).toBeDefined();

      const res = createTradeOffer(room.state, 'p1', {
        targetPlayerId: 'p2',
        offeredMoney: 50,
        offeredPropertyIndices: [],
        requestedMoney: 25,
        requestedPropertyIndices: [],
      });
      expect(res.success).toBe(true);
      const tradeId = res.trade!.id;

      // Pausing timer and scheduling 30s trade timeout (mirrors socket handler)
      clearAllGameTimers(room);
      scheduleTradeTimeout(io, room, tradeId);
      startTurnTimer(io, room); // must NOT start because activeTrades is non-empty
      expect(room.turnTimer).toBeUndefined();
      expect(room.state.boardState.turnEndsAt).toBeNull();

      // Advance 30s -> trade auto-expires and turn timer resumes
      vi.advanceTimersByTime(COUNTER_OFFER_TIMEOUT_SECONDS * 1000);
      expect(room.state.activeTrades?.[tradeId]).toBeUndefined();
      expect(room.turnTimer).toBeDefined();
      expect(typeof room.state.boardState.turnEndsAt).toBe('number');
    } finally {
      clearAllGameTimers(room);
      void io.close();
      server.close();
    }
  });

  it('pauses turn timer over Socket.IO on trade offer and resumes on decline', async () => {
    const { server, io } = createServer();
    registerSocketHandlers(io);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const roomId = 'IOSPAU';

    const c1: ClientSocket = ioc(`http://127.0.0.1:${port}`, { forceNew: true });
    const c2: ClientSocket = ioc(`http://127.0.0.1:${port}`, { forceNew: true });

    try {
      await Promise.all([
        new Promise<void>((res) => c1.on('connect', res)),
        new Promise<void>((res) => c2.on('connect', res)),
      ]);

      const waitUpdate = (client: ClientSocket, predicate: (s: GameState) => boolean) =>
        new Promise<GameState>((resolve) => {
          const handler = (s: GameState) => {
            if (predicate(s)) {
              client.off('update', handler);
              resolve(s);
            }
          };
          client.on('update', handler);
        });

      const joinedFirst = waitUpdate(c1, (s) => Object.keys(s.players).length === 1);
      c1.emit('new player', 'Alice', roomId);
      await joinedFirst;

      const joinedBoth = waitUpdate(c1, (s) => Object.keys(s.players).length === 2);
      c2.emit('new player', 'Bob', roomId);
      await joinedBoth;

      const started = waitUpdate(c1, (s) => s.boardState.gameStarted);
      c1.emit('start game');
      const sStarted = await started;
      expect(typeof sStarted.boardState.turnEndsAt).toBe('number');

      const room = getRoom(roomId)!;
      const p1Id = c1.id!;
      const p2Id = c2.id!;
      room.state.boardState.currentPlayer.id = p1Id;

      const offered = waitUpdate(c1, (s) => Object.keys(s.activeTrades ?? {}).length === 1);
      c1.emit('trade offer', {
        targetPlayerId: p2Id,
        offeredMoney: 50,
        offeredPropertyIndices: [],
        requestedMoney: 0,
        requestedPropertyIndices: [],
      });
      const sOffered = await offered;
      const tradeId = Object.keys(sOffered.activeTrades!)[0];
      expect(sOffered.activeTrades![tradeId].expiresAt).toBeGreaterThan(Date.now());
      expect(sOffered.boardState.turnEndsAt).toBeNull();
      expect(room.turnTimer).toBeUndefined();

      const declined = waitUpdate(c1, (s) => Object.keys(s.activeTrades ?? {}).length === 0);
      c2.emit('trade decline', tradeId);
      const sDeclined = await declined;
      expect(typeof sDeclined.boardState.turnEndsAt).toBe('number');
      expect(room.turnTimer).toBeDefined();
    } finally {
      c1.close();
      c2.close();
      const activeRoom = getRoom(roomId);
      if (activeRoom) clearAllGameTimers(activeRoom);
      deleteRoom(roomId);
      void io.close();
      server.close();
    }
  });
});
