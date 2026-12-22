import tileState, { colorGroups } from './tileState';
import type { GameState, LoanTerm } from './types';

// ---- Unmortgage (60% of nominal price: 50% mortgage + 10% bank commission) ----
export const UNMORTGAGE_RATE = 0.6;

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
