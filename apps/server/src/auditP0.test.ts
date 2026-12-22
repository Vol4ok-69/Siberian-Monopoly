import type { Server as HttpServer } from 'http';
import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  vi,
} from 'vitest';
import { io as Client, type Socket as ClientSocket } from 'socket.io-client';
import type { ChatMessage, GameState, Player } from '@monopoly/shared';
import { applyCard, handleJailRoll } from './game/tiles';
import { createServer } from './createServer';
import { registerSocketHandlers } from './socket';
import { deleteRoom, getRoom, DEBT_DISCONNECT_GRACE_MS } from './rooms';
import type { AppServer } from './socket/types';

const makeState = (): GameState => ({
  boardState: {
    gameStarted: true,
    players: [],
    finishedPlayers: {},
    currentPlayer: { id: '', hasMoved: false },
    logs: [],
    chatMessages: [],
    diceValue: { dice1: 1, dice2: 1 },
    ownedProps: {},
    openMarket: {},
    winner: null,
    auction: null,
    restFund: 0,
    turnDuration: 90,
    accelerationTier: 0,
    currentRentTax: 0,
    roundCount: 0,
    activeGlobalEvent: null,
  },
  players: {},
  turnInfo: {},
  activeTrades: {},
  loaded: true,
});

const addPlayer = (state: GameState, id: string, over: Partial<Player> = {}): Player => {
  const player: Player = {
    name: id,
    currentTile: 0,
    color: id === 'p1' ? 'red' : 'blue',
    accountBalance: 1500,
    isJail: false,
    jailRounds: 0,
    getOutOfJailCards: 0,
    activeLoan: null,
    connected: true,
    temporaryEffects: [],
    ...over,
  };
  state.players[id] = player;
  state.boardState.players = Object.keys(state.players);
  if (!state.boardState.currentPlayer.id) state.boardState.currentPlayer.id = id;
  return player;
};

describe('Audit P0: handleJailRoll resolves landing tile', () => {
  it('opens buy prompt when escaping jail by double onto an unowned tile', () => {
    const state = makeState();
    addPlayer(state, 'p1', { currentTile: 10, isJail: true, jailRounds: 0 });
    addPlayer(state, 'p2');

    // Double 1+1 = 2 -> lands on tile 12 (unowned company)
    handleJailRoll(state, 'p1', { dice1: 1, dice2: 1 });

    expect(state.players.p1.isJail).toBe(false);
    expect(state.players.p1.currentTile).toBe(12);
    expect(state.turnInfo.canBuyProp).toBe(true);
    expect(state.boardState.currentPlayer.id).toBe('p1');
  });

  it('triggers Rest action when escaping jail on 3rd failed roll onto tile 20', () => {
    const state = makeState();
    addPlayer(state, 'p1', { currentTile: 10, isJail: true, jailRounds: 2, accountBalance: 500 });
    addPlayer(state, 'p2');

    // 4+6 = 10 -> tile 20 (Rest)
    handleJailRoll(state, 'p1', { dice1: 4, dice2: 6 });

    expect(state.players.p1.isJail).toBe(false);
    expect(state.players.p1.currentTile).toBe(20);
    expect(state.players.p1.accountBalance).toBe(450);
    expect(state.boardState.restFund).toBe(50);
    expect(state.turnInfo.pendingRestAction).toBe(true);
    expect(state.boardState.currentPlayer.id).toBe('p1');
  });

  it('charges rent when escaping jail onto an owned tile', () => {
    const state = makeState();
    addPlayer(state, 'p1', { currentTile: 10, isJail: true, jailRounds: 0, accountBalance: 1000 });
    addPlayer(state, 'p2', { accountBalance: 1000 });
    state.boardState.ownedProps[14] = { id: 'p2', color: 'blue', houses: 0, mortgaged: false };

    // Double 2+2 = 4 -> lands on tile 14 (owned by p2)
    handleJailRoll(state, 'p1', { dice1: 2, dice2: 2 });

    expect(state.players.p1.isJail).toBe(false);
    expect(state.players.p1.currentTile).toBe(14);
    expect(state.players.p1.accountBalance).toBeLessThan(1000);
    expect(state.players.p2.accountBalance).toBeGreaterThan(1000);
    expect(state.boardState.currentPlayer.id).toBe('p2');
  });
});

describe('Audit P0: applyCard payEachPlayer / collectFromEachPlayer debt handling', () => {
  it('opens DEBT_RESOLUTION instead of going negative on payEachPlayer', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 30 });
    addPlayer(state, 'p2', { accountBalance: 1000 });
    addPlayer(state, 'p3', { accountBalance: 1000 });

    const res = applyCard(state, 'p1', {
      message: 'Выплата всем по $50',
      payEachPlayer: 50,
    });

    expect(res.delegatedTurn).toBe(true);
    expect(state.players.p1.accountBalance).toBe(30);
    expect(state.players.p2.accountBalance).toBe(1000);
    expect(state.players.p3.accountBalance).toBe(1000);
    expect(state.turnInfo.pendingDebtResolution?.debtorId).toBe('p1');
    expect(state.turnInfo.pendingDebtResolution?.amount).toBe(100);
  });

  it('opens DEBT_RESOLUTION instead of pushing opponent negative on collectFromEachPlayer', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 500 });
    addPlayer(state, 'p2', { accountBalance: 20 });
    addPlayer(state, 'p3', { accountBalance: 500 });

    const res = applyCard(state, 'p1', {
      message: 'Сбор со всех по $50',
      collectFromEachPlayer: 50,
    });

    expect(res.delegatedTurn).toBe(true);
    expect(state.players.p2.accountBalance).toBe(20);
    expect(state.players.p3.accountBalance).toBe(450);
    expect(state.players.p1.accountBalance).toBe(550);
    expect(state.turnInfo.pendingDebtResolution?.debtorId).toBe('p2');
    expect(state.turnInfo.pendingDebtResolution?.creditorId).toBe('p1');
    expect(state.turnInfo.pendingDebtResolution?.amount).toBe(50);
  });
});

describe('Audit P0: Socket.IO trading validation, chat escaping, and debt grace timer', () => {
  let io: AppServer;
  let server: HttpServer;
  let port: number;
  const ROOM = 'AUDIT-P0-ROOM';

  const connect = (): Promise<ClientSocket> =>
    new Promise((resolve) => {
      const c = Client(`http://127.0.0.1:${port}`, { forceNew: true });
      c.on('connect', () => resolve(c));
    });

  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  beforeAll(async () => {
    const created = createServer();
    io = created.io;
    server = created.server;
    registerSocketHandlers(io);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    port = typeof addr === 'object' && addr ? addr.port : 0;
  });

  afterAll(async () => {
    vi.useRealTimers();
    deleteRoom(ROOM);
    deleteRoom(`${ROOM}-GRACE`);
    deleteRoom(`${ROOM}-RECONN`);
    await new Promise<void>((resolve) => {
      void io.close(() => resolve());
    });
  });

  it('rejects negative/NaN price, out-of-bounds tileID, and houses in legacy trading', async () => {
    const c1 = await connect();
    const c2 = await connect();
    const p1Id = c1.id!;
    const p2Id = c2.id!;

    const joined = new Promise<void>((resolve) => {
      const check = (s: GameState) => {
        if (s.players[p1Id] && s.players[p2Id]) {
          c1.off('update', check);
          resolve();
        }
      };
      c1.on('update', check);
    });
    c1.emit('new player', 'Alice', ROOM);
    c2.emit('new player', 'Bob', ROOM);
    await joined;

    const room = getRoom(ROOM)!;
    room.state.boardState.gameStarted = true;
    room.state.boardState.ownedProps[1] = { id: p1Id, color: 'red', houses: 0, mortgaged: false };
    room.state.boardState.ownedProps[3] = { id: p1Id, color: 'red', houses: 1, mortgaged: false };

    // Out-of-bounds tileID should not crash or list
    c1.emit('put on open market', { tileID: 99, price: 100 });
    c1.emit('put on open market', { tileID: 1, price: -50 });
    c1.emit('put on open market', { tileID: 1, price: Number.NaN });
    // Property in color group with houses should not be listed
    c1.emit('put on open market', { tileID: 1, price: 100 });
    // Negative price in accept offer should NOT transfer money
    const p1Before = room.state.players[p1Id].accountBalance;
    const p2Before = room.state.players[p2Id].accountBalance;
    c1.emit('accept offer', {
      playerId: p2Id,
      tileID: 1,
      price: -500,
      tileName: 'Test',
    });
    await wait(80);

    expect(Object.keys(room.state.boardState.openMarket)).toHaveLength(0);
    expect(room.state.players[p1Id].accountBalance).toBe(p1Before);
    expect(room.state.players[p2Id].accountBalance).toBe(p2Before);

    c1.disconnect();
    c2.disconnect();
    await wait(50);
  });

  it('stores plain sanitized text in ChatMessage without HTML entity double-escaping', async () => {
    const c1 = await connect();
    c1.emit('new player', 'Alice', ROOM);
    await wait(50);

    const received = new Promise<ChatMessage>((resolve) => {
      c1.once('chat message', resolve);
    });
    c1.emit('send chat', '<b>hi</b> & "test" \u0000ok');
    const msg = await received;

    expect(msg.text).toBe('<b>hi</b> & "test" ok');
    c1.disconnect();
    await wait(50);
  });

  it('starts debtGraceTimer on debtor disconnect and cancels it on reconnect', async () => {
    const roomId = `${ROOM}-RECONN`;
    const c1 = await connect();
    const c2 = await connect();

    const assignedPromise = new Promise<string>((resolve) => {
      c1.once('session assigned', (p: { sessionToken: string }) => { resolve(p.sessionToken); });
    });

    c1.emit('new player', 'Debtor', roomId);
    const token = await assignedPromise;
    c2.emit('new player', 'Creditor', roomId);
    await wait(50);

    const room = getRoom(roomId)!;
    const p1Id = c1.id!;
    room.state.boardState.gameStarted = true;
    room.state.boardState.currentPlayer = { id: p1Id, hasMoved: true };
    room.state.turnInfo.pendingDebtResolution = {
      debtorId: p1Id,
      creditorType: 'bank',
      amount: 500,
      reason: 'tax',
      buyoutOffersUsed: 0,
      resumeNextTurn: true,
    };

    c1.disconnect();
    await wait(60);
    expect(room.debtGraceTimer).toBeDefined();
    expect(DEBT_DISCONNECT_GRACE_MS).toBe(120_000);

    const c1Reconn = await connect();
    const reconnAssigned = new Promise<void>((resolve) => {
      c1Reconn.once('session assigned', () => resolve());
    });
    c1Reconn.emit('reconnect player', { sessionToken: token, roomId });
    await reconnAssigned;
    expect(room.debtGraceTimer).toBeUndefined();
    expect(room.state.players[p1Id]?.connected).toBe(true);

    c1Reconn.disconnect();
    c2.disconnect();
    await wait(50);
  });
});
