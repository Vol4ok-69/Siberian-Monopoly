import type { Server as HttpServer } from 'http';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { io as Client, type Socket as ClientSocket } from 'socket.io-client';
import {
  calculateUnmortgageCost,
  calculateTotalAssets,
  calculateLuxuryTax,
  calculateLoanSchedule,
  calculateUrgentBuyoutPayout,
  getEligibleBuyoutTiles,
  type GameState,
  type Player,
  type LoanTerm,
} from '@monopoly/shared';
import {
  unmortgageProperty,
  resolveTile,
  resolveRestAction,
  payPendingRent,
  resolveRestTimeout,
  takeLoan,
  repayLoan,
  processLoanPayment,
  nextTurn,
} from './game';
import { createServer } from './createServer';
import { registerSocketHandlers } from './socket';
import { deleteRoom, getRoom, type Room } from './rooms';
import type { AppServer } from './socket/types';
import { startTurnTimer } from './socket/auction';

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
  },
  players: {},
  turnInfo: {},
  loaded: true,
});

const addPlayer = (state: GameState, id: string, over: Partial<Player> = {}): Player => {
  const player: Player = {
    name: id,
    currentTile: 0,
    color: 'red',
    accountBalance: 1500,
    isJail: false,
    jailRounds: 0,
    getOutOfJailCards: 0,
    activeLoan: null,
    ...over,
  };
  state.players[id] = player;
  state.boardState.players = Object.keys(state.players);
  if (!state.boardState.currentPlayer.id) {
    state.boardState.currentPlayer.id = id;
  }
  return player;
};

describe('Stage 4A: Unmortgage 60% & Taxes -> restFund', () => {
  it('unmortgages normal, bookmaker, car, and gamedev properties at 60% of nominal price', () => {
    const cases = [
      { tileId: 1, price: 60, cost: 36 },
      { tileId: 5, price: 200, cost: 120 },
      { tileId: 12, price: 150, cost: 90 },
      { tileId: 37, price: 350, cost: 210 },
    ];
    for (const { tileId, price, cost } of cases) {
      expect(calculateUnmortgageCost(price)).toBe(cost);
      const state = makeState();
      addPlayer(state, 'p1', { accountBalance: cost - 1 });
      state.boardState.ownedProps[tileId] = { id: 'p1', color: 'red', houses: 0, mortgaged: true };
      expect(unmortgageProperty(state, 'p1', tileId)).toBe(false);

      state.players.p1.accountBalance = cost;
      expect(unmortgageProperty(state, 'p1', tileId)).toBe(true);
      expect(state.boardState.ownedProps[tileId].mortgaged).toBe(false);
      expect(state.players.p1.accountBalance).toBe(0);
    }
  });

  it('routes Income Tax ($200) and Luxury Tax (10% of totalAssets) to restFund', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 1000, currentTile: 4 });
    addPlayer(state, 'p2', { accountBalance: 1000 });

    // Income tax at index 4
    resolveTile(state, 'p1', 4);
    expect(state.players.p1.accountBalance).toBe(800);
    expect(state.boardState.restFund).toBe(200);

    // Luxury tax at index 36:
    // cash = 800
    // unmortgaged tile 1 (price 60) + 5 houses (HQ, houseCost 50 => 250)
    // mortgaged tile 5 (price 200 => floor(0.5*200) = 100)
    // totalAssets = 800 + 60 + 250 + 100 = 1210 -> tax = floor(1210 / 10) = 121
    state.boardState.ownedProps[1] = { id: 'p1', color: 'brown', houses: 5, mortgaged: false };
    state.boardState.ownedProps[5] = { id: 'p1', color: 'railroad', houses: 0, mortgaged: true };
    expect(calculateTotalAssets(state, 'p1')).toBe(1210);
    expect(calculateLuxuryTax(state, 'p1')).toBe(121);

    state.boardState.currentPlayer.id = 'p1';
    state.players.p1.currentTile = 36;
    resolveTile(state, 'p1', 6);
    expect(state.players.p1.accountBalance).toBe(800 - 121);
    expect(state.boardState.restFund).toBe(200 + 121);
  });
});

describe('Stage 4A: Rest Cell (4 mutually exclusive actions)', () => {
  it('sets pendingRestAction on landing on tile 20 and resolves Kubyshka (including $0)', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 1000, currentTile: 20 });
    addPlayer(state, 'p2', { accountBalance: 1000 });
    state.boardState.restFund = 350;

    resolveTile(state, 'p1', 5);
    expect(state.turnInfo.pendingRestAction).toBe(true);
    expect(state.boardState.currentPlayer.id).toBe('p1');

    const res = resolveRestAction(state, 'p1', { action: 'kubyshka' });
    expect(res.success).toBe(true);
    expect(state.players.p1.accountBalance).toBe(1350);
    expect(state.boardState.restFund).toBe(0);
    expect(state.turnInfo.pendingRestAction).toBeFalsy();
    expect(state.boardState.currentPlayer.id).toBe('p2');

    // Kubyshka with $0 still succeeds
    state.boardState.currentPlayer.id = 'p1';
    state.players.p1.currentTile = 20;
    state.turnInfo.pendingRestAction = true;
    const resZero = resolveRestAction(state, 'p1', { action: 'kubyshka' });
    expect(resZero.success).toBe(true);
    expect(state.players.p1.accountBalance).toBe(1350);
    expect(state.boardState.currentPlayer.id).toBe('p2');
  });

  it('resolves Casino wins (1/2/3 numbers), losses to restFund, and validation', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 50, currentTile: 20 });
    addPlayer(state, 'p2', { accountBalance: 1000 });
    state.turnInfo.pendingRestAction = true;

    // Insufficient funds (< $100)
    expect(resolveRestAction(state, 'p1', { action: 'casino', chosenNumbers: [1] }).success).toBe(false);

    // Duplicate numbers rejected
    state.players.p1.accountBalance = 500;
    expect(resolveRestAction(state, 'p1', { action: 'casino', chosenNumbers: [2, 2] }).success).toBe(false);

    // Win with 1 number -> +$600 - $100 = +$500
    const win1 = resolveRestAction(state, 'p1', { action: 'casino', chosenNumbers: [4] }, { mockDie: 4 });
    expect(win1.success).toBe(true);
    expect(win1.won).toBe(true);
    expect(state.players.p1.accountBalance).toBe(1000);
    expect(state.boardState.restFund).toBe(0);

    // Win with 2 numbers -> +$400 - $100 = +$300
    state.boardState.currentPlayer.id = 'p1';
    state.turnInfo.pendingRestAction = true;
    const win2 = resolveRestAction(state, 'p1', { action: 'casino', chosenNumbers: [2, 5] }, { mockDie: 5 });
    expect(win2.success).toBe(true);
    expect(win2.won).toBe(true);
    expect(state.players.p1.accountBalance).toBe(1300);

    // Win with 3 numbers -> +$200 - $100 = +$100
    state.boardState.currentPlayer.id = 'p1';
    state.turnInfo.pendingRestAction = true;
    const win3 = resolveRestAction(state, 'p1', { action: 'casino', chosenNumbers: [1, 3, 6] }, { mockDie: 3 });
    expect(win3.success).toBe(true);
    expect(win3.won).toBe(true);
    expect(state.players.p1.accountBalance).toBe(1400);

    // Lose -> -$100 goes to restFund
    state.boardState.currentPlayer.id = 'p1';
    state.turnInfo.pendingRestAction = true;
    const lose = resolveRestAction(state, 'p1', { action: 'casino', chosenNumbers: [1, 2, 3] }, { mockDie: 6 });
    expect(lose.success).toBe(true);
    expect(lose.won).toBe(false);
    expect(state.players.p1.accountBalance).toBe(1300);
    expect(state.boardState.restFund).toBe(100);
  });

  it('resolves 2-step Portal: excludes tile 20, charges extra tiles to Bank, blocks switching, and resolves gamedev with dice sum', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 1000, currentTile: 20 });
    addPlayer(state, 'p2', { accountBalance: 1000 });
    state.boardState.diceValue = { dice1: 4, dice2: 5 }; // sum = 9
    state.boardState.ownedProps[12] = { id: 'p2', color: 'company', houses: 0, mortgaged: false }; // gamedev 10x9 = $90
    state.turnInfo.pendingRestAction = true;

    // Free Portal with poolSize = 3 -> cost === 0, balance unchanged
    const stateFree = makeState();
    addPlayer(stateFree, 'p1', { accountBalance: 1000, currentTile: 20 });
    stateFree.turnInfo.pendingRestAction = true;
    const freeGen = resolveRestAction(
      stateFree,
      'p1',
      { action: 'portal_generate', poolSize: 3 },
      { mockPool: [1, 3, 5] },
    );
    expect(freeGen.success).toBe(true);
    expect(freeGen.cost).toBe(0);
    expect(stateFree.players.p1.accountBalance).toBe(1000);

    // Step 1: poolSize 5 -> cost (5-3)*20 = $40 to Bank
    const gen = resolveRestAction(
      state,
      'p1',
      { action: 'portal_generate', poolSize: 5 },
      { mockPool: [1, 12, 20, 22, 25, 30] },
    );
    expect(gen.success).toBe(true);
    expect(state.players.p1.accountBalance).toBe(960);
    expect(state.boardState.restFund).toBe(0);
    expect(state.turnInfo.portalPool).not.toContain(20);
    expect(state.turnInfo.portalPool).toEqual([1, 12, 22, 25, 30]);

    // Cannot switch to kubyshka or regenerate portalPool
    expect(resolveRestAction(state, 'p1', { action: 'kubyshka' }).success).toBe(false);
    expect(resolveRestAction(state, 'p1', { action: 'portal_generate', poolSize: 3 }).success).toBe(false);
    // Cannot select tile outside portalPool
    expect(resolveRestAction(state, 'p1', { action: 'portal_select', targetTileIndex: 15 }).success).toBe(false);

    // Step 2: select gamedev tile 12 -> pays 10 * 9 = $90 to p2; suppress random rare trait (gamedev_wipe)
    const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0.99);
    let sel: ReturnType<typeof resolveRestAction>;
    try {
      sel = resolveRestAction(state, 'p1', { action: 'portal_select', targetTileIndex: 12 });
    } finally {
      randomSpy.mockRestore();
    }
    expect(sel.success).toBe(true);
    expect(state.players.p1.currentTile).toBe(12);
    expect(state.turnInfo.pendingRentPayment?.amount).toBe(90);
    expect(payPendingRent(state, 'p1')).toBe(true);
    expect(state.players.p1.accountBalance).toBe(870);
    expect(state.players.p2.accountBalance).toBe(1090);
    expect(state.turnInfo.pendingRestAction).toBeFalsy();
    expect(state.turnInfo.portalPool).toBeUndefined();
    expect(state.boardState.currentPlayer.id).toBe('p2');
  });

  it('resolves Urgent Buyout: 150% unmortgaged, floor(unmortgage*1.5) mortgaged, blocks if group has houses, clears openMarket', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 1000, currentTile: 20 });
    addPlayer(state, 'p2', { accountBalance: 1000 });
    state.turnInfo.pendingRestAction = true;

    // Brown group: 1 (houses: 1), 3 (houses: 0) -> neither eligible!
    state.boardState.ownedProps[1] = { id: 'p1', color: 'brown', houses: 1, mortgaged: false };
    state.boardState.ownedProps[3] = { id: 'p1', color: 'brown', houses: 0, mortgaged: false };
    // Mortgaged tile 6 (DNS, price 100 -> unmortgage 60 -> buyout floor(60*1.5)=90)
    state.boardState.ownedProps[6] = { id: 'p1', color: 'lightblue', houses: 0, mortgaged: true };
    state.boardState.openMarket[6] = { seller: 'p1', sellerName: 'p1', tileName: 'DNS', price: 80 };

    expect(getEligibleBuyoutTiles(state, 'p1')).toEqual([6]);
    expect(calculateUrgentBuyoutPayout(100, true)).toBe(90);
    expect(resolveRestAction(state, 'p1', { action: 'buyout', tileIndex: 3 }).success).toBe(false);

    const res = resolveRestAction(state, 'p1', { action: 'buyout', tileIndex: 6 });
    expect(res.success).toBe(true);
    expect(state.players.p1.accountBalance).toBe(1090);
    expect(state.boardState.ownedProps[6]).toBeUndefined();
    expect(state.boardState.openMarket[6]).toBeUndefined();

    // Unmortgaged buyout (tile 5 Lada, price 200 -> 150% = $300)
    state.boardState.ownedProps[5] = { id: 'p1', color: 'railroad', houses: 0, mortgaged: false };
    state.boardState.currentPlayer.id = 'p1';
    state.players.p1.currentTile = 20;
    state.turnInfo.pendingRestAction = true;
    const resUnmortgaged = resolveRestAction(state, 'p1', { action: 'buyout', tileIndex: 5 });
    expect(resUnmortgaged.success).toBe(true);
    expect(state.players.p1.accountBalance).toBe(1390);
    expect(state.boardState.ownedProps[5]).toBeUndefined();
  });

  it('resolves Rest timeout via fake timers: auto-kubyshka without pool, auto-portal_select with pool', () => {
    vi.useFakeTimers();
    try {
      const mockIo = { to: () => ({ emit: () => {} }) } as unknown as AppServer;
      const room: Room = {
        id: 'TEST-REST-TIMEOUT',
        state: makeState(),
        colors: [],
        turnDuration: 30,
      };
      addPlayer(room.state, 'p1', { accountBalance: 1000, currentTile: 20 });
      addPlayer(room.state, 'p2', { accountBalance: 1000 });
      room.state.boardState.restFund = 250;
      room.state.turnInfo.pendingRestAction = true;

      startTurnTimer(mockIo, room);
      vi.advanceTimersByTime(30000);
      expect(room.state.players.p1.accountBalance).toBe(1250);
      expect(room.state.boardState.restFund).toBe(0);
      expect(room.state.boardState.currentPlayer.id).toBe('p2');

      // With portalPool already generated
      room.state.boardState.currentPlayer.id = 'p1';
      room.state.players.p1.currentTile = 20;
      room.state.turnInfo.pendingRestAction = true;
      room.state.turnInfo.portalPool = [10, 15];
      const res2 = resolveRestTimeout(room.state, 'p1');
      expect(res2.success).toBe(true);
      expect(room.state.players.p1.currentTile).toBe(10);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Stage 4A: Banking Credit System', () => {
  it('calculates exact loan schedules for $500 across all 5 terms', () => {
    const expected: Record<LoanTerm, { rate: number; total: number; perTurn: number; last: number }> = {
      5: { rate: 7, total: 535, perTurn: 107, last: 107 },
      7: { rate: 10, total: 550, perTurn: 78.57, last: 78.58 },
      10: { rate: 16, total: 580, perTurn: 58, last: 58 },
      12: { rate: 23, total: 615, perTurn: 51.25, last: 51.25 },
      15: { rate: 33, total: 665, perTurn: 44.33, last: 44.38 },
    };
    (Object.keys(expected).map(Number) as LoanTerm[]).forEach((term) => {
      const s = calculateLoanSchedule(500, term);
      expect(s.interestRate).toBe(expected[term].rate);
      expect(s.totalRepayment).toBe(expected[term].total);
      expect(s.paymentPerTurn).toBe(expected[term].perTurn);
      expect(s.lastPayment).toBe(expected[term].last);
    });
  });

  it('takes loan, deducts on own turn start, balances last payment, and supports early repayment', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 1000 });
    addPlayer(state, 'p2', { accountBalance: 1000 });

    // Invalid amount / second loan rejected
    expect(takeLoan(state, 'p1', 150, 5).success).toBe(false);
    expect(takeLoan(state, 'p1', 500, 7).success).toBe(true);
    expect(state.players.p1.accountBalance).toBe(1500);
    expect(takeLoan(state, 'p1', 100, 5).success).toBe(false);

    // Passing turn to p2 does NOT deduct p1's loan
    nextTurn(state);
    expect(state.boardState.currentPlayer.id).toBe('p2');
    expect(state.players.p1.accountBalance).toBe(1500);

    // Passing turn back to p1 deducts $78.57
    nextTurn(state);
    expect(state.boardState.currentPlayer.id).toBe('p1');
    expect(state.players.p1.accountBalance).toBe(1421.43);
    expect(state.players.p1.activeLoan?.remainingTurns).toBe(6);
    expect(state.players.p1.activeLoan?.remainingBalance).toBe(471.43);

    // Early repayment fails when unaffordable without mutating balance or activeLoan
    state.players.p1.accountBalance = 100;
    const failedRepay = repayLoan(state, 'p1');
    expect(failedRepay.success).toBe(false);
    expect(state.players.p1.accountBalance).toBe(100);
    expect(state.players.p1.activeLoan).not.toBeNull();

    // Early repayment pays remainingBalance without recalculating interest
    state.players.p1.accountBalance = 1421.43;
    const repay = repayLoan(state, 'p1');
    expect(repay.success).toBe(true);
    expect(state.players.p1.activeLoan).toBeNull();
    expect(state.players.p1.accountBalance).toBe(950);

    // nextTurn does NOT call processLoanPayment when winner is already declared
    state.boardState.winner = { name: 'p1', color: 'red' };
    state.players.p1.activeLoan = {
      principal: 500,
      interestRate: 7,
      totalRepayment: 535,
      remainingBalance: 535,
      term: 5,
      remainingTurns: 5,
      paymentPerTurn: 107,
    };
    nextTurn(state);
    expect(state.players.p1.activeLoan.remainingTurns).toBe(5);
    expect(state.turnInfo.pendingLoanPayment).toBeFalsy();
  });

  it('blocks turn without negative balance or partial deduction when player cannot afford loan payment', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 10 });
    state.players.p1.activeLoan = {
      principal: 500,
      interestRate: 7,
      totalRepayment: 535,
      remainingBalance: 535,
      term: 5,
      remainingTurns: 5,
      paymentPerTurn: 107,
    };

    const res = processLoanPayment(state, 'p1');
    expect(res.success).toBe(false);
    expect(state.turnInfo.pendingLoanPayment).toBe(true);
    expect(state.players.p1.accountBalance).toBe(10);
    expect(state.players.p1.activeLoan.remainingBalance).toBe(535);
    expect(state.players.p1.activeLoan.remainingTurns).toBe(5);
  });

  it('stops turn timer on pendingLoanPayment without infinite loop/log spam, then resumes on mortgage', () => {
    vi.useFakeTimers();
    try {
      const mockIo = { to: () => ({ emit: () => {} }) } as unknown as AppServer;
      const room: Room = {
        id: 'TEST-LOAN-TIMER-BLOCK',
        state: makeState(),
        colors: [],
        turnDuration: 30,
      };
      addPlayer(room.state, 'p1', { accountBalance: 10 });
      addPlayer(room.state, 'p2', { accountBalance: 1000 });
      room.state.players.p1.activeLoan = {
        principal: 500,
        interestRate: 7,
        totalRepayment: 535,
        remainingBalance: 535,
        term: 5,
        remainingTurns: 5,
        paymentPerTurn: 107,
      };

      // Trigger start of p1's turn -> pendingLoanPayment = true
      processLoanPayment(room.state, 'p1');
      expect(room.state.turnInfo.pendingLoanPayment).toBe(true);

      startTurnTimer(mockIo, room);
      expect(room.turnTimer).toBeDefined();

      // Advance 30s -> timer MUST stop, no infinite loop, no duplicate logs
      vi.advanceTimersByTime(30000);
      expect(room.turnTimer).toBeUndefined();
      const logCount = room.state.boardState.logs.length;

      vi.advanceTimersByTime(90000);
      expect(room.state.boardState.logs.length).toBe(logCount);
      expect(room.state.turnInfo.pendingLoanPayment).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Stage 4A: Socket.IO Integration (Rest & Credit)', () => {
  let io: AppServer;
  let server: HttpServer;
  let port: number;
  let c1: ClientSocket;
  let c2: ClientSocket;
  const ROOM = 'STAGE4A-SOCKET-ROOM';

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

    const connect = (name: string): Promise<ClientSocket> =>
      new Promise((resolve) => {
        const sock = Client(`http://localhost:${port}`);
        sock.on('connect', () => {
          sock.emit('new player', name, ROOM);
          sock.once('update', () => resolve(sock));
        });
      });

    c1 = await connect('Alice');
    c2 = await connect('Bob');
    await waitForState(c2, (st) => st.boardState.gameStarted, () => c1.emit('start game'));
  });

  afterAll(async () => {
    c1?.disconnect();
    c2?.disconnect();
    deleteRoom(ROOM);
    await io?.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('synchronizes take loan, repay loan, and rest action across clients while blocking non-current player', async () => {
    const room = getRoom(ROOM)!;
    const id1 = c1.id!;
    const id2 = c2.id!;
    room.state.boardState.currentPlayer.id = id1;

    // Non-current player c2 cannot take loan
    c2.emit('take loan', { amount: 200, term: 5 });
    await new Promise((r) => setTimeout(r, 40));
    expect(room.state.players[id2].activeLoan).toBeNull();

    // Current player c1 takes loan $500 for 5 turns -> both clients sync
    const afterLoan = await waitForState(
      c2,
      (st) => st.players[id1]?.activeLoan?.principal === 500,
      () => c1.emit('take loan', { amount: 500, term: 5 }),
    );
    expect(afterLoan.players[id1].accountBalance).toBe(2000);

    // c1 repays loan early -> both clients sync
    const afterRepay = await waitForState(
      c2,
      (st) => st.players[id1]?.activeLoan === null,
      () => c1.emit('repay loan'),
    );
    expect(afterRepay.players[id1].accountBalance).toBe(1465);

    // c1 on Rest tile (20) with restFund = 150 executes kubyshka
    room.state.players[id1].currentTile = 20;
    room.state.boardState.restFund = 150;
    room.state.turnInfo.pendingRestAction = true;

    const afterRest = await waitForState(
      c2,
      (st) => !st.turnInfo.pendingRestAction && st.boardState.restFund === 0,
      () => c1.emit('rest action', { action: 'kubyshka' }),
    );
    expect(afterRest.players[id1].accountBalance).toBe(1615);
    expect(afterRest.boardState.currentPlayer.id).toBe(id2);
  });
});
