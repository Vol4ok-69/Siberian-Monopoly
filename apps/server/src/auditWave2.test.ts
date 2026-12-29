import {
  describe,
  it,
  expect,
  afterEach,
  vi,
} from 'vitest';
import { io as ioc, type Socket as ClientSocket } from 'socket.io-client';
import type { GameState, MiniDiceResultPayload, Player } from '@monopoly/shared';
import {
  resolveTile,
  payPendingRent,
  settleDebt,
  declareBankruptcy,
  rollRareTraitForTile,
} from './game';
import { createServer } from './createServer';
import { registerSocketHandlers } from './socket';
import { getRoom, deleteRoom } from './rooms';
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
    turnDuration: 0,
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

const alwaysTrigger = {
  roll: () => 0.01,
  randomTile: () => 16,
  aurusSteps: () => 7,
};

describe('Audit Wave 2: Rare traits, debt afterEffects, mini-dice idempotency, plain logs', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('never triggers rare traits when the property owner is in jail', () => {
    const state = makeState({
      p1: makePlayer('p1', { currentTile: 6 }),
      p2: makePlayer('p2', { isJail: true }),
    }, 'p1');
    state.boardState.ownedProps[6] = { id: 'p2', color: 'lightblue', houses: 0, mortgaged: false };

    const outcome = rollRareTraitForTile(state, 'p1', 6, alwaysTrigger);
    expect(outcome.triggered).toBe(false);
  });

  it('defers restaurant_food_poisoning and gamedev_wipe until rent debt is settled', () => {
    // 1. Restaurant (tile 26, yellow, rent $22 -> halfRent $11)
    const sRest = makeState({
      p1: makePlayer('p1', { currentTile: 26, accountBalance: 5 }),
      p2: makePlayer('p2', { accountBalance: 1000 }),
    }, 'p1');
    sRest.boardState.ownedProps[26] = { id: 'p2', color: 'yellow', houses: 0, mortgaged: false };
    resolveTile(sRest, 'p1', 6, { rareTraitRng: alwaysTrigger });
    expect(sRest.turnInfo.pendingRentPayment?.afterEffect).toBe('restaurant_food_poisoning');
    payPendingRent(sRest, 'p1');
    // Still NOT jailed while debt is unpaid
    expect(sRest.turnInfo.pendingDebtResolution?.afterEffect).toBe('restaurant_food_poisoning');
    expect(sRest.players.p1.isJail).toBe(false);

    sRest.players.p1.accountBalance = 100;
    expect(settleDebt(sRest, 'p1').success).toBe(true);
    expect(sRest.players.p1.isJail).toBe(true);
    expect(sRest.players.p1.currentTile).toBe(10);
    expect(sRest.players.p1.temporaryEffects?.some((e) => e.type === 'skip_turn')).toBe(true);

    // 2. Gamedev (tile 12, dice 10 -> rent $100)
    const sGd = makeState({
      p1: makePlayer('p1', { currentTile: 12, accountBalance: 50 }),
      p2: makePlayer('p2', { accountBalance: 1000 }),
    }, 'p1');
    sGd.boardState.ownedProps[12] = { id: 'p2', color: 'company', houses: 0, mortgaged: false };
    resolveTile(sGd, 'p1', 10, { rareTraitRng: alwaysTrigger });
    expect(sGd.turnInfo.pendingRentPayment?.afterEffect).toBe('gamedev_wipe');
    payPendingRent(sGd, 'p1');
    expect(sGd.turnInfo.pendingDebtResolution?.afterEffect).toBe('gamedev_wipe');

    // Player raises $900 (enough to pay $100 rent -> $800 left -> gamedev_wipe drops to $500)
    sGd.players.p1.accountBalance = 900;
    expect(settleDebt(sGd, 'p1').success).toBe(true);
    expect(sGd.players.p1.accountBalance).toBe(500);
    expect(sGd.boardState.restFund).toBe(300);
  });

  it('preserves base rent in pendingRentAfterDebt for electronics_fine and marketplace_lost_parcel', () => {
    // 1. Electronics fine (tile 6, rent $6, guest lacks $50)
    const sEl = makeState({
      p1: makePlayer('p1', { currentTile: 6, accountBalance: 10 }),
      p2: makePlayer('p2', { accountBalance: 1000 }),
    }, 'p1');
    sEl.boardState.ownedProps[6] = { id: 'p2', color: 'lightblue', houses: 0, mortgaged: false };
    resolveTile(sEl, 'p1', 6, { rareTraitRng: alwaysTrigger });
    expect(sEl.turnInfo.pendingDebtResolution?.amount).toBe(50);
    expect(sEl.turnInfo.pendingDebtResolution?.pendingRentAfterDebt?.amount).toBe(6);

    sEl.players.p1.accountBalance = 100;
    expect(settleDebt(sEl, 'p1').success).toBe(true);
    expect(sEl.turnInfo.pendingRentPayment?.amount).toBe(6);
    expect(sEl.boardState.currentPlayer.id).toBe('p1');

    // 2. Marketplace lost parcel (tile 21, rent $18, owner lacks $100)
    const sMp = makeState({
      p1: makePlayer('p1', { currentTile: 21, accountBalance: 1000 }),
      p2: makePlayer('p2', { accountBalance: 20 }),
    }, 'p1');
    sMp.boardState.ownedProps[21] = { id: 'p2', color: 'red', houses: 0, mortgaged: false };
    resolveTile(sMp, 'p1', 6, { rareTraitRng: alwaysTrigger });
    expect(sMp.turnInfo.pendingDebtResolution?.debtorId).toBe('p2');
    expect(sMp.turnInfo.pendingDebtResolution?.pendingRentAfterDebt?.amount).toBe(18);

    sMp.players.p2.accountBalance = 200;
    expect(settleDebt(sMp, 'p2').success).toBe(true);
    expect(sMp.turnInfo.pendingRentPayment?.payerId).toBe('p1');
    expect(sMp.turnInfo.pendingRentPayment?.amount).toBe(18);
  });

  it('awards passStart on car_aurus_boost wrapping past 0 and excludes current tile in brewery_teleport', () => {
    // Brewery teleport: current tile 16, rng returns 16 -> must pick another tile
    const sBrew = makeState({
      p1: makePlayer('p1', { currentTile: 16 }),
      p2: makePlayer('p2'),
    }, 'p1');
    sBrew.boardState.ownedProps[16] = { id: 'p2', color: 'orange', houses: 0, mortgaged: false };
    const outcome = rollRareTraitForTile(sBrew, 'p1', 16, { roll: () => 0.01, randomTile: () => 16 });
    expect(outcome.triggered).toBe(true);
    if (outcome.triggered && outcome.kind === 'brewery_teleport') {
      expect(outcome.targetTile).not.toBe(16);
    }

    // Aurus boost: tile 35 + 6 steps = tile 1 (Fonbet, unowned) -> wrapped past 0 -> passStart $200 awarded
    const sAurus = makeState({
      p1: makePlayer('p1', { currentTile: 35, accountBalance: 1000 }),
      p2: makePlayer('p2'),
    }, 'p1');
    sAurus.boardState.ownedProps[35] = { id: 'p2', color: 'railroad', houses: 0, mortgaged: false };
    resolveTile(sAurus, 'p1', 6, { rareTraitRng: { roll: () => 0.01, aurusSteps: () => 6 } });
    expect(sAurus.players.p1.currentTile).toBe(1);
    expect(sAurus.players.p1.accountBalance).toBe(1200);
  });

  it('emits no HTML tags in bankruptcy/win logs and skips duplicate mini dice result on cached bookmaker roll', async () => {
    // Plain-text logs
    const sLog = makeState({
      p1: makePlayer('p1', { accountBalance: 0 }),
      p2: makePlayer('p2', { accountBalance: 1000 }),
    }, 'p1');
    expect(declareBankruptcy(sLog, 'p1').success).toBe(true);
    expect(sLog.boardState.winner?.name).toBe('p2');
    for (const line of sLog.boardState.logs) {
      expect(line).not.toMatch(/<\/?span\b/i);
    }

    // Duplicate mini dice result check
    const { server, io } = createServer();
    registerSocketHandlers(io);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const roomId = 'WAVE2B';
    const c1: ClientSocket = ioc(`http://127.0.0.1:${port}`, { forceNew: true });
    const c2: ClientSocket = ioc(`http://127.0.0.1:${port}`, { forceNew: true });

    try {
      await Promise.all([
        new Promise<void>((res) => c1.on('connect', res)),
        new Promise<void>((res) => c2.on('connect', res)),
      ]);
      const waitUp = (predicate: (s: GameState) => boolean) =>
        new Promise<GameState>((resolve) => {
          const h = (s: GameState) => {
            if (predicate(s)) {
              c1.off('update', h);
              resolve(s);
            }
          };
          c1.on('update', h);
        });

      const j1 = waitUp((s) => Object.keys(s.players).length === 1);
      c1.emit('new player', 'Alice', roomId);
      await j1;
      const j2 = waitUp((s) => Object.keys(s.players).length === 2);
      c2.emit('new player', 'Bob', roomId);
      await j2;
      const st = waitUp((s) => s.boardState.gameStarted);
      c1.emit('start game', { turnDuration: 0 });
      await st;

      const room = getRoom(roomId)!;
      const id1 = c1.id!;
      const id2 = c2.id!;
      room.state.boardState.currentPlayer.id = id1;
      room.state.players[id1].currentTile = 1;
      room.state.boardState.ownedProps[1] = { id: id2, color: 'brown', houses: 0, mortgaged: false };
      room.state.players[id2].accountBalance = 0; // owner cannot pay 2x payout -> keeps cached roll
      room.state.turnInfo.pendingBookmakerBet = true;
      room.state.turnInfo.bookmakerDiceRoll = { dice1: 3, dice2: 4 };
      room.state.turnInfo.bookmakerTargetSum = 7;

      const events: MiniDiceResultPayload[] = [];
      c1.on('mini dice result', (ev: MiniDiceResultPayload) => events.push(ev));

      c1.emit('bookmaker bet', { targetSum: 7 });
      c1.emit('bookmaker bet', { targetSum: 7 });
      await new Promise((r) => setTimeout(r, 60));

      expect(events.length).toBe(0);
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

  it('allows rolling again immediately over Socket.IO after a double onto tile #10 (just visiting jail)', async () => {
    const roomId = 'W2-DBL-JAIL';
    const { server, io } = createServer();
    registerSocketHandlers(io);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const c1: ClientSocket = ioc(`http://127.0.0.1:${port}`, { forceNew: true });
    const c2: ClientSocket = ioc(`http://127.0.0.1:${port}`, { forceNew: true });

    try {
      const waitUp = (predicate: (s: GameState) => boolean): Promise<GameState> =>
        new Promise((resolve, reject) => {
          const t = setTimeout(() => {
            c1.off('update', h);
            reject(new Error('timeout'));
          }, 3000);
          const h = (s: GameState) => {
            if (predicate(s)) {
              clearTimeout(t);
              c1.off('update', h);
              resolve(s);
            }
          };
          c1.on('update', h);
        });

      const j1 = waitUp((s) => Object.keys(s.players).length === 1);
      c1.emit('new player', 'Alice', roomId);
      await j1;
      const j2 = waitUp((s) => Object.keys(s.players).length === 2);
      c2.emit('new player', 'Bob', roomId);
      await j2;
      const st = waitUp((s) => s.boardState.gameStarted);
      c1.emit('start game', { turnDuration: 60 });
      await st;

      const room = getRoom(roomId)!;
      const id1 = c1.id!;
      room.state.boardState.currentPlayer = { id: id1, hasMoved: false };
      room.state.players[id1].currentTile = 0;

      // Stub dice AFTER game start shuffle: 5+5 (double to tile 10), then 1+3 (to tile 14).
      vi.spyOn(Math, 'random')
        .mockReturnValueOnce(0.7) // die1 = 5
        .mockReturnValueOnce(0.7) // die2 = 5
        .mockReturnValueOnce(0.05) // die1 = 1
        .mockReturnValueOnce(0.4); // die2 = 3

      // 1st roll: double 5+5 -> tile 10 (jail visiting), keeps turn & clears hasMoved
      const afterFirstRoll = waitUp((s) => s.players[id1]?.currentTile === 10);
      c1.emit('roll dice');
      const s1 = await afterFirstRoll;

      expect(s1.boardState.currentPlayer.id).toBe(id1);
      expect(s1.boardState.currentPlayer.hasMoved).toBe(false);
      expect(s1.players[id1].isJail).toBe(false);
      expect(s1.turnInfo.pendingBookmakerBet).toBeFalsy();
      expect(s1.turnInfo.pendingRestAction).toBeFalsy();
      expect(s1.turnInfo.pendingLoanPayment).toBeFalsy();
      expect(s1.turnInfo.pendingDebtResolution).toBeFalsy();
      expect(s1.turnInfo.pendingRentPayment).toBeFalsy();
      expect(s1.turnInfo.canBuyProp).toBeFalsy();
      expect(s1.turnInfo.consecutiveDoubles).toBe(1);
      expect(s1.boardState.logs.some((l) => l.includes('просто посетил тюрьму'))).toBe(true);
      expect(s1.boardState.logs.some((l) => l.includes('Право на повторный бросок'))).toBe(true);

      // 2nd roll: 1+3 -> moves from tile 10 to tile 14
      const afterSecondRoll = waitUp((s) => s.players[id1]?.currentTile === 14);
      c1.emit('roll dice');
      const s2 = await afterSecondRoll;
      expect(s2.players[id1].currentTile).toBe(14);
    } finally {
      vi.restoreAllMocks();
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
