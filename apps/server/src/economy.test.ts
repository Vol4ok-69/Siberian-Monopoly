import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
} from 'vitest';
import type { AddressInfo } from 'net';
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client';
import {
  tileState,
  colorGroups,
  type GameState,
  type Player,
} from '@monopoly/shared';
import {
  buyProperty,
  streetRent,
  buildHouse,
  sellHouse,
  mortgageProperty,
  unmortgageProperty,
  resolveTile,
  payPendingRent,
  getRentRecipient,
  ownsFullGroup,
} from './game';
import { createServer } from './createServer';
import { registerSocketHandlers } from './socket';
import { deleteRoom, getRoom } from './rooms';

// Minimal deterministic test fixtures
const makePlayer = (over: Partial<Player> = {}): Player => ({
  name: 'Тестер',
  currentTile: 0,
  color: 'yellow',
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

const own = (
  state: GameState,
  tileIndex: number,
  id: string,
  over: Partial<GameState['boardState']['ownedProps'][number]> = {},
): void => {
  state.boardState.ownedProps[tileIndex] = {
    id,
    color: state.players[id]?.color ?? 'yellow',
    houses: 0,
    mortgaged: false,
    ...over,
  };
};

describe('Task 1: Property Purchasing Engine', () => {
  it('successfully purchases an unowned normal property', () => {
    const state = makeState();
    addPlayer(state, 'p1', { currentTile: 6, accountBalance: 1500 });
    addPlayer(state, 'p2');
    state.turnInfo.canBuyProp = true;

    const result = buyProperty(state, 'p1', 6);
    expect(result.success).toBe(true);
    expect(state.players.p1.accountBalance).toBe(1400); // 1500 - 100 (DNS)
    expect(state.boardState.ownedProps[6]).toEqual({
      id: 'p1',
      color: 'yellow',
      houses: 0,
      mortgaged: false,
    });
    expect(state.turnInfo.canBuyProp).toBeFalsy();
    expect(state.boardState.currentPlayer.id).toBe('p2');
  });

  it('successfully purchases bookmaker, car, and gamedev properties', () => {
    // Bookmaker: fonbet (tile 1, price 60)
    const state1 = makeState();
    addPlayer(state1, 'p1', { currentTile: 1, accountBalance: 500 });
    state1.turnInfo.canBuyProp = true;
    const res1 = buyProperty(state1, 'p1', 1);
    expect(res1.success).toBe(true);
    expect(state1.players.p1.accountBalance).toBe(440);
    expect(state1.boardState.ownedProps[1].id).toBe('p1');

    // Car: Lada (tile 5, price 200)
    const state2 = makeState();
    addPlayer(state2, 'p1', { currentTile: 5, accountBalance: 500 });
    state2.turnInfo.canBuyProp = true;
    const res2 = buyProperty(state2, 'p1', 5);
    expect(res2.success).toBe(true);
    expect(state2.players.p1.accountBalance).toBe(300);
    expect(state2.boardState.ownedProps[5].id).toBe('p1');

    // Gamedev: Escape from Tarkov (tile 12, price 150)
    const state3 = makeState();
    addPlayer(state3, 'p1', { currentTile: 12, accountBalance: 500 });
    state3.turnInfo.canBuyProp = true;
    const res3 = buyProperty(state3, 'p1', 12);
    expect(res3.success).toBe(true);
    expect(state3.players.p1.accountBalance).toBe(350);
    expect(state3.boardState.ownedProps[12].id).toBe('p1');
  });

  it('rejects purchase if player has insufficient funds', () => {
    const state = makeState();
    addPlayer(state, 'p1', { currentTile: 6, accountBalance: 50 });
    state.turnInfo.canBuyProp = true;

    const result = buyProperty(state, 'p1', 6);
    expect(result.success).toBe(false);
    expect(result.error).toBe('Недостаточно средств');
    expect(state.players.p1.accountBalance).toBe(50);
    expect(state.boardState.ownedProps[6]).toBeUndefined();
    expect(state.turnInfo.canBuyProp).toBe(true);
  });

  it('rejects purchase on an already owned property', () => {
    const state = makeState();
    addPlayer(state, 'p1', { currentTile: 6, accountBalance: 1500 });
    addPlayer(state, 'p2', { accountBalance: 1500 });
    own(state, 6, 'p2');
    state.turnInfo.canBuyProp = true;

    const result = buyProperty(state, 'p1', 6);
    expect(result.success).toBe(false);
    expect(result.error).toBe('Компания уже принадлежит игроку');
    expect(state.players.p1.accountBalance).toBe(1500);
    expect(state.boardState.ownedProps[6].id).toBe('p2');
  });

  it('rejects purchase if canBuyProp is false or duplicate purchase is attempted', () => {
    const state = makeState();
    addPlayer(state, 'p1', { currentTile: 6, accountBalance: 1500 });
    state.turnInfo.canBuyProp = false;

    const result = buyProperty(state, 'p1', 6);
    expect(result.success).toBe(false);
    expect(state.players.p1.accountBalance).toBe(1500);
    expect(state.boardState.ownedProps[6]).toBeUndefined();
  });

  it('rejects purchase if player tries to buy a tile they are not standing on', () => {
    const state = makeState();
    addPlayer(state, 'p1', { currentTile: 1, accountBalance: 1500 });
    state.turnInfo.canBuyProp = true;

    const result = buyProperty(state, 'p1', 6);
    expect(result.success).toBe(false);
    expect(result.error).toBe('Игрок может купить только клетку, на которой находится');
    expect(state.players.p1.accountBalance).toBe(1500);
    expect(state.boardState.ownedProps[6]).toBeUndefined();
  });

  it('rejects purchase if it is not the player turn', () => {
    const state = makeState();
    addPlayer(state, 'p1', { currentTile: 6, accountBalance: 1500 });
    addPlayer(state, 'p2', { currentTile: 0, accountBalance: 1500 });
    state.boardState.currentPlayer.id = 'p2';
    state.turnInfo.canBuyProp = true;

    const result = buyProperty(state, 'p1', 6);
    expect(result.success).toBe(false);
    expect(result.error).toBe('Сейчас не ваш ход');
    expect(state.players.p1.accountBalance).toBe(1500);
    expect(state.boardState.ownedProps[6]).toBeUndefined();
  });

  it('rejects purchase for non-purchasable tile types (start, tax, chance, rest, gojail)', () => {
    const nonPurchasableTiles = [0, 2, 4, 10, 20, 30, 38];
    nonPurchasableTiles.forEach((tileId) => {
      const state = makeState();
      addPlayer(state, 'p1', { currentTile: tileId, accountBalance: 2000 });
      state.turnInfo.canBuyProp = true;

      const result = buyProperty(state, 'p1', tileId);
      expect(result.success).toBe(false);
      expect(state.boardState.ownedProps[tileId]).toBeUndefined();
      expect(state.players.p1.accountBalance).toBe(2000);
    });
  });
});

describe('Task 2: 20 Regular Companies Rent Tables & Rest Fund Routing', () => {
  const canonicalRentTable: Record<number, number[]> = {
    6: [6, 12, 30, 90, 270, 400, 550], // DNS
    8: [6, 12, 30, 90, 270, 400, 550], // М.Видео
    9: [8, 16, 40, 100, 300, 450, 600], // re:store
    11: [10, 20, 50, 150, 450, 625, 750], // Макс
    13: [10, 20, 50, 150, 450, 625, 750], // Вконтакте
    14: [12, 24, 60, 180, 500, 700, 900], // Telegram
    16: [14, 28, 70, 200, 550, 750, 950], // Старый мельник
    18: [14, 28, 70, 200, 550, 750, 950], // Балтика
    19: [16, 32, 80, 220, 600, 800, 1000], // Essa
    21: [18, 36, 90, 250, 700, 875, 1050], // Яндекс маркет
    23: [18, 36, 90, 250, 700, 875, 1050], // Wildberries
    24: [20, 40, 100, 300, 750, 925, 1100], // Ozon
    26: [22, 44, 110, 330, 800, 975, 1150], // Хот-дог мастер
    27: [22, 44, 110, 330, 800, 975, 1150], // Дядя денер
    29: [24, 48, 120, 360, 850, 1025, 1200], // ШашлыкоFF
    31: [26, 52, 130, 390, 900, 1100, 1275], // Ярче
    32: [26, 52, 130, 390, 900, 1100, 1275], // Пятерочка
    34: [28, 56, 150, 450, 1000, 1200, 1400], // Магнит
    37: [35, 70, 175, 500, 1100, 1300, 1500], // Сто кодов
    39: [50, 100, 200, 600, 1400, 1700, 2000], // Яндекс
  };

  it('exhaustively matches rent for all 20 regular companies across all 7 levels', () => {
    Object.entries(canonicalRentTable).forEach(([indexStr, expectedTiers]) => {
      const tileId = Number(indexStr);
      const tile = tileState[tileId];
      const color = tile.color!;
      const group = colorGroups[color];

      // 1. Base rent (no monopoly)
      const stateBase = makeState();
      addPlayer(stateBase, 'p1');
      own(stateBase, tileId, 'p1');
      expect(streetRent(stateBase, tileId), `${tile.streetName} base rent mismatch`).toBe(expectedTiers[0]);

      // 2. Monopoly rent (full group, 0 houses)
      const stateMonopoly = makeState();
      addPlayer(stateMonopoly, 'p1');
      group.forEach((t) => own(stateMonopoly, t, 'p1', { houses: 0 }));
      expect(streetRent(stateMonopoly, tileId), `${tile.streetName} monopoly rent mismatch`).toBe(expectedTiers[1]);

      // 3. Branches 1 to 4 and HQ (5)
      for (let h = 1; h <= 5; h++) {
        const stateBuilt = makeState();
        addPlayer(stateBuilt, 'p1');
        group.forEach((t) => own(stateBuilt, t, 'p1', { houses: h }));
        expect(streetRent(stateBuilt, tileId), `${tile.streetName} tier ${h} rent mismatch`).toBe(expectedTiers[1 + h]);
      }
    });
  });

  it('returns 0 rent for unowned, mortgaged, or self-owned properties', () => {
    const state = makeState();
    addPlayer(state, 'p1');
    addPlayer(state, 'p2');

    // Unowned
    expect(streetRent(state, 6, 'p2')).toBe(0);

    // Mortgaged
    own(state, 6, 'p1', { mortgaged: true });
    expect(streetRent(state, 6, 'p2')).toBe(0);

    // Landed on by owner
    state.boardState.ownedProps[6].mortgaged = false;
    expect(streetRent(state, 6, 'p1')).toBe(0);
  });

  it('routes rent to owner when owner is free and leaves restFund unchanged', () => {
    const state = makeState();
    state.boardState.restFund = 50; // Existing fund
    addPlayer(state, 'visitor', { currentTile: 6, accountBalance: 1000 });
    addPlayer(state, 'owner', { accountBalance: 1000, isJail: false });
    own(state, 6, 'owner');

    const totalBefore = state.players.visitor.accountBalance + state.players.owner.accountBalance + state.boardState.restFund;

    resolveTile(state, 'visitor', 0, { disableRareTraits: true });
    expect(state.turnInfo.pendingRentPayment?.amount).toBe(6);
    expect(payPendingRent(state, 'visitor')).toBe(true);
    // DNS base rent is 6
    expect(state.players.visitor.accountBalance).toBe(994);
    expect(state.players.owner.accountBalance).toBe(1006);
    expect(state.boardState.restFund).toBe(50); // Unchanged

    const totalAfter = state.players.visitor.accountBalance + state.players.owner.accountBalance + state.boardState.restFund;
    expect(totalAfter).toBe(totalBefore);
  });

  it('strictly transfers rent to restFund when owner is in jail and conserves money', () => {
    const state = makeState();
    state.boardState.restFund = 100;
    addPlayer(state, 'visitor', { currentTile: 6, accountBalance: 1000 });
    addPlayer(state, 'owner', { accountBalance: 1000, isJail: true });
    own(state, 6, 'owner');

    expect(getRentRecipient(state, 'owner')).toBeNull();

    const totalMoneyBefore = state.players.visitor.accountBalance
      + state.players.owner.accountBalance
      + state.boardState.restFund;

    resolveTile(state, 'visitor', 0, { disableRareTraits: true });
    expect(state.turnInfo.pendingRentPayment?.amount).toBe(6);
    expect(payPendingRent(state, 'visitor')).toBe(true);

    // Visitor pays $6 rent
    expect(state.players.visitor.accountBalance).toBe(994);
    // Jailed owner receives NOTHING
    expect(state.players.owner.accountBalance).toBe(1000);
    // Rest fund receives exact rent ($6)
    expect(state.boardState.restFund).toBe(106);

    const totalMoneyAfter = state.players.visitor.accountBalance
      + state.players.owner.accountBalance
      + state.boardState.restFund;
    // Total money in system is conserved
    expect(totalMoneyAfter).toBe(totalMoneyBefore);
  });

  it('leaves balances and restFund unchanged when property is mortgaged, self-owned, or unowned', () => {
    const state = makeState();
    state.boardState.restFund = 200;
    addPlayer(state, 'visitor', { currentTile: 6, accountBalance: 1000 });
    addPlayer(state, 'owner', { accountBalance: 1000 });
    own(state, 6, 'owner', { mortgaged: true });

    // Mortgaged
    resolveTile(state, 'visitor', 0, { disableRareTraits: true });
    expect(state.players.visitor.accountBalance).toBe(1000);
    expect(state.players.owner.accountBalance).toBe(1000);
    expect(state.boardState.restFund).toBe(200);

    // Self-owned
    state.boardState.ownedProps[6].mortgaged = false;
    state.players.owner.currentTile = 6;
    resolveTile(state, 'owner', 0);
    expect(state.players.owner.accountBalance).toBe(1000);
    expect(state.boardState.restFund).toBe(200);

    // Unowned
    delete state.boardState.ownedProps[6];
    resolveTile(state, 'visitor', 0, { disableRareTraits: true });
    expect(state.players.visitor.accountBalance).toBe(1000);
    expect(state.boardState.restFund).toBe(200);
    expect(state.turnInfo.canBuyProp).toBe(true);
  });
});

describe('Task 3: Color Monopolies, Construction & 100% Refund', () => {
  const industries = [
    { color: 'lightblue', tiles: [6, 8, 9], cost: 50 },
    { color: 'pink', tiles: [11, 13, 14], cost: 100 },
    { color: 'orange', tiles: [16, 18, 19], cost: 100 },
    { color: 'red', tiles: [21, 23, 24], cost: 150 },
    { color: 'yellow', tiles: [26, 27, 29], cost: 150 },
    { color: 'green', tiles: [31, 32, 34], cost: 200 },
    { color: 'blue', tiles: [37, 39], cost: 200 },
  ];

  it('correctly tracks dynamic monopoly status across all 7 color industries', () => {
    industries.forEach(({ color, tiles }) => {
      const state = makeState();
      addPlayer(state, 'p1');
      addPlayer(state, 'p2');

      // Partial ownership -> no monopoly
      tiles.slice(0, -1).forEach((t) => own(state, t, 'p1'));
      expect(ownsFullGroup(state, 'p1', color)).toBe(false);

      // Complete ownership -> monopoly
      own(state, tiles[tiles.length - 1], 'p1');
      expect(ownsFullGroup(state, 'p1', color)).toBe(true);

      // Mixed ownership -> no monopoly
      own(state, tiles[tiles.length - 1], 'p2');
      expect(ownsFullGroup(state, 'p1', color)).toBe(false);
    });
  });

  it('enforces even building, fund deduction, and 5-tier cap (HQ)', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 5000 });
    own(state, 6, 'p1');
    own(state, 8, 'p1');
    own(state, 9, 'p1');

    // Build 1 on 6 -> ok
    const res1 = buildHouse(state, 'p1', 6);
    expect(res1).toBe(true);
    expect(state.boardState.ownedProps[6].houses).toBe(1);
    expect(state.players.p1.accountBalance).toBe(4950);

    // Try build 2nd on 6 before 8 and 9 have 1 -> blocked
    const res2 = buildHouse(state, 'p1', 6);
    expect(res2).toBe(false);
    expect(state.boardState.ownedProps[6].houses).toBe(1);
    expect(state.players.p1.accountBalance).toBe(4950);

    // Bring 8 and 9 up to 1
    buildHouse(state, 'p1', 8);
    buildHouse(state, 'p1', 9);
    expect(state.players.p1.accountBalance).toBe(4850);

    // Advance all to 5 (HQ)
    for (let target = 2; target <= 5; target++) {
      buildHouse(state, 'p1', 6);
      buildHouse(state, 'p1', 8);
      buildHouse(state, 'p1', 9);
    }
    expect(state.boardState.ownedProps[6].houses).toBe(5);
    expect(state.boardState.ownedProps[8].houses).toBe(5);
    expect(state.boardState.ownedProps[9].houses).toBe(5);

    // Try build 6th level -> blocked
    const resOver = buildHouse(state, 'p1', 6);
    expect(resOver).toBe(false);
    expect(state.boardState.ownedProps[6].houses).toBe(5);
  });

  it('blocks building without monopoly, when mortgaged, or with insufficient funds', () => {
    // 1. Without monopoly
    const state1 = makeState();
    addPlayer(state1, 'p1', { accountBalance: 1000 });
    own(state1, 6, 'p1');
    expect(buildHouse(state1, 'p1', 6)).toBe(false);
    expect(state1.boardState.ownedProps[6].houses).toBe(0);

    // 2. When a property in group is mortgaged
    const state2 = makeState();
    addPlayer(state2, 'p1', { accountBalance: 1000 });
    own(state2, 6, 'p1');
    own(state2, 8, 'p1');
    own(state2, 9, 'p1', { mortgaged: true });
    expect(buildHouse(state2, 'p1', 6)).toBe(false);
    expect(state2.boardState.ownedProps[6].houses).toBe(0);

    // 3. Insufficient balance
    const state3 = makeState();
    addPlayer(state3, 'p1', { accountBalance: 20 });
    own(state3, 6, 'p1');
    own(state3, 8, 'p1');
    own(state3, 9, 'p1');
    expect(buildHouse(state3, 'p1', 6)).toBe(false);
    expect(state3.boardState.ownedProps[6].houses).toBe(0);
    expect(state3.players.p1.accountBalance).toBe(20);

    // 4. On opponent's property
    addPlayer(state3, 'p2', { accountBalance: 1000 });
    expect(buildHouse(state3, 'p2', 6)).toBe(false);
    expect(state3.boardState.ownedProps[6].houses).toBe(0);
  });

  it('refunds 100% of houseCost upon selling, maintains even group, drops level 5 (HQ) to 4', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 0 });
    own(state, 6, 'p1', { houses: 5 }); // HQ
    own(state, 8, 'p1', { houses: 4 });
    own(state, 9, 'p1', { houses: 4 });

    // Selling HQ from 6: drops 5 -> 4, refunds 100% ($50)
    const res1 = sellHouse(state, 'p1', 6);
    expect(res1).toBe(true);
    expect(state.boardState.ownedProps[6].houses).toBe(4);
    expect(state.players.p1.accountBalance).toBe(50); // 100% refund of $50

    // Now all are 4; selling from 6 again -> drops 4 -> 3
    sellHouse(state, 'p1', 6);
    expect(state.boardState.ownedProps[6].houses).toBe(3);
    expect(state.players.p1.accountBalance).toBe(100);

    // Selling from 6 now violates even selling (6 is at 3, while 8 and 9 are at 4)
    const resBlocked = sellHouse(state, 'p1', 6);
    expect(resBlocked).toBe(false);
    expect(state.boardState.ownedProps[6].houses).toBe(3);
    expect(state.players.p1.accountBalance).toBe(100);

    // Cannot sell when houses are 0
    state.boardState.ownedProps[6].houses = 0;
    state.boardState.ownedProps[8].houses = 0;
    state.boardState.ownedProps[9].houses = 0;
    expect(sellHouse(state, 'p1', 6)).toBe(false);
    expect(state.players.p1.accountBalance).toBe(100);

    // Cannot sell from opponent's property
    addPlayer(state, 'p2', { accountBalance: 0 });
    own(state, 6, 'p1', { houses: 1 });
    expect(sellHouse(state, 'p2', 6)).toBe(false);
    expect(state.boardState.ownedProps[6].houses).toBe(1);
    expect(state.players.p2.accountBalance).toBe(0);
  });
});

describe('Task 4: Mortgage (50%) & Unmortgage (60%) Mechanics', () => {
  it('mortgages for exact 50% price across normal, bookmaker, car, and gamedev properties', () => {
    const sampleTiles = [
      { tileId: 6, price: 100, expected50: 50 }, // normal: DNS
      { tileId: 1, price: 60, expected50: 30 }, // bookmaker: fonbet
      { tileId: 5, price: 200, expected50: 100 }, // car: Lada
      { tileId: 12, price: 150, expected50: 75 }, // gamedev: Tarkov
    ];

    sampleTiles.forEach(({ tileId, expected50 }) => {
      const state = makeState();
      addPlayer(state, 'p1', { accountBalance: 0 });
      own(state, tileId, 'p1');

      const res = mortgageProperty(state, 'p1', tileId);
      expect(res).toBe(true);
      expect(state.boardState.ownedProps[tileId].mortgaged).toBe(true);
      expect(state.players.p1.accountBalance).toBe(expected50);

      // Cannot mortgage again
      const resAgain = mortgageProperty(state, 'p1', tileId);
      expect(resAgain).toBe(false);
      expect(state.players.p1.accountBalance).toBe(expected50);
    });
  });

  it('blocks mortgage if property or group has buildings', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 0 });
    own(state, 6, 'p1', { houses: 1 });
    own(state, 8, 'p1', { houses: 0 });
    own(state, 9, 'p1', { houses: 0 });

    // Tile 6 has houses -> blocked
    expect(mortgageProperty(state, 'p1', 6)).toBe(false);
    expect(state.boardState.ownedProps[6].mortgaged).toBe(false);
    expect(state.players.p1.accountBalance).toBe(0);

    // Tile 8 has 0 houses, but group has houses on tile 6 -> blocked
    expect(mortgageProperty(state, 'p1', 8)).toBe(false);
    expect(state.boardState.ownedProps[8].mortgaged).toBe(false);
    expect(state.players.p1.accountBalance).toBe(0);
  });

  it('blocks mortgage and unmortgage on opponent property or non-purchasable tile', () => {
    const state = makeState();
    addPlayer(state, 'p1', { accountBalance: 500 });
    addPlayer(state, 'p2', { accountBalance: 500 });
    own(state, 6, 'p1');

    // p2 cannot mortgage p1's tile
    expect(mortgageProperty(state, 'p2', 6)).toBe(false);
    expect(state.boardState.ownedProps[6].mortgaged).toBe(false);
    expect(state.players.p2.accountBalance).toBe(500);

    // Mortgage by p1
    mortgageProperty(state, 'p1', 6);
    expect(state.boardState.ownedProps[6].mortgaged).toBe(true);

    // p2 cannot unmortgage p1's tile
    expect(unmortgageProperty(state, 'p2', 6)).toBe(false);
    expect(state.boardState.ownedProps[6].mortgaged).toBe(true);
    expect(state.players.p2.accountBalance).toBe(500);

    // Cannot mortgage non-purchasable tile (e.g. tile 0 Start)
    expect(mortgageProperty(state, 'p1', 0)).toBe(false);
  });

  it('redeems property for exact 60% integer cost and blocks if unaffordable', () => {
    const testCases = [
      { tileId: 6, price: 100, cost60: 60 },
      { tileId: 1, price: 60, cost60: 36 },
      { tileId: 5, price: 200, cost60: 120 },
      { tileId: 37, price: 350, cost60: 210 }, // ceil(350 * 0.60) = 210
    ];

    testCases.forEach(({ tileId, cost60 }) => {
      const state = makeState();
      addPlayer(state, 'p1', { accountBalance: cost60 });
      own(state, tileId, 'p1', { mortgaged: true });

      // Unaffordable check
      state.players.p1.accountBalance = cost60 - 1;
      expect(unmortgageProperty(state, 'p1', tileId)).toBe(false);
      expect(state.boardState.ownedProps[tileId].mortgaged).toBe(true);
      expect(state.players.p1.accountBalance).toBe(cost60 - 1);

      // Affordable check
      state.players.p1.accountBalance = cost60;
      expect(unmortgageProperty(state, 'p1', tileId)).toBe(true);
      expect(state.boardState.ownedProps[tileId].mortgaged).toBe(false);
      expect(state.players.p1.accountBalance).toBe(0);

      // Cannot unmortgage again (already unmortgaged)
      expect(unmortgageProperty(state, 'p1', tileId)).toBe(false);
      expect(state.players.p1.accountBalance).toBe(0);
    });
  });
});

describe('Task 5: Real Socket.IO Multi-Client Integration Suite', () => {
  let server: ReturnType<typeof createServer>['server'];
  let io: ReturnType<typeof createServer>['io'];
  let port: number;
  let client1: ClientSocket;
  let client2: ClientSocket;
  let id1: string;
  let id2: string;
  const ROOM = 'STAGE2-TEST-ROOM';

  const nextUpdate = (client: ClientSocket, trigger?: () => void, timeoutMs = 3000): Promise<GameState> => (
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        client.off('update', onUpdate);
        reject(new Error(`Timed out waiting for 'update' event after ${timeoutMs}ms`));
      }, timeoutMs);

      const onUpdate = (state: GameState) => {
        clearTimeout(timer);
        resolve(state);
      };

      client.once('update', onUpdate);
      if (trigger) trigger();
    })
  );

  beforeAll(async () => {
    const s = createServer();
    server = s.server;
    io = s.io;
    registerSocketHandlers(io);

    await new Promise<void>((resolve) => {
      server.listen(0, () => {
        port = (server.address() as AddressInfo).port;
        resolve();
      });
    });

    client1 = ioClient(`http://localhost:${port}`, { autoConnect: true, forceNew: true });
    client2 = ioClient(`http://localhost:${port}`, { autoConnect: true, forceNew: true });

    await Promise.all([
      new Promise<void>((resolve) => {
        if (client1.connected) resolve();
        else client1.once('connect', () => resolve());
      }),
      new Promise<void>((resolve) => {
        if (client2.connected) resolve();
        else client2.once('connect', () => resolve());
      }),
    ]);

    id1 = client1.id!;
    id2 = client2.id!;
  });

  afterAll(async () => {
    client1?.disconnect();
    client2?.disconnect();
    deleteRoom(ROOM);
    await io.close();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  });

  it('synchronizes 2 clients through actual socket events for join and game start', async () => {
    // 1. Client 1 joins room
    const p1Join = nextUpdate(client1, () => {
      client1.emit('new player', 'Игрок 1', ROOM);
    });
    const s1 = await p1Join;
    expect(s1.players[id1]?.name).toBe('Игрок 1');

    // 2. Client 2 joins same room; both receive update
    const p2Join = nextUpdate(client2, () => {
      client2.emit('new player', 'Игрок 2', ROOM);
    });
    const s2 = await p2Join;
    expect(s2.players[id2]?.name).toBe('Игрок 2');
    expect(s2.players[id1]?.name).toBe('Игрок 1');
    expect(s2.boardState.players).toHaveLength(2);

    // 3. Client 1 starts game
    const p2GameStart = nextUpdate(client2, () => {
      client1.emit('start game');
    });
    const sStarted = await p2GameStart;
    expect(sStarted.boardState.gameStarted).toBe(true);
    expect(sStarted.boardState.restFund).toBe(0);
  });

  it('synchronizes property purchase from client 1 across the network to client 2', async () => {
    const room = getRoom(ROOM)!;
    // Prepare room state for client 1 to buy DNS (tile 6, $100)
    room.state.boardState.currentPlayer.id = id1;
    room.state.players[id1].currentTile = 6;
    room.state.turnInfo.canBuyProp = true;
    room.state.players[id1].accountBalance = 1500;

    const updateReceivedByClient2 = await nextUpdate(client2, () => {
      client1.emit('buy property');
    });

    expect(updateReceivedByClient2.boardState.ownedProps[6]).toBeDefined();
    expect(updateReceivedByClient2.boardState.ownedProps[6].id).toBe(id1);
    expect(updateReceivedByClient2.boardState.ownedProps[6].houses).toBe(0);
    expect(updateReceivedByClient2.boardState.ownedProps[6].mortgaged).toBe(false);
    expect(updateReceivedByClient2.players[id1].accountBalance).toBe(1400);
    expect(updateReceivedByClient2.turnInfo.canBuyProp).toBeFalsy();
  });

  it('synchronizes house building and 100% refund selling across both clients', async () => {
    const room = getRoom(ROOM)!;
    // Complete lightblue monopoly for client 1
    room.state.boardState.ownedProps[8] = {
      id: id1,
      color: 'lightblue',
      houses: 0,
      mortgaged: false,
    };
    room.state.boardState.ownedProps[9] = {
      id: id1,
      color: 'lightblue',
      houses: 0,
      mortgaged: false,
    };
    room.state.boardState.currentPlayer.id = id1;

    // Client 1 builds house on tile 6
    const updateAfterBuild = await nextUpdate(client2, () => {
      client1.emit('build house', 6);
    });
    expect(updateAfterBuild.boardState.ownedProps[6].houses).toBe(1);
    expect(updateAfterBuild.players[id1].accountBalance).toBe(1350); // 1400 - 50

    // Client 1 sells house on tile 6 with 100% refund
    const updateAfterSell = await nextUpdate(client2, () => {
      client1.emit('sell house', 6);
    });
    expect(updateAfterSell.boardState.ownedProps[6].houses).toBe(0);
    expect(updateAfterSell.players[id1].accountBalance).toBe(1400); // 1350 + 50 (100% refund)
  });

  it('synchronizes mortgage (50%) and unmortgage (60%) across both clients', async () => {
    const room = getRoom(ROOM)!;
    room.state.boardState.ownedProps[6] = {
      id: id1,
      color: 'lightblue',
      houses: 0,
      mortgaged: false,
    };
    room.state.boardState.ownedProps[8] = {
      id: id1,
      color: 'lightblue',
      houses: 0,
      mortgaged: false,
    };
    room.state.boardState.ownedProps[9] = {
      id: id1,
      color: 'lightblue',
      houses: 0,
      mortgaged: false,
    };
    room.state.players[id1].accountBalance = 1400;

    // Client 1 mortgages DNS (tile 6, price 100 -> +50)
    const updateAfterMortgage = await nextUpdate(client2, () => {
      client1.emit('mortgage property', 6);
    });
    expect(updateAfterMortgage.boardState.ownedProps[6].mortgaged).toBe(true);
    expect(updateAfterMortgage.players[id1].accountBalance).toBe(1450); // 1400 + 50

    // Client 1 redeems DNS (tile 6, price 100 -> -60)
    const updateAfterUnmortgage = await nextUpdate(client2, () => {
      client1.emit('unmortgage property', 6);
    });
    expect(updateAfterUnmortgage.boardState.ownedProps[6].mortgaged).toBe(false);
    expect(updateAfterUnmortgage.players[id1].accountBalance).toBe(1390); // 1450 - 60
  });

  it('synchronizes rent diversion to restFund when owner is in jail over Socket.IO', async () => {
    const room = getRoom(ROOM)!;
    // Set client 1 (owner of tile 6) into jail
    room.state.players[id1].isJail = true;
    room.state.players[id2].currentTile = 6;
    room.state.players[id2].accountBalance = 1500;
    room.state.boardState.restFund = 0;

    // Execute tile resolution for client 2 landing on tile 6
    room.state.boardState.currentPlayer.id = id2;
    resolveTile(room.state, id2, 0, { disableRareTraits: true });
    if (room.state.turnInfo.pendingRentPayment) {
      payPendingRent(room.state, id2);
    }

    // Broadcast update through server io to room
    const updateWithPot = await nextUpdate(client2, () => {
      io.to(room.id).emit('update', room.state);
    });

    // Both client 1 and client 2 see the updated restFund and balances
    // Client 1 owns a full unbuilt lightblue monopoly (6, 8, 9), so rent is $12
    expect(updateWithPot.boardState.restFund).toBe(12);
    expect(updateWithPot.players[id2].accountBalance).toBe(1488); // paid $12 rent
    expect(updateWithPot.players[id1].accountBalance).toBe(1390); // jailed owner received nothing!
  });
});
