import { describe, it, expect } from 'vitest';
import { chanceCards, type GameState, type Player } from '@monopoly/shared';
import { applyCard, payPendingRent } from './game';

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
    accountBalance: 1000,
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

describe('Chance Deck (24 canonical cards, spec v2.6)', () => {
  it('contains exactly 24 cards', () => {
    expect(chanceCards).toHaveLength(24);
  });

  it('moveToTile 6 (DNS): no Start bonus from tile 2, +$200 passStart from tile 33, resolves target cleanly', () => {
    const dnsCard = chanceCards.find((c) => c.moveToTile === 6)!;
    expect(dnsCard).toBeDefined();

    // From tile 2 -> forward to 6 (did NOT pass Start) -> no bonus, canBuyProp set
    const s1 = makeState();
    addPlayer(s1, 'p1', { currentTile: 2, accountBalance: 1000 });
    addPlayer(s1, 'p2', { accountBalance: 1000 });
    const r1 = applyCard(s1, 'p1', dnsCard, { disableRareTraits: true });
    expect(r1.delegatedTurn).toBe(true);
    expect(s1.players.p1.currentTile).toBe(6);
    expect(s1.players.p1.accountBalance).toBe(1000);
    expect(s1.turnInfo.canBuyProp).toBe(true);
    expect(s1.boardState.currentPlayer.id).toBe('p1');

    // From tile 33 -> wraps past 0 to 6 -> +$200 passStart, pays $6 rent to owner p2
    const s2 = makeState();
    addPlayer(s2, 'p1', { currentTile: 33, accountBalance: 1000 });
    addPlayer(s2, 'p2', { accountBalance: 1000 });
    s2.boardState.ownedProps[6] = { id: 'p2', color: 'lightblue', houses: 0, mortgaged: false };
    const r2 = applyCard(s2, 'p1', dnsCard, { disableRareTraits: true });
    expect(r2.delegatedTurn).toBe(true);
    expect(s2.players.p1.currentTile).toBe(6);
    expect(s2.turnInfo.pendingRentPayment?.amount).toBe(6);
    expect(payPendingRent(s2, 'p1')).toBe(true);
    expect(s2.players.p1.accountBalance).toBe(1194); // 1000 + 200 - 6
    expect(s2.players.p2.accountBalance).toBe(1006);
    expect(s2.boardState.currentPlayer.id).toBe('p2');
  });

  it('moveToTile 39 (Яндекс): no bonus from tile 38, pays rent to owner', () => {
    const yandexCard = chanceCards.find((c) => c.moveToTile === 39)!;
    const state = makeState();
    addPlayer(state, 'p1', { currentTile: 38, accountBalance: 1000 });
    addPlayer(state, 'p2', { accountBalance: 1000 });
    state.boardState.ownedProps[39] = { id: 'p2', color: 'blue', houses: 0, mortgaged: false }; // rent $50
    const res = applyCard(state, 'p1', yandexCard, { disableRareTraits: true });
    expect(res.delegatedTurn).toBe(true);
    expect(state.players.p1.currentTile).toBe(39);
    expect(state.turnInfo.pendingRentPayment?.amount).toBe(50);
    expect(payPendingRent(state, 'p1')).toBe(true);
    expect(state.players.p1.accountBalance).toBe(950);
    expect(state.players.p2.accountBalance).toBe(1050);
    expect(state.boardState.currentPlayer.id).toBe('p2');
  });

  it('moveToTile 20 (Отдых): sets pendingRestAction, no Start bonus, turn stays with player', () => {
    const restCard = chanceCards.find((c) => c.moveToTile === 20)!;
    const state = makeState();
    addPlayer(state, 'p1', { currentTile: 33, accountBalance: 1000 });
    addPlayer(state, 'p2', { accountBalance: 1000 });
    const res = applyCard(state, 'p1', restCard, { disableRareTraits: true });
    expect(res.delegatedTurn).toBe(true);
    expect(state.players.p1.currentTile).toBe(20);
    expect(state.players.p1.accountBalance).toBe(1000);
    expect(state.turnInfo.pendingRestAction).toBe(true);
    expect(state.boardState.currentPlayer.id).toBe('p1');
  });

  it('moveBy -3: moves backward without Start bonus and resolves landing tile', () => {
    const backCard = chanceCards.find((c) => c.moveBy === -3)!;
    const state = makeState();
    addPlayer(state, 'p1', { currentTile: 2, accountBalance: 1000 }); // 2 - 3 -> 39
    addPlayer(state, 'p2', { accountBalance: 1000 });
    const res = applyCard(state, 'p1', backCard, { disableRareTraits: true });
    expect(res.delegatedTurn).toBe(true);
    expect(state.players.p1.currentTile).toBe(39);
    expect(state.players.p1.accountBalance).toBe(1000);
    expect(state.turnInfo.canBuyProp).toBe(true);
  });

  it('penaltyToRestFund and repairPerHouse/repairPerHotel route to restFund or open DEBT_RESOLUTION', () => {
    const fineCard = chanceCards.find((c) => c.penaltyToRestFund === 150)!;
    const s1 = makeState();
    addPlayer(s1, 'p1', { accountBalance: 100 });
    addPlayer(s1, 'p2', { accountBalance: 1000 });
    const r1 = applyCard(s1, 'p1', fineCard);
    expect(r1.delegatedTurn).toBe(true);
    expect(s1.turnInfo.pendingDebtResolution?.creditorType).toBe('restFund');
    expect(s1.turnInfo.pendingDebtResolution?.amount).toBe(150);
    expect(s1.players.p1.accountBalance).toBe(100);

    const repairCard = chanceCards.find((c) => c.repairPerHouse === 25 && c.repairPerHotel === 75)!;
    const s2 = makeState();
    addPlayer(s2, 'p1', { accountBalance: 500 });
    addPlayer(s2, 'p2', { accountBalance: 1000 });
    s2.boardState.ownedProps[1] = { id: 'p1', color: 'brown', houses: 2, mortgaged: false }; // 2*25 = 50
    s2.boardState.ownedProps[3] = { id: 'p1', color: 'brown', houses: 5, mortgaged: false }; // HQ = 75
    applyCard(s2, 'p1', repairCard);
    expect(s2.players.p1.accountBalance).toBe(375);
    expect(s2.boardState.restFund).toBe(125);
  });
});
