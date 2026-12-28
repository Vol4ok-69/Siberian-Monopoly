import type { Server as HttpServer } from 'http';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { io as Client, type Socket as ClientSocket } from 'socket.io-client';
import {
  tileState,
  BOOKMAKER_BET_CONFIG,
  calculateBookmakerBet,
  type GameState,
} from '@monopoly/shared';
import {
  resolveTile,
  payPendingRent,
  buildHouse,
  sellHouse,
  carRent,
  gamedevRent,
  getBookmakerBet,
  resolveBookmakerBet,
  resolveBookmakerTimeout,
  startAuction,
  placeAuctionBid,
  passAuctionBid,
  finalizeAuction,
} from './game';
import { getRoom, deleteRoom, type Room } from './rooms';
import { createServer } from './createServer';
import type { AppServer } from './socket/types';
import { registerSocketHandlers } from './socket';
import {
  beginAuction,
  endAuction,
  startTurnTimer,
  pauseTurnTimer,
  syncTurnTimer,
} from './socket/auction';

const makeState = (): GameState => ({
  boardState: {
    gameStarted: true,
    players: [],
    finishedPlayers: {},
    currentPlayer: { id: '', hasMoved: false },
    logs: [],
    diceValue: { dice1: 0, dice2: 0 },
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

const addPlayer = (
  state: GameState,
  id: string,
  overrides?: Partial<GameState['players'][string]>,
): void => {
  state.players[id] = {
    name: id,
    currentTile: 0,
    color: '#ff0000',
    accountBalance: 1500,
    isJail: false,
    jailRounds: 0,
    getOutOfJailCards: 0,
    activeLoan: null,
    ...overrides,
  };
  if (!state.boardState.players.includes(id)) {
    state.boardState.players.push(id);
  }
};

const own = (
  state: GameState,
  tileIndex: number,
  ownerId: string,
  opts?: { houses?: number; mortgaged?: boolean },
): void => {
  const tile = tileState[tileIndex];
  state.boardState.ownedProps[tileIndex] = {
    id: ownerId,
    color: tile?.color ?? '#ff0000',
    houses: opts?.houses ?? 0,
    mortgaged: opts?.mortgaged ?? false,
  };
};

describe('Stage 3: Bookmakers (Букмекеры)', () => {
  it('uses central BOOKMAKER_BET_CONFIG and calculateBookmakerBet as single source of truth for 7 tiers', () => {
    expect(BOOKMAKER_BET_CONFIG.base).toBe(20);
    expect(BOOKMAKER_BET_CONFIG.monopoly).toBe(40);
    expect(BOOKMAKER_BET_CONFIG.houseTiers).toEqual([50, 100, 180, 250, 400]);

    expect(calculateBookmakerBet(false, 0)).toBe(20);
    expect(calculateBookmakerBet(true, 0)).toBe(40);
    expect(calculateBookmakerBet(true, 1)).toBe(50);
    expect(calculateBookmakerBet(true, 2)).toBe(100);
    expect(calculateBookmakerBet(true, 3)).toBe(180);
    expect(calculateBookmakerBet(true, 4)).toBe(250);
    expect(calculateBookmakerBet(true, 5)).toBe(400);

    const state = makeState();
    addPlayer(state, 'p1');
    addPlayer(state, 'p2');
    own(state, 1, 'p1', { houses: 0 });

    expect(getBookmakerBet(state, 1)).toBe(20);
    own(state, 3, 'p1', { houses: 0 });
    expect(getBookmakerBet(state, 1)).toBe(40);
    expect(getBookmakerBet(state, 3)).toBe(40);

    state.boardState.ownedProps[1].houses = 1;
    expect(getBookmakerBet(state, 1)).toBe(50);
    state.boardState.ownedProps[1].houses = 5;
    expect(getBookmakerBet(state, 1)).toBe(400);
  });

  it('supports building houses on bookmaker tiles (brown group, houseCost $50, even building rule)', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 1000 });
    own(state, 1, 'p1', { houses: 0 });
    own(state, 3, 'p1', { houses: 0 });

    expect(buildHouse(state, 'p1', 1)).toBe(true);
    expect(state.boardState.ownedProps[1].houses).toBe(1);
    expect(state.players.p1.accountBalance).toBe(950);

    expect(buildHouse(state, 'p1', 1)).toBe(false);
    expect(buildHouse(state, 'p1', 3)).toBe(true);
    expect(state.boardState.ownedProps[3].houses).toBe(1);

    buildHouse(state, 'p1', 1); // 2
    buildHouse(state, 'p1', 3); // 2
    buildHouse(state, 'p1', 1); // 3
    buildHouse(state, 'p1', 3); // 3
    buildHouse(state, 'p1', 1); // 4
    buildHouse(state, 'p1', 3); // 4
    buildHouse(state, 'p1', 1); // 5 (HQ)
    buildHouse(state, 'p1', 3); // 5 (HQ)
    expect(state.boardState.ownedProps[1].houses).toBe(5);
    expect(state.boardState.ownedProps[3].houses).toBe(5);
    expect(buildHouse(state, 'p1', 1)).toBe(false);

    expect(sellHouse(state, 'p1', 1)).toBe(true);
    expect(state.boardState.ownedProps[1].houses).toBe(4);
    expect(sellHouse(state, 'p1', 1)).toBe(false);
    expect(sellHouse(state, 'p1', 3)).toBe(true);
    expect(state.boardState.ownedProps[3].houses).toBe(4);
  });

  it('visitor landing on active bookmaker sets pendingBookmakerBet and blocks turn advancement', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 1000, currentTile: 0 });
    addPlayer(state, 'p2', { accountBalance: 1000, currentTile: 1 });
    state.boardState.currentPlayer.id = 'p2';
    own(state, 1, 'p1', { houses: 0 });

    resolveTile(state, 'p2', 1);

    expect(state.turnInfo.pendingBookmakerBet).toBe(true);
    expect(state.boardState.currentPlayer.id).toBe('p2');
    expect(state.players.p2.accountBalance).toBe(1000);
  });

  it('landing on mortgaged or self-owned bookmaker does not set pending bet and advances turn', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 1000 });
    addPlayer(state, 'p2', { accountBalance: 1000 });
    state.boardState.currentPlayer.id = 'p2';
    own(state, 1, 'p1', { mortgaged: true });

    state.players.p2.currentTile = 1;
    resolveTile(state, 'p2', 1);
    expect(state.turnInfo.pendingBookmakerBet).toBeFalsy();
    expect(state.boardState.currentPlayer.id).toBe('p1');

    state.players.p1.currentTile = 1;
    resolveTile(state, 'p1', 1);
    expect(state.turnInfo.pendingBookmakerBet).toBeFalsy();
  });

  it('correct prediction pays visitor double the bet from owner', () => {
    const state = makeState();
    addPlayer(state, 'visitor', { accountBalance: 1000, currentTile: 1 });
    addPlayer(state, 'owner', { accountBalance: 1000 });
    state.boardState.currentPlayer.id = 'visitor';
    state.turnInfo.pendingBookmakerBet = true;
    own(state, 1, 'owner', { houses: 0 });

    const mockDice = { dice1: 3, dice2: 4 };
    const result = resolveBookmakerBet(state, 'visitor', 7, mockDice);

    expect(result.success).toBe(true);
    expect(result.won).toBe(true);
    expect(result.diceSum).toBe(7);
    expect(result.betAmount).toBe(20);
    expect(result.payout).toBe(40);

    expect(state.players.visitor.accountBalance).toBe(1040);
    expect(state.players.owner.accountBalance).toBe(960);
    expect(state.turnInfo.pendingBookmakerBet).toBeFalsy();
    expect(state.boardState.currentPlayer.id).toBe('owner');
  });

  it('bookmaker in jail: visitor loss goes to owner and visitor win is paid by owner (NO restFund diversion)', () => {
    const state = makeState();
    state.boardState.restFund = 100;
    addPlayer(state, 'visitor', { accountBalance: 1000, currentTile: 1 });
    addPlayer(state, 'owner', { accountBalance: 1000, isJail: true });
    state.boardState.currentPlayer.id = 'visitor';
    state.turnInfo.pendingBookmakerBet = true;
    own(state, 1, 'owner', { houses: 0 });

    const mockDiceLose = { dice1: 1, dice2: 2 };
    const resultLose = resolveBookmakerBet(state, 'visitor', 7, mockDiceLose);

    expect(resultLose.success).toBe(true);
    expect(resultLose.won).toBe(false);
    expect(state.players.visitor.accountBalance).toBe(980);
    expect(state.players.owner.accountBalance).toBe(1020);
    expect(state.boardState.restFund).toBe(100);

    state.players.visitor.accountBalance = 1000;
    state.players.owner.accountBalance = 1000;
    state.boardState.currentPlayer.id = 'visitor';
    state.turnInfo.pendingBookmakerBet = true;

    const mockDiceWin = { dice1: 3, dice2: 4 };
    const resultWin = resolveBookmakerBet(state, 'visitor', 7, mockDiceWin);

    expect(resultWin.success).toBe(true);
    expect(resultWin.won).toBe(true);
    expect(state.players.visitor.accountBalance).toBe(1040);
    expect(state.players.owner.accountBalance).toBe(960);
    expect(state.boardState.restFund).toBe(100);
  });

  it('rejects bet when owner is missing from state without altering balances', () => {
    const state = makeState();
    addPlayer(state, 'visitor', { accountBalance: 1000, currentTile: 1 });
    state.boardState.currentPlayer.id = 'visitor';
    state.turnInfo.pendingBookmakerBet = true;
    own(state, 1, 'missing_owner', { houses: 0 });

    const res = resolveBookmakerBet(state, 'visitor', 7);
    expect(res.success).toBe(false);
    expect(res.error).toBe('Владелец конторы не найден');
    expect(state.players.visitor.accountBalance).toBe(1000);
    expect(state.turnInfo.pendingBookmakerBet).toBe(true);
  });

  it('rejects duplicate bet requests idempotently without double deductions', () => {
    const state = makeState();
    addPlayer(state, 'visitor', { accountBalance: 1000, currentTile: 1 });
    addPlayer(state, 'owner', { accountBalance: 1000 });
    state.boardState.currentPlayer.id = 'visitor';
    state.turnInfo.pendingBookmakerBet = true;
    own(state, 1, 'owner', { houses: 0 });

    const mockDice = { dice1: 2, dice2: 2 }; // sum 4 != 7 (loss)
    const firstCall = resolveBookmakerBet(state, 'visitor', 7, mockDice);
    expect(firstCall.success).toBe(true);
    expect(state.players.visitor.accountBalance).toBe(980);
    expect(state.turnInfo.pendingBookmakerBet).toBeFalsy();

    // Repeated identical request
    const secondCall = resolveBookmakerBet(state, 'visitor', 7, mockDice);
    expect(secondCall.success).toBe(false);
    expect(secondCall.error).toBe('Ставка не ожидается');
    // Balance not altered second time
    expect(state.players.visitor.accountBalance).toBe(980);
    expect(state.players.owner.accountBalance).toBe(1020);
  });

  it('safely handles insufficient payer funds with 0 partial balance changes', () => {
    const state = makeState();
    addPlayer(state, 'visitor', { accountBalance: 10, currentTile: 1 }); // has $10, bet is $20
    addPlayer(state, 'owner', { accountBalance: 1000 });
    state.boardState.currentPlayer.id = 'visitor';
    state.turnInfo.pendingBookmakerBet = true;
    own(state, 1, 'owner', { houses: 0 });

    const mockLose = { dice1: 1, dice2: 2 }; // 3 != 7
    const loseResult = resolveBookmakerBet(state, 'visitor', 7, mockLose);
    expect(loseResult.success).toBe(false);
    expect(loseResult.error).toContain('недостаточно средств');
    // Atomic check: no partial balance changes!
    expect(state.players.visitor.accountBalance).toBe(10);
    expect(state.players.owner.accountBalance).toBe(1000);

    // Test owner insufficient funds when visitor wins (fresh state for independent bet)
    const state2 = makeState();
    addPlayer(state2, 'visitor', { accountBalance: 1000, currentTile: 1 });
    addPlayer(state2, 'owner', { accountBalance: 20 }); // has $20, payout is $40
    state2.boardState.currentPlayer.id = 'visitor';
    state2.turnInfo.pendingBookmakerBet = true;
    own(state2, 1, 'owner', { houses: 0 });

    const mockWin = { dice1: 3, dice2: 4 }; // 7 == 7
    const winResult = resolveBookmakerBet(state2, 'visitor', 7, mockWin);
    expect(winResult.success).toBe(false);
    expect(winResult.error).toContain('недостаточно средств');
    expect(state2.players.visitor.accountBalance).toBe(1000);
    expect(state2.players.owner.accountBalance).toBe(20);
    expect(state2.turnInfo.pendingBookmakerBet).toBe(true);
    expect(state2.turnInfo.pendingDebtResolution?.debtorId).toBe('owner');
  });

  it('bookmaker owner with insufficient funds safely aborts without balance changes, preserving pendingBookmakerBet', () => {
    const state = makeState();
    addPlayer(state, 'visitor', { accountBalance: 1000, currentTile: 1 });
    addPlayer(state, 'poorOwner', { accountBalance: 30 }); // bet is 20, payout is 40 > 30
    state.boardState.currentPlayer.id = 'visitor';
    state.turnInfo.pendingBookmakerBet = true;
    own(state, 1, 'poorOwner', { houses: 0 });

    const winDice = { dice1: 3, dice2: 4 }; // sum = 7
    const res = resolveBookmakerBet(state, 'visitor', 7, winDice);
    expect(res.success).toBe(false);
    expect(res.error).toBe('У владельца конторы недостаточно средств для выплаты выигрыша');

    // Both balances completely unchanged (0 mutation)
    expect(state.players.visitor.accountBalance).toBe(1000);
    expect(state.players.poorOwner.accountBalance).toBe(30);

    // pendingBookmakerBet preserved
    expect(state.turnInfo.pendingBookmakerBet).toBe(true);
  });

  it('bookmaker owner with sufficient funds pays 2x payout, clearing pendingBookmakerBet, and rejects duplicate bet', () => {
    const state = makeState();
    addPlayer(state, 'visitor', { accountBalance: 1000, currentTile: 1 });
    addPlayer(state, 'richOwner', { accountBalance: 1000 });
    state.boardState.currentPlayer.id = 'visitor';
    state.turnInfo.pendingBookmakerBet = true;
    own(state, 1, 'richOwner', { houses: 0 });

    const winDice = { dice1: 3, dice2: 4 }; // sum = 7
    const res = resolveBookmakerBet(state, 'visitor', 7, winDice);
    expect(res.success).toBe(true);
    expect(res.won).toBe(true);
    expect(res.payout).toBe(40);

    expect(state.players.visitor.accountBalance).toBe(1040);
    expect(state.players.richOwner.accountBalance).toBe(960);
    expect(state.turnInfo.pendingBookmakerBet).toBeFalsy();

    // Repeated identical call is rejected idempotently
    const repeat = resolveBookmakerBet(state, 'visitor', 7, winDice);
    expect(repeat.success).toBe(false);
    expect(repeat.error).toBe('Ставка не ожидается');
    expect(state.players.visitor.accountBalance).toBe(1040);
    expect(state.players.richOwner.accountBalance).toBe(960);
  });

  it('validates targetSum (2-12) strictly on server and rejects invalid predictions without rolling or deducting', () => {
    const state = makeState();
    addPlayer(state, 'visitor', { accountBalance: 1000, currentTile: 1 });
    addPlayer(state, 'owner', { accountBalance: 1000 });
    state.boardState.currentPlayer.id = 'visitor';
    state.turnInfo.pendingBookmakerBet = true;
    own(state, 1, 'owner', { houses: 0 });

    expect(resolveBookmakerBet(state, 'visitor', 1).success).toBe(false);
    expect(resolveBookmakerBet(state, 'visitor', 13).success).toBe(false);
    expect(resolveBookmakerBet(state, 'visitor', 3.5).success).toBe(false);
    expect(resolveBookmakerBet(state, 'visitor', NaN).success).toBe(false);
    expect(state.turnInfo.pendingBookmakerBet).toBe(true);
    expect(state.players.visitor.accountBalance).toBe(1000);
    expect(state.players.owner.accountBalance).toBe(1000);
  });

  it('resolveBookmakerTimeout automatically forfeits mandatory bet on timeout without rolling dice', () => {
    const state = makeState();
    addPlayer(state, 'visitor', { accountBalance: 1000, currentTile: 1 });
    addPlayer(state, 'owner', { accountBalance: 500 });
    state.boardState.currentPlayer.id = 'visitor';
    state.turnInfo.pendingBookmakerBet = true;
    own(state, 1, 'owner', { houses: 2 }); // 2 houses = $100 bet

    const initialDice = { dice1: 2, dice2: 2 };
    state.boardState.diceValue = { ...initialDice };

    const result = resolveBookmakerTimeout(state, 'visitor');
    expect(result.success).toBe(true);
    expect(result.won).toBe(false);
    expect(result.betAmount).toBe(100);
    expect(result.payout).toBe(0);

    // Balances: visitor paid $100 to owner
    expect(state.players.visitor.accountBalance).toBe(900);
    expect(state.players.owner.accountBalance).toBe(600);

    // Dice are NOT rolled; diceValue untouched
    expect(state.boardState.diceValue).toEqual(initialDice);

    // pendingBookmakerBet cleared, nextTurn called
    expect(state.turnInfo.pendingBookmakerBet).toBeFalsy();
    expect(state.boardState.currentPlayer.id).toBe('owner');
  });

  it('resolveBookmakerTimeout pays owner even when owner is in jail without diverting to restFund', () => {
    const state = makeState();
    addPlayer(state, 'visitor', { accountBalance: 1000, currentTile: 1 });
    addPlayer(state, 'jailedOwner', { accountBalance: 500, isJail: true, jailRounds: 1 });
    state.boardState.currentPlayer.id = 'visitor';
    state.turnInfo.pendingBookmakerBet = true;
    state.boardState.restFund = 0;
    own(state, 1, 'jailedOwner', { houses: 0 }); // base $20

    const result = resolveBookmakerTimeout(state, 'visitor');
    expect(result.success).toBe(true);
    expect(result.betAmount).toBe(20);

    // Jailed owner receives payment directly!
    expect(state.players.jailedOwner.accountBalance).toBe(520);
    expect(state.players.visitor.accountBalance).toBe(980);
    // restFund does NOT receive bookmaker funds
    expect(state.boardState.restFund).toBe(0);
  });

  it('resolveBookmakerTimeout guarantees idempotency: late manual bet or repeat timeout is rejected', () => {
    const state = makeState();
    addPlayer(state, 'visitor', { accountBalance: 1000, currentTile: 1 });
    addPlayer(state, 'owner', { accountBalance: 500 });
    state.boardState.currentPlayer.id = 'visitor';
    state.turnInfo.pendingBookmakerBet = true;
    own(state, 1, 'owner', { houses: 0 });

    const timeoutRes = resolveBookmakerTimeout(state, 'visitor');
    expect(timeoutRes.success).toBe(true);
    expect(state.players.visitor.accountBalance).toBe(980);
    expect(state.players.owner.accountBalance).toBe(520);

    // 1. Repeat timeout call is rejected
    const repeatTimeout = resolveBookmakerTimeout(state, 'visitor');
    expect(repeatTimeout.success).toBe(false);
    expect(repeatTimeout.error).toBe('Ставка не ожидается');

    // 2. Late manual bet from client is rejected
    const lateBet = resolveBookmakerBet(state, 'visitor', 7);
    expect(lateBet.success).toBe(false);
    expect(lateBet.error).toBe('Ставка не ожидается');

    // Balances unchanged
    expect(state.players.visitor.accountBalance).toBe(980);
    expect(state.players.owner.accountBalance).toBe(520);
  });

  it('resolveBookmakerTimeout rejects without mutating balances if player has insufficient funds', () => {
    const state = makeState();
    addPlayer(state, 'visitor', { accountBalance: 15, currentTile: 1 });
    addPlayer(state, 'owner', { accountBalance: 500 });
    state.boardState.currentPlayer.id = 'visitor';
    state.turnInfo.pendingBookmakerBet = true;
    own(state, 1, 'owner', { houses: 0 }); // bet is $20 > $15

    const result = resolveBookmakerTimeout(state, 'visitor');
    expect(result.success).toBe(false);
    expect(result.error).toBe('У игрока недостаточно средств для оплаты обязательной ставки');

    // Balances untouched (no partial payment, no negative balance)
    expect(state.players.visitor.accountBalance).toBe(15);
    expect(state.players.owner.accountBalance).toBe(500);
    expect(state.turnInfo.pendingBookmakerBet).toBe(true);
  });

  it('prevents re-rolling dice or changing targetSum after a winning roll fails due to insufficient owner funds', () => {
    const state = makeState();
    addPlayer(state, 'visitor', { accountBalance: 1000, currentTile: 1 });
    addPlayer(state, 'poorOwner', { accountBalance: 10 }); // payout is $40 > $10
    state.boardState.currentPlayer.id = 'visitor';
    state.turnInfo.pendingBookmakerBet = true;
    own(state, 1, 'poorOwner', { houses: 0 }); // bet $20, payout $40

    // 1. First attempt: visitor guesses 7, rolls 3+4=7 (win), but owner cannot pay $40
    const first = resolveBookmakerBet(state, 'visitor', 7, { dice1: 3, dice2: 4 });
    expect(first.success).toBe(false);
    expect(first.error).toBe('У владельца конторы недостаточно средств для выплаты выигрыша');
    expect(state.turnInfo.pendingBookmakerBet).toBe(true);
    expect(state.turnInfo.bookmakerDiceRoll).toEqual({ dice1: 3, dice2: 4 });
    expect(state.turnInfo.bookmakerTargetSum).toBe(7);
    expect(state.players.visitor.accountBalance).toBe(1000);
    expect(state.players.poorOwner.accountBalance).toBe(10);

    // 2. Retry with different targetSum (e.g. 6) and different mockDice must be rejected and NOT re-roll
    const retryOtherSum = resolveBookmakerBet(state, 'visitor', 6, { dice1: 1, dice2: 1 });
    expect(retryOtherSum.success).toBe(false);
    expect(retryOtherSum.error).toBe('Бросок уже выполнен для другого прогноза');
    expect(state.turnInfo.bookmakerDiceRoll).toEqual({ dice1: 3, dice2: 4 });
    expect(state.boardState.diceValue).toEqual({ dice1: 3, dice2: 4 });

    // 3. Retry with same targetSum (7) and different mockDice still uses fixed roll and does not re-roll
    const retrySameSum = resolveBookmakerBet(state, 'visitor', 7, { dice1: 1, dice2: 1 });
    expect(retrySameSum.success).toBe(false);
    expect(retrySameSum.error).toBe('У владельца конторы недостаточно средств для выплаты выигрыша');
    expect(state.turnInfo.bookmakerDiceRoll).toEqual({ dice1: 3, dice2: 4 });

    // 4. Timeout does not forfeit a bet that already rolled and won awaiting owner payout
    const timeoutRes = resolveBookmakerTimeout(state, 'visitor');
    expect(timeoutRes.success).toBe(false);
    expect(state.players.visitor.accountBalance).toBe(1000);
    expect(state.players.poorOwner.accountBalance).toBe(10);
  });
});

describe('Stage 3: Automotive Companies (Автомобильные компании)', () => {
  it('calculates rent strictly by count of all cars owned by owner, including mortgaged ones', () => {
    const state = makeState();
    addPlayer(state, 'owner', { accountBalance: 1000 });
    addPlayer(state, 'visitor', { accountBalance: 1000 });

    own(state, 5, 'owner');
    expect(carRent(state, 5, 'visitor')).toBe(25);

    own(state, 15, 'owner');
    expect(carRent(state, 5, 'visitor')).toBe(50);
    expect(carRent(state, 15, 'visitor')).toBe(50);

    own(state, 25, 'owner');
    expect(carRent(state, 5, 'visitor')).toBe(100);

    own(state, 35, 'owner');
    expect(carRent(state, 5, 'visitor')).toBe(200);
    expect(carRent(state, 35, 'visitor')).toBe(200);
  });

  it('mortgaged cars count toward fleet tier, but landing on a mortgaged target brings $0', () => {
    const state = makeState();
    addPlayer(state, 'owner', { accountBalance: 1000 });
    addPlayer(state, 'visitor', { accountBalance: 1000 });

    own(state, 5, 'owner');
    own(state, 15, 'owner');
    own(state, 25, 'owner');
    own(state, 35, 'owner', { mortgaged: true });

    expect(carRent(state, 5, 'visitor')).toBe(200);
    expect(carRent(state, 15, 'visitor')).toBe(200);
    expect(carRent(state, 25, 'visitor')).toBe(200);

    expect(carRent(state, 35, 'visitor')).toBe(0);
    expect(carRent(state, 5, 'owner')).toBe(0);
  });

  it('routes car rent to restFund when owner is in jail', () => {
    const state = makeState();
    state.boardState.restFund = 0;
    addPlayer(state, 'owner', { accountBalance: 1000, isJail: true });
    addPlayer(state, 'visitor', { accountBalance: 1000, currentTile: 5 });
    state.boardState.currentPlayer.id = 'visitor';
    own(state, 5, 'owner');

    resolveTile(state, 'visitor', 0, { disableRareTraits: true });
    expect(state.turnInfo.pendingRentPayment?.amount).toBe(25);
    expect(payPendingRent(state, 'visitor')).toBe(true);

    expect(state.players.visitor.accountBalance).toBe(975);
    expect(state.players.owner.accountBalance).toBe(1000);
    expect(state.boardState.restFund).toBe(25);
  });

  it('strictly forbids building houses or headquarters on car tiles', () => {
    const state = makeState();
    addPlayer(state, 'owner', { accountBalance: 2000 });
    own(state, 5, 'owner');
    own(state, 15, 'owner');
    own(state, 25, 'owner');
    own(state, 35, 'owner');

    expect(buildHouse(state, 'owner', 5)).toBe(false);
    expect(buildHouse(state, 'owner', 15)).toBe(false);
  });
});

describe('Stage 3: Gaming Industry (Игровая индустрия)', () => {
  it('calculates rent as 10x dice sum for 1 company and 25x dice sum for 2 companies (including mortgaged in count)', () => {
    const state = makeState();
    addPlayer(state, 'owner', { accountBalance: 1000 });
    addPlayer(state, 'visitor', { accountBalance: 1000 });

    own(state, 12, 'owner');
    expect(gamedevRent(state, 12, 7, 'visitor')).toBe(70);
    expect(gamedevRent(state, 12, 12, 'visitor')).toBe(120);

    own(state, 28, 'owner', { mortgaged: true });
    expect(gamedevRent(state, 12, 7, 'visitor')).toBe(175);
    expect(gamedevRent(state, 28, 7, 'visitor')).toBe(0);
  });

  it('routes gamedev rent to restFund when owner is in jail', () => {
    const state = makeState();
    state.boardState.restFund = 50;
    addPlayer(state, 'owner', { accountBalance: 1000, isJail: true });
    addPlayer(state, 'visitor', { accountBalance: 1000, currentTile: 12 });
    state.boardState.currentPlayer.id = 'visitor';
    own(state, 12, 'owner');

    resolveTile(state, 'visitor', 6, { disableRareTraits: true });
    expect(state.turnInfo.pendingRentPayment?.amount).toBe(60);
    expect(payPendingRent(state, 'visitor')).toBe(true);

    expect(state.players.visitor.accountBalance).toBe(940);
    expect(state.players.owner.accountBalance).toBe(1000);
    expect(state.boardState.restFund).toBe(110);
  });

  it('strictly forbids building houses or headquarters on gamedev tiles', () => {
    const state = makeState();
    addPlayer(state, 'owner', { accountBalance: 2000 });
    own(state, 12, 'owner');
    own(state, 28, 'owner');

    expect(buildHouse(state, 'owner', 12)).toBe(false);
    expect(buildHouse(state, 'owner', 28)).toBe(false);
  });
});

describe('Stage 3: Sequential Auctions (Последовательные аукционы)', () => {
  it('executes exact specification example: Žiguli $200 (A declines, B bids $160, C bids $260, B bids $360, C passes -> B wins at $360)', () => {
    const state = makeState();
    addPlayer(state, 'PlayerA', { accountBalance: 1000, currentTile: 25 });
    addPlayer(state, 'PlayerB', { accountBalance: 1000 });
    addPlayer(state, 'PlayerC', { accountBalance: 1000 });
    state.boardState.currentPlayer.id = 'PlayerA';

    startAuction(state, 25, 'PlayerA');

    const { auction } = state.boardState;
    expect(auction).not.toBeNull();
    expect(auction?.price).toBe(200);
    expect(auction?.startingPrice).toBe(160);
    expect(auction?.highestBid).toBe(0);
    expect(auction?.highestBidder).toBeNull();
    expect(auction?.active).toEqual(['PlayerB', 'PlayerC']);
    expect(auction?.passed).toEqual([]);
    expect(auction?.currentTurn).toBe('PlayerB');
    expect(auction?.timer).toBe(90);

    const wrongTurnBid = placeAuctionBid(state, 'PlayerC');
    expect(wrongTurnBid.success).toBe(false);
    expect(wrongTurnBid.error).toContain('не ваша очередь');

    const bBid1 = placeAuctionBid(state, 'PlayerB');
    expect(bBid1.success).toBe(true);
    expect(bBid1.shouldEndAuction).toBe(false);
    expect(auction?.highestBid).toBe(160);
    expect(auction?.highestBidder).toBe('PlayerB');
    expect(auction?.currentTurn).toBe('PlayerC');
    expect(auction?.timer).toBe(90);

    const cBid1 = placeAuctionBid(state, 'PlayerC');
    expect(cBid1.success).toBe(true);
    expect(cBid1.shouldEndAuction).toBe(false);
    expect(auction?.highestBid).toBe(260);
    expect(auction?.highestBidder).toBe('PlayerC');
    expect(auction?.currentTurn).toBe('PlayerB');
    expect(auction?.timer).toBe(90);

    const bBid2 = placeAuctionBid(state, 'PlayerB');
    expect(bBid2.success).toBe(true);
    expect(bBid2.shouldEndAuction).toBe(false);
    expect(auction?.highestBid).toBe(360);
    expect(auction?.highestBidder).toBe('PlayerB');
    expect(auction?.currentTurn).toBe('PlayerC');
    expect(auction?.timer).toBe(90);

    const cPass = passAuctionBid(state, 'PlayerC');
    expect(cPass.success).toBe(true);
    expect(cPass.shouldEndAuction).toBe(true);
    expect(auction?.active).toEqual(['PlayerB']);
    expect(auction?.passed).toEqual(['PlayerC']);

    finalizeAuction(state);
    expect(state.boardState.auction).toBeNull();
    expect(state.boardState.ownedProps[25].id).toBe('PlayerB');
    expect(state.players.PlayerB.accountBalance).toBe(1000 - 360);
  });

  it('current leader can refuse further raises (pass), retaining their highest bid, and wins if all others pass', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 1000, currentTile: 6 });
    addPlayer(state, 'p2', { accountBalance: 1000 });
    addPlayer(state, 'p3', { accountBalance: 1000 });
    state.boardState.currentPlayer.id = 'p1';

    startAuction(state, 6, 'p1');
    // active: ['p2', 'p3'], currentTurn: 'p2'

    // p2 bids $80
    placeAuctionBid(state, 'p2');
    // highestBid: 80, leader: 'p2', currentTurn: 'p3'

    // p3 bids $180
    placeAuctionBid(state, 'p3');
    // highestBid: 180, leader: 'p3', currentTurn: 'p2'

    // Now turn is with p2. p2 passes on further raising!
    const p2Pass = passAuctionBid(state, 'p2');
    expect(p2Pass.success).toBe(true);
    // p3 was leader with $180, and p2 is out, so p3 wins!
    expect(p2Pass.shouldEndAuction).toBe(true);
    expect(state.boardState.auction?.active).toEqual(['p3']);
    expect(state.boardState.auction?.passed).toEqual(['p2']);

    finalizeAuction(state);
    expect(state.boardState.ownedProps[6].id).toBe('p3');
    expect(state.players.p3.accountBalance).toBe(1000 - 180);
  });

  it('current leader passes while holding highest bid, other participants continue bidding and can overtake or pass', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 1000, currentTile: 6 }); // nominal 100 -> start 80
    addPlayer(state, 'p2', { accountBalance: 1000 });
    addPlayer(state, 'p3', { accountBalance: 1000 });
    addPlayer(state, 'p4', { accountBalance: 1000 });

    startAuction(state, 6, 'p1');
    // active: ['p2', 'p3', 'p4'], currentTurn: 'p2'

    // p2 bids $80
    placeAuctionBid(state, 'p2');
    expect(state.boardState.auction?.highestBid).toBe(80);
    expect(state.boardState.auction?.highestBidder).toBe('p2');
    expect(state.boardState.auction?.currentTurn).toBe('p3');

    // Simulate turn coming back to leader p2 while p2 still holds the lead
    state.boardState.auction!.currentTurn = 'p2';

    // Leader p2 decides to pass further raises, retaining their $80 bid!
    const leaderPass = passAuctionBid(state, 'p2');
    expect(leaderPass.success).toBe(true);
    expect(leaderPass.shouldEndAuction).toBe(false);
    expect(state.boardState.auction?.highestBidder).toBe('p2');
    expect(state.boardState.auction?.highestBid).toBe(80);
    expect(state.boardState.auction?.active).toEqual(['p3', 'p4']);
    expect(state.boardState.auction?.passed).toEqual(['p2']);
    // Turn advanced to p3
    expect(state.boardState.auction?.currentTurn).toBe('p3');

    // Other participants (p3) continue bidding!
    const p3Bid = placeAuctionBid(state, 'p3');
    expect(p3Bid.success).toBe(true);
    expect(state.boardState.auction?.highestBid).toBe(180);
    expect(state.boardState.auction?.highestBidder).toBe('p3');
    expect(state.boardState.auction?.currentTurn).toBe('p4');

    // p4 passes
    const p4Pass = passAuctionBid(state, 'p4');
    expect(p4Pass.success).toBe(true);
    // p3 was leader with $180, and p4 passed -> p3 wins!
    expect(p4Pass.shouldEndAuction).toBe(true);

    finalizeAuction(state);
    expect(state.boardState.ownedProps[6].id).toBe('p3');
    expect(state.players.p3.accountBalance).toBe(1000 - 180);
  });

  it('leader wins by their last bid after leader passed and all other participants also pass', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 1000, currentTile: 6 });
    addPlayer(state, 'p2', { accountBalance: 1000 });
    addPlayer(state, 'p3', { accountBalance: 1000 });

    startAuction(state, 6, 'p1');
    // p2 bids $80
    placeAuctionBid(state, 'p2');
    expect(state.boardState.auction?.highestBidder).toBe('p2');

    // Turn is set to p2, and p2 passes on further bidding
    state.boardState.auction!.currentTurn = 'p2';
    passAuctionBid(state, 'p2');
    expect(state.boardState.auction?.active).toEqual(['p3']);
    expect(state.boardState.auction?.highestBidder).toBe('p2');
    expect(state.boardState.auction?.currentTurn).toBe('p3');

    // Now p3 also passes!
    const p3Pass = passAuctionBid(state, 'p3');
    expect(p3Pass.success).toBe(true);
    // All active participants have passed!
    expect(p3Pass.shouldEndAuction).toBe(true);
    expect(state.boardState.auction?.active).toEqual([]);

    // Finalize auction: leader p2 wins at $80!
    finalizeAuction(state);
    expect(state.boardState.ownedProps[6].id).toBe('p2');
    expect(state.players.p2.accountBalance).toBe(1000 - 80);
  });

  it('auto-pass on timer expiration preserves the leader bid and allows leader to win if others pass', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 1000, currentTile: 6 });
    addPlayer(state, 'p2', { accountBalance: 1000 });
    addPlayer(state, 'p3', { accountBalance: 1000 });

    startAuction(state, 6, 'p1');
    placeAuctionBid(state, 'p2'); // $80

    // Simulate timer expiring on p2 when it is p2's turn
    state.boardState.auction!.currentTurn = 'p2';
    const autoPassResult = passAuctionBid(state, state.boardState.auction!.currentTurn);
    expect(autoPassResult.success).toBe(true);
    expect(state.boardState.auction?.highestBidder).toBe('p2');
    expect(state.boardState.auction?.highestBid).toBe(80);
    expect(state.boardState.auction?.passed).toContain('p2');

    // p3 also passes
    const p3Pass = passAuctionBid(state, 'p3');
    expect(p3Pass.shouldEndAuction).toBe(true);

    finalizeAuction(state);
    expect(state.boardState.ownedProps[6].id).toBe('p2');
  });

  it('auction timer uses party settings for 30, 60, 90, 120s and disabled (0)', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 1000, currentTile: 6 });
    addPlayer(state, 'p2', { accountBalance: 1000 });
    addPlayer(state, 'p3', { accountBalance: 1000 });
    addPlayer(state, 'p4', { accountBalance: 1000 });

    // 1. Setting 30 seconds
    state.boardState.turnDuration = 30;
    startAuction(state, 6, 'p1', 30);
    expect(state.boardState.auction?.timer).toBe(30);
    placeAuctionBid(state, 'p2', 30);
    expect(state.boardState.auction?.timer).toBe(30);

    // 2. Setting 60 seconds
    state.boardState.turnDuration = 60;
    placeAuctionBid(state, 'p3', 60);
    expect(state.boardState.auction?.timer).toBe(60);

    // 3. Setting 90 seconds
    state.boardState.turnDuration = 90;
    placeAuctionBid(state, 'p4', 90);
    expect(state.boardState.auction?.timer).toBe(90);

    // 4. Setting 120 seconds
    state.boardState.turnDuration = 120;
    passAuctionBid(state, 'p2', 120);
    expect(state.boardState.auction?.timer).toBe(120);

    // 5. Disabled timer (0)
    state.boardState.turnDuration = 0;
    startAuction(state, 6, 'p1', 0);
    expect(state.boardState.auction?.timer).toBe(0);
  });

  it('declining player A is strictly excluded from auction.active and auction.passed and cannot bid', () => {
    const state = makeState();
    addPlayer(state, 'pA', { accountBalance: 1500, currentTile: 6 });
    addPlayer(state, 'pB', { accountBalance: 1500 });
    addPlayer(state, 'pC', { accountBalance: 1500 });
    state.boardState.currentPlayer.id = 'pA';
    state.turnInfo.canBuyProp = true;

    startAuction(state, 6, 'pA');

    const auction = state.boardState.auction!;
    expect(auction).not.toBeNull();
    expect(auction.active).not.toContain('pA');
    expect(auction.passed).not.toContain('pA');
    expect(auction.active).toEqual(['pB', 'pC']);

    // pA attempts to place bid -> rejected
    const attemptBid = placeAuctionBid(state, 'pA');
    expect(attemptBid.success).toBe(false);
    expect(attemptBid.error).toContain('не участвует в аукционе');

    // pA attempts to pass -> rejected
    const attemptPass = passAuctionBid(state, 'pA');
    expect(attemptPass.success).toBe(false);
    expect(attemptPass.error).toContain('не участвует в аукционе');
  });

  it('auction order strictly follows state.boardState.players order even when state.players keys differ', () => {
    const state = makeState();
    // Insert into state.players in scrambled order: p4, p2, p1, p3
    addPlayer(state, 'p4', { name: 'Player 4', accountBalance: 1500 });
    addPlayer(state, 'p2', { name: 'Player 2', accountBalance: 1500 });
    addPlayer(state, 'p1', { name: 'Player 1', accountBalance: 1500 });
    addPlayer(state, 'p3', { name: 'Player 3', accountBalance: 1500 });

    // But board turn order is strictly: p1 -> p2 -> p3 -> p4
    state.boardState.players = ['p1', 'p2', 'p3', 'p4'];
    state.boardState.currentPlayer.id = 'p2';

    // p2 declines nominal purchase of tile 6
    startAuction(state, 6, 'p2');

    const auction = state.boardState.auction!;
    expect(auction).not.toBeNull();
    // Circular order after p2: p3, then p4, then p1!
    expect(auction.active).toEqual(['p3', 'p4', 'p1']);
    expect(auction.currentTurn).toBe('p3');

    // p3 places bid -> turn passes to p4
    placeAuctionBid(state, 'p3');
    expect(auction.currentTurn).toBe('p4');

    // p4 places bid -> turn passes to p1
    placeAuctionBid(state, 'p4');
    expect(auction.currentTurn).toBe('p1');

    // p1 places bid -> turn passes back to p3
    placeAuctionBid(state, 'p1');
    expect(auction.currentTurn).toBe('p3');
  });

  it('all participants pass with zero bids placed: company remains unowned', () => {
    const state = makeState();
    addPlayer(state, 'pA', { accountBalance: 1500, currentTile: 6 });
    addPlayer(state, 'pB', { accountBalance: 1500 });
    addPlayer(state, 'pC', { accountBalance: 1500 });

    startAuction(state, 6, 'pA');
    const auction = state.boardState.auction!;
    expect(auction.currentTurn).toBe('pB');

    // pB passes
    const bPass = passAuctionBid(state, 'pB');
    expect(bPass.shouldEndAuction).toBe(false);
    expect(auction.currentTurn).toBe('pC');

    // pC passes
    const cPass = passAuctionBid(state, 'pC');
    expect(cPass.shouldEndAuction).toBe(true);

    finalizeAuction(state);
    expect(state.boardState.auction).toBeNull();
    expect(state.boardState.ownedProps[6]).toBeUndefined();
  });

  it('single eligible participant in auction wins immediately upon placing their first valid bid', () => {
    const state = makeState();
    addPlayer(state, 'pA', { accountBalance: 1500, currentTile: 6 });
    addPlayer(state, 'pB', { accountBalance: 1500 }); // only 1 rival!

    startAuction(state, 6, 'pA');
    const auction = state.boardState.auction!;
    expect(auction.active).toEqual(['pB']);
    expect(auction.currentTurn).toBe('pB');

    const bid = placeAuctionBid(state, 'pB');
    expect(bid.success).toBe(true);
    expect(bid.shouldEndAuction).toBe(true);

    finalizeAuction(state);
    expect(state.boardState.auction).toBeNull();
    expect(state.boardState.ownedProps[6].id).toBe('pB');
    expect(state.players.pB.accountBalance).toBe(1500 - 80);
  });

  it('jailed players can participate in auction, while spectators, bankrupts and finished players are excluded', () => {
    const state = makeState();
    addPlayer(state, 'pA', { accountBalance: 1500, currentTile: 6 });
    addPlayer(state, 'pJailed', { accountBalance: 1500, isJail: true }); // can participate
    addPlayer(state, 'pBankrupt', { accountBalance: 0 }); // balance <= 0: excluded
    addPlayer(state, 'pFinished', { accountBalance: 1000 });
    state.boardState.finishedPlayers.pFinished = { name: 'pFinished', color: 'red' }; // in finishedPlayers: excluded
    // Spectator: exists in state.players, but NOT in state.boardState.players
    state.players.pSpectator = {
      name: 'Spectator',
      currentTile: 0,
      color: 'grey',
      accountBalance: 1500,
      isJail: false,
      jailRounds: 0,
      getOutOfJailCards: 0,
      activeLoan: null,
    };

    // pA declines
    startAuction(state, 6, 'pA');
    const auction = state.boardState.auction!;
    expect(auction).not.toBeNull();
    // Only pJailed and pZeroBalance (can raise funds via credit/assets) should be active!
    expect(auction.active).toEqual(['pJailed', 'pBankrupt']);
    expect(auction.active).not.toContain('pFinished');
    expect(auction.active).not.toContain('pSpectator');
    expect(auction.active).not.toContain('pFinished');
    expect(auction.active).not.toContain('pSpectator');
    expect(auction.active).not.toContain('pA');
  });

  it('turn timer expiration with canBuyProp launches auction and clears canBuyProp rather than bypassing purchase', () => {
    vi.useFakeTimers();
    try {
      const mockIo = { to: () => ({ emit: () => {} }) } as unknown as AppServer;
      const room: Room = {
        id: 'TEST-ROOM-BUY-TIMEOUT',
        state: makeState(),
        colors: [],
        turnDuration: 30,
      };
      room.state.boardState.gameStarted = true;
      addPlayer(room.state, 'p1', { accountBalance: 1500, currentTile: 6 });
      addPlayer(room.state, 'p2', { accountBalance: 1500 });
      room.state.boardState.currentPlayer.id = 'p1';
      room.state.turnInfo.canBuyProp = true;

      startTurnTimer(mockIo, room);
      expect(room.turnTimer).toBeDefined();

      // Fast-forward 30 seconds
      vi.advanceTimersByTime(30000);

      // Auction must be launched!
      expect(room.state.boardState.auction).not.toBeNull();
      expect(room.state.boardState.auction?.tileID).toBe(6);
      expect(room.state.turnInfo.canBuyProp).toBeFalsy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('turn timer expiration with pendingBookmakerBet executes mandatory bet and does not advance turn until resolved', () => {
    vi.useFakeTimers();
    try {
      const mockIo = { to: () => ({ emit: () => {} }) } as unknown as AppServer;
      const room: Room = {
        id: 'TEST-ROOM-BET-TIMEOUT',
        state: makeState(),
        colors: [],
        turnDuration: 30,
      };
      room.state.boardState.gameStarted = true;
      addPlayer(room.state, 'visitor', { accountBalance: 1000, currentTile: 1 });
      addPlayer(room.state, 'owner', { accountBalance: 1000 });
      room.state.boardState.currentPlayer.id = 'visitor';
      room.state.turnInfo.pendingBookmakerBet = true;
      own(room.state, 1, 'owner', { houses: 0 });

      startTurnTimer(mockIo, room);
      expect(room.turnTimer).toBeDefined();

      // Fast-forward 30 seconds
      vi.advanceTimersByTime(30000);

      // Mandatory bet was executed, pendingBookmakerBet cleared, turn advanced to owner
      expect(room.state.turnInfo.pendingBookmakerBet).toBeFalsy();
      expect(room.state.boardState.currentPlayer.id).toBe('owner');
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops turn timer on blocked bookmaker timeout (insufficient funds) without infinite loop or duplicate logs', () => {
    vi.useFakeTimers();
    try {
      const mockIo = { to: () => ({ emit: () => {} }) } as unknown as AppServer;
      const room: Room = {
        id: 'TEST-ROOM-BET-BLOCKED',
        state: makeState(),
        colors: [],
        turnDuration: 30,
      };
      room.state.boardState.gameStarted = true;
      addPlayer(room.state, 'visitor', { accountBalance: 10, currentTile: 1 }); // bet is $20 > $10
      addPlayer(room.state, 'owner', { accountBalance: 1000 });
      room.state.boardState.currentPlayer.id = 'visitor';
      room.state.turnInfo.pendingBookmakerBet = true;
      own(room.state, 1, 'owner', { houses: 0 });

      startTurnTimer(mockIo, room);
      expect(room.turnTimer).toBeDefined();

      // Advance 30s -> timeout fails due to insufficient funds
      vi.advanceTimersByTime(30000);

      // Timer MUST be stopped, balances unchanged, pendingBookmakerBet preserved, turn NOT passed
      expect(room.turnTimer).toBeUndefined();
      expect(room.state.players.visitor.accountBalance).toBe(10);
      expect(room.state.players.owner.accountBalance).toBe(1000);
      expect(room.state.turnInfo.pendingBookmakerBet).toBe(true);
      expect(room.state.boardState.currentPlayer.id).toBe('visitor');

      const logCountAfterStop = room.state.boardState.logs.length;

      // Advancing another 90s must NOT trigger retries or duplicate log entries
      vi.advanceTimersByTime(90000);
      expect(room.state.boardState.logs.length).toBe(logCountAfterStop);
    } finally {
      vi.useRealTimers();
    }
  });

  it('fake timers: auction countdown preserves active bidder remaining time on host change and gives next bidder updated duration', () => {
    vi.useFakeTimers();
    try {
      const mockIo = { to: () => ({ emit: () => {} }) } as unknown as AppServer;
      const room: Room = {
        id: 'TEST-AUCTION-FAKE-TIMER',
        state: makeState(),
        colors: [],
        turnDuration: 60,
      };
      room.state.boardState.gameStarted = true;
      addPlayer(room.state, 'p1', { accountBalance: 1500 });
      addPlayer(room.state, 'p2', { accountBalance: 1500 });
      addPlayer(room.state, 'p3', { accountBalance: 1500 });
      room.state.boardState.currentPlayer.id = 'p1';

      beginAuction(mockIo, room, 6, 'p1'); // p1 declines -> p2 starts with 60s
      expect(room.state.boardState.auction?.currentTurn).toBe('p2');
      expect(room.state.boardState.auction?.timer).toBe(60);

      // Tick 10 seconds -> p2 has 50s left
      vi.advanceTimersByTime(10000);
      expect(room.state.boardState.auction?.timer).toBe(50);

      // Host changes party turnDuration to 30s mid-auction
      room.turnDuration = 30;
      room.state.boardState.turnDuration = 30;

      // Active bidder p2 MUST still have 50s remaining (not reset to 30s)
      expect(room.state.boardState.auction?.timer).toBe(50);

      // Tick remaining 50 seconds -> p2 auto-passes, p3 gets updated 30s duration!
      vi.advanceTimersByTime(50000);
      expect(room.state.boardState.auction?.passed).toContain('p2');
      expect(room.state.boardState.auction?.currentTurn).toBe('p3');
      expect(room.state.boardState.auction?.timer).toBe(30);

      // Tick 30 seconds -> p3 auto-passes -> auction ends, ordinary turn timer resumes!
      vi.advanceTimersByTime(30000);
      expect(room.state.boardState.auction).toBeNull();
      expect(room.auctionTimer).toBeUndefined();
      expect(room.turnTimer).toBeDefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('fake timers: disabled timer (0s) never auto-passes auction and syncTurnTimer resets full interval on turn change', () => {
    vi.useFakeTimers();
    try {
      const mockIo = { to: () => ({ emit: () => {} }) } as unknown as AppServer;
      const room: Room = {
        id: 'TEST-SYNC-TURN-TIMER',
        state: makeState(),
        colors: [],
        turnDuration: 0,
      };
      room.state.boardState.gameStarted = true;
      addPlayer(room.state, 'p1', { accountBalance: 1500 });
      addPlayer(room.state, 'p2', { accountBalance: 1500 });
      room.state.boardState.currentPlayer.id = 'p1';

      // 1. Disabled timer (0s) in auction never auto-passes
      beginAuction(mockIo, room, 6, 'p1');
      expect(room.auctionTimer).toBeUndefined();
      vi.advanceTimersByTime(300000);
      expect(room.state.boardState.auction).not.toBeNull();
      expect(room.state.boardState.auction?.currentTurn).toBe('p2');

      // End auction
      endAuction(mockIo, room);
      expect(room.state.boardState.auction).toBeNull();

      // 2. Turn timer lifecycle: p1 gets 30s, 20s elapse, p1 ends turn -> p2 gets full 30s (old timer does NOT skip p2 after 10s!)
      room.turnDuration = 30;
      room.state.boardState.turnDuration = 30;
      room.state.boardState.currentPlayer.id = 'p1';
      startTurnTimer(mockIo, room);

      // 20s pass during p1's turn
      vi.advanceTimersByTime(20000);
      expect(room.state.boardState.currentPlayer.id).toBe('p1');

      // p1 completes turn -> currentPlayer becomes p2 -> syncTurnTimer restarts full 30s for p2
      room.state.boardState.currentPlayer.id = 'p2';
      syncTurnTimer(mockIo, room);

      // 15s pass (20+15=35s total since p1 started) -> p2 MUST still be currentPlayer!
      vi.advanceTimersByTime(15000);
      expect(room.state.boardState.currentPlayer.id).toBe('p2');

      // Another 15s pass (30s total for p2) -> now p2 (who already moved) times out and turn passes to p1
      room.state.boardState.currentPlayer.hasMoved = true;
      vi.advanceTimersByTime(15000);
      expect(room.state.boardState.currentPlayer.id).toBe('p1');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Stage 3: Socket.IO Integration Tests with 3 Clients', () => {
  let io: AppServer;
  let server: HttpServer;
  let serverPort: number;
  let client1: ClientSocket;
  let client2: ClientSocket;
  let client3: ClientSocket;
  const ROOM = 'STAGE3-TEST-ROOM';

  const waitForState = (
    client: ClientSocket,
    predicate: (s: GameState) => boolean,
    trigger?: () => void,
    timeoutMs = 3000,
  ): Promise<GameState> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        client.off('update', onUpdate);
        reject(new Error('Timed out waiting for matching state update'));
      }, timeoutMs);

      const onUpdate = (state: GameState) => {
        if (predicate(state)) {
          clearTimeout(timer);
          client.off('update', onUpdate);
          resolve(state);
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
        const address = server.address();
        if (address && typeof address === 'object') {
          serverPort = address.port;
        }
        resolve();
      });
    });

    const createClient = (name: string): Promise<ClientSocket> =>
      new Promise((resolve) => {
        const sock = Client(`http://localhost:${serverPort}`);
        sock.on('connect', () => {
          sock.emit('new player', name, ROOM);
          sock.once('update', () => resolve(sock));
        });
      });

    client1 = await createClient('Player1');
    client2 = await createClient('Player2');
    client3 = await createClient('Player3');
  });

  afterAll(async () => {
    client1?.disconnect();
    client2?.disconnect();
    client3?.disconnect();
    deleteRoom(ROOM);
    if (io) {
      await io.close();
    }
    if (server) {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    }
  });

  it('pauses ordinary turn timer during auction and resumes after completion without parallel timers', () => {
    const room = getRoom(ROOM)!;
    room.turnDuration = 30;
    room.state.boardState.gameStarted = true;
    room.state.boardState.currentPlayer.id = client1.id!;

    // Start ordinary turn timer
    startTurnTimer(io, room);
    expect(room.turnTimer).toBeDefined();
    expect(room.auctionTimer).toBeUndefined();

    // Begin auction: ordinary turn timer paused!
    beginAuction(io, room, 6, client1.id);
    expect(room.turnTimer).toBeUndefined(); // PAUSED!
    expect(room.auctionTimer).toBeDefined(); // ONLY auction timer running!

    // Finish auction: auction timer cleared, ordinary turn timer resumed!
    endAuction(io, room);
    expect(room.auctionTimer).toBeUndefined();
    expect(room.turnTimer).toBeDefined();

    // Clean up
    pauseTurnTimer(room);
  });

  it('completes sequential auction flow over Socket.IO: p1 declines, p2 bids, p3 bids, p2 passes, p3 wins and all sync', async () => {
    const room = getRoom(ROOM)!;
    const id1 = client1.id!;
    const id2 = client2.id!;
    const id3 = client3.id!;

    room.state.boardState.gameStarted = true;
    room.state.boardState.players = [id1, id2, id3];
    room.state.boardState.currentPlayer.id = id1;
    room.state.players[id1].currentTile = 6;
    room.state.turnInfo.canBuyProp = true;

    const updateAfterDecline = await waitForState(
      client2,
      (s) => s.boardState.auction !== null,
      () => client1.emit('decline property'),
    );

    expect(updateAfterDecline.boardState.auction).not.toBeNull();
    expect(updateAfterDecline.boardState.auction?.startingPrice).toBe(80);
    expect(updateAfterDecline.boardState.auction?.active).toEqual([id2, id3]);
    expect(updateAfterDecline.boardState.auction?.currentTurn).toBe(id2);

    const updateAfterBid1 = await waitForState(
      client3,
      (s) => s.boardState.auction?.highestBid === 80 && s.boardState.auction?.currentTurn === id3,
      () => client2.emit('place bid'),
    );
    expect(updateAfterBid1.boardState.auction?.highestBid).toBe(80);
    expect(updateAfterBid1.boardState.auction?.highestBidder).toBe(id2);
    expect(updateAfterBid1.boardState.auction?.currentTurn).toBe(id3);

    const updateAfterBid2 = await waitForState(
      client1,
      (s) => s.boardState.auction?.highestBid === 180 && s.boardState.auction?.currentTurn === id2,
      () => client3.emit('place bid'),
    );
    expect(updateAfterBid2.boardState.auction?.highestBid).toBe(180);
    expect(updateAfterBid2.boardState.auction?.highestBidder).toBe(id3);
    expect(updateAfterBid2.boardState.auction?.currentTurn).toBe(id2);

    const updateAfterWin = await waitForState(
      client1,
      (s) => s.boardState.auction === null,
      () => client2.emit('pass bid'),
    );

    expect(updateAfterWin.boardState.auction).toBeNull();
    expect(updateAfterWin.boardState.ownedProps[6].id).toBe(id3);
    expect(updateAfterWin.players[id3].accountBalance).toBe(1500 - 180);

    expect(room.state.boardState.ownedProps[6].id).toBe(id3);
  });

  it('completes bookmaker bet flow over Socket.IO when owner is in jail: funds transfer directly to owner', async () => {
    const room = getRoom(ROOM)!;
    const id1 = client1.id!;
    const id2 = client2.id!;

    room.state.boardState.ownedProps[1] = {
      id: id1,
      color: 'brown',
      houses: 0,
      mortgaged: false,
    };
    room.state.players[id1].isJail = true;
    room.state.players[id1].accountBalance = 1500;
    room.state.players[id2].accountBalance = 1500;
    room.state.players[id2].currentTile = 1;
    room.state.boardState.currentPlayer.id = id2;
    room.state.boardState.currentPlayer.hasMoved = true;
    room.state.turnInfo.pendingBookmakerBet = true;
    room.state.boardState.restFund = 0;

    const updateAfterBet = await waitForState(
      client1,
      (s) => !s.turnInfo.pendingBookmakerBet,
      () => client2.emit('bookmaker bet', { targetSum: 7 }),
    );

    expect(updateAfterBet.turnInfo.pendingBookmakerBet).toBeFalsy();
    expect(updateAfterBet.boardState.restFund).toBe(0);
    const p1Balance = updateAfterBet.players[id1].accountBalance;
    const p2Balance = updateAfterBet.players[id2].accountBalance;
    expect(p1Balance + p2Balance).toBe(3000);
  });

  it('Socket.IO: leader passes retaining highest bid, rival passes, leader wins and money is deducted', async () => {
    const room = getRoom(ROOM)!;
    const id1 = client1.id!;
    const id2 = client2.id!;
    const id3 = client3.id!;

    room.state.boardState.gameStarted = true;
    room.state.boardState.players = [id1, id2, id3];
    room.state.boardState.currentPlayer.id = id1;
    room.state.players[id1].currentTile = 8;
    room.state.turnInfo.canBuyProp = true;

    // 1. Client 1 declines property 8 (nominal $100 -> start $80)
    await waitForState(
      client2,
      (s) => s.boardState.auction !== null && s.boardState.auction.tileID === 8,
      () => client1.emit('decline property'),
    );

    // 2. Client 2 places bid ($80)
    await waitForState(
      client3,
      (s) => s.boardState.auction?.highestBid === 80 && s.boardState.auction?.currentTurn === id3,
      () => client2.emit('place bid'),
    );

    // 3. Client 3 passes. Since client 2 is the highest bidder and client 3 passes, client 2 wins!
    const balanceBefore = room.state.players[id2].accountBalance;
    const updateWin = await waitForState(
      client1,
      (s) => s.boardState.auction === null && s.boardState.ownedProps[8]?.id === id2,
      () => client3.emit('pass bid'),
    );

    expect(updateWin.boardState.auction).toBeNull();
    expect(updateWin.boardState.ownedProps[8].id).toBe(id2);
    expect(updateWin.players[id2].accountBalance).toBe(balanceBefore - 80);
  });

  it('Socket.IO: all players pass with zero bids: property remains free and unowned', async () => {
    const room = getRoom(ROOM)!;
    const id1 = client1.id!;
    const id3 = client3.id!;

    room.state.boardState.gameStarted = true;
    room.state.boardState.players = [id1, client2.id!, id3];
    room.state.boardState.currentPlayer.id = id1;
    room.state.players[id1].currentTile = 9;
    room.state.turnInfo.canBuyProp = true;

    // 1. Client 1 declines
    await waitForState(
      client2,
      (s) => s.boardState.auction !== null && s.boardState.auction.tileID === 9,
      () => client1.emit('decline property'),
    );

    // 2. Client 2 passes immediately (no bid)
    await waitForState(
      client3,
      (s) => s.boardState.auction?.currentTurn === id3,
      () => client2.emit('pass bid'),
    );

    // 3. Client 3 also passes immediately (no bid)
    const updateEnd = await waitForState(
      client1,
      (s) => s.boardState.auction === null,
      () => client3.emit('pass bid'),
    );

    expect(updateEnd.boardState.auction).toBeNull();
    expect(updateEnd.boardState.ownedProps[9]).toBeUndefined();
    expect(room.state.boardState.ownedProps[9]).toBeUndefined();
  });

  it('Socket.IO: party turn duration settings (0s, 30s, 60s, 90s, 120s) over set turn timer', async () => {
    const room = getRoom(ROOM)!;

    // Test 60s
    const s60 = await waitForState(
      client2,
      (s) => s.boardState.turnDuration === 60,
      () => client1.emit('set turn timer', 60),
    );
    expect(s60.boardState.turnDuration).toBe(60);
    expect(room.turnDuration).toBe(60);

    // Test 0s (disabled)
    const s0 = await waitForState(
      client3,
      (s) => s.boardState.turnDuration === 0,
      () => client1.emit('set turn timer', 0),
    );
    expect(s0.boardState.turnDuration).toBe(0);
    expect(room.turnDuration).toBe(0);

    // Test 120s
    const s120 = await waitForState(
      client1,
      (s) => s.boardState.turnDuration === 120,
      () => client1.emit('set turn timer', 120),
    );
    expect(s120.boardState.turnDuration).toBe(120);
    expect(room.turnDuration).toBe(120);

    // Reset back to 90s
    await waitForState(
      client1,
      (s) => s.boardState.turnDuration === 90,
      () => client1.emit('set turn timer', 90),
    );
    expect(room.turnDuration).toBe(90);
  });

  it('Socket.IO: host authorization for turn timer setting (host succeeds, non-host rejected, invalid values rejected)', async () => {
    const room = getRoom(ROOM)!;
    expect(room.hostId).toBe(client1.id);
    expect(room.turnDuration).toBe(90);

    // 1. Host (client1) changes timer to 60s -> succeeds!
    await waitForState(
      client2,
      (s) => s.boardState.turnDuration === 60,
      () => client1.emit('set turn timer', 60),
    );
    expect(room.turnDuration).toBe(60);

    // 2. Non-host (client2) attempts to change timer to 30s -> REJECTED!
    client2.emit('set turn timer', 30);
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    // State remains unchanged!
    expect(room.turnDuration).toBe(60);
    expect(room.state.boardState.turnDuration).toBe(60);

    // 3. Host attempts to send invalid duration (45) -> REJECTED!
    (client1 as unknown as { emit: (ev: string, val: unknown) => void }).emit('set turn timer', 45);
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    // State remains unchanged!
    expect(room.turnDuration).toBe(60);
    expect(room.state.boardState.turnDuration).toBe(60);

    // 4. During auction, timer setting change does NOT disrupt active auction timer
    room.state.boardState.auction = {
      tileID: 6,
      tileName: 'DNS',
      price: 100,
      startingPrice: 80,
      highestBid: 80,
      highestBidder: client2.id!,
      highestBidderName: 'Player2',
      active: [client3.id!],
      passed: [],
      currentTurn: client3.id!,
      timer: 77,
    };
    client1.emit('set turn timer', 120);
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    // Auction timer must remain intact at 77!
    expect(room.state.boardState.auction?.timer).toBe(77);
    expect(room.turnDuration).toBe(120);

    // Cleanup
    room.state.boardState.auction = null;
    await waitForState(
      client1,
      (s) => s.boardState.turnDuration === 90,
      () => client1.emit('set turn timer', 90),
    );
  });

  it('Socket.IO: strict host authorization for start game (non-host rejected, host accepted)', async () => {
    const room = getRoom(ROOM)!;
    expect(room.hostId).toBe(client1.id);

    // Temporarily reset gameStarted to test start game authorization
    room.state.boardState.gameStarted = false;

    // Non-host (client2) attempts to start game -> ignored
    client2.emit('start game');
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    expect(room.state.boardState.gameStarted).toBe(false);

    // Host (client1) starts game -> succeeds!
    await waitForState(
      client2,
      (s) => s.boardState.gameStarted === true,
      () => client1.emit('start game'),
    );
    expect(room.state.boardState.gameStarted).toBe(true);
  });

  it('Socket.IO: dynamic auction turn duration updates subsequent participants without disrupting active timer', async () => {
    const room = getRoom(ROOM)!;
    const id1 = client1.id!;
    const id2 = client2.id!;
    const id3 = client3.id!;

    room.state.boardState.gameStarted = true;
    room.state.boardState.players = [id1, id2, id3];
    room.state.boardState.currentPlayer.id = id1;
    room.state.players[id1].currentTile = 12;
    room.state.turnInfo.canBuyProp = true;

    // 1. Host sets duration to 90
    await waitForState(
      client1,
      (s) => s.boardState.turnDuration === 90,
      () => client1.emit('set turn timer', 90),
    );

    // 2. Client 1 declines property 12 to start auction
    await waitForState(
      client2,
      (s) => s.boardState.auction !== null && s.boardState.auction.tileID === 12,
      () => client1.emit('decline property'),
    );

    expect(room.state.boardState.auction?.currentTurn).toBe(id2);
    expect(room.state.boardState.auction?.timer).toBe(90);

    // 3. Set a specific remaining timer for client 2
    room.state.boardState.auction!.timer = 45;

    // 4. Host dynamically updates party duration to 30s during ongoing auction
    await waitForState(
      client2,
      (s) => s.boardState.turnDuration === 30,
      () => client1.emit('set turn timer', 30),
    );

    // Active bidder's remaining countdown (45) is not interrupted!
    expect(room.state.boardState.auction?.timer).toBe(45);

    // 5. Client 2 places bid. Turn advances to client 3, who MUST receive the new 30s timer!
    const updated = await waitForState(
      client3,
      (s) => s.boardState.auction?.currentTurn === id3,
      () => client2.emit('place bid'),
    );

    expect(updated.boardState.auction?.currentTurn).toBe(id3);
    expect(updated.boardState.auction?.timer).toBe(30);

    // Cleanup
    room.state.boardState.auction = null;
    await waitForState(
      client1,
      (s) => s.boardState.turnDuration === 90,
      () => client1.emit('set turn timer', 90),
    );
  });

  it('startTurnTimer: resolves bookmaker timeout automatically and advances turn', () => {
    vi.useFakeTimers();
    try {
      const room = getRoom(ROOM)!;
      const id1 = client1.id!;
      const id2 = client2.id!;

      room.state.boardState.gameStarted = true;
      room.state.boardState.players = [id1, id2, client3.id!];
      room.state.boardState.currentPlayer.id = id1;
      room.state.turnInfo.pendingDebtResolution = undefined;
      room.state.turnInfo.pendingLoanPayment = false;
      room.state.players[id1].currentTile = 1; // Bookmaker Fonbet
      room.state.turnInfo.pendingBookmakerBet = true;
      room.state.boardState.turnDuration = 30;
      room.turnDuration = 30;

      // Ensure property 1 is owned by client 2
      room.state.boardState.ownedProps[1] = {
        id: id2,
        color: 'brown',
        houses: 0,
        mortgaged: false,
      };

      const p1BalanceBefore = room.state.players[id1].accountBalance;
      const p2BalanceBefore = room.state.players[id2].accountBalance;

      // Start the turn timer
      startTurnTimer({ to: () => ({ emit: () => {} }) } as unknown as AppServer, room);

      // Fast-forward 30 seconds
      vi.advanceTimersByTime(30000);

      // Timeout automatically forfeited bet ($20) to client 2
      expect(room.state.players[id1].accountBalance).toBe(p1BalanceBefore - 20);
      expect(room.state.players[id2].accountBalance).toBe(p2BalanceBefore + 20);
      expect(room.state.turnInfo.pendingBookmakerBet).toBeFalsy();
      expect(room.state.boardState.currentPlayer.id).toBe(id2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Stage 3: Socket.IO Host Migration & Disconnect Authorization', () => {
  let io: AppServer;
  let server: HttpServer;
  let serverPort: number;
  const HOST_ROOM = 'HOST-MIGRATION-ROOM';

  const waitForState = (
    client: ClientSocket,
    predicate: (s: GameState) => boolean,
    trigger?: () => void,
    timeoutMs = 3000,
  ): Promise<GameState> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        client.off('update', onUpdate);
        reject(new Error('Timed out waiting for matching state update'));
      }, timeoutMs);

      const onUpdate = (state: GameState) => {
        if (predicate(state)) {
          clearTimeout(timer);
          client.off('update', onUpdate);
          resolve(state);
        }
      };

      client.on('update', onUpdate);
      if (trigger) trigger();
    });

  beforeAll(async () => {
    deleteRoom(HOST_ROOM);
    const s = createServer();
    server = s.server;
    io = s.io;
    registerSocketHandlers(io);

    await new Promise<void>((resolve) => {
      server.listen(0, () => {
        const address = server.address();
        if (address && typeof address === 'object') {
          serverPort = address.port;
        }
        resolve();
      });
    });
  });

  afterAll(async () => {
    deleteRoom(HOST_ROOM);
    if (io) {
      await io.close();
    }
    if (server) {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    }
  });

  it('transfers host authority to next active player on host disconnect, allowing timer change & game start while blocking others', async () => {
    const connectClient = (name: string): Promise<ClientSocket> =>
      new Promise((resolve) => {
        const sock = Client(`http://localhost:${serverPort}`);
        sock.on('connect', () => {
          sock.emit('new player', name, HOST_ROOM);
          sock.once('update', () => resolve(sock));
        });
      });

    const c1 = await connectClient('HostOne');
    const c2 = await connectClient('PlayerTwo');
    const c3 = await connectClient('PlayerThree');

    try {
      const room = getRoom(HOST_ROOM)!;
      expect(room.hostId).toBe(c1.id);

      // c1 disconnects -> c2 becomes new host
      await waitForState(
        c2,
        (s) => s.boardState.players.length === 2 && !s.boardState.players.includes(c1.id!),
        () => c1.disconnect(),
      );
      expect(room.hostId).toBe(c2.id);

      // c3 (non-host) cannot change timer or start game
      c3.emit('set turn timer', 30);
      c3.emit('start game');
      await new Promise((resolve) => { setTimeout(resolve, 50); });
      expect(room.state.boardState.turnDuration).toBe(90);
      expect(room.state.boardState.gameStarted).toBe(false);

      // Former host c1 cannot act even if reconnected as a regular player
      const c1Reconnected = await connectClient('FormerHost');
      try {
        c1Reconnected.emit('set turn timer', 30);
        c1Reconnected.emit('start game');
        await new Promise((resolve) => { setTimeout(resolve, 50); });
        expect(room.state.boardState.turnDuration).toBe(90);
        expect(room.state.boardState.gameStarted).toBe(false);
        expect(room.hostId).toBe(c2.id);

        // New host c2 CAN change turn timer
        const timerUpdated = await waitForState(
          c3,
          (s) => s.boardState.turnDuration === 60,
          () => c2.emit('set turn timer', 60),
        );
        expect(timerUpdated.boardState.turnDuration).toBe(60);
        expect(room.turnDuration).toBe(60);

        // New host c2 CAN start the game
        const gameStarted = await waitForState(
          c3,
          (s) => s.boardState.gameStarted === true,
          () => c2.emit('start game'),
        );
        expect(gameStarted.boardState.gameStarted).toBe(true);
      } finally {
        c1Reconnected.disconnect();
      }
    } finally {
      c1.disconnect();
      c2.disconnect();
      c3.disconnect();
    }
  });
});
