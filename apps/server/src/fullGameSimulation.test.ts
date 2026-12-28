import {
  describe,
  it,
  expect,
  afterEach,
  vi,
} from 'vitest';
import { io as ioc, type Socket as ClientSocket } from 'socket.io-client';
import {
  tileState,
  colorGroups,
  BLACK_FRIDAY_DISCOUNT,
  CASINO_STAKE,
  JAIL_BAIL_AMOUNT,
  JAIL_TILE_INDEX,
  LOAN_AMOUNT_STEP,
  LOAN_MAX_AMOUNT,
  LOAN_MIN_AMOUNT,
  calculateUnmortgageCost,
  getEligibleBuyoutTiles,
  isPropertyTradable,
  type GameState,
  type Player,
  type RestActionPayload,
  type CreateTradeOfferPayload,
} from '@monopoly/shared';
import {
  rollDice,
  movePlayer,
  resolveTile,
  payPendingRent,
  handleJailRoll,
  buyProperty,
  ownsFullGroup,
  buildHouse,
  sellHouse,
  mortgageProperty,
  unmortgageProperty,
  resolveBookmakerBet,
  resolveRestAction,
  startAuction,
  placeAuctionBid,
  passAuctionBid,
  finalizeAuction,
  takeLoan,
  settleDebt,
  declareBankruptcy,
  createTradeOffer,
  acceptTradeOffer,
  declineTradeOffer,
  contributeToCyberattack,
  updateAccelerationTier,
  sendToLog,
  nextTurn,
} from './game';
import { createServer } from './createServer';
import { registerSocketHandlers } from './socket';
import { getRoom, deleteRoom } from './rooms';
import { clearAllGameTimers } from './socket/auction';

// ---------------------------------------------------------------------------
// 1. Deterministic PRNG (mulberry32)
// ---------------------------------------------------------------------------
function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// 2. Game State Invariant Checker
// ---------------------------------------------------------------------------
function assertInvariant(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(`Invariant failed: ${message}`);
  }
}

function assertGameInvariants(state: GameState, stepLabel: string): void {
  // 1. Numbers & balances
  assertInvariant(
    Number.isFinite(state.boardState.restFund) && state.boardState.restFund >= 0,
    `[${stepLabel}] restFund invalid: ${state.boardState.restFund}`,
  );

  const playerKeys = Object.keys(state.players);
  for (let i = 0; i < playerKeys.length; i += 1) {
    const id = playerKeys[i];
    const player = state.players[id];
    assertInvariant(
      Number.isFinite(player.accountBalance) && player.accountBalance >= 0,
      `[${stepLabel}] ${id}.accountBalance invalid: ${player.accountBalance}`,
    );
    assertInvariant(
      Number.isInteger(player.currentTile) && player.currentTile >= 0 && player.currentTile <= 39,
      `[${stepLabel}] ${id}.currentTile invalid: ${player.currentTile}`,
    );
    assertInvariant(
      Number.isInteger(player.jailRounds) && player.jailRounds >= 0,
      `[${stepLabel}] ${id}.jailRounds invalid: ${player.jailRounds}`,
    );
    assertInvariant(
      Number.isInteger(player.getOutOfJailCards) && player.getOutOfJailCards >= 0,
      `[${stepLabel}] ${id}.getOutOfJailCards invalid: ${player.getOutOfJailCards}`,
    );

    const loan = player.activeLoan;
    if (loan !== null) {
      assertInvariant(
        Number.isFinite(loan.remainingBalance) && loan.remainingBalance > 0
        && Number.isFinite(loan.remainingTurns) && loan.remainingTurns > 0
        && Number.isFinite(loan.paymentPerTurn) && loan.paymentPerTurn > 0,
        `[${stepLabel}] ${id}.activeLoan invalid: ${JSON.stringify(loan)}`,
      );
    }
  }

  // 2. Player roster consistency
  assertInvariant(
    state.boardState.players.length === playerKeys.length,
    `[${stepLabel}] boardState.players.length (${state.boardState.players.length}) !== Object.keys(players).length (${playerKeys.length})`,
  );
  for (let i = 0; i < state.boardState.players.length; i += 1) {
    const id = state.boardState.players[i];
    assertInvariant(state.players[id] !== undefined, `[${stepLabel}] boardState.players has missing ${id}`);
    assertInvariant(
      state.boardState.finishedPlayers[id] === undefined,
      `[${stepLabel}] living ${id} is also in finishedPlayers`,
    );
  }
  if (!state.boardState.winner && state.boardState.gameStarted) {
    assertInvariant(
      state.players[state.boardState.currentPlayer.id] !== undefined,
      `[${stepLabel}] currentPlayer.id (${state.boardState.currentPlayer.id}) not in players`,
    );
  }

  // 3. No ghost properties or market listings
  const ownedEntries = Object.entries(state.boardState.ownedProps);
  for (let i = 0; i < ownedEntries.length; i += 1) {
    const [tileStr, owned] = ownedEntries[i];
    assertInvariant(
      state.players[owned.id] !== undefined,
      `[${stepLabel}] ownedProps[${tileStr}].id (${owned.id}) not alive`,
    );
    assertInvariant(
      Number.isInteger(owned.houses) && owned.houses >= 0 && owned.houses <= 5,
      `[${stepLabel}] ownedProps[${tileStr}].houses invalid: ${owned.houses}`,
    );
  }
  const marketEntries = Object.entries(state.boardState.openMarket);
  for (let i = 0; i < marketEntries.length; i += 1) {
    const [tileStr, listing] = marketEntries[i];
    assertInvariant(
      state.players[listing.seller] !== undefined
      && state.boardState.ownedProps[Number(tileStr)]?.id === listing.seller
      && Number.isFinite(listing.price)
      && listing.price > 0,
      `[${stepLabel}] openMarket[${tileStr}] invalid: ${JSON.stringify(listing)}`,
    );
  }

  // 4. Active phases consistency
  const { auction } = state.boardState;
  if (auction !== null) {
    for (let i = 0; i < auction.active.length; i += 1) {
      assertInvariant(
        state.players[auction.active[i]] !== undefined,
        `[${stepLabel}] auction.active contains non-living ${auction.active[i]}`,
      );
    }
    if (auction.currentTurn !== null) {
      assertInvariant(
        auction.active.includes(auction.currentTurn),
        `[${stepLabel}] auction.currentTurn (${auction.currentTurn}) not in auction.active`,
      );
    }
    assertInvariant(
      Number.isFinite(auction.highestBid) && auction.highestBid >= 0,
      `[${stepLabel}] auction.highestBid invalid: ${auction.highestBid}`,
    );
  }

  const debt = state.turnInfo.pendingDebtResolution;
  if (debt) {
    assertInvariant(
      state.players[debt.debtorId] !== undefined && Number.isFinite(debt.amount) && debt.amount >= 0,
      `[${stepLabel}] pendingDebtResolution invalid: ${JSON.stringify(debt)}`,
    );
  }

  const rent = state.turnInfo.pendingRentPayment;
  if (rent) {
    assertInvariant(
      state.players[rent.payerId] !== undefined && Number.isFinite(rent.amount) && rent.amount > 0,
      `[${stepLabel}] pendingRentPayment invalid: ${JSON.stringify(rent)}`,
    );
  }

  const tradeEntries = Object.entries(state.activeTrades ?? {});
  for (let i = 0; i < tradeEntries.length; i += 1) {
    const [tradeId, trade] = tradeEntries[i];
    assertInvariant(
      state.players[trade.initiatorId] !== undefined
      && state.players[trade.targetId] !== undefined
      && state.players[trade.proposerId] !== undefined
      && state.players[trade.responderId] !== undefined,
      `[${stepLabel}] trade ${tradeId} references non-living player`,
    );
  }
}

// ---------------------------------------------------------------------------
// 3. Deterministic Bot Policy (shared by headless engine & Socket.IO e2e)
// ---------------------------------------------------------------------------
interface SimStats {
  steps: number;
  rounds: number;
  purchases: number;
  rentsPaid: number;
  auctionsStarted: number;
  auctionBids: number;
  loansTaken: number;
  mortgages: number;
  housesBuilt: number;
  housesSold: number;
  restActions: number;
  bookmakerBets: number;
  tradesOffered: number;
  bankruptcies: number;
  rolls: number;
  cyberContributions: number;
  jailExits: number;
}

const createEmptyStats = (): SimStats => ({
  steps: 0,
  rounds: 0,
  purchases: 0,
  rentsPaid: 0,
  auctionsStarted: 0,
  auctionBids: 0,
  loansTaken: 0,
  mortgages: 0,
  housesBuilt: 0,
  housesSold: 0,
  restActions: 0,
  bookmakerBets: 0,
  tradesOffered: 0,
  bankruptcies: 0,
  rolls: 0,
  cyberContributions: 0,
  jailExits: 0,
});

interface BotContext {
  step: number;
  prepActionsThisTurn: number;
  lastTurnKey: string;
  tradeAttempted: boolean;
  stats: SimStats;
}

type BotAction =
  | { kind: 'done' }
  | { kind: 'place_bid'; actorId: string }
  | { kind: 'pass_bid'; actorId: string }
  | { kind: 'pay_debt'; actorId: string }
  | { kind: 'sell_house'; actorId: string; tileId: number }
  | { kind: 'mortgage'; actorId: string; tileId: number }
  | { kind: 'take_loan'; actorId: string; amount: number; term: 5 }
  | { kind: 'declare_bankruptcy'; actorId: string }
  | { kind: 'bookmaker_bet'; actorId: string; targetSum: number }
  | { kind: 'rest_action'; actorId: string; payload: RestActionPayload }
  | { kind: 'pay_rent'; actorId: string }
  | { kind: 'buy_property'; actorId: string; tileId: number }
  | { kind: 'decline_property'; actorId: string; tileId: number }
  | { kind: 'trade_accept'; actorId: string; tradeId: string }
  | { kind: 'trade_decline'; actorId: string; tradeId: string }
  | { kind: 'cyberattack_contribute'; actorId: string; amount: number }
  | { kind: 'use_jail_card'; actorId: string }
  | { kind: 'pay_bail'; actorId: string }
  | { kind: 'unmortgage'; actorId: string; tileId: number }
  | { kind: 'build_house'; actorId: string; tileId: number }
  | { kind: 'trade_offer'; actorId: string; payload: CreateTradeOfferPayload }
  | { kind: 'roll_dice'; actorId: string };

const findSellableHouseTile = (state: GameState, playerId: string): number | null => {
  for (const [tileStr, owned] of Object.entries(state.boardState.ownedProps)) {
    if (owned.id !== playerId || owned.houses <= 0) continue;
    const tileId = Number(tileStr);
    const tile = tileState[tileId];
    if (!tile || !['normal', 'bookmaker'].includes(tile.tileType) || !tile.houseCost) continue;
    const group = colorGroups[tile.color ?? ''] ?? [];
    const maxHouses = Math.max(...group.map((t) => state.boardState.ownedProps[t]?.houses ?? 0));
    if (owned.houses === maxHouses) return tileId;
  }
  return null;
};

const findMortgageableTile = (state: GameState, playerId: string): number | null => {
  for (const [tileStr, owned] of Object.entries(state.boardState.ownedProps)) {
    if (owned.id !== playerId || owned.mortgaged || owned.houses > 0) continue;
    const tileId = Number(tileStr);
    const tile = tileState[tileId];
    if (!tile || typeof tile.price !== 'number') continue;
    const group = tile.color ? (colorGroups[tile.color] ?? []) : [];
    if (group.some((t) => (state.boardState.ownedProps[t]?.houses ?? 0) > 0)) continue;
    return tileId;
  }
  return null;
};

const findUnmortgageableTile = (state: GameState, playerId: string, balance: number): number | null => {
  const isBlackFriday = state.boardState.activeGlobalEvent?.type === 'black_friday';
  for (const [tileStr, owned] of Object.entries(state.boardState.ownedProps)) {
    if (owned.id !== playerId || !owned.mortgaged) continue;
    const tileId = Number(tileStr);
    const tile = tileState[tileId];
    if (!tile || typeof tile.price !== 'number') continue;
    const baseCost = calculateUnmortgageCost(tile.price);
    const cost = isBlackFriday ? Math.floor(baseCost * (1 - BLACK_FRIDAY_DISCOUNT)) : baseCost;
    if (balance >= cost + 350) return tileId;
  }
  return null;
};

const findBuildableHouseTile = (state: GameState, playerId: string, balance: number): number | null => {
  for (const [tileStr, owned] of Object.entries(state.boardState.ownedProps)) {
    if (owned.id !== playerId || owned.mortgaged || owned.houses >= 5) continue;
    const tileId = Number(tileStr);
    const tile = tileState[tileId];
    if (!tile || !['normal', 'bookmaker'].includes(tile.tileType) || !tile.houseCost || !tile.color) continue;
    if (tile.tileType === 'normal' && !tile.rentTiers) continue;
    if (!ownsFullGroup(state, playerId, tile.color)) continue;
    const group = colorGroups[tile.color] ?? [];
    if (group.some((t) => state.boardState.ownedProps[t]?.mortgaged)) continue;
    const minHouses = Math.min(...group.map((t) => state.boardState.ownedProps[t]?.houses ?? 0));
    if (owned.houses !== minHouses) continue;
    if (balance >= tile.houseCost + 150) return tileId;
  }
  return null;
};

const findSampleTrade = (
  state: GameState,
  initiatorId: string,
): CreateTradeOfferPayload | null => {
  const myTiles = Object.keys(state.boardState.ownedProps)
    .map(Number)
    .filter((idx) => isPropertyTradable(state, initiatorId, idx));
  if (myTiles.length === 0) return null;

  for (const otherId of state.boardState.players) {
    if (otherId === initiatorId) continue;
    const theirTiles = Object.keys(state.boardState.ownedProps)
      .map(Number)
      .filter((idx) => isPropertyTradable(state, otherId, idx));
    if (theirTiles.length === 0) continue;
    return {
      targetPlayerId: otherId,
      offeredMoney: 0,
      offeredPropertyIndices: [myTiles[0]],
      requestedMoney: 0,
      requestedPropertyIndices: [theirTiles[0]],
    };
  }
  return null;
};

const chooseBotAction = (state: GameState, ctx: BotContext): BotAction => {
  // 1. Winner
  if (state.boardState.winner) return { kind: 'done' };

  // Reset per-turn prep counter when turn owner or round changes.
  const turnKey = `${state.boardState.roundCount ?? 0}:${state.boardState.currentPlayer.id}:${state.boardState.currentPlayer.hasMoved ? 1 : 0}`;
  if (turnKey !== ctx.lastTurnKey) {
    ctx.lastTurnKey = turnKey;
    ctx.prepActionsThisTurn = 0;
  }

  // 2. Active auction
  const { auction } = state.boardState;
  if (auction && auction.currentTurn) {
    const actorId = auction.currentTurn;
    const player = state.players[actorId];
    const startingPrice = auction.startingPrice ?? Math.floor(auction.price * 0.8);
    const nextBid = auction.highestBidder === null ? startingPrice : auction.highestBid + 100;
    if (
      player
      && player.accountBalance >= nextBid
      && nextBid <= Math.floor(auction.price * 1.15)
      && player.accountBalance - nextBid >= 50
    ) {
      return { kind: 'place_bid', actorId };
    }
    return { kind: 'pass_bid', actorId };
  }

  // 3. Debt resolution
  const debt = state.turnInfo.pendingDebtResolution;
  if (debt) {
    const debtorId = debt.debtorId;
    const debtor = state.players[debtorId];
    if (!debtor) return { kind: 'declare_bankruptcy', actorId: debtorId };
    if (debtor.accountBalance >= debt.amount) {
      return { kind: 'pay_debt', actorId: debtorId };
    }
    const sellTile = findSellableHouseTile(state, debtorId);
    if (sellTile !== null) return { kind: 'sell_house', actorId: debtorId, tileId: sellTile };
    const mortTile = findMortgageableTile(state, debtorId);
    if (mortTile !== null) return { kind: 'mortgage', actorId: debtorId, tileId: mortTile };
    if (debtor.activeLoan === null) {
      const shortfall = debt.amount - debtor.accountBalance;
      const rawAmount = Math.ceil(shortfall / LOAN_AMOUNT_STEP) * LOAN_AMOUNT_STEP;
      const loanAmount = Math.max(LOAN_MIN_AMOUNT, Math.min(LOAN_MAX_AMOUNT, rawAmount));
      return { kind: 'take_loan', actorId: debtorId, amount: loanAmount, term: 5 };
    }
    return { kind: 'declare_bankruptcy', actorId: debtorId };
  }

  const currentId = state.boardState.currentPlayer.id;
  const currentPlayer = state.players[currentId];

  // 4. Mandatory bookmaker bet
  if (state.turnInfo.pendingBookmakerBet) {
    const picks = [6, 7, 8];
    const targetSum = picks[ctx.step % picks.length];
    return { kind: 'bookmaker_bet', actorId: currentId, targetSum };
  }

  // 5. Rest cell action
  if (state.turnInfo.pendingRestAction) {
    const pool = state.turnInfo.portalPool;
    if (Array.isArray(pool) && pool.length > 0) {
      return {
        kind: 'rest_action',
        actorId: currentId,
        payload: { action: 'portal_select', targetTileIndex: pool[0] },
      };
    }
    const eligibleBuyout = getEligibleBuyoutTiles(state, currentId);
    const mode = ((state.boardState.roundCount ?? 0) + ctx.step) % 4;
    if (mode === 0 && eligibleBuyout.length > 0 && currentPlayer.accountBalance < 250) {
      return {
        kind: 'rest_action',
        actorId: currentId,
        payload: { action: 'buyout', tileIndex: eligibleBuyout[0] },
      };
    }
    if (mode === 1 && currentPlayer.accountBalance >= CASINO_STAKE + 100) {
      return {
        kind: 'rest_action',
        actorId: currentId,
        payload: { action: 'casino', chosenNumbers: [1, 2] },
      };
    }
    if (mode === 2) {
      return {
        kind: 'rest_action',
        actorId: currentId,
        payload: { action: 'portal_generate', poolSize: 3 },
      };
    }
    return {
      kind: 'rest_action',
      actorId: currentId,
      payload: { action: 'kubyshka' },
    };
  }

  // 6. Manual rent payment
  if (state.turnInfo.pendingRentPayment) {
    return { kind: 'pay_rent', actorId: state.turnInfo.pendingRentPayment.payerId };
  }

  // 7. Buy unowned property
  if (state.turnInfo.canBuyProp) {
    const tile = tileState[currentPlayer.currentTile];
    const basePrice = tile?.price ?? 0;
    const isBlackFriday = state.boardState.activeGlobalEvent?.type === 'black_friday';
    const price = isBlackFriday ? Math.floor(basePrice * (1 - BLACK_FRIDAY_DISCOUNT)) : basePrice;
    if (currentPlayer.accountBalance >= price + 40) {
      return { kind: 'buy_property', actorId: currentId, tileId: currentPlayer.currentTile };
    }
    return { kind: 'decline_property', actorId: currentId, tileId: currentPlayer.currentTile };
  }

  // 8. Active trades
  const activeTrades = Object.values(state.activeTrades ?? {});
  if (activeTrades.length > 0) {
    const trade = activeTrades[0];
    if (trade.status === 'pending' && trade.offeredMoney === 0 && trade.requestedMoney === 0) {
      return { kind: 'trade_accept', actorId: trade.responderId, tradeId: trade.id };
    }
    return { kind: 'trade_decline', actorId: trade.responderId, tradeId: trade.id };
  }

  // 9. Normal turn (before roll)
  if (!state.boardState.currentPlayer.hasMoved && currentPlayer) {
    if (ctx.prepActionsThisTurn < 1) {
      // Cyberattack contribution
      if (
        state.boardState.activeGlobalEvent?.type === 'cyberattack'
        && currentPlayer.accountBalance >= 400
      ) {
        return { kind: 'cyberattack_contribute', actorId: currentId, amount: 50 };
      }

      if (currentPlayer.isJail) {
        if (currentPlayer.getOutOfJailCards > 0) {
          return { kind: 'use_jail_card', actorId: currentId };
        }
        if (currentPlayer.jailRounds === 0 && currentPlayer.accountBalance >= 300) {
          return { kind: 'pay_bail', actorId: currentId };
        }
      } else {
        const unmort = findUnmortgageableTile(state, currentId, currentPlayer.accountBalance);
        if (unmort !== null) return { kind: 'unmortgage', actorId: currentId, tileId: unmort };

        const build = findBuildableHouseTile(state, currentId, currentPlayer.accountBalance);
        if (build !== null) return { kind: 'build_house', actorId: currentId, tileId: build };

        if (!ctx.tradeAttempted && (state.boardState.roundCount ?? 0) >= 1) {
          const sampleTrade = findSampleTrade(state, currentId);
          if (sampleTrade) {
            return { kind: 'trade_offer', actorId: currentId, payload: sampleTrade };
          }
        }
      }
    }
    return { kind: 'roll_dice', actorId: currentId };
  }

  // Fallback: if hasMoved is true with no pending flags, roll/advance safeguard (should never hit in healthy engine).
  return { kind: 'roll_dice', actorId: currentId };
};

const snapshotState = (state: GameState): string => JSON.stringify({
  r: state.boardState.roundCount ?? 0,
  cp: state.boardState.currentPlayer,
  rf: state.boardState.restFund,
  at: state.boardState.accelerationTier ?? 0,
  ge: state.boardState.activeGlobalEvent?.type ?? null,
  gc: state.boardState.activeGlobalEvent?.cyberattackCollected ?? 0,
  p: Object.entries(state.players).map(([id, pl]) => [
    id,
    pl.accountBalance,
    pl.currentTile,
    pl.isJail,
    pl.jailRounds,
    pl.getOutOfJailCards,
    pl.activeLoan?.remainingBalance ?? 0,
  ]),
  fp: Object.keys(state.boardState.finishedPlayers),
  op: Object.entries(state.boardState.ownedProps).map(([k, v]) => [k, v.id, v.houses, v.mortgaged]),
  au: state.boardState.auction
    ? [state.boardState.auction.tileID, state.boardState.auction.currentTurn, state.boardState.auction.highestBid, state.boardState.auction.active.length]
    : null,
  ti: {
    cb: state.turnInfo.canBuyProp ?? false,
    bm: state.turnInfo.pendingBookmakerBet ?? false,
    rp: state.turnInfo.pendingRentPayment?.amount ?? 0,
    ra: state.turnInfo.pendingRestAction ?? false,
    pp: state.turnInfo.portalPool?.length ?? 0,
    dr: state.turnInfo.pendingDebtResolution?.amount ?? 0,
    lp: state.turnInfo.pendingLoanPayment ?? false,
  },
  tr: Object.keys(state.activeTrades ?? {}),
});

// ---------------------------------------------------------------------------
// Helpers for pure-engine state setup
// ---------------------------------------------------------------------------
const makeEngineGame = (names: string[], startTimeMs: number): GameState => {
  const colors = ['red', 'blue', 'green', 'yellow'];
  const players: Record<string, Player> = {};
  const order: string[] = [];
  names.forEach((name, idx) => {
    const id = `p${idx + 1}`;
    order.push(id);
    players[id] = {
      name,
      color: colors[idx % colors.length],
      accountBalance: 1500,
      currentTile: 0,
      isJail: false,
      jailRounds: 0,
      getOutOfJailCards: 0,
      activeLoan: null,
    };
  });
  return {
    boardState: {
      gameStarted: true,
      players: order,
      finishedPlayers: {},
      currentPlayer: { id: order[0], hasMoved: false },
      logs: [],
      diceValue: { dice1: 0, dice2: 0 },
      ownedProps: {},
      openMarket: {},
      winner: null,
      auction: null,
      restFund: 0,
      turnDuration: 0,
      gameStartTime: startTimeMs,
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
  };
};

const applyEngineAction = (state: GameState, action: BotAction, ctx: BotContext): void => {
  switch (action.kind) {
    case 'done':
      return;
    case 'place_bid': {
      const res = placeAuctionBid(state, action.actorId, 0);
      if (res.success) ctx.stats.auctionBids += 1;
      if (res.shouldEndAuction) finalizeAuction(state);
      return;
    }
    case 'pass_bid': {
      const res = passAuctionBid(state, action.actorId, 0);
      if (res.shouldEndAuction) finalizeAuction(state);
      return;
    }
    case 'pay_debt': {
      settleDebt(state, action.actorId);
      return;
    }
    case 'sell_house': {
      const ok = sellHouse(state, action.actorId, action.tileId);
      if (ok) {
        ctx.stats.housesSold += 1;
        if (state.turnInfo.pendingDebtResolution?.debtorId === action.actorId) {
          settleDebt(state, action.actorId, { silentOnInsufficient: true });
        }
      }
      return;
    }
    case 'mortgage': {
      const ok = mortgageProperty(state, action.actorId, action.tileId);
      if (ok) {
        ctx.stats.mortgages += 1;
        if (state.turnInfo.pendingDebtResolution?.debtorId === action.actorId) {
          settleDebt(state, action.actorId, { silentOnInsufficient: true });
        }
      }
      return;
    }
    case 'take_loan': {
      const res = takeLoan(state, action.actorId, action.amount, action.term);
      if (res.success) {
        ctx.stats.loansTaken += 1;
        if (state.turnInfo.pendingDebtResolution?.debtorId === action.actorId) {
          settleDebt(state, action.actorId, { silentOnInsufficient: true });
        }
      }
      return;
    }
    case 'declare_bankruptcy': {
      const res = declareBankruptcy(state, action.actorId);
      if (res.success) ctx.stats.bankruptcies += 1;
      return;
    }
    case 'bookmaker_bet': {
      const res = resolveBookmakerBet(state, action.actorId, action.targetSum);
      if (res.success || res.dice) ctx.stats.bookmakerBets += 1;
      return;
    }
    case 'rest_action': {
      const res = resolveRestAction(state, action.actorId, action.payload);
      if (res.success) ctx.stats.restActions += 1;
      return;
    }
    case 'pay_rent': {
      const ok = payPendingRent(state, action.actorId);
      if (ok) ctx.stats.rentsPaid += 1;
      return;
    }
    case 'buy_property': {
      const res = buyProperty(state, action.actorId);
      if (res.success) ctx.stats.purchases += 1;
      return;
    }
    case 'decline_property': {
      startAuction(state, action.tileId, action.actorId, 0);
      ctx.stats.auctionsStarted += 1;
      return;
    }
    case 'trade_accept': {
      acceptTradeOffer(state, action.actorId, action.tradeId);
      return;
    }
    case 'trade_decline': {
      declineTradeOffer(state, action.actorId, action.tradeId, false);
      return;
    }
    case 'cyberattack_contribute': {
      const res = contributeToCyberattack(state, action.actorId, action.amount);
      if (res.success) ctx.stats.cyberContributions += 1;
      ctx.prepActionsThisTurn += 1;
      return;
    }
    case 'use_jail_card': {
      const p = state.players[action.actorId];
      if (p && p.isJail && p.getOutOfJailCards > 0) {
        p.getOutOfJailCards -= 1;
        p.currentTile = JAIL_TILE_INDEX;
        p.isJail = false;
        p.jailRounds = 0;
        ctx.stats.jailExits += 1;
        sendToLog(state, `${p.name} использовал карту освобождения из тюрьмы.`);
      }
      ctx.prepActionsThisTurn += 1;
      return;
    }
    case 'pay_bail': {
      const p = state.players[action.actorId];
      if (p && p.isJail && p.accountBalance >= JAIL_BAIL_AMOUNT) {
        p.accountBalance -= JAIL_BAIL_AMOUNT;
        state.boardState.restFund += JAIL_BAIL_AMOUNT;
        p.currentTile = JAIL_TILE_INDEX;
        p.isJail = false;
        p.jailRounds = 0;
        ctx.stats.jailExits += 1;
        sendToLog(state, `${p.name} оплатил залог $${JAIL_BAIL_AMOUNT} в фонд «Отдых» и вышел из тюрьмы.`);
      }
      ctx.prepActionsThisTurn += 1;
      return;
    }
    case 'unmortgage': {
      unmortgageProperty(state, action.actorId, action.tileId);
      ctx.prepActionsThisTurn += 1;
      return;
    }
    case 'build_house': {
      const ok = buildHouse(state, action.actorId, action.tileId);
      if (ok) ctx.stats.housesBuilt += 1;
      ctx.prepActionsThisTurn += 1;
      return;
    }
    case 'trade_offer': {
      const res = createTradeOffer(state, action.actorId, action.payload);
      if (res.success) ctx.stats.tradesOffered += 1;
      ctx.tradeAttempted = true;
      ctx.prepActionsThisTurn += 1;
      return;
    }
    case 'roll_dice': {
      const p = state.players[action.actorId];
      if (!p) return;
      ctx.stats.rolls += 1;
      const dice = rollDice();
      const sum = dice.dice1 + dice.dice2;
      if (p.isJail) {
        handleJailRoll(state, action.actorId, dice);
        return;
      }
      const isDouble = dice.dice1 === dice.dice2;
      if (isDouble) {
        const count = (state.turnInfo.consecutiveDoubles ?? 0) + 1;
        if (count >= 3) {
          state.boardState.diceValue = dice;
          p.currentTile = JAIL_TILE_INDEX;
          p.isJail = true;
          p.jailRounds = 0;
          state.turnInfo.pendingDoubleRoll = false;
          delete state.turnInfo.consecutiveDoubles;
          nextTurn(state);
          return;
        }
        state.turnInfo.consecutiveDoubles = count;
        state.turnInfo.pendingDoubleRoll = true;
      } else {
        state.turnInfo.pendingDoubleRoll = false;
      }
      state.boardState.diceValue = dice;
      state.boardState.currentPlayer.hasMoved = true;
      movePlayer(state, action.actorId, sum);
      resolveTile(state, action.actorId, sum);
    }
  }
};

// ---------------------------------------------------------------------------
// Test suites
// ---------------------------------------------------------------------------
describe('Full Game Simulation (deterministic)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('Block A: completes 8 headless 4-player games with zero softlocks and valid invariants', () => {
    const seeds = [101, 202, 303, 404, 505, 606, 707, 808];
    const MAX_STEPS = 5000;
    const t0 = performance.now();

    const totals = createEmptyStats();
    let totalRounds = 0;
    let maxSteps = 0;
    let maxRounds = 0;

    for (const seed of seeds) {
      const rng = createSeededRandom(seed);
      vi.spyOn(Math, 'random').mockImplementation(rng);

      let simNowMs = 1_700_000_000_000;
      const state = makeEngineGame(['Alice', 'Bob', 'Carol', 'Dave'], simNowMs);
      const ctx: BotContext = {
        step: 0,
        prepActionsThisTurn: 0,
        lastTurnKey: '',
        tradeAttempted: false,
        stats: createEmptyStats(),
      };

      assertGameInvariants(state, `seed=${seed} init`);
      let prevSnap = snapshotState(state);
      let stuckCount = 0;
      let prevTurnOwner = state.boardState.currentPlayer.id;

      for (let step = 1; step <= MAX_STEPS; step += 1) {
        if (state.boardState.winner) break;
        ctx.step = step;

        const action = chooseBotAction(state, ctx);
        applyEngineAction(state, action, ctx);
        ctx.stats.steps = step;

        // Advance virtual clock on every turn change to drive acceleration/deflation honestly.
        if (state.boardState.currentPlayer.id !== prevTurnOwner) {
          prevTurnOwner = state.boardState.currentPlayer.id;
          simNowMs += 45_000;
          updateAccelerationTier(state, simNowMs);
        }

        assertGameInvariants(state, `seed=${seed} step=${step} action=${action.kind}`);

        const nextSnap = snapshotState(state);
        if (nextSnap === prevSnap) {
          stuckCount += 1;
          if (stuckCount >= 20) {
            throw new Error(
              `Softlock detected at seed=${seed} step=${step} action=${JSON.stringify(action)} `
              + `turnInfo=${JSON.stringify(state.turnInfo)} currentPlayer=${JSON.stringify(state.boardState.currentPlayer)} `
              + `auction=${JSON.stringify(state.boardState.auction)}`,
            );
          }
        } else {
          stuckCount = 0;
          prevSnap = nextSnap;
        }
      }

      expect(state.boardState.winner, `seed=${seed} should reach winner within ${MAX_STEPS} steps`).not.toBeNull();
      expect(Object.keys(state.players).length, `seed=${seed} 1 survivor`).toBe(1);
      expect(Object.keys(state.boardState.finishedPlayers).length, `seed=${seed} 3 bankrupt`).toBe(3);

      const rounds = state.boardState.roundCount ?? 0;
      ctx.stats.rounds = rounds;
      totalRounds += rounds;
      maxSteps = Math.max(maxSteps, ctx.stats.steps);
      maxRounds = Math.max(maxRounds, rounds);
      for (const k of Object.keys(totals) as (keyof SimStats)[]) {
        totals[k] += ctx.stats[k];
      }
    }

    const elapsedMs = Math.round(performance.now() - t0);
    const avgSteps = Math.round(totals.steps / seeds.length);
    const avgRounds = (totalRounds / seeds.length).toFixed(1);

    // Aggregate mechanic coverage checks
    expect(totals.purchases).toBeGreaterThan(0);
    expect(totals.rentsPaid).toBeGreaterThan(0);
    expect(totals.auctionsStarted).toBeGreaterThan(0);
    expect(totals.loansTaken + totals.mortgages).toBeGreaterThan(0);
    expect(totals.bankruptcies).toBe(seeds.length * 3);
    expect(totalRounds).toBeGreaterThan(0);

    console.log(
      `[Sim Block A] 8 games in ${elapsedMs}ms | steps avg=${avgSteps} max=${maxSteps} | rounds avg=${avgRounds} max=${maxRounds} | `
      + `purchases=${totals.purchases} rents=${totals.rentsPaid} auctions=${totals.auctionsStarted} (bids=${totals.auctionBids}) `
      + `loans=${totals.loansTaken} mortgages=${totals.mortgages} houses=${totals.housesBuilt}/${totals.housesSold} `
      + `rest=${totals.restActions} bookmaker=${totals.bookmakerBets} trades=${totals.tradesOffered} bankruptcies=${totals.bankruptcies}`,
    );
  });

  it('Block B: completes a full 3-player game over real Socket.IO with invariants on every update', async () => {
    const seed = 777;
    const rng = createSeededRandom(seed);
    vi.spyOn(Math, 'random').mockImplementation(rng);

    const { server, io } = createServer();
    registerSocketHandlers(io);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const roomId = 'SIMIO';

    const clients: ClientSocket[] = [
      ioc(`http://127.0.0.1:${port}`, { forceNew: true }),
      ioc(`http://127.0.0.1:${port}`, { forceNew: true }),
      ioc(`http://127.0.0.1:${port}`, { forceNew: true }),
    ];

    try {
      await Promise.all(clients.map((c) => new Promise<void>((res) => c.on('connect', res))));

      const clientById = new Map<string, ClientSocket>();
      clients.forEach((c) => {
        if (c.id) clientById.set(c.id, c);
      });

      let latestState: GameState | null = null;
      let updateCount = 0;
      const onUpdate = (s: GameState) => {
        latestState = s;
        updateCount += 1;
        assertGameInvariants(s, `io update=${updateCount}`);
      };
      clients[0].on('update', onUpdate);

      const waitNextUpdate = (prevCount: number, timeoutMs = 500): Promise<GameState> =>
        new Promise((resolve, reject) => {
          if (updateCount > prevCount && latestState) {
            resolve(latestState);
            return;
          }
          const timer = setTimeout(() => {
            clients[0].off('update', handler);
            reject(new Error(`Timed out waiting for socket update #${prevCount + 1}`));
          }, timeoutMs);
          const handler = (s: GameState) => {
            if (updateCount > prevCount) {
              clearTimeout(timer);
              clients[0].off('update', handler);
              resolve(s);
            }
          };
          clients[0].on('update', handler);
        });

      const names = ['Alice', 'Bob', 'Carol'];
      for (let i = 0; i < clients.length; i += 1) {
        const before = updateCount;
        clients[i].emit('new player', names[i], roomId);
        await waitNextUpdate(before);
      }

      const beforeStart = updateCount;
      clients[0].emit('start game', { turnDuration: 0 });
      let state = await waitNextUpdate(beforeStart);
      expect(state.boardState.gameStarted).toBe(true);

      const room = getRoom(roomId)!;
      const ctx: BotContext = {
        step: 0,
        prepActionsThisTurn: 0,
        lastTurnKey: '',
        tradeAttempted: false,
        stats: createEmptyStats(),
      };

      const t0 = performance.now();
      const MAX_IO_STEPS = 4000;
      let prevTurnOwner = state.boardState.currentPlayer.id;

      for (let step = 1; step <= MAX_IO_STEPS; step += 1) {
        if (state.boardState.winner) break;
        ctx.step = step;

        const action = chooseBotAction(state, ctx);
        if (action.kind === 'done') break;
        const actor = clientById.get(action.actorId);
        expect(actor, `step=${step} socket for actor ${action.actorId}`).toBeDefined();

        const before = updateCount;
        switch (action.kind) {
          case 'place_bid':
            actor!.emit('place bid');
            ctx.stats.auctionBids += 1;
            break;
          case 'pass_bid':
            actor!.emit('pass bid');
            break;
          case 'pay_debt':
            actor!.emit('pay debt');
            break;
          case 'sell_house':
            actor!.emit('sell house', action.tileId);
            ctx.stats.housesSold += 1;
            break;
          case 'mortgage':
            actor!.emit('mortgage property', action.tileId);
            ctx.stats.mortgages += 1;
            break;
          case 'take_loan':
            actor!.emit('take loan', { amount: action.amount, term: action.term });
            ctx.stats.loansTaken += 1;
            break;
          case 'declare_bankruptcy':
            actor!.emit('declare bankruptcy');
            ctx.stats.bankruptcies += 1;
            break;
          case 'bookmaker_bet':
            actor!.emit('bookmaker bet', { targetSum: action.targetSum });
            ctx.stats.bookmakerBets += 1;
            break;
          case 'rest_action':
            actor!.emit('rest action', action.payload);
            ctx.stats.restActions += 1;
            break;
          case 'pay_rent':
            actor!.emit('pay rent');
            ctx.stats.rentsPaid += 1;
            break;
          case 'buy_property':
            actor!.emit('buy property', true);
            ctx.stats.purchases += 1;
            break;
          case 'decline_property':
            actor!.emit('decline property');
            ctx.stats.auctionsStarted += 1;
            break;
          case 'trade_accept':
            actor!.emit('trade accept', action.tradeId);
            break;
          case 'trade_decline':
            actor!.emit('trade decline', action.tradeId);
            break;
          case 'cyberattack_contribute':
            actor!.emit('cyberattack contribute', { amount: action.amount });
            ctx.stats.cyberContributions += 1;
            ctx.prepActionsThisTurn += 1;
            break;
          case 'use_jail_card':
            actor!.emit('use jail card');
            ctx.stats.jailExits += 1;
            ctx.prepActionsThisTurn += 1;
            break;
          case 'pay_bail':
            actor!.emit('pay bail');
            ctx.stats.jailExits += 1;
            ctx.prepActionsThisTurn += 1;
            break;
          case 'unmortgage':
            actor!.emit('unmortgage property', action.tileId);
            ctx.prepActionsThisTurn += 1;
            break;
          case 'build_house':
            actor!.emit('build house', action.tileId);
            ctx.stats.housesBuilt += 1;
            ctx.prepActionsThisTurn += 1;
            break;
          case 'trade_offer':
            actor!.emit('trade offer', action.payload);
            ctx.stats.tradesOffered += 1;
            ctx.tradeAttempted = true;
            ctx.prepActionsThisTurn += 1;
            break;
          case 'roll_dice':
            actor!.emit('roll dice');
            ctx.stats.rolls += 1;
            break;
        }

        state = await waitNextUpdate(before);
        ctx.stats.steps = step;

        if (state.boardState.currentPlayer.id !== prevTurnOwner) {
          prevTurnOwner = state.boardState.currentPlayer.id;
          if (typeof room.state.boardState.gameStartTime === 'number') {
            room.state.boardState.gameStartTime -= 60_000;
            updateAccelerationTier(room.state, Date.now());
          }
        }
      }

      const elapsedMs = Math.round(performance.now() - t0);
      expect(state.boardState.winner, `Socket.IO game should reach winner`).not.toBeNull();
      expect(Object.keys(state.players).length).toBe(1);
      expect(Object.keys(state.boardState.finishedPlayers).length).toBe(2);

      console.log(
        `[Sim Block B] Socket.IO game in ${elapsedMs}ms | steps=${ctx.stats.steps} rounds=${state.boardState.roundCount ?? 0} | `
        + `purchases=${ctx.stats.purchases} rents=${ctx.stats.rentsPaid} auctions=${ctx.stats.auctionsStarted} `
        + `loans=${ctx.stats.loansTaken} mortgages=${ctx.stats.mortgages} bankruptcies=${ctx.stats.bankruptcies}`,
      );
    } finally {
      clients.forEach((c) => c.close());
      const activeRoom = getRoom(roomId);
      if (activeRoom) clearAllGameTimers(activeRoom);
      deleteRoom(roomId);
      void io.close();
      server.close();
    }
  }, 15_000);
});
