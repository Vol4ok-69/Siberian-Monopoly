import { describe, it, expect, afterEach } from 'vitest';
import type {
  GameState,
  Player,
  RareTraitNotification,
  ServerToClientEvents,
  ClientToServerEvents,
} from '@monopoly/shared';
import { resolveTile, resolveBookmakerBet } from './game';
import { createServer } from './createServer';
import { registerSocketHandlers } from './socket';
import { getRoom, deleteRoom } from './rooms';
import { clearAllGameTimers, flushGameNotifications, syncTurnTimer } from './socket/auction';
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
    roomId: 'STGC',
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

describe('Stage C: rare trait notifications', () => {
  afterEach(() => {
    deleteRoom('STGC-FLUSH');
  });

  it('populates lastRareTraitNotification for electronics_fine, brewery_teleport, car_aurus_boost, and bookmaker_cancel', () => {
    // 1. electronics_fine (tile 6 = DNS)
    const s1 = makeState([makePlayer('p1', 'red', { currentTile: 6 }), makePlayer('p2', 'blue')]);
    s1.boardState.ownedProps[6] = { id: 'p2', color: 'lightblue', houses: 0, mortgaged: false };
    resolveTile(s1, 'p1', 4, { rareTraitRng: { roll: () => 0 } });
    expect(s1.turnInfo.lastRareTraitNotification?.kind).toBe('electronics_fine');
    expect(s1.turnInfo.lastRareTraitNotification?.tileName).toBe('DNS');
    expect(s1.turnInfo.lastRareTraitNotification?.playerName).toBe('p1');

    // 2. brewery_teleport (tile 16 = Старый мельник) -> target unowned tile 1
    const s2 = makeState([makePlayer('p1', 'red', { currentTile: 16 }), makePlayer('p2', 'blue')]);
    s2.boardState.ownedProps[16] = { id: 'p2', color: 'orange', houses: 0, mortgaged: false };
    resolveTile(s2, 'p1', 4, { rareTraitRng: { roll: () => 0, randomTile: () => 1 } });
    expect(s2.turnInfo.lastRareTraitNotification?.kind).toBe('brewery_teleport');

    // 3. car_aurus_boost (tile 35 = Aurus) -> +6 steps -> tile 1 (fonbet, unowned)
    const s3 = makeState([makePlayer('p1', 'red', { currentTile: 35 }), makePlayer('p2', 'blue')]);
    s3.boardState.ownedProps[35] = { id: 'p2', color: 'railroad', houses: 0, mortgaged: false };
    resolveTile(s3, 'p1', 4, { rareTraitRng: { roll: () => 0, aurusSteps: () => 6 } });
    expect(s3.turnInfo.lastRareTraitNotification?.kind).toBe('car_aurus_boost');
    expect(s3.players.p1.currentTile).toBe(1);

    // 4. bookmaker_cancel (tile 1 = fonbet) — preserved across nextTurn!
    const s4 = makeState([makePlayer('p1', 'red', { currentTile: 1 }), makePlayer('p2', 'blue')]);
    s4.boardState.ownedProps[1] = { id: 'p2', color: 'brown', houses: 0, mortgaged: false };
    s4.turnInfo.pendingBookmakerBet = true;
    const betRes = resolveBookmakerBet(s4, 'p1', 7, { dice1: 3, dice2: 4 }, { rareTraitRoll: 0.01 });
    expect(betRes.cancelled).toBe(true);
    expect(s4.turnInfo.lastRareTraitNotification?.kind).toBe('bookmaker_cancel');
    expect(s4.turnInfo.lastRareTraitNotification?.title).toBe('Ставка отменена');
  });

  it('does NOT trigger rare trait notification when owner is in jail or disableRareTraits is true', () => {
    const s1 = makeState([
      makePlayer('p1', 'red', { currentTile: 6 }),
      makePlayer('p2', 'blue', { isJail: true }),
    ]);
    s1.boardState.ownedProps[6] = { id: 'p2', color: 'lightblue', houses: 0, mortgaged: false };
    resolveTile(s1, 'p1', 4, { rareTraitRng: { roll: () => 0 } });
    expect(s1.turnInfo.lastRareTraitNotification).toBeUndefined();

    const s2 = makeState([
      makePlayer('p1', 'red', { currentTile: 6 }),
      makePlayer('p2', 'blue', { isJail: false }),
    ]);
    s2.boardState.ownedProps[6] = { id: 'p2', color: 'lightblue', houses: 0, mortgaged: false };
    resolveTile(s2, 'p1', 4, { disableRareTraits: true, rareTraitRng: { roll: () => 0 } });
    expect(s2.turnInfo.lastRareTraitNotification).toBeUndefined();
  });

  it('preserves notification across nextTurn for social_shadow_ban and flushes once over Socket.IO without duplicates', async () => {
    const roomId = 'STGC-FLUSH';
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

      const started = waitUpdate(c1, (s) => s.boardState.gameStarted);
      c1.emit('start game');
      await started;

      const received: RareTraitNotification[] = [];
      c1.on('rare trait triggered', (ev) => received.push(ev));

      const room = getRoom(roomId)!;
      const id1 = c1.id!;
      const id2 = c2.id!;
      room.state.boardState.currentPlayer = { id: id1, hasMoved: true };
      room.state.players[id1].currentTile = 11; // Макс (pink -> social_shadow_ban)
      room.state.boardState.ownedProps[11] = { id: id2, color: 'pink', houses: 0, mortgaged: false };

      resolveTile(room.state, id1, 4, { rareTraitRng: { roll: () => 0 } });
      expect(room.state.turnInfo.lastRareTraitNotification?.kind).toBe('social_shadow_ban');

      // First flush emits once and clears the field.
      syncTurnTimer(io, room);
      expect(room.state.turnInfo.lastRareTraitNotification).toBeUndefined();

      // Second flush + update emit must NOT duplicate.
      flushGameNotifications(io, room);
      io.to(room.id).emit('update', room.state);
      await delay(120);

      expect(received).toHaveLength(1);
      expect(received[0].kind).toBe('social_shadow_ban');
      expect(received[0].title).toBe('Теневой бан');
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
});
