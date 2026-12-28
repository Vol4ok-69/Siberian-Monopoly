import type { Server as HttpServer } from 'http';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { io as Client, type Socket as ClientSocket } from 'socket.io-client';
import {
  isPropertyTradable,
  type GameState,
  type Player,
  type TradeOfferDetails,
  type TradeResolutionDetails,
} from '@monopoly/shared';
import {
  createTradeOffer,
  counterTradeOffer,
  acceptTradeOffer,
  declineTradeOffer,
  settleDebt,
  declareBankruptcy,
  resolveTile,
  payPendingRent,
  handleJailRoll,
  resolveBookmakerBet,
  checkBalance,
  nextTurn,
  processLoanPayment,
} from './game';
import { createServer } from './createServer';
import { registerSocketHandlers } from './socket';
import { deleteRoom, getRoom, type Room } from './rooms';
import type { AppServer } from './socket/types';
import { scheduleTradeTimeout as scheduleCounterTimeout, clearTradeTimer } from './socket/trade';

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
  activeTrades: {},
  loaded: true,
});

const addPlayer = (state: GameState, id: string, over: Partial<Player> = {}): Player => {
  const player: Player = {
    name: id,
    currentTile: 0,
    color: id === 'p1' ? 'red' : id === 'p2' ? 'blue' : 'green',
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

describe('Stage 4B: Trade Exchange & Counter-Offers (30s timer)', () => {
  it('exchanges money and properties (preserving mortgaged status and clearing openMarket)', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 1000 });
    addPlayer(state, 'p2', { accountBalance: 1000 });
    state.boardState.ownedProps[6] = { id: 'p1', color: 'red', houses: 0, mortgaged: true };
    state.boardState.openMarket[6] = { seller: 'p1', sellerName: 'p1', tileName: 'DNS', price: 80 };
    state.boardState.ownedProps[5] = { id: 'p2', color: 'blue', houses: 0, mortgaged: false };

    const offer = createTradeOffer(state, 'p1', {
      targetPlayerId: 'p2',
      offeredMoney: 100,
      offeredPropertyIndices: [6],
      requestedMoney: 50,
      requestedPropertyIndices: [5],
    });
    expect(offer.success).toBe(true);
    expect(state.turnInfo.tradeOffersMadeThisTurn).toBe(1);

    const acc = acceptTradeOffer(state, 'p2', offer.trade!.id);
    expect(acc.success).toBe(true);
    expect(state.players.p1.accountBalance).toBe(950);
    expect(state.players.p2.accountBalance).toBe(1050);
    expect(state.boardState.ownedProps[6].id).toBe('p2');
    expect(state.boardState.ownedProps[6].mortgaged).toBe(true);
    expect(state.boardState.openMarket[6]).toBeUndefined();
    expect(state.boardState.ownedProps[5].id).toBe('p1');
    expect(state.activeTrades).toEqual({});
  });

  it('blocks trading properties with buildings in the same industry group', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 1000 });
    addPlayer(state, 'p2', { accountBalance: 1000 });
    state.boardState.ownedProps[1] = { id: 'p1', color: 'red', houses: 1, mortgaged: false };
    state.boardState.ownedProps[3] = { id: 'p1', color: 'red', houses: 0, mortgaged: false };

    expect(isPropertyTradable(state, 'p1', 1)).toBe(false);
    expect(isPropertyTradable(state, 'p1', 3)).toBe(false);

    const res = createTradeOffer(state, 'p1', {
      targetPlayerId: 'p2',
      offeredMoney: 0,
      offeredPropertyIndices: [3],
      requestedMoney: 100,
      requestedPropertyIndices: [],
    });
    expect(res.success).toBe(false);
  });

  it('enforces max 3 offers per turn and resets on nextTurn; blocks non-current player', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 1000 });
    addPlayer(state, 'p2', { accountBalance: 1000 });

    // Non-current player cannot initiate
    expect(createTradeOffer(state, 'p2', {
      targetPlayerId: 'p1',
      offeredMoney: 50,
      offeredPropertyIndices: [],
      requestedMoney: 0,
      requestedPropertyIndices: [],
    }).success).toBe(false);

    for (let i = 0; i < 3; i += 1) {
      const r = createTradeOffer(state, 'p1', {
        targetPlayerId: 'p2',
        offeredMoney: 50,
        offeredPropertyIndices: [],
        requestedMoney: 0,
        requestedPropertyIndices: [],
      });
      expect(r.success).toBe(true);
    }

    // 4th offer blocked
    expect(createTradeOffer(state, 'p1', {
      targetPlayerId: 'p2',
      offeredMoney: 50,
      offeredPropertyIndices: [],
      requestedMoney: 0,
      requestedPropertyIndices: [],
    }).success).toBe(false);

    nextTurn(state);
    expect(state.boardState.currentPlayer.id).toBe('p2');
    expect(state.turnInfo.tradeOffersMadeThisTurn).toBeUndefined();
    expect(createTradeOffer(state, 'p2', {
      targetPlayerId: 'p1',
      offeredMoney: 50,
      offeredPropertyIndices: [],
      requestedMoney: 0,
      requestedPropertyIndices: [],
    }).success).toBe(true);
  });

  it('allows strictly 1 counter-offer and auto-expires after 30s via fake timers', () => {
    vi.useFakeTimers();
    try {
      const emits: string[] = [];
      const mockIo = { to: () => ({ emit: (ev: string) => emits.push(ev) }) } as unknown as AppServer;
      const room: Room = {
        id: 'TRADE-TIMER-ROOM',
        state: makeState(),
        colors: [],
      };
      addPlayer(room.state, 'p1', { accountBalance: 1000 });
      addPlayer(room.state, 'p2', { accountBalance: 1000 });

      const offer = createTradeOffer(room.state, 'p1', {
        targetPlayerId: 'p2',
        offeredMoney: 100,
        offeredPropertyIndices: [],
        requestedMoney: 0,
        requestedPropertyIndices: [],
      });
      const tradeId = offer.trade!.id;

      // First counter-offer succeeds
      const c1 = counterTradeOffer(room.state, 'p2', {
        tradeId,
        offeredMoney: 200,
        offeredPropertyIndices: [],
        requestedMoney: 0,
        requestedPropertyIndices: [],
      });
      expect(c1.success).toBe(true);
      expect(c1.trade!.status).toBe('countered');
      expect(c1.trade!.counterCount).toBe(1);

      // Second counter-offer blocked
      const c2 = counterTradeOffer(room.state, 'p1', {
        tradeId,
        offeredMoney: 150,
        offeredPropertyIndices: [],
        requestedMoney: 0,
        requestedPropertyIndices: [],
      });
      expect(c2.success).toBe(false);

      scheduleCounterTimeout(mockIo, room, tradeId);
      vi.advanceTimersByTime(30_000);
      expect(room.state.activeTrades?.[tradeId]).toBeUndefined();
      expect(room.state.players.p1.accountBalance).toBe(1000);
      expect(room.state.players.p2.accountBalance).toBe(1000);
      expect(emits).toContain('trade resolved');

      // Manual answer clears timer without firing
      const offer2 = createTradeOffer(room.state, 'p1', {
        targetPlayerId: 'p2',
        offeredMoney: 100,
        offeredPropertyIndices: [],
        requestedMoney: 0,
        requestedPropertyIndices: [],
      });
      const id2 = offer2.trade!.id;
      counterTradeOffer(room.state, 'p2', {
        tradeId: id2,
        offeredMoney: 150,
        offeredPropertyIndices: [],
        requestedMoney: 0,
        requestedPropertyIndices: [],
      });
      scheduleCounterTimeout(mockIo, room, id2);
      clearTradeTimer(room, id2);
      declineTradeOffer(room.state, 'p1', id2);
      expect(room.state.activeTrades?.[id2]).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Stage 4B: DEBT_RESOLUTION & Bankruptcy', () => {
  it('exact $0 balance does NOT bankrupt a player anymore', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 0 });
    addPlayer(state, 'p2', { accountBalance: 1000 });
    checkBalance(state);
    expect(state.players.p1).toBeDefined();
    expect(state.boardState.finishedPlayers.p1).toBeUndefined();
  });

  it('opens DEBT_RESOLUTION on rent shortfall (player & jailed restFund), tax, loan, and 3rd jail roll', () => {
    // 1. Rent to player
    const sRent = makeState();
    addPlayer(sRent, 'p1', { accountBalance: 5, currentTile: 6 });
    addPlayer(sRent, 'p2', { accountBalance: 1000 });
    sRent.boardState.ownedProps[6] = { id: 'p2', color: 'blue', houses: 0, mortgaged: false }; // rent $6
    resolveTile(sRent, 'p1', 4, { disableRareTraits: true });
    if (sRent.turnInfo.pendingRentPayment) payPendingRent(sRent, 'p1');
    expect(sRent.turnInfo.pendingDebtResolution?.creditorType).toBe('player');
    expect(sRent.turnInfo.pendingDebtResolution?.amount).toBe(6);
    expect(sRent.players.p1.accountBalance).toBe(5);

    // 2. Rent to jailed owner -> restFund
    const sJailRent = makeState();
    addPlayer(sJailRent, 'p1', { accountBalance: 5, currentTile: 6 });
    addPlayer(sJailRent, 'p2', { accountBalance: 1000, isJail: true });
    sJailRent.boardState.ownedProps[6] = { id: 'p2', color: 'blue', houses: 0, mortgaged: false };
    resolveTile(sJailRent, 'p1', 4, { disableRareTraits: true });
    if (sJailRent.turnInfo.pendingRentPayment) payPendingRent(sJailRent, 'p1');
    expect(sJailRent.turnInfo.pendingDebtResolution?.creditorType).toBe('restFund');

    // 3. Income tax -> restFund
    const sTax = makeState();
    addPlayer(sTax, 'p1', { accountBalance: 100, currentTile: 4 });
    addPlayer(sTax, 'p2', { accountBalance: 1000 });
    resolveTile(sTax, 'p1', 4);
    expect(sTax.turnInfo.pendingDebtResolution?.reason).toBe('tax');
    expect(sTax.turnInfo.pendingDebtResolution?.amount).toBe(200);

    // 4. Loan payment -> bank
    const sLoan = makeState();
    addPlayer(sLoan, 'p1', { accountBalance: 10 });
    sLoan.players.p1.activeLoan = {
      principal: 500,
      interestRate: 7,
      totalRepayment: 535,
      remainingBalance: 535,
      term: 5,
      remainingTurns: 5,
      paymentPerTurn: 107,
    };
    processLoanPayment(sLoan, 'p1');
    expect(sLoan.turnInfo.pendingDebtResolution?.reason).toBe('loan');
    expect(sLoan.turnInfo.pendingDebtResolution?.creditorType).toBe('bank');

    // 5. 3rd failed jail roll -> $50 restFund
    const sJail = makeState();
    addPlayer(sJail, 'p1', { accountBalance: 20, currentTile: 10, isJail: true, jailRounds: 2 });
    addPlayer(sJail, 'p2', { accountBalance: 1000 });
    handleJailRoll(sJail, 'p1', { dice1: 2, dice2: 3 });
    expect(sJail.turnInfo.pendingDebtResolution?.reason).toBe('jail_fine');
    expect(sJail.turnInfo.pendingDebtResolution?.creditorType).toBe('restFund');
    expect(sJail.turnInfo.pendingDebtResolution?.amount).toBe(50);

    // Pay jail fine releases player
    sJail.players.p1.accountBalance = 50;
    const paid = settleDebt(sJail, 'p1');
    expect(paid.success).toBe(true);
    expect(sJail.players.p1.isJail).toBe(false);
    expect(sJail.boardState.restFund).toBe(50);
  });

  it('handles bookmaker payout debt where debtorId !== currentPlayer.id', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 1000, currentTile: 1 });
    addPlayer(state, 'p2', { accountBalance: 10 }); // owner cannot pay $40 payout
    state.boardState.ownedProps[1] = { id: 'p2', color: 'blue', houses: 0, mortgaged: false };
    state.turnInfo.pendingBookmakerBet = true;

    const res = resolveBookmakerBet(state, 'p1', 7, { dice1: 3, dice2: 4 });
    expect(res.success).toBe(false);
    expect(state.turnInfo.pendingDebtResolution?.debtorId).toBe('p2');
    expect(state.turnInfo.pendingDebtResolution?.creditorId).toBe('p1');
    expect(state.turnInfo.pendingDebtResolution?.reason).toBe('bookmaker_payout');
    expect(state.turnInfo.pendingDebtResolution?.amount).toBe(40);

    // Owner gets cash and settles
    state.players.p2.accountBalance = 50;
    const settled = settleDebt(state, 'p2');
    expect(settled.success).toBe(true);
    expect(state.players.p2.accountBalance).toBe(10);
    expect(state.players.p1.accountBalance).toBe(1040);
    expect(state.turnInfo.pendingBookmakerBet).toBeFalsy();
    expect(state.boardState.currentPlayer.id).toBe('p2');
  });

  it('supports property buyout (up to 3 offers, 1 counter) closing debt atomically', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 5, currentTile: 6 });
    addPlayer(state, 'p2', { accountBalance: 1000 });
    state.boardState.ownedProps[6] = { id: 'p2', color: 'blue', houses: 0, mortgaged: false };
    state.boardState.ownedProps[5] = { id: 'p1', color: 'red', houses: 0, mortgaged: false };

    resolveTile(state, 'p1', 4, { disableRareTraits: true });
    if (state.turnInfo.pendingRentPayment) payPendingRent(state, 'p1');
    expect(state.turnInfo.pendingDebtResolution?.debtorId).toBe('p1');

    const buyout = createTradeOffer(state, 'p1', {
      targetPlayerId: 'p2',
      offeredMoney: 0,
      offeredPropertyIndices: [5],
      requestedMoney: 0,
      requestedPropertyIndices: [],
      isDebtBuyout: true,
    });
    expect(buyout.success).toBe(true);
    expect(state.turnInfo.pendingDebtResolution?.buyoutOffersUsed).toBe(1);

    const acc = acceptTradeOffer(state, 'p2', buyout.trade!.id);
    expect(acc.success).toBe(true);
    expect(state.boardState.ownedProps[5].id).toBe('p2');
    expect(state.turnInfo.pendingDebtResolution).toBeUndefined();
    expect(state.boardState.currentPlayer.id).toBe('p2');
  });

  it('declares bankruptcy: transfers cash to player creditor, frees props, advances turn among 3 players, and declares winner', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 5, currentTile: 6 });
    addPlayer(state, 'p2', { accountBalance: 1000 });
    addPlayer(state, 'p3', { accountBalance: 1000 });
    state.boardState.ownedProps[6] = { id: 'p2', color: 'blue', houses: 0, mortgaged: false };
    state.boardState.ownedProps[5] = { id: 'p1', color: 'red', houses: 0, mortgaged: false };

    resolveTile(state, 'p1', 4, { disableRareTraits: true });
    if (state.turnInfo.pendingRentPayment) payPendingRent(state, 'p1');
    expect(state.turnInfo.pendingDebtResolution?.debtorId).toBe('p1');

    const b1 = declareBankruptcy(state, 'p1');
    expect(b1.success).toBe(true);
    expect(state.players.p1).toBeUndefined();
    expect(state.boardState.finishedPlayers.p1).toBeDefined();
    expect(state.players.p2.accountBalance).toBe(1005);
    expect(state.boardState.ownedProps[5]).toBeUndefined();
    expect(state.boardState.currentPlayer.id).toBe('p2');
    expect(state.boardState.winner).toBeNull();

    // Second bankruptcy declares winner
    const b2 = declareBankruptcy(state, 'p2');
    expect(b2.success).toBe(true);
    expect(state.boardState.winner?.name).toBe('p3');
  });

  it('allows free escape on doubles on the 3rd jail attempt without charging $50', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 20, currentTile: 10, isJail: true, jailRounds: 2 });
    addPlayer(state, 'p2', { accountBalance: 1000 });
    handleJailRoll(state, 'p1', { dice1: 4, dice2: 4 });
    expect(state.players.p1.isJail).toBe(false);
    expect(state.players.p1.currentTile).toBe(18);
    expect(state.players.p1.accountBalance).toBe(20);
    expect(state.boardState.restFund).toBe(0);
    expect(state.turnInfo.pendingDebtResolution).toBeUndefined();
  });

  it('preserves buyoutOffersUsed on repeated resolveBookmakerBet and blocks creditor bankruptcy during active debt', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 1000, currentTile: 1 });
    addPlayer(state, 'p2', { accountBalance: 10 });
    state.boardState.ownedProps[1] = { id: 'p2', color: 'blue', houses: 0, mortgaged: false };
    state.turnInfo.pendingBookmakerBet = true;

    const first = resolveBookmakerBet(state, 'p1', 7, { dice1: 3, dice2: 4 });
    expect(first.success).toBe(false);
    expect(state.turnInfo.pendingDebtResolution?.debtorId).toBe('p2');
    state.turnInfo.pendingDebtResolution!.buyoutOffersUsed = 2;
    const logCount = state.boardState.logs.length;

    // Repeated call must NOT overwrite pendingDebtResolution or reset buyoutOffersUsed
    const repeat = resolveBookmakerBet(state, 'p1', 7, { dice1: 3, dice2: 4 });
    expect(repeat.success).toBe(false);
    expect(state.turnInfo.pendingDebtResolution?.buyoutOffersUsed).toBe(2);
    expect(state.boardState.logs.length).toBe(logCount);

    // Creditor p1 cannot declare bankruptcy while p2 is resolving the debt
    const creditorBankrupt = declareBankruptcy(state, 'p1');
    expect(creditorBankrupt.success).toBe(false);
    expect(creditorBankrupt.error).toContain('другой игрок');
  });
});

describe('Stage 4B: Socket.IO Integration (Trade & Debt)', () => {
  let io: AppServer;
  let server: HttpServer;
  let port: number;
  let c1: ClientSocket;
  let c2: ClientSocket;
  const ROOM = 'STAGE4B-SOCKET-ROOM';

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

  it('completes trade offer -> trade counter -> trade accept with trade requested/resolved events', async () => {
    const room = getRoom(ROOM)!;
    const id1 = c1.id!;
    const id2 = c2.id!;
    room.state.boardState.currentPlayer.id = id1;
    room.state.players[id1].accountBalance = 1500;
    room.state.players[id2].accountBalance = 1500;
    room.state.boardState.ownedProps[6] = { id: id1, color: 'red', houses: 0, mortgaged: false };

    const reqPromise = new Promise<TradeOfferDetails>((resolve) => {
      c2.once('trade requested', resolve);
    });
    c1.emit('trade offer', {
      targetPlayerId: id2,
      offeredMoney: 0,
      offeredPropertyIndices: [6],
      requestedMoney: 100,
      requestedPropertyIndices: [],
    });
    const reqOffer = await reqPromise;
    expect(reqOffer.offeredPropertyIndices).toEqual([6]);

    const counterReqPromise = new Promise<TradeOfferDetails>((resolve) => {
      c1.once('trade requested', resolve);
    });
    c2.emit('trade counter', {
      tradeId: reqOffer.id,
      offeredMoney: 0,
      offeredPropertyIndices: [6],
      requestedMoney: 80,
      requestedPropertyIndices: [],
    });
    const counteredOffer = await counterReqPromise;
    expect(counteredOffer.status).toBe('countered');
    expect(counteredOffer.requestedMoney).toBe(80);

    const resolvedPromise = new Promise<TradeResolutionDetails>((resolve) => {
      c2.once('trade resolved', resolve);
    });
    c1.emit('trade accept', reqOffer.id);
    const resolved = await resolvedPromise;
    expect(resolved.status).toBe('accepted');
    expect(room.state.boardState.ownedProps[6].id).toBe(id2);
    expect(room.state.players[id1].accountBalance).toBe(1580);
    expect(room.state.players[id2].accountBalance).toBe(1420);
  });

  it('resolves pendingDebtResolution via mortgage over Socket.IO', async () => {
    const room = getRoom(ROOM)!;
    const id1 = c1.id!;
    const id2 = c2.id!;
    room.state.boardState.currentPlayer.id = id1;
    room.state.players[id1].accountBalance = 10;
    room.state.players[id1].currentTile = 4; // Income tax $200
    room.state.boardState.ownedProps[5] = { id: id1, color: 'red', houses: 0, mortgaged: false }; // mortgage $100
    room.state.boardState.ownedProps[15] = { id: id1, color: 'red', houses: 0, mortgaged: false }; // mortgage $100

    resolveTile(room.state, id1, 4);
    expect(room.state.turnInfo.pendingDebtResolution?.amount).toBe(200);
    io.to(room.id).emit('update', room.state);

    // Mortgage tile 5 (+100 -> 110, still short)
    await waitForState(c2, (st) => Boolean(st.boardState.ownedProps[5]?.mortgaged), () => {
      c1.emit('mortgage property', 5);
    });
    expect(room.state.turnInfo.pendingDebtResolution).toBeDefined();

    // Mortgage tile 15 (+100 -> 210, auto-settles $200 tax into restFund!)
    const afterPaid = await waitForState(c2, (st) => !st.turnInfo.pendingDebtResolution, () => {
      c1.emit('mortgage property', 15);
    });
    expect(afterPaid.players[id1].accountBalance).toBe(10);
    expect(afterPaid.boardState.currentPlayer.id).toBe(id2);
  });
});
