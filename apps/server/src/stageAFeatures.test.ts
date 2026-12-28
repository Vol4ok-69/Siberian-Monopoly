import { describe, it, expect, afterEach } from 'vitest';
import {
  PLAYER_COLORS,
  type GameState,
  type Player,
  type ServerToClientEvents,
  type ClientToServerEvents,
} from '@monopoly/shared';
import {
  resolveTile,
  payPendingRent,
  settleDebt,
  applyCard,
  declareBankruptcy,
  startAuction,
} from './game';
import { createServer } from './createServer';
import { registerSocketHandlers } from './socket';
import { getRoom, deleteRoom } from './rooms';
import { clearAllGameTimers } from './socket/auction';
import { io as ioc, type Socket as ClientSocket } from 'socket.io-client';

type TestClient = ClientSocket<ServerToClientEvents, ClientToServerEvents>;

const makePlayer = (name: string, color: string, overrides: Partial<Player> = {}): Player => ({
  name,
  color,
  accountBalance: 1500,
  currentTile: 0,
  isJail: false,
  jailRounds: 0,
  getOutOfJailCards: 0,
  activeLoan: null,
  connected: true,
  temporaryEffects: [],
  ...overrides,
});

const makeState = (players: Player[], currentId = players[0]?.name ?? ''): GameState => ({
  boardState: {
    roomId: 'TESTA',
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

const waitUpdate = (
  client: TestClient,
  predicate: (s: GameState) => boolean,
  timeoutMs = 3000,
): Promise<GameState> => new Promise((resolve, reject) => {
  const timer = setTimeout(() => {
    client.off('update', handler);
    reject(new Error('Timed out waiting for update matching predicate'));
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

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('Stage A features', () => {
  afterEach(() => {
    deleteRoom('STGA-RESTART');
    deleteRoom('STGA-COLOR');
    deleteRoom('STGA-HOST');
    deleteRoom('STGA-AUCT');
  });

  it('tracks rent earned (after deflation tax), tile rent, jail visits, and gameEndTime', () => {
    const p1 = makePlayer('p1', 'red', { currentTile: 6, accountBalance: 500 });
    const p2 = makePlayer('p2', 'blue', { currentTile: 0, accountBalance: 500 });
    const state = makeState([p1, p2], 'p1');
    state.boardState.ownedProps[6] = { id: 'p2', color: 'lightblue', houses: 0, mortgaged: false };
    state.boardState.currentRentTax = 0.5; // 50% deflation tax

    resolveTile(state, 'p1', 2, { disableRareTraits: true });
    expect(state.turnInfo.pendingRentPayment?.amount).toBe(6);
    expect(payPendingRent(state, 'p1')).toBe(true);

    // 50% tax on $6 -> netPayout $3
    expect(state.boardState.stats?.rentEarnedByPlayer.p2).toEqual({ name: 'p2', color: 'blue', amount: 3 });
    expect(state.boardState.stats?.tileRentEarned[6]).toBe(3);

    // Debt settlement rent (no tax)
    state.boardState.currentRentTax = 0;
    state.boardState.ownedProps[39] = { id: 'p2', color: 'blue', houses: 0, mortgaged: false };
    state.players.p1.currentTile = 39;
    state.players.p1.accountBalance = 10;
    state.boardState.currentPlayer.id = 'p1';
    resolveTile(state, 'p1', 4, { disableRareTraits: true });
    payPendingRent(state, 'p1');
    expect(state.turnInfo.pendingDebtResolution?.reason).toBe('rent');
    state.players.p1.accountBalance = 100;
    expect(settleDebt(state, 'p1').success).toBe(true);

    expect(state.boardState.stats?.rentEarnedByPlayer.p2.amount).toBe(53);
    expect(state.boardState.stats?.tileRentEarned[39]).toBe(50);

    // Jail visits via gojail & chance card
    state.players.p1.currentTile = 30;
    resolveTile(state, 'p1', 2, { disableRareTraits: true });
    expect(state.boardState.stats?.jailCountByPlayer.p1.count).toBe(1);

    applyCard(state, 'p1', { message: 'В тюрьму', goToJail: true });
    expect(state.boardState.stats?.jailCountByPlayer.p1.count).toBe(2);

    // Bankruptcy sets winner + gameEndTime
    state.boardState.currentPlayer.id = 'p1';
    expect(declareBankruptcy(state, 'p1').success).toBe(true);
    expect(state.boardState.winner?.name).toBe('p2');
    expect(typeof state.boardState.stats?.gameEndTime).toBe('number');
  });

  it('restarts a finished game back to lobby (host-only, restores connected bankrupt players)', async () => {
    const roomId = 'STGA-RESTART';
    const { server, io } = createServer();
    registerSocketHandlers(io);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const c1: TestClient = ioc(`http://127.0.0.1:${port}`, { forceNew: true });
    const c2: TestClient = ioc(`http://127.0.0.1:${port}`, { forceNew: true });

    try {
      const p1Join = waitUpdate(c1, (s) => Object.keys(s.players).length === 1);
      c1.emit('new player', 'Alice', roomId);
      const s1 = await p1Join;
      expect(s1.boardState.roomId).toBe(roomId);

      const p2Join = waitUpdate(c1, (s) => Object.keys(s.players).length === 2);
      c2.emit('new player', 'Bob', roomId);
      await p2Join;

      const started = waitUpdate(c1, (s) => s.boardState.gameStarted);
      c1.emit('start game');
      await started;

      const room = getRoom(roomId)!;
      const id1 = c1.id!;
      const id2 = c2.id!;
      room.state.boardState.ownedProps[1] = { id: id1, color: 'brown', houses: 2, mortgaged: false };
      room.state.boardState.restFund = 500;
      room.state.players[id1].accountBalance = 2400;
      room.state.boardState.currentPlayer.id = id2;

      // Bankrupt Bob -> Alice wins
      const won = waitUpdate(c1, (s) => Boolean(s.boardState.winner));
      c2.emit('declare bankruptcy');
      const winState = await won;
      expect(winState.boardState.winner?.name).toBe('Alice');
      expect(typeof winState.boardState.stats?.gameEndTime).toBe('number');

      // Non-host cannot restart
      c2.emit('restart game');
      await delay(80);
      expect(room.state.boardState.winner).not.toBeNull();

      // Host restarts -> both players back in lobby with $1500 and clean board
      const restarted = waitUpdate(c1, (s) => !s.boardState.gameStarted && !s.boardState.winner);
      c1.emit('restart game');
      const rState = await restarted;

      expect(Object.keys(rState.players).sort()).toEqual([id1, id2].sort());
      expect(rState.players[id1].accountBalance).toBe(1500);
      expect(rState.players[id2].accountBalance).toBe(1500);
      expect(rState.boardState.ownedProps).toEqual({});
      expect(rState.boardState.finishedPlayers).toEqual({});
      expect(rState.boardState.restFund).toBe(0);
      expect(rState.boardState.stats).toBeUndefined();
      expect(rState.boardState.gameStartTime).toBeUndefined();
      expect(room.colors.length).toBe(PLAYER_COLORS.length - 2);
    } finally {
      c1.close();
      c2.close();
      const room = getRoom(roomId);
      if (room) clearAllGameTimers(room);
      deleteRoom(roomId);
      void io.close();
      server.close();
    }
  });

  it('allows selecting a free color in lobby and rejects taken/invalid colors or in-game changes', async () => {
    const roomId = 'STGA-COLOR';
    const { server, io } = createServer();
    registerSocketHandlers(io);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const c1: TestClient = ioc(`http://127.0.0.1:${port}`, { forceNew: true });
    const c2: TestClient = ioc(`http://127.0.0.1:${port}`, { forceNew: true });

    try {
      const p1Join = waitUpdate(c1, (s) => Object.keys(s.players).length === 1);
      c1.emit('new player', 'Alice', roomId);
      await p1Join;

      const p2Join = waitUpdate(c1, (s) => Object.keys(s.players).length === 2);
      c2.emit('new player', 'Bob', roomId);
      await p2Join;

      const room = getRoom(roomId)!;
      const id1 = c1.id!;
      const id2 = c2.id!;
      const origColor1 = room.state.players[id1].color;
      const origColor2 = room.state.players[id2].color;
      const freeColor = PLAYER_COLORS.find((c) => c !== origColor1 && c !== origColor2)!;

      // Pick valid free color
      const changed = waitUpdate(c1, (s) => s.players[id1].color === freeColor);
      c1.emit('select color', freeColor);
      await changed;
      expect(room.colors).toContain(origColor1);
      expect(room.colors).not.toContain(freeColor);

      // Reject taken color
      c1.emit('select color', origColor2);
      await delay(60);
      expect(room.state.players[id1].color).toBe(freeColor);

      // Reject invalid color
      c1.emit('select color', 'purple');
      await delay(60);
      expect(room.state.players[id1].color).toBe(freeColor);

      // Reject after game starts
      const started = waitUpdate(c1, (s) => s.boardState.gameStarted);
      c1.emit('start game');
      await started;
      c1.emit('select color', origColor1);
      await delay(60);
      expect(room.state.players[id1].color).toBe(freeColor);
    } finally {
      c1.close();
      c2.close();
      const room = getRoom(roomId);
      if (room) clearAllGameTimers(room);
      deleteRoom(roomId);
      void io.close();
      server.close();
    }
  });

  it('enforces host force skip and kick only for disconnected players', async () => {
    const roomId = 'STGA-HOST';
    const { server, io } = createServer();
    registerSocketHandlers(io);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const c1: TestClient = ioc(`http://127.0.0.1:${port}`, { forceNew: true });
    const c2: TestClient = ioc(`http://127.0.0.1:${port}`, { forceNew: true });
    const c3: TestClient = ioc(`http://127.0.0.1:${port}`, { forceNew: true });

    try {
      const p1Join = waitUpdate(c1, (s) => Object.keys(s.players).length === 1);
      c1.emit('new player', 'Host', roomId);
      await p1Join;
      const p2Join = waitUpdate(c1, (s) => Object.keys(s.players).length === 2);
      c2.emit('new player', 'P2', roomId);
      await p2Join;
      const p3Join = waitUpdate(c1, (s) => Object.keys(s.players).length === 3);
      c3.emit('new player', 'P3', roomId);
      await p3Join;

      const started = waitUpdate(c1, (s) => s.boardState.gameStarted);
      c1.emit('start game');
      await started;

      const room = getRoom(roomId)!;
      const id1 = c1.id!;
      const id2 = c2.id!;
      const id3 = c3.id!;
      room.state.boardState.players = [id1, id2, id3];
      room.state.boardState.currentPlayer = { id: id2, hasMoved: false };

      // Cannot skip or kick an online player
      c1.emit('host force skip', id2);
      c1.emit('host kick player', id2);
      await delay(80);
      expect(room.state.boardState.currentPlayer.id).toBe(id2);
      expect(room.state.players[id2]).toBeDefined();

      // Disconnect P2
      const disc = waitUpdate(c1, (s) => s.players[id2]?.connected === false);
      c2.close();
      await disc;

      // Non-host P3 cannot force skip or kick P2
      c3.emit('host force skip', id2);
      c3.emit('host kick player', id2);
      await delay(80);
      expect(room.state.boardState.currentPlayer.id).toBe(id2);
      expect(room.state.players[id2]).toBeDefined();

      // Host force skip advances turn from P2 -> P3
      const skipped = waitUpdate(c1, (s) => s.boardState.currentPlayer.id === id3);
      c1.emit('host force skip', id2);
      await skipped;

      // Also test force skip in auction
      room.state.boardState.ownedProps[5] = undefined as never;
      delete room.state.boardState.ownedProps[5];
      startAuction(room.state, 5, id1, 30);
      room.state.boardState.auction!.currentTurn = id2;
      const auctionSkipped = waitUpdate(c1, (s) => Boolean(s.boardState.auction?.passed.includes(id2)));
      c1.emit('host force skip', id2);
      await auctionSkipped;

      // Host kick bankrupts P2 and releases their property
      room.state.boardState.auction = null;
      room.state.boardState.ownedProps[1] = { id: id2, color: 'brown', houses: 0, mortgaged: false };
      const kicked = waitUpdate(c1, (s) => !s.players[id2] && Boolean(s.boardState.finishedPlayers[id2]));
      c1.emit('host kick player', id2);
      const afterKick = await kicked;
      expect(afterKick.boardState.ownedProps[1]).toBeUndefined();
      expect(afterKick.boardState.logs.some((l) => l.includes('Хост исключил отключённого игрока'))).toBe(true);
    } finally {
      c1.close();
      c2.close();
      c3.close();
      const room = getRoom(roomId);
      if (room) clearAllGameTimers(room);
      deleteRoom(roomId);
      void io.close();
      server.close();
    }
  });

  it('serves GET /api/network-info with an array of IPv4 addresses', async () => {
    const { server, io } = createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/network-info`);
      expect(res.status).toBe(200);
      const data = await res.json() as { addresses: unknown };
      expect(Array.isArray(data.addresses)).toBe(true);
    } finally {
      void io.close();
      server.close();
    }
  });
});
