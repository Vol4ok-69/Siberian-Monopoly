import type { Server as HttpServer } from 'http';
import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
} from 'vitest';
import { io as Client, type Socket as ClientSocket } from 'socket.io-client';
import type {
  GameState,
  MiniDiceResultPayload,
  Player,
} from '@monopoly/shared';
import {
  resolveTile,
  payPendingRent,
  startAuction,
  placeAuctionBid,
  takeLoan,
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
    chatMessages: [],
    diceValue: { dice1: 2, dice2: 3 },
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

describe('Improvements: Manual rent confirmation', () => {
  it('sets pendingRentPayment without immediate deduction and transfers only on payPendingRent', () => {
    const state = makeState();
    addPlayer(state, 'p1', { currentTile: 6, accountBalance: 1000 });
    addPlayer(state, 'p2', { accountBalance: 1000 });
    state.boardState.ownedProps[6] = { id: 'p2', color: 'lightblue', houses: 0, mortgaged: false };

    resolveTile(state, 'p1', 6, { disableRareTraits: true });
    expect(state.turnInfo.pendingRentPayment).toBeDefined();
    expect(state.turnInfo.pendingRentPayment?.payerId).toBe('p1');
    expect(state.turnInfo.pendingRentPayment?.amount).toBe(6);
    expect(state.players.p1.accountBalance).toBe(1000);
    expect(state.players.p2.accountBalance).toBe(1000);
    expect(state.boardState.currentPlayer.id).toBe('p1');

    // Non-current player cannot pay someone else's pending rent
    expect(payPendingRent(state, 'p2')).toBe(false);

    // Current player confirms payment
    expect(payPendingRent(state, 'p1')).toBe(true);
    expect(state.turnInfo.pendingRentPayment).toBeUndefined();
    expect(state.players.p1.accountBalance).toBe(994);
    expect(state.players.p2.accountBalance).toBe(1006);
    expect(state.boardState.currentPlayer.id).toBe('p2');
  });
});

describe('Improvements: Auction eligibility and credit', () => {
  it('admits a $0 balance player to auction, allows taking loan during auction, and bidding', () => {
    const state = makeState();
    addPlayer(state, 'p1', { currentTile: 6, accountBalance: 1000 });
    addPlayer(state, 'p2', { accountBalance: 0 });

    startAuction(state, 6, 'p1');
    expect(state.boardState.auction?.active).toEqual(['p2']);

    // Cannot bid with $0
    expect(placeAuctionBid(state, 'p2').success).toBe(false);

    // Active auction participant can take a loan even though it's not their main turn
    const loanRes = takeLoan(state, 'p2', 200, 5);
    expect(loanRes.success).toBe(true);
    expect(state.players.p2.accountBalance).toBe(200);

    // Now p2 can place a bid!
    const bidRes = placeAuctionBid(state, 'p2');
    expect(bidRes.success).toBe(true);
    expect(state.boardState.auction?.highestBidder).toBe('p2');
  });
});

describe('Improvements: Socket.IO mini dice result & pay rent', () => {
  let io: AppServer;
  let server: HttpServer;
  let port: number;
  const ROOM = 'IMPROVEMENTS-ROOM';

  const connect = (): Promise<ClientSocket> =>
    new Promise((resolve) => {
      const c = Client(`http://127.0.0.1:${port}`, { forceNew: true });
      c.on('connect', () => resolve(c));
    });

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
    deleteRoom(ROOM);
    await new Promise<void>((resolve) => {
      void io.close(() => resolve());
    });
  });

  it('emits mini dice result for Bookmaker (2 dice) and Casino (1 die), and handles pay rent event', async () => {
    const c1 = await connect();
    const c2 = await connect();
    const p1Id = c1.id!;
    const p2Id = c2.id!;

    const joined = new Promise<void>((resolve) => {
      const onUpdate = (s: GameState) => {
        if (s.players[p1Id] && s.players[p2Id]) {
          c1.off('update', onUpdate);
          resolve();
        }
      };
      c1.on('update', onUpdate);
    });
    c1.emit('new player', 'Alice', ROOM);
    c2.emit('new player', 'Bob', ROOM);
    await joined;

    const room = getRoom(ROOM)!;
    room.state.boardState.gameStarted = true;
    room.state.boardState.currentPlayer = { id: p1Id, hasMoved: true };

    // 1. Bookmaker -> 2 dice
    room.state.players[p1Id].currentTile = 1;
    room.state.boardState.ownedProps[1] = { id: p2Id, color: 'brown', houses: 0, mortgaged: false };
    room.state.turnInfo.pendingBookmakerBet = true;

    const bmPromise = new Promise<MiniDiceResultPayload>((resolve) => {
      c1.once('mini dice result', resolve);
    });
    c1.emit('bookmaker bet', { targetSum: 7 });
    const bmResult = await bmPromise;
    expect(bmResult.kind).toBe('bookmaker');
    expect(bmResult.dice).toHaveLength(2);

    // 2. Casino -> 1 die
    room.state.boardState.currentPlayer = { id: p1Id, hasMoved: true };
    room.state.players[p1Id].currentTile = 20;
    room.state.players[p1Id].accountBalance = 500;
    room.state.turnInfo = { pendingRestAction: true };

    const casinoPromise = new Promise<MiniDiceResultPayload>((resolve) => {
      c1.once('mini dice result', resolve);
    });
    c1.emit('rest action', { action: 'casino', chosenNumbers: [1, 2] });
    const casinoResult = await casinoPromise;
    expect(casinoResult.kind).toBe('casino');
    expect(casinoResult.dice).toHaveLength(1);

    // 3. Manual pay rent over Socket.IO
    room.state.boardState.currentPlayer = { id: p1Id, hasMoved: true };
    room.state.players[p1Id].currentTile = 6;
    room.state.players[p1Id].accountBalance = 1000;
    room.state.players[p2Id].accountBalance = 1000;
    room.state.boardState.ownedProps[6] = { id: p2Id, color: 'lightblue', houses: 0, mortgaged: false };
    room.state.turnInfo = {
      pendingRentPayment: {
        payerId: p1Id,
        ownerId: p2Id,
        amount: 6,
        tileIndex: 6,
        tileName: 'DNS',
      },
    };

    const rentPaid = new Promise<GameState>((resolve) => {
      const onUpdate = (s: GameState) => {
        if (!s.turnInfo.pendingRentPayment) {
          c1.off('update', onUpdate);
          resolve(s);
        }
      };
      c1.on('update', onUpdate);
    });
    c1.emit('pay rent');
    const afterRent = await rentPaid;
    expect(afterRent.players[p1Id].accountBalance).toBe(994);
    expect(afterRent.players[p2Id].accountBalance).toBe(1006);

    c1.disconnect();
    c2.disconnect();
  });
});
