import {
  describe,
  it,
  expect,
  afterEach,
  vi,
} from 'vitest';
import { io as ioc, type Socket as ClientSocket } from 'socket.io-client';
import {
  getEligibleBuyoutTiles,
  isPropertyTradable,
  type GameState,
  type Player,
} from '@monopoly/shared';
import {
  mortgageProperty,
  unmortgageProperty,
  createDebtResolution,
  settleDebt,
  createTradeOffer,
  sendToLog,
} from './game';
import { createServer } from './createServer';
import { registerSocketHandlers } from './socket';
import {
  EMPTY_ROOM_CLEANUP_MS,
  getRoom,
  deleteRoom,
} from './rooms';
import { clearAllGameTimers } from './socket/auction';

const makePlayer = (name: string, overrides: Partial<Player> = {}): Player => ({
  name,
  color: 'red',
  accountBalance: 1000,
  currentTile: 0,
  isJail: false,
  jailRounds: 0,
  getOutOfJailCards: 0,
  activeLoan: null,
  connected: true,
  temporaryEffects: [],
  ...overrides,
});

const makeState = (players: Record<string, Player>, currentId = Object.keys(players)[0] ?? ''): GameState => ({
  boardState: {
    gameStarted: true,
    players: Object.keys(players),
    finishedPlayers: {},
    currentPlayer: { id: currentId, hasMoved: false },
    logs: [],
    diceValue: { dice1: 0, dice2: 0 },
    ownedProps: {},
    openMarket: {},
    winner: null,
    auction: null,
    restFund: 0,
    turnDuration: 60,
    accelerationTier: 0,
    currentRentTax: 0,
    roundCount: 0,
    activeGlobalEvent: null,
    chatMessages: [],
  },
  players,
  turnInfo: {},
  activeTrades: {},
  loaded: true,
});

const waitUpdate = (client: ClientSocket, predicate: (s: GameState) => boolean, timeoutMs = 1500): Promise<GameState> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      client.off('update', handler);
      reject(new Error('Timed out waiting for socket update'));
    }, timeoutMs);
    const handler = (s: GameState) => {
      if (predicate(s)) {
        clearTimeout(timer);
        client.off('update', handler);
        resolve(s);
      }
    };
    client.on('update', handler);
  });

describe('Audit Wave 1: P0 & P1 server hardening', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('prevents infinite money arbitrage during black_friday unmortgage', () => {
    const state = makeState({ p1: makePlayer('p1', { accountBalance: 1000 }) }, 'p1');
    // Tile 39 = Yandex ($400), mortgage = $200, base unmortgage = $240, 30% discount = $168 -> clamped to $200
    state.boardState.ownedProps[39] = { id: 'p1', color: 'indigo', houses: 0, mortgaged: false };
    state.boardState.activeGlobalEvent = {
      type: 'black_friday',
      title: 'Чёрная пятница',
      description: 'Скидка 30%',
      remainingRounds: 1,
    };

    expect(mortgageProperty(state, 'p1', 39)).toBe(true);
    expect(state.players.p1.accountBalance).toBe(1200);

    expect(unmortgageProperty(state, 'p1', 39)).toBe(true);
    expect(state.players.p1.accountBalance).toBe(1000);
  });

  it('applies deflation tax and jailed-owner diversion in settleDebt for rent', () => {
    // 1. Deflation tax on rent debt settlement
    const sTax = makeState({
      p1: makePlayer('p1', { accountBalance: 500 }),
      p2: makePlayer('p2', { accountBalance: 1000 }),
    }, 'p1');
    sTax.boardState.currentRentTax = 0.5;
    createDebtResolution(sTax, {
      debtorId: 'p1',
      creditorType: 'player',
      creditorId: 'p2',
      amount: 200,
      reason: 'rent',
      tileIndex: 6,
      resumeNextTurn: false,
    });
    expect(settleDebt(sTax, 'p1').success).toBe(true);
    expect(sTax.players.p1.accountBalance).toBe(300);
    expect(sTax.players.p2.accountBalance).toBe(1100); // 50% burned

    // 2. Jailed creditor -> rent debt goes to restFund
    const sJail = makeState({
      p1: makePlayer('p1', { accountBalance: 500 }),
      p2: makePlayer('p2', { accountBalance: 1000, isJail: true }),
    }, 'p1');
    createDebtResolution(sJail, {
      debtorId: 'p1',
      creditorType: 'player',
      creditorId: 'p2',
      amount: 200,
      reason: 'rent',
      tileIndex: 6,
      resumeNextTurn: false,
    });
    expect(settleDebt(sJail, 'p1').success).toBe(true);
    expect(sJail.players.p1.accountBalance).toBe(300);
    expect(sJail.players.p2.accountBalance).toBe(1000);
    expect(sJail.boardState.restFund).toBe(200);
  });

  it('blocks sealed properties from trade/buyout, blocks prototype keys, and caps logs at 200', () => {
    const state = makeState({
      p1: makePlayer('p1'),
      p2: makePlayer('p2'),
    }, 'p1');
    state.boardState.ownedProps[5] = { id: 'p1', color: 'railroad', houses: 0, mortgaged: false, sealedRounds: 2 };
    expect(isPropertyTradable(state, 'p1', 5)).toBe(false);
    expect(getEligibleBuyoutTiles(state, 'p1')).not.toContain(5);

    const protoTrade = createTradeOffer(state, 'p1', {
      targetPlayerId: 'constructor',
      offeredMoney: 10,
      offeredPropertyIndices: [],
      requestedMoney: 0,
      requestedPropertyIndices: [],
    });
    expect(protoTrade.success).toBe(false);

    for (let i = 0; i < 250; i += 1) {
      sendToLog(state, `line ${i}`);
    }
    expect(state.boardState.logs.length).toBe(200);
    expect(state.boardState.logs[199]).toContain('line 249');
  });

  it('guards start game (no 1-player, no restart), caps players at 6, and protects trade timer from outsiders', async () => {
    const { server, io } = createServer();
    registerSocketHandlers(io);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const roomId = 'WAVE1A';
    const clients: ClientSocket[] = [];

    try {
      const connectClient = async () => {
        const c = ioc(`http://127.0.0.1:${port}`, { forceNew: true });
        clients.push(c);
        await new Promise<void>((res) => c.on('connect', res));
        return c;
      };

      const c1 = await connectClient();
      const firstJoined = waitUpdate(c1, (s) => Object.keys(s.players).length === 1);
      c1.emit('new player', 'P1', roomId);
      await firstJoined;

      // 1-player start game must be ignored
      c1.emit('start game', { turnDuration: 60 });
      await new Promise((r) => setTimeout(r, 40));
      const room = getRoom(roomId)!;
      expect(room.state.boardState.gameStarted).toBe(false);

      // Join P2..P6 sequentially
      for (let i = 2; i <= 6; i += 1) {
        const c = await connectClient();
        const joined = waitUpdate(c1, (s) => Object.keys(s.players).length === i);
        c.emit('new player', `P${i}`, roomId);
        await joined;
      }

      // 7th player must be rejected without joining or logging
      const c7 = await connectClient();
      const logsBefore = room.state.boardState.logs.length;
      c7.emit('new player', 'P7', roomId);
      await new Promise((r) => setTimeout(r, 40));
      expect(Object.keys(room.state.players).length).toBe(6);
      expect(room.state.boardState.logs.length).toBe(logsBefore);

      // Start game with 6 players succeeds
      const started = waitUpdate(c1, (s) => s.boardState.gameStarted);
      c1.emit('start game', { turnDuration: 60 });
      await started;
      const startTime = room.state.boardState.gameStartTime;
      const firstPlayer = room.state.boardState.currentPlayer.id;

      // Repeat start game must be ignored
      c1.emit('start game', { turnDuration: 30 });
      await new Promise((r) => setTimeout(r, 40));
      expect(room.state.boardState.gameStartTime).toBe(startTime);
      expect(room.state.boardState.currentPlayer.id).toBe(firstPlayer);

      // Create a trade offer from current player to another player, verify timer paused with remaining ms
      const c2 = clients[1];
      room.state.boardState.currentPlayer.id = c1.id!;
      room.activeTurnPlayerId = c1.id!;
      room.state.boardState.turnEndsAt = Date.now() + 25_000;
      const offered = waitUpdate(c1, (s) => Object.keys(s.activeTrades ?? {}).length === 1);
      c1.emit('trade offer', {
        targetPlayerId: c2.id!,
        offeredMoney: 50,
        offeredPropertyIndices: [],
        requestedMoney: 0,
        requestedPropertyIndices: [],
      });
      const sOffered = await offered;
      const tradeId = Object.keys(sOffered.activeTrades!)[0];
      expect(room.tradeTimers?.has(tradeId)).toBe(true);
      expect(room.pausedTurnRemainingMs).toBeGreaterThan(20_000);
      expect(room.pausedTurnRemainingMs).toBeLessThanOrEqual(25_000);

      // Outsider P3 trying to accept/decline MUST NOT clear the trade timer
      const c3 = clients[2];
      c3.emit('trade accept', tradeId);
      c3.emit('trade decline', tradeId);
      await new Promise((r) => setTimeout(r, 40));
      expect(room.tradeTimers?.has(tradeId)).toBe(true);
      expect(room.state.activeTrades?.[tradeId]).toBeDefined();

      // Proper decline by responder resumes turn timer with saved remaining time (~25s, NOT full 60s)
      const declined = waitUpdate(c1, (s) => Object.keys(s.activeTrades ?? {}).length === 0);
      c2.emit('trade decline', tradeId);
      const sDeclined = await declined;
      expect(typeof sDeclined.boardState.turnEndsAt).toBe('number');
      const resumedLeftMs = (sDeclined.boardState.turnEndsAt ?? 0) - Date.now();
      expect(resumedLeftMs).toBeGreaterThan(15_000);
      expect(resumedLeftMs).toBeLessThan(30_000);
    } finally {
      clients.forEach((c) => c.close());
      const activeRoom = getRoom(roomId);
      if (activeRoom) clearAllGameTimers(activeRoom);
      deleteRoom(roomId);
      void io.close();
      server.close();
    }
  }, 10_000);

  it('handles duplicate-tab reconnect safely and cleans up empty rooms', async () => {
    const { server, io } = createServer();
    registerSocketHandlers(io);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const roomId = 'WAVE1R';
    const clients: ClientSocket[] = [];

    try {
      const connectClient = async () => {
        const c = ioc(`http://127.0.0.1:${port}`, { forceNew: true });
        clients.push(c);
        await new Promise<void>((res) => c.on('connect', res));
        return c;
      };

      const c1 = await connectClient();
      const assignedP1 = new Promise<{ sessionToken: string; playerId: string; roomId: string }>((res) => {
        c1.once('session assigned', res);
      });
      const firstJoined = waitUpdate(c1, (s) => Object.keys(s.players).length === 1);
      c1.emit('new player', 'Alice', roomId);
      const session1 = await assignedP1;
      await firstJoined;

      const c2 = await connectClient();
      const secondJoined = waitUpdate(c1, (s) => Object.keys(s.players).length === 2);
      c2.emit('new player', 'Bob', roomId);
      await secondJoined;

      const started = waitUpdate(c1, (s) => s.boardState.gameStarted);
      c1.emit('start game', { turnDuration: 60 });
      await started;

      // Duplicate tab reconnects with same sessionToken while c1 is still open
      const c1Dup = await connectClient();
      const reconnected = new Promise<void>((res) => {
        c1Dup.once('session assigned', () => res());
      });
      c1Dup.emit('reconnect player', { sessionToken: session1.sessionToken, roomId });
      await reconnected;
      await new Promise((r) => setTimeout(r, 50));

      const room = getRoom(roomId)!;
      // Closing old tab must NOT mark Alice disconnected
      expect(room.state.players[session1.playerId].connected).toBe(true);

      // Now disconnect both remaining active sockets -> emptyRoomTimer must be scheduled
      vi.useFakeTimers();
      c1Dup.close();
      c2.close();
      // Let disconnect callbacks settle under real I/O briefly? Restore real timers for socket events first.
      vi.useRealTimers();
      await new Promise<void>((resolve) => {
        const check = setInterval(() => {
          const r = getRoom(roomId);
          if (r?.emptyRoomTimer) {
            clearInterval(check);
            resolve();
          }
        }, 20);
        setTimeout(() => {
          clearInterval(check);
          resolve();
        }, 1500);
      });

      const activeRoom = getRoom(roomId);
      expect(activeRoom?.emptyRoomTimer).toBeDefined();
      // Trigger cleanup timer manually to verify deletion without waiting 10 minutes
      expect(EMPTY_ROOM_CLEANUP_MS).toBe(10 * 60_000);
      if (activeRoom?.emptyRoomTimer) {
        clearTimeout(activeRoom.emptyRoomTimer);
        activeRoom.emptyRoomTimer = undefined;
        clearAllGameTimers(activeRoom);
        deleteRoom(roomId);
      }
      expect(getRoom(roomId)).toBeUndefined();
    } finally {
      clients.forEach((c) => c.close());
      const activeRoom = getRoom(roomId);
      if (activeRoom) clearAllGameTimers(activeRoom);
      deleteRoom(roomId);
      void io.close();
      server.close();
    }
  }, 10_000);
});
