import { describe, it, expect } from 'vitest';
import type { GameState, Player } from '@monopoly/shared';
import {
  resolveTile,
  nextTurn,
  startAuction,
  declareBankruptcy,
  handleJailRoll,
  checkBalance,
} from './game';

const makeState = (): GameState => ({
  boardState: {
    gameStarted: true,
    players: [],
    finishedPlayers: {},
    currentPlayer: { id: '', hasMoved: false },
    logs: [],
    chatMessages: [],
    diceValue: { dice1: 3, dice2: 3 },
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
    color: id === 'p1' ? 'red' : id === 'p2' ? 'blue' : 'green',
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

describe('Audit P1/P2: Cross-mechanic edge cases', () => {
  it('double + Rest tile keeps turn on current player until Rest action completes', () => {
    const state = makeState();
    addPlayer(state, 'p1', { currentTile: 20 });
    addPlayer(state, 'p2');
    state.boardState.currentPlayer = { id: 'p1', hasMoved: true };
    state.turnInfo.pendingDoubleRoll = true;
    state.turnInfo.consecutiveDoubles = 1;

    resolveTile(state, 'p1', 6);
    expect(state.turnInfo.pendingRestAction).toBe(true);
    expect(state.boardState.currentPlayer.id).toBe('p1');

    // Once Rest action completes and calls nextTurn, double keeps the turn on p1
    state.turnInfo.pendingRestAction = false;
    nextTurn(state);
    expect(state.boardState.currentPlayer.id).toBe('p1');
    expect(state.boardState.currentPlayer.hasMoved).toBe(false);
    expect(state.turnInfo.consecutiveDoubles).toBe(1);
  });

  it('double + unowned property decline launches auction without skipping player order', () => {
    const state = makeState();
    addPlayer(state, 'p1', { currentTile: 1 });
    addPlayer(state, 'p2');
    addPlayer(state, 'p3');
    state.boardState.currentPlayer = { id: 'p1', hasMoved: true };
    state.turnInfo.pendingDoubleRoll = true;
    state.turnInfo.consecutiveDoubles = 1;

    resolveTile(state, 'p1', 4);
    expect(state.turnInfo.canBuyProp).toBe(true);

    startAuction(state, 1, 'p1');
    expect(state.boardState.auction).not.toBeNull();
    expect(state.boardState.auction?.active).toEqual(['p2', 'p3']);
  });

  it('declaring bankruptcy releases owned properties cleanly even when an auction is active', () => {
    const state = makeState();
    addPlayer(state, 'p1', { currentTile: 1, accountBalance: 100 });
    addPlayer(state, 'p2', { accountBalance: 1000 });
    addPlayer(state, 'p3', { accountBalance: 1000 });
    state.boardState.currentPlayer = { id: 'p1', hasMoved: true };
    state.boardState.ownedProps[3] = { id: 'p1', color: 'red', houses: 0, mortgaged: false };

    startAuction(state, 1, 'p1');
    expect(state.boardState.auction).not.toBeNull();

    const bankrupted = declareBankruptcy(state, 'p1');
    expect(bankrupted.success).toBe(true);
    expect(state.players.p1).toBeUndefined();
    expect(state.boardState.finishedPlayers.p1).toBeDefined();
    expect(state.boardState.ownedProps[3]).toBeUndefined();
    expect(state.boardState.winner).toBeNull();
    expect(state.boardState.currentPlayer.id).toBe('p2');
  });

  it('emits Russian system logs for jail, bankruptcy, and winner flows', () => {
    const state = makeState();
    addPlayer(state, 'p1', { currentTile: 10, isJail: true, jailRounds: 0, name: 'Алиса' });
    addPlayer(state, 'p2', { accountBalance: -10, name: 'Боб' });

    handleJailRoll(state, 'p1', { dice1: 1, dice2: 2 });
    checkBalance(state);

    const joined = state.boardState.logs.join('\n');
    expect(joined).toContain('остаётся в тюрьме');
    expect(joined).toContain('обанкротился');
    expect(joined).toContain('победил в игре');
    expect(joined).not.toContain('has to stay in jail');
    expect(joined).not.toContain('went bankrupt');
    expect(joined).not.toContain('wins the game');
  });
});
