import tileState, { colorGroups } from './tileState';
import type { GameState, LoanTerm } from './types';

// ---- Player Colors ----
export const PLAYER_COLORS = ['black', 'orange', 'red', 'blue', 'green', 'yellow'] as const;
export type PlayerColor = (typeof PLAYER_COLORS)[number];

// ---- Unmortgage (60% of nominal price: 50% mortgage + 10% bank commission) ----
export const calculateUnmortgageCost = (price: number): number =>
  Math.ceil((price * 60) / 100);

// ---- Luxury Tax (10% of total player assets, cell #37 / index 36) ----
export const calculateTotalAssets = (state: GameState, playerId: string): number => {
  const player = state.players[playerId];
  if (!player) return 0;

  let total = player.accountBalance;
  for (const [tileIdStr, owned] of Object.entries(state.boardState.ownedProps)) {
    if (!owned || owned.id !== playerId) continue;
    const tileIndex = Number(tileIdStr);
    const tile = tileState[tileIndex];
    if (!tile || typeof tile.price !== 'number') continue;

    if (owned.mortgaged) {
      total += Math.floor(tile.price / 2);
    } else {
      total += tile.price;
    }

    if (owned.houses > 0 && typeof tile.houseCost === 'number') {
      total += owned.houses * tile.houseCost;
    }
  }
  return total;
};

export const calculateLuxuryTax = (state: GameState, playerId: string): number =>
  Math.floor(Math.max(0, calculateTotalAssets(state, playerId)) / 10);

// ---- Rest Cell (index 20 / cell #21) ----
export const REST_TILE_INDEX = 20;
export const CASINO_STAKE = 100;
export const CASINO_PAYOUTS: Record<1 | 2 | 3, number> = {
  1: 600,
  2: 400,
  3: 200,
};
export const PORTAL_MIN_POOL = 3;
export const PORTAL_MAX_POOL = 10;
export const PORTAL_EXTRA_TILE_COST = 20;

export const calculatePortalCost = (poolSize: number): number =>
  Math.max(0, (poolSize - PORTAL_MIN_POOL) * PORTAL_EXTRA_TILE_COST);

export const calculateUrgentBuyoutPayout = (price: number, mortgaged: boolean): number => {
  if (mortgaged) {
    return Math.floor((calculateUnmortgageCost(price) * 150) / 100);
  }
  return Math.floor((price * 150) / 100);
};

// Returns all tile indices owned by `playerId` whose industry (color group) has zero buildings.
// Car and gamedev tiles cannot have buildings, so they are always eligible if owned.
export const getEligibleBuyoutTiles = (state: GameState, playerId: string): number[] => {
  const result: number[] = [];
  for (const [tileIdStr, owned] of Object.entries(state.boardState.ownedProps)) {
    if (!owned || owned.id !== playerId) continue;
    const tileIndex = Number(tileIdStr);
    const tile = tileState[tileIndex];
    if (!tile || typeof tile.price !== 'number') continue;
    if ((owned.sealedRounds ?? 0) > 0) continue;

    if (tile.tileType === 'car' || tile.tileType === 'gamedev') {
      result.push(tileIndex);
      continue;
    }

    const group = tile.color ? colorGroups[tile.color] : undefined;
    if (!group || group.length === 0) {
      if ((owned.houses ?? 0) === 0) result.push(tileIndex);
      continue;
    }

    const hasAnyHouseInGroup = group.some(
      (idx) => (state.boardState.ownedProps[idx]?.houses ?? 0) > 0,
    );
    if (!hasAnyHouseInGroup) {
      result.push(tileIndex);
    }
  }
  return result.sort((a, b) => a - b);
};

// ---- Banking Credit System ----
export const LOAN_MIN_AMOUNT = 100;
export const LOAN_MAX_AMOUNT = 1000;
export const LOAN_AMOUNT_STEP = 100;

export const LOAN_TERMS: Record<LoanTerm, number> = {
  5: 7,
  7: 10,
  10: 16,
  12: 23,
  15: 33,
};

export const roundMoney = (value: number): number =>
  Math.round((value + Number.EPSILON) * 100) / 100;

export interface LoanSchedule {
  principal: number;
  interestRate: number;
  totalRepayment: number;
  paymentPerTurn: number;
  lastPayment: number;
}

export const calculateLoanSchedule = (amount: number, term: LoanTerm): LoanSchedule => {
  const interestRate = LOAN_TERMS[term];
  const totalCents = Math.round(amount * (100 + interestRate));
  const perTurnCents = Math.floor(totalCents / term);
  const lastPaymentCents = totalCents - perTurnCents * (term - 1);

  return {
    principal: amount,
    interestRate,
    totalRepayment: totalCents / 100,
    paymentPerTurn: perTurnCents / 100,
    lastPayment: lastPaymentCents / 100,
  };
};

// ---- Trades, Debt Resolution & Jail Bail ----
export const MAX_TRADE_OFFERS_PER_TURN = 3;
export const MAX_DEBT_BUYOUT_OFFERS = 3;
export const COUNTER_OFFER_TIMEOUT_SECONDS = 30;
export const JAIL_TILE_INDEX = 10;
export const JAIL_BAIL_AMOUNT = 50;

// A property is tradable if owned by `ownerId` and neither it nor any property
// in its color industry group has any buildings (`houses > 0`).
// Mortgaged properties ARE allowed to be traded.
export const isPropertyTradable = (
  state: GameState,
  ownerId: string,
  tileIndex: number,
): boolean => {
  if (!Number.isInteger(tileIndex) || tileIndex < 0 || tileIndex >= 40) return false;
  const owned = state.boardState.ownedProps[tileIndex];
  const tile = tileState[tileIndex];
  if (!owned || owned.id !== ownerId || !tile || typeof tile.price !== 'number') return false;
  if ((owned.houses ?? 0) > 0) return false;
  if ((owned.sealedRounds ?? 0) > 0) return false;
  if (tile.tileType === 'car' || tile.tileType === 'gamedev') return true;
  const group = tile.color ? colorGroups[tile.color] : undefined;
  if (!group || group.length === 0) return true;
  return group.every((idx) => (state.boardState.ownedProps[idx]?.houses ?? 0) === 0);
};

// ---- Dynamic Acceleration / Deflation (Section 8.25) ----
export interface AccelerationTierConfig {
  tier: number;
  minMinutes: number;
  passStart: number;
  exactStart: number;
  rentTax: number;
}

export const ACCELERATION_TIERS: AccelerationTierConfig[] = [
  { tier: 0, minMinutes: 0, passStart: 200, exactStart: 400, rentTax: 0 },
  { tier: 1, minMinutes: 30, passStart: 200, exactStart: 200, rentTax: 0.15 },
  { tier: 2, minMinutes: 40, passStart: 150, exactStart: 150, rentTax: 0.30 },
  { tier: 3, minMinutes: 50, passStart: 75, exactStart: 75, rentTax: 0.50 },
  { tier: 4, minMinutes: 60, passStart: 50, exactStart: 50, rentTax: 0.75 },
  { tier: 5, minMinutes: 65, passStart: 0, exactStart: 0, rentTax: 0.85 },
  { tier: 6, minMinutes: 70, passStart: 0, exactStart: 0, rentTax: 0.90 },
  { tier: 7, minMinutes: 75, passStart: 0, exactStart: 0, rentTax: 0.925 },
  { tier: 8, minMinutes: 80, passStart: 0, exactStart: 0, rentTax: 0.95 },
];

export const getAccelerationTier = (elapsedMs: number): AccelerationTierConfig => {
  const minutes = Math.max(0, elapsedMs) / 60_000;
  let current = ACCELERATION_TIERS[0];
  for (const cfg of ACCELERATION_TIERS) {
    if (minutes >= cfg.minMinutes) {
      current = cfg;
    }
  }
  return current;
};

// ---- Rare Traits & Global Events ----
export const GLOBAL_EVENT_INTERVAL_ROUNDS = 10;
export const CYBERATTACK_TARGET_AMOUNT = 300;
export const BLACK_FRIDAY_DISCOUNT = 0.3;
export const RARE_TRAIT_CHANCE_DEFAULT = 0.05;
export const RARE_TRAIT_CHANCE_BREWERY = 0.15;
