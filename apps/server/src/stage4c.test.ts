import type { Server as HttpServer } from 'http';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { io as Client, type Socket as ClientSocket } from 'socket.io-client';
import {
  ACCELERATION_TIERS,
  getAccelerationTier,
  type GameState,
  type Player,
  type SessionAssignedPayload,
} from '@monopoly/shared';
import {
  movePlayer,
  resolveTile,
  payPendingRent,
  resolveBookmakerBet,
  streetRent,
  carRent,
  buyProperty,
  unmortgageProperty,
  triggerGlobalEvent,
  contributeToCyberattack,
  onRoundCompleted,
  nextTurn,
  addSkipTurnEffect,
  updateAccelerationTier,
  checkAccelerationWarning,
} from './game';
import { createServer } from './createServer';
import { registerSocketHandlers } from './socket';
import { deleteRoom, getRoom } from './rooms';
import type { AppServer } from './socket/types';

const makeState = (): GameState => ({
  boardState: {
    gameStarted: true,
    players: [],
    finishedPlayers: {},
    currentPlayer: { id: '', hasMoved: false },
    logs: [],
    diceValue: { dice1: 3, dice2: 4 },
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

describe('Stage 4C: 10 Rare Industry Traits', () => {
  const alwaysTrigger = { roll: () => 0.01 };

  it('never triggers rare traits for the owner landing on their own company', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 1000, currentTile: 6 });
    addPlayer(state, 'p2', { accountBalance: 1000 });
    state.boardState.ownedProps[6] = { id: 'p1', color: 'lightblue', houses: 0, mortgaged: false };
    resolveTile(state, 'p1', 4, { rareTraitRng: alwaysTrigger });
    expect(state.players.p1.accountBalance).toBe(1000);
    expect(state.boardState.restFund).toBe(0);
  });

  it('Bookmaker (5%): cancels bet completely without payment', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 1000, currentTile: 1 });
    addPlayer(state, 'p2', { accountBalance: 1000 });
    state.boardState.ownedProps[1] = { id: 'p2', color: 'brown', houses: 0, mortgaged: false };
    state.turnInfo.pendingBookmakerBet = true;
    const res = resolveBookmakerBet(state, 'p1', 7, { dice1: 1, dice2: 2 }, { rareTraitRoll: 0.01 });
    expect(res.success).toBe(true);
    expect(state.players.p1.accountBalance).toBe(1000);
    expect(state.players.p2.accountBalance).toBe(1000);
  });

  it('Electronics: extra $50 fine to restFund; Social: shadow ban skips rent & adds skip_turn', () => {
    // Electronics (tile 6, rent $6 + $50 fine)
    const s1 = makeState();
    addPlayer(s1, 'p1', { accountBalance: 1000, currentTile: 6 });
    addPlayer(s1, 'p2', { accountBalance: 1000 });
    s1.boardState.ownedProps[6] = { id: 'p2', color: 'lightblue', houses: 0, mortgaged: false };
    resolveTile(s1, 'p1', 4, { rareTraitRng: alwaysTrigger });
    if (s1.turnInfo.pendingRentPayment) payPendingRent(s1, 'p1');
    expect(s1.players.p1.accountBalance).toBe(944);
    expect(s1.boardState.restFund).toBe(50);

    // Social (tile 11)
    const s2 = makeState();
    addPlayer(s2, 'p1', { accountBalance: 1000, currentTile: 11 });
    addPlayer(s2, 'p2', { accountBalance: 1000 });
    s2.boardState.ownedProps[11] = { id: 'p2', color: 'pink', houses: 0, mortgaged: false };
    resolveTile(s2, 'p1', 4, { rareTraitRng: alwaysTrigger });
    expect(s2.players.p1.accountBalance).toBe(1000);
    expect(s2.players.p1.temporaryEffects?.some((e) => e.type === 'skip_turn')).toBe(true);
  });

  it('Brewery (15%): teleports without recursion; Marketplace: owner pays $100; Grocery: seals 1 round', () => {
    // Brewery (tile 16 -> teleport to unowned tile 8: canBuyProp MUST be preserved, turn NOT skipped)
    const s1 = makeState();
    addPlayer(s1, 'p1', { accountBalance: 1000, currentTile: 16 });
    addPlayer(s1, 'p2', { accountBalance: 1000 });
    s1.boardState.ownedProps[16] = { id: 'p2', color: 'orange', houses: 0, mortgaged: false };
    resolveTile(s1, 'p1', 4, { rareTraitRng: { roll: () => 0.1, randomTile: () => 8 } });
    expect(s1.players.p1.currentTile).toBe(8);
    expect(s1.turnInfo.canBuyProp).toBe(true);
    expect(s1.boardState.currentPlayer.id).toBe('p1');

    // Brewery teleport to Rest tile (20): pendingRestAction MUST be preserved
    const sRest = makeState();
    addPlayer(sRest, 'p1', { accountBalance: 1000, currentTile: 16 });
    addPlayer(sRest, 'p2', { accountBalance: 1000 });
    sRest.boardState.ownedProps[16] = { id: 'p2', color: 'orange', houses: 0, mortgaged: false };
    resolveTile(sRest, 'p1', 4, { rareTraitRng: { roll: () => 0.1, randomTile: () => 20 } });
    expect(sRest.players.p1.currentTile).toBe(20);
    expect(sRest.turnInfo.pendingRestAction).toBe(true);
    expect(sRest.boardState.currentPlayer.id).toBe('p1');

    // Brewery teleport to Jail visiting (10): turn advances ONCE (p1 -> p2, NOT skipping p2)
    const sJail = makeState();
    addPlayer(sJail, 'p1', { accountBalance: 1000, currentTile: 16 });
    addPlayer(sJail, 'p2', { accountBalance: 1000 });
    addPlayer(sJail, 'p3', { accountBalance: 1000 });
    sJail.boardState.ownedProps[16] = { id: 'p2', color: 'orange', houses: 0, mortgaged: false };
    resolveTile(sJail, 'p1', 4, { rareTraitRng: { roll: () => 0.1, randomTile: () => 10 } });
    expect(sJail.players.p1.currentTile).toBe(10);
    expect(sJail.boardState.currentPlayer.id).toBe('p2');

    // Sealed bookmaker (sealedRounds: 3) does NOT set pendingBookmakerBet
    const sBm = makeState();
    addPlayer(sBm, 'p1', { accountBalance: 1000, currentTile: 1 });
    addPlayer(sBm, 'p2', { accountBalance: 1000 });
    sBm.boardState.ownedProps[1] = { id: 'p2', color: 'brown', houses: 0, mortgaged: false, sealedRounds: 3 };
    resolveTile(sBm, 'p1', 4, { disableRareTraits: true });
    expect(sBm.turnInfo.pendingBookmakerBet).toBeFalsy();
    expect(sBm.boardState.currentPlayer.id).toBe('p2');

    // Grocery (tile 31)
    const s2 = makeState();
    addPlayer(s2, 'p1', { accountBalance: 1000, currentTile: 31 });
    addPlayer(s2, 'p2', { accountBalance: 1000 });
    s2.boardState.ownedProps[31] = { id: 'p2', color: 'green', houses: 0, mortgaged: false };
    resolveTile(s2, 'p1', 4, { rareTraitRng: alwaysTrigger });
    expect(s2.boardState.ownedProps[31].sealedRounds).toBe(1);
    expect(s2.players.p1.accountBalance).toBe(1000);

    // Marketplace (tile 21, rent $18, owner pays $100)
    const s3 = makeState();
    addPlayer(s3, 'p1', { accountBalance: 1000, currentTile: 21 });
    addPlayer(s3, 'p2', { accountBalance: 1000 });
    s3.boardState.ownedProps[21] = { id: 'p2', color: 'red', houses: 0, mortgaged: false };
    resolveTile(s3, 'p1', 4, { rareTraitRng: alwaysTrigger });
    if (s3.turnInfo.pendingRentPayment) payPendingRent(s3, 'p1');
    expect(s3.players.p1.accountBalance).toBe(1082);
    expect(s3.players.p2.accountBalance).toBe(918);
  });

  it('Restaurant: 50% rent + jail + skip_turn; IT: hr_offer ticks 3 rounds', () => {
    // Restaurant (tile 26, rent $22 -> half = $11)
    const s1 = makeState();
    addPlayer(s1, 'p1', { accountBalance: 1000, currentTile: 26 });
    addPlayer(s1, 'p2', { accountBalance: 1000 });
    s1.boardState.ownedProps[26] = { id: 'p2', color: 'yellow', houses: 0, mortgaged: false };
    resolveTile(s1, 'p1', 4, { rareTraitRng: alwaysTrigger });
    if (s1.turnInfo.pendingRentPayment) payPendingRent(s1, 'p1');
    expect(s1.players.p1.accountBalance).toBe(989);
    expect(s1.players.p1.isJail).toBe(true);
    expect(s1.players.p1.currentTile).toBe(10);
    expect(s1.players.p1.temporaryEffects?.some((e) => e.type === 'skip_turn')).toBe(true);

    // IT (tile 39, rent $50 -> 5% = $2.5/round)
    const s2 = makeState();
    addPlayer(s2, 'p1', { accountBalance: 1000, currentTile: 39 });
    addPlayer(s2, 'p2', { accountBalance: 1000 });
    s2.boardState.ownedProps[39] = { id: 'p2', color: 'blue', houses: 0, mortgaged: false };
    resolveTile(s2, 'p1', 4, { rareTraitRng: alwaysTrigger });
    if (s2.turnInfo.pendingRentPayment) payPendingRent(s2, 'p1');
    expect(s2.players.p1.accountBalance).toBe(950);
    expect(s2.players.p1.temporaryEffects?.some((e) => e.type === 'hr_offer')).toBe(true);
    onRoundCompleted(s2);
    expect(s2.players.p1.accountBalance).toBe(952.5);
    expect(s2.players.p2.accountBalance).toBe(1047.5);
  });

  it('Cars: Lada/Kamaz no effect, Zhiguli -> Start (no bonus), Aurus -> +5..10; Gamedev wipes excess > $500 to restFund', () => {
    // Lada (5) no rare trait
    const sLada = makeState();
    addPlayer(sLada, 'p1', { accountBalance: 1000, currentTile: 5 });
    addPlayer(sLada, 'p2', { accountBalance: 1000 });
    sLada.boardState.ownedProps[5] = { id: 'p2', color: 'railroad', houses: 0, mortgaged: false };
    resolveTile(sLada, 'p1', 4, { rareTraitRng: alwaysTrigger });
    if (sLada.turnInfo.pendingRentPayment) payPendingRent(sLada, 'p1');
    expect(sLada.players.p1.currentTile).toBe(5);
    expect(sLada.players.p1.accountBalance).toBe(975);

    // Zhiguli (25) -> Start (0) with NO bonus
    const sZhig = makeState();
    addPlayer(sZhig, 'p1', { accountBalance: 1000, currentTile: 25 });
    addPlayer(sZhig, 'p2', { accountBalance: 1000 });
    sZhig.boardState.ownedProps[25] = { id: 'p2', color: 'railroad', houses: 0, mortgaged: false };
    resolveTile(sZhig, 'p1', 4, { rareTraitRng: alwaysTrigger });
    expect(sZhig.players.p1.currentTile).toBe(0);
    expect(sZhig.players.p1.accountBalance).toBe(1000);

    // Aurus (35) +5 -> tile 0
    const sAurus = makeState();
    addPlayer(sAurus, 'p1', { accountBalance: 1000, currentTile: 35 });
    addPlayer(sAurus, 'p2', { accountBalance: 1000 });
    sAurus.boardState.ownedProps[35] = { id: 'p2', color: 'railroad', houses: 0, mortgaged: false };
    resolveTile(sAurus, 'p1', 4, { rareTraitRng: { roll: () => 0.01, aurusSteps: () => 5 } });
    expect(sAurus.players.p1.currentTile).toBe(0);

    // Gamedev (12) wipes cash above $500 into restFund (rent 10*4=40 -> 960 -> excess 460)
    const sGd = makeState();
    addPlayer(sGd, 'p1', { accountBalance: 1000, currentTile: 12 });
    addPlayer(sGd, 'p2', { accountBalance: 1000 });
    sGd.boardState.ownedProps[12] = { id: 'p2', color: 'company', houses: 0, mortgaged: false };
    resolveTile(sGd, 'p1', 4, { rareTraitRng: alwaysTrigger });
    if (sGd.turnInfo.pendingRentPayment) payPendingRent(sGd, 'p1');
    expect(sGd.players.p1.accountBalance).toBe(500);
    expect(sGd.boardState.restFund).toBe(460);
  });
});

describe('Stage 4C: 11 Global Events, Rounds & Acceleration', () => {
  it('triggers UAV repair to restFund, Cyberattack cap & burn, Import Substitution, Amnesty, Black Friday, Consumer Boom, Logistics Crisis, Antimonopoly', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 1000, isJail: true });
    addPlayer(state, 'p2', { accountBalance: 1000 });
    state.boardState.ownedProps[6] = { id: 'p1', color: 'lightblue', houses: 0, mortgaged: false }; // price 100 -> repair 25

    // UAV
    triggerGlobalEvent(state, 'uav_attack', { pickTiles: () => [6] });
    expect(state.players.p1.accountBalance).toBe(975);
    expect(state.boardState.restFund).toBe(25);

    // Capital Amnesty
    triggerGlobalEvent(state, 'capital_amnesty');
    expect(state.players.p1.isJail).toBe(false);
    expect(state.boardState.restFund).toBe(325);

    // Commodity Dividends
    triggerGlobalEvent(state, 'commodity_dividends');
    expect(state.players.p2.accountBalance).toBe(1250);

    // Cyberattack: cap at 300, early restore
    triggerGlobalEvent(state, 'cyberattack');
    expect(streetRent(state, 39)).toBe(0);
    const c1 = contributeToCyberattack(state, 'p1', 200);
    expect(c1.contributed).toBe(200);
    const c2 = contributeToCyberattack(state, 'p2', 500); // capped to 100!
    expect(c2.contributed).toBe(100);
    expect(c2.restored).toBe(true);
    expect(state.boardState.activeGlobalEvent).toBeNull();

    // Black Friday: 30% discount on purchase & unmortgage
    triggerGlobalEvent(state, 'black_friday');
    state.boardState.currentPlayer.id = 'p1';
    state.players.p1.currentTile = 8; // price 100 -> 70
    state.turnInfo.canBuyProp = true;
    const beforeBuy = state.players.p1.accountBalance;
    expect(buyProperty(state, 'p1').success).toBe(true);
    expect(state.players.p1.accountBalance).toBe(beforeBuy - 70);

    state.boardState.ownedProps[6].mortgaged = true; // unmortgage 60 -> 42 clamped to mortgage value 50 (no arbitrage)
    const beforeUnm = state.players.p1.accountBalance;
    expect(unmortgageProperty(state, 'p1', 6)).toBe(true);
    expect(state.players.p1.accountBalance).toBe(beforeUnm - 50);

    // Logistics crisis: car rent * 0.5
    state.boardState.ownedProps[5] = { id: 'p2', color: 'railroad', houses: 0, mortgaged: false };
    triggerGlobalEvent(state, 'logistics_crisis');
    expect(carRent(state, 5)).toBe(12); // floor(25 * 0.5)

    // Consumer boom: restaurant/grocery rent * 1.5
    state.boardState.ownedProps[26] = { id: 'p2', color: 'yellow', houses: 0, mortgaged: false };
    triggerGlobalEvent(state, 'consumer_boom');
    expect(streetRent(state, 26)).toBe(33); // 22 * 1.5

    // Import substitution (all HQ -> +$200 per tile)
    state.boardState.ownedProps[37] = { id: 'p1', color: 'blue', houses: 5, mortgaged: false };
    state.boardState.ownedProps[39] = { id: 'p1', color: 'blue', houses: 5, mortgaged: false };
    const beforeGrant = state.players.p1.accountBalance;
    triggerGlobalEvent(state, 'import_substitution', { pickColor: () => 'blue' });
    expect(state.players.p1.accountBalance).toBe(beforeGrant + 400);

    // Antimonopoly law forces selling 1 HQ
    const beforeSell = state.players.p1.accountBalance;
    triggerGlobalEvent(state, 'antimonopoly_law');
    expect(state.boardState.ownedProps[37].houses).toBe(4);
    expect(state.players.p1.accountBalance).toBe(beforeSell + 200);
  });

  it('counts skipped turns in round completion and handles all 9 acceleration tiers + burning rent tax', () => {
    expect(ACCELERATION_TIERS.length).toBe(9);
    expect(getAccelerationTier(0).tier).toBe(0);
    expect(getAccelerationTier(30 * 60_000).rentTax).toBe(0.15);
    expect(getAccelerationTier(85 * 60_000).rentTax).toBe(0.95);

    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 1000, currentTile: 38 });
    addPlayer(state, 'p2', { accountBalance: 1000 });
    addSkipTurnEffect(state, 'p2', 1, 'Теневой бан');

    // Exact landing on Start (38 + 2 = 40 -> 0) pays $400 in tier 0
    movePlayer(state, 'p1', 2);
    expect(state.players.p1.currentTile).toBe(0);
    expect(state.players.p1.accountBalance).toBe(1400);

    // nextTurn skips p2 and STILL increments roundCount!
    nextTurn(state);
    expect(state.boardState.roundCount).toBe(1);
    expect(state.boardState.currentPlayer.id).toBe('p1');

    // Acceleration warning & tier update
    vi.useFakeTimers();
    try {
      state.boardState.gameStartTime = Date.now();
      const warned = new Set<number>();
      vi.advanceTimersByTime(29 * 60_000 + 30_000); // 30s before tier 1
      const warn = checkAccelerationWarning(state, Date.now(), warned);
      expect(warn?.nextTier).toBe(1);
      vi.advanceTimersByTime(31_000);
      const upd = updateAccelerationTier(state, Date.now());
      expect(upd.changed).toBe(true);
      expect(state.boardState.currentRentTax).toBe(0.15);
    } finally {
      vi.useRealTimers();
    }

    // Rent tax burns in Bank (not restFund)
    state.boardState.ownedProps[2] = { id: 'p2', color: 'brown', houses: 0, mortgaged: false };
    state.boardState.ownedProps[6] = { id: 'p2', color: 'lightblue', houses: 0, mortgaged: false }; // rent $6
    state.boardState.currentRentTax = 0.5;
    state.boardState.restFund = 0;
    state.players.p1.currentTile = 6;
    state.players.p1.accountBalance = 100;
    state.players.p2.accountBalance = 100;
    resolveTile(state, 'p1', 4, { disableRareTraits: true });
    if (state.turnInfo.pendingRentPayment) payPendingRent(state, 'p1');
    expect(state.players.p1.accountBalance).toBe(94);
    expect(state.players.p2.accountBalance).toBe(103); // 50% burned!
    expect(state.boardState.restFund).toBe(0);
  });
});

describe('Stage 4C: Socket.IO Session Reconnect (no token leak in GameState)', () => {
  let io: AppServer;
  let server: HttpServer;
  let port: number;
  const ROOM = 'STAGE4C-RECONNECT';

  const waitForState = (
    client: ClientSocket,
    predicate: (s: GameState) => boolean,
    trigger?: () => void,
  ): Promise<GameState> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        client.off('update', onUpdate);
        reject(new Error('Timed out waiting for state update'));
      }, 3000);
      const onUpdate = (s: GameState) => {
        if (predicate(s)) {
          clearTimeout(timer);
          client.off('update', onUpdate);
          resolve(s);
        }
      };
      client.on('update', onUpdate);
      if (trigger) trigger();
    });

  beforeAll(async () => {
    deleteRoom(ROOM);
    const s = createServer();
    server = s.server;
    io = s.io;
    registerSocketHandlers(io);
    await new Promise<void>((resolve) => {
      server.listen(0, () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') port = addr.port;
        resolve();
      });
    });
  });

  afterAll(async () => {
    deleteRoom(ROOM);
    await io?.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('preserves player slot and properties on disconnect, hides sessionToken from GameState, and restores via reconnect player', async () => {
    let sessionA!: SessionAssignedPayload;
    const connectNew = (name: string): Promise<ClientSocket> =>
      new Promise((resolve) => {
        const sock = Client(`http://localhost:${port}`);
        sock.once('session assigned', (p: SessionAssignedPayload) => {
          if (name === 'Alice') sessionA = p;
        });
        sock.on('connect', () => {
          sock.emit('new player', name, ROOM);
          sock.once('update', () => resolve(sock));
        });
      });

    const c1 = await connectNew('Alice');
    const c2 = await connectNew('Bob');
    const room = getRoom(ROOM)!;

    await waitForState(c2, (st) => st.boardState.gameStarted, () => c1.emit('start game'));
    room.state.boardState.ownedProps[6] = { id: sessionA.playerId, color: 'red', houses: 0, mortgaged: false };

    // Verify sessionToken NEVER leaks into GameState JSON
    expect(JSON.stringify(room.state)).not.toContain(sessionA.sessionToken);

    // Alice disconnects mid-game -> slot & property preserved, connected === false
    const afterDisc = await waitForState(
      c2,
      (st) => st.players[sessionA.playerId]?.connected === false,
      () => c1.disconnect(),
    );
    expect(afterDisc.boardState.ownedProps[6]?.id).toBe(sessionA.playerId);

    // New socket reconnects using sessionToken
    const c1New = Client(`http://localhost:${port}`);
    try {
      await new Promise<void>((resolve) => c1New.on('connect', () => resolve()));
      const afterRec = await waitForState(
        c2,
        (st) => st.players[sessionA.playerId]?.connected === true,
        () => c1New.emit('reconnect player', { sessionToken: sessionA.sessionToken, roomId: ROOM }),
      );
      expect(afterRec.players[sessionA.playerId].connected).toBe(true);
      expect(afterRec.boardState.ownedProps[6].id).toBe(sessionA.playerId);

      // Reconnected player can perform actions using their stable playerId (e.g. mortgage property)
      const afterMortgage = await waitForState(
        c2,
        (st) => Boolean(st.boardState.ownedProps[6]?.mortgaged),
        () => c1New.emit('mortgage property', 6),
      );
      expect(afterMortgage.boardState.ownedProps[6].mortgaged).toBe(true);
    } finally {
      c1New.disconnect();
      c2.disconnect();
    }
  });
});
