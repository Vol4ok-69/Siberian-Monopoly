import { describe, it, expect } from 'vitest';
import { tileState, type GameState, type Player } from '@monopoly/shared';
import {
  sanitizeName,
  escapeHtml,
  movePlayer,
  ownsFullGroup,
  streetRent,
  buildHouse,
  sellHouse,
  mortgageProperty,
  unmortgageProperty,
  handleJailRoll,
  applyCard,
  resolveTile,
  nextTurn,
  checkBalance,
  finalizeAuction,
} from './game';

// ---- Test fixtures ----
//
// A minimal, deterministic game state we can mutate directly. `addPlayer` keeps
// `boardState.players` in sync with the `players` map and seeds the first player
// as the current player, mirroring how the real game is set up.

const makePlayer = (over: Partial<Player> = {}): Player => ({
  name: 'Player',
  currentTile: 0,
  color: 'red',
  accountBalance: 1500,
  isJail: false,
  jailRounds: 0,
  getOutOfJailCards: 0,
  activeLoan: null,
  ...over,
});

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
  },
  players: {},
  turnInfo: {},
  loaded: true,
});

const addPlayer = (state: GameState, id: string, over: Partial<Player> = {}): Player => {
  state.players[id] = makePlayer(over);
  state.boardState.players = Object.keys(state.players);
  if (!state.boardState.currentPlayer.id) state.boardState.currentPlayer.id = id;
  return state.players[id];
};

// Mark a tile as owned by a player with sensible defaults.
const own = (
  state: GameState,
  tileIndex: number,
  id: string,
  over: Partial<GameState['boardState']['ownedProps'][number]> = {},
): void => {
  state.boardState.ownedProps[tileIndex] = {
    id, color: 'red', houses: 0, mortgaged: false, ...over,
  };
};

// Lightblue group (Consumer Electronics): tiles 6 (DNS), 8 (М.Видео), 9 (re:store), houseCost 50.
const LIGHTBLUE = [6, 8, 9];

describe('sanitizeName / escapeHtml', () => {
  it('strips markup characters and trims', () => {
    expect(sanitizeName('  <b>Bob</b>  ')).toBe('bBob/b');
  });

  it('caps the name at 20 characters', () => {
    expect(sanitizeName('a'.repeat(50))).toHaveLength(20);
  });

  it('escapes HTML-significant characters', () => {
    expect(escapeHtml('<script>"x" & \'y\'')).toBe(
      '&lt;script&gt;&quot;x&quot; &amp; &#039;y&#039;',
    );
  });
});

describe('movePlayer', () => {
  it('advances without a bonus when it does not pass GO', () => {
    const state = makeState();
    addPlayer(state, 'p1', { currentTile: 5, accountBalance: 1500 });
    movePlayer(state, 'p1', 3);
    expect(state.players.p1.currentTile).toBe(8);
    expect(state.players.p1.accountBalance).toBe(1500);
  });

  it('wraps the board and pays $200 for passing GO', () => {
    const state = makeState();
    addPlayer(state, 'p1', { currentTile: 39, accountBalance: 1500 });
    movePlayer(state, 'p1', 3);
    expect(state.players.p1.currentTile).toBe(2);
    expect(state.players.p1.accountBalance).toBe(1700);
  });

  it('pays the GO bonus when landing exactly on GO', () => {
    const state = makeState();
    addPlayer(state, 'p1', { currentTile: 38, accountBalance: 1500 });
    movePlayer(state, 'p1', 2);
    expect(state.players.p1.currentTile).toBe(0);
    expect(state.players.p1.accountBalance).toBe(1900);
  });
});

describe('ownsFullGroup / streetRent', () => {
  it('reports a monopoly only when every tile in the group is owned', () => {
    const state = makeState();
    addPlayer(state, 'p1');
    own(state, 6, 'p1');
    expect(ownsFullGroup(state, 'p1', 'lightblue')).toBe(false);
    own(state, 8, 'p1');
    expect(ownsFullGroup(state, 'p1', 'lightblue')).toBe(false);
    own(state, 9, 'p1');
    expect(ownsFullGroup(state, 'p1', 'lightblue')).toBe(true);
  });

  it('charges base rent for a single owned tile', () => {
    const state = makeState();
    addPlayer(state, 'p1');
    own(state, 6, 'p1');
    expect(streetRent(state, 6)).toBe(6);
  });

  it('applies monopoly rent for an unbuilt monopoly', () => {
    const state = makeState();
    addPlayer(state, 'p1');
    LIGHTBLUE.forEach((t) => own(state, t, 'p1'));
    expect(streetRent(state, 6)).toBe(12);
  });

  it('uses the house tier once built up', () => {
    const state = makeState();
    addPlayer(state, 'p1');
    LIGHTBLUE.forEach((t) => own(state, t, 'p1'));
    state.boardState.ownedProps[6].houses = 2;
    // rentTiers for DNS are [30, 90, 270, 400, 550]; index houses-1.
    expect(streetRent(state, 6)).toBe(90);
  });

  it('collects no rent while mortgaged', () => {
    const state = makeState();
    addPlayer(state, 'p1');
    own(state, 6, 'p1', { mortgaged: true });
    expect(streetRent(state, 6)).toBe(0);
  });
});

describe('buildHouse', () => {
  it('builds a house, deducts the cost, and enforces the even-build rule', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 1000 });
    LIGHTBLUE.forEach((t) => own(state, t, 'p1'));

    buildHouse(state, 'p1', 6);
    expect(state.boardState.ownedProps[6].houses).toBe(1);
    expect(state.players.p1.accountBalance).toBe(950);

    // Tile 6 is now ahead of tiles 8 and 9, so building on it again is blocked.
    buildHouse(state, 'p1', 6);
    expect(state.boardState.ownedProps[6].houses).toBe(1);

    // Building on a lagging tile is allowed.
    buildHouse(state, 'p1', 8);
    expect(state.boardState.ownedProps[8].houses).toBe(1);
  });

  it('refuses to build without a full-group monopoly', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 1000 });
    own(state, 6, 'p1');
    buildHouse(state, 'p1', 6);
    expect(state.boardState.ownedProps[6].houses).toBe(0);
    expect(state.players.p1.accountBalance).toBe(1000);
  });

  it('refuses to build when a tile in the group is mortgaged', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 1000 });
    own(state, 6, 'p1');
    own(state, 8, 'p1');
    own(state, 9, 'p1', { mortgaged: true });
    buildHouse(state, 'p1', 6);
    expect(state.boardState.ownedProps[6].houses).toBe(0);
  });

  it('caps at a hotel (5) and does not build when unaffordable', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 40 });
    LIGHTBLUE.forEach((t) => own(state, t, 'p1', { houses: 5 }));
    buildHouse(state, 'p1', 6);
    expect(state.boardState.ownedProps[6].houses).toBe(5);
    expect(state.players.p1.accountBalance).toBe(40);
  });
});

describe('sellHouse', () => {
  it('refunds 100% of the build cost and keeps the group even', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 0 });
    own(state, 6, 'p1', { houses: 2 });
    own(state, 8, 'p1', { houses: 1 });
    own(state, 9, 'p1', { houses: 1 });

    // Tile 6 is at the group max, so it can be sold down first.
    sellHouse(state, 'p1', 6);
    expect(state.boardState.ownedProps[6].houses).toBe(1);
    expect(state.players.p1.accountBalance).toBe(50);

    // Now all are level; selling from tile 8 when tile 6 was bumped back up is blocked.
    own(state, 6, 'p1', { houses: 2 });
    sellHouse(state, 'p1', 8);
    expect(state.boardState.ownedProps[8].houses).toBe(1);
  });
});

describe('mortgageProperty / unmortgageProperty', () => {
  it('mortgages for half the tile price', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 0 });
    own(state, 6, 'p1');
    mortgageProperty(state, 'p1', 6);
    expect(state.boardState.ownedProps[6].mortgaged).toBe(true);
    expect(state.players.p1.accountBalance).toBe(50);
  });

  it('refuses to mortgage a built-up property', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 0 });
    own(state, 6, 'p1', { houses: 1 });
    mortgageProperty(state, 'p1', 6);
    expect(state.boardState.ownedProps[6].mortgaged).toBe(false);
    expect(state.players.p1.accountBalance).toBe(0);
  });

  it('lifts a mortgage for half the price plus 10% interest', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 100 });
    own(state, 6, 'p1', { mortgaged: true });
    unmortgageProperty(state, 'p1', 6);
    // ceil(100 * 0.60) = 60. Balance remaining: 100 - 60 = 40.
    expect(state.boardState.ownedProps[6].mortgaged).toBe(false);
    expect(state.players.p1.accountBalance).toBe(40);
  });

  it('will not lift a mortgage the player cannot afford', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 10 });
    own(state, 6, 'p1', { mortgaged: true });
    unmortgageProperty(state, 'p1', 6);
    expect(state.boardState.ownedProps[6].mortgaged).toBe(true);
    expect(state.players.p1.accountBalance).toBe(10);
  });
});

describe('handleJailRoll', () => {
  it('escapes on a double and moves by the roll', () => {
    const state = makeState();
    addPlayer(state, 'p2');
    addPlayer(state, 'p1', { isJail: true, jailRounds: 1, currentTile: 10 });
    state.boardState.currentPlayer.id = 'p1';
    handleJailRoll(state, 'p1', { dice1: 3, dice2: 3 });
    expect(state.players.p1.isJail).toBe(false);
    expect(state.players.p1.currentTile).toBe(16);
  });

  it('is released automatically after two rounds', () => {
    const state = makeState();
    addPlayer(state, 'p2');
    addPlayer(state, 'p1', { isJail: true, jailRounds: 2, currentTile: 10 });
    state.boardState.currentPlayer.id = 'p1';
    handleJailRoll(state, 'p1', { dice1: 1, dice2: 2 });
    expect(state.players.p1.isJail).toBe(false);
    expect(state.players.p1.currentTile).toBe(13);
  });

  it('stays jailed and counts the round on a non-double', () => {
    const state = makeState();
    addPlayer(state, 'p2');
    addPlayer(state, 'p1', { isJail: true, jailRounds: 0, currentTile: 10 });
    state.boardState.currentPlayer.id = 'p1';
    handleJailRoll(state, 'p1', { dice1: 1, dice2: 2 });
    expect(state.players.p1.isJail).toBe(true);
    expect(state.players.p1.jailRounds).toBe(1);
    expect(state.players.p1.currentTile).toBe(10);
  });
});

describe('applyCard', () => {
  it('applies rewards and penalties', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 100 });
    applyCard(state, 'p1', { message: 'bank pays you', reward: 50 });
    expect(state.players.p1.accountBalance).toBe(150);
    applyCard(state, 'p1', { message: 'pay the bank', penalty: 30 });
    expect(state.players.p1.accountBalance).toBe(120);
  });

  it('collects from every other player', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 100 });
    addPlayer(state, 'p2', { accountBalance: 100 });
    addPlayer(state, 'p3', { accountBalance: 100 });
    applyCard(state, 'p1', { message: 'birthday', collectFromEachPlayer: 10 });
    expect(state.players.p1.accountBalance).toBe(120);
    expect(state.players.p2.accountBalance).toBe(90);
    expect(state.players.p3.accountBalance).toBe(90);
  });

  it('pays every other player', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 100 });
    addPlayer(state, 'p2', { accountBalance: 100 });
    applyCard(state, 'p1', { message: 'chairman', payEachPlayer: 40 });
    expect(state.players.p1.accountBalance).toBe(60);
    expect(state.players.p2.accountBalance).toBe(140);
  });

  it('grants a get-out-of-jail card and sends a player to jail', () => {
    const state = makeState();
    addPlayer(state, 'p1', { currentTile: 5 });
    applyCard(state, 'p1', { message: 'free pass', getOutOfJailFree: true });
    expect(state.players.p1.getOutOfJailCards).toBe(1);
    applyCard(state, 'p1', { message: 'go to jail', goToJail: true });
    expect(state.players.p1.isJail).toBe(true);
    expect(state.players.p1.currentTile).toBe(10);
  });

  it('moves relative to the current tile and wraps the board', () => {
    const state = makeState();
    addPlayer(state, 'p1', { currentTile: 2 });
    applyCard(state, 'p1', { message: 'go back 3', moveBy: -3 });
    expect(state.players.p1.currentTile).toBe(39);
  });
});

describe('resolveTile', () => {
  it('flags an unowned property as buyable', () => {
    const state = makeState();
    addPlayer(state, 'p1', { currentTile: 6 });
    resolveTile(state, 'p1', 0);
    expect(state.turnInfo.canBuyProp).toBe(true);
  });

  it('transfers street rent to the owner', () => {
    const state = makeState();
    addPlayer(state, 'p1', { currentTile: 6, accountBalance: 1000 });
    addPlayer(state, 'p2', { accountBalance: 1000 });
    own(state, 6, 'p2');
    resolveTile(state, 'p1', 0, { disableRareTraits: true });
    expect(state.players.p1.accountBalance).toBe(994);
    expect(state.players.p2.accountBalance).toBe(1006);
  });

  it('scales railroad rent with the number owned', () => {
    const originalType = tileState[5].tileType;
    (tileState[5] as unknown as { tileType: string }).tileType = 'railroad';
    try {
      const state = makeState();
      addPlayer(state, 'p1', { currentTile: 5, accountBalance: 1000 });
      addPlayer(state, 'p2', { accountBalance: 1000 });
      // p2 owns two railroads: rent is 25 * 2^(2-1) = 50.
      own(state, 5, 'p2', { color: 'railroad' });
      own(state, 15, 'p2', { color: 'railroad' });
      resolveTile(state, 'p1', 0);
      expect(state.players.p1.accountBalance).toBe(950);
      expect(state.players.p2.accountBalance).toBe(1050);
    } finally {
      (tileState[5] as unknown as { tileType: string }).tileType = originalType;
    }
  });

  it('charges company rent based on the dice roll', () => {
    const originalType = tileState[12].tileType;
    (tileState[12] as unknown as { tileType: string }).tileType = 'company';
    try {
      const state = makeState();
      addPlayer(state, 'p1', { currentTile: 12, accountBalance: 1000 });
      addPlayer(state, 'p2', { accountBalance: 1000 });
      // One utility owned: rent is diceResult * 4.
      own(state, 12, 'p2', { color: 'company' });
      resolveTile(state, 'p1', 8);
      expect(state.players.p1.accountBalance).toBe(968);
      expect(state.players.p2.accountBalance).toBe(1032);
    } finally {
      (tileState[12] as unknown as { tileType: string }).tileType = originalType;
    }
  });

  it('charges an expense tile against the bank', () => {
    const originalType = tileState[4].tileType;
    (tileState[4] as unknown as { tileType: string }).tileType = 'expense';
    try {
      const state = makeState();
      addPlayer(state, 'p1', { currentTile: 4, accountBalance: 1000 });
      resolveTile(state, 'p1', 0);
      // tile 4 taxAmount is 200.
      expect(state.players.p1.accountBalance).toBe(800);
    } finally {
      (tileState[4] as unknown as { tileType: string }).tileType = originalType;
    }
  });

  it('passes turn on unhandled custom cell types (stage 1 behavior)', () => {
    const state = makeState();
    addPlayer(state, 'p1', { currentTile: 4, accountBalance: 1000 });
    addPlayer(state, 'p2', { accountBalance: 1000 });
    state.boardState.currentPlayer.id = 'p1';
    resolveTile(state, 'p1', 0);
    expect(state.players.p1.accountBalance).toBe(800);
    expect(state.boardState.restFund).toBe(200);
    expect(state.boardState.currentPlayer.id).toBe('p2');
  });

  it('sends a player to jail from the go-to-jail tile', () => {
    const state = makeState();
    addPlayer(state, 'p1', { currentTile: 30 });
    addPlayer(state, 'p2');
    resolveTile(state, 'p1', 0);
    expect(state.players.p1.isJail).toBe(true);
    expect(state.players.p1.currentTile).toBe(10);
  });
});

describe('nextTurn', () => {
  it('advances to the next player and wraps around', () => {
    const state = makeState();
    addPlayer(state, 'p1');
    addPlayer(state, 'p2');
    addPlayer(state, 'p3');
    state.boardState.currentPlayer.id = 'p1';
    nextTurn(state);
    expect(state.boardState.currentPlayer.id).toBe('p2');
    state.boardState.currentPlayer.id = 'p3';
    nextTurn(state);
    expect(state.boardState.currentPlayer.id).toBe('p1');
  });
});

describe('checkBalance / winner', () => {
  it('removes a bankrupt player, releases their property, and declares a winner', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: -1 });
    addPlayer(state, 'p2', { accountBalance: 1500 });
    own(state, 6, 'p1');
    checkBalance(state);
    expect(state.players.p1).toBeUndefined();
    expect(state.boardState.finishedPlayers.p1).toBeDefined();
    expect(state.boardState.ownedProps[6]).toBeUndefined();
    expect(state.boardState.winner?.name).toBe('Player');
  });

  it('does not declare a winner while nobody has been eliminated', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 1500 });
    checkBalance(state);
    expect(state.boardState.winner).toBeNull();
  });
});

describe('finalizeAuction', () => {
  it('awards the tile to the highest bidder and charges them', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 1000 });
    addPlayer(state, 'p2', { accountBalance: 1000 });
    state.boardState.auction = {
      tileID: 6,
      tileName: 'DNS',
      price: 100,
      highestBid: 120,
      highestBidder: 'p2',
      highestBidderName: 'Player',
      active: ['p1', 'p2'],
      passed: [],
      currentTurn: 'p2',
      timer: 0,
    };
    finalizeAuction(state);
    expect(state.players.p2.accountBalance).toBe(880);
    expect(state.boardState.ownedProps[6].id).toBe('p2');
    expect(state.boardState.auction).toBeNull();
  });

  it('leaves the tile unowned when there were no bids', () => {
    const state = makeState();
    addPlayer(state, 'p1');
    state.boardState.auction = {
      tileID: 6,
      tileName: 'DNS',
      price: 100,
      highestBid: 0,
      highestBidder: null,
      highestBidderName: null,
      active: ['p1'],
      passed: [],
      currentTurn: 'p1',
      timer: 0,
    };
    finalizeAuction(state);
    expect(state.boardState.ownedProps[6]).toBeUndefined();
    expect(state.boardState.auction).toBeNull();
  });
});
