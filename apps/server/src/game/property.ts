import {
  tileState,
  colorGroups,
  carTiles,
  gamedevTiles,
  calculateBookmakerBet,
  calculateUnmortgageCost,
  BLACK_FRIDAY_DISCOUNT,
  RARE_TRAIT_CHANCE_DEFAULT,
  roundMoney,
  type GameState,
  type Player,
  type Tile,
  type DiceValue,
} from '@monopoly/shared';
import { sendToLog } from './text';
import { nextTurn, checkBalance } from './turn';
import { createDebtResolution } from './debt';
import { rollDice } from './dice';

// Check if a tile type is purchasable
export const isPurchasableTile = (tile: Tile | undefined): boolean => {
  if (!tile || typeof tile.price !== 'number' || tile.price <= 0) return false;
  return ['normal', 'bookmaker', 'car', 'gamedev'].includes(tile.tileType);
};

export interface BuyPropertyResult {
  success: boolean;
  error?: string;
}

// Purchase an unowned property for `playerId`.
export const buyProperty = (
  state: GameState,
  playerId: string,
  tileID?: number,
): BuyPropertyResult => {
  const player = state.players[playerId];
  if (!player) return { success: false, error: 'Игрок не найден' };

  if (state.boardState.currentPlayer.id && state.boardState.currentPlayer.id !== playerId) {
    return { success: false, error: 'Сейчас не ваш ход' };
  }

  if (typeof tileID === 'number' && tileID !== player.currentTile) {
    return { success: false, error: 'Игрок может купить только клетку, на которой находится' };
  }

  const targetTileIndex = player.currentTile;
  const tile = tileState[targetTileIndex];
  if (!tile) return { success: false, error: 'Клетка не найдена' };

  if (!isPurchasableTile(tile)) {
    return { success: false, error: 'Данная клетка не продается' };
  }

  if (state.boardState.ownedProps[targetTileIndex]) {
    return { success: false, error: 'Компания уже принадлежит игроку' };
  }

  if (!state.turnInfo.canBuyProp) {
    return { success: false, error: 'Покупка недоступна в данный момент' };
  }

  const basePrice = tile.price ?? 0;
  const isBlackFriday = state.boardState.activeGlobalEvent?.type === 'black_friday';
  const price = isBlackFriday ? Math.floor(basePrice * (1 - BLACK_FRIDAY_DISCOUNT)) : basePrice;
  if (player.accountBalance < price) {
    sendToLog(state, `${player.name} не может позволить себе ${tile.streetName} за $${price}.`);
    return { success: false, error: 'Недостаточно средств' };
  }

  player.accountBalance = roundMoney(player.accountBalance - price);
  state.boardState.ownedProps[targetTileIndex] = {
    id: playerId,
    color: player.color,
    houses: 0,
    mortgaged: false,
  };
  state.turnInfo.canBuyProp = false;
  sendToLog(state, `${player.name} купил компанию ${tile.streetName} за $${price}.`);
  nextTurn(state);
  return { success: true };
};

// True when `ownerId` owns every tile in a colour group (a monopoly).
export const ownsFullGroup = (state: GameState, ownerId: string, color: string): boolean => {
  const group = colorGroups[color];
  if (!group || group.length === 0) return false;
  return group.every((tileIndex) => state.boardState.ownedProps[tileIndex]?.id === ownerId);
};

// Rent recipient resolver: returns the player if active and free, or null if jailed/missing.
// When owner is jailed, rent is diverted (pot accumulation to be connected in Stage 3).
export const getRentRecipient = (state: GameState, ownerId: string): Player | null => {
  const owner = state.players[ownerId];
  if (!owner || owner.isJail) return null;
  return owner;
};

// Rent owed for landing on an owned street: nothing if unowned, mortgaged, or visited by owner;
// the house-tier rent when built up, monopoly rent (or double base) for an unbuilt monopoly, else base.
export const streetRent = (state: GameState, tileIndex: number, payingPlayerId?: string): number => {
  const owned = state.boardState.ownedProps[tileIndex];
  const tile = tileState[tileIndex];
  if (!owned || owned.mortgaged) return 0;
  if ((owned.sealedRounds ?? 0) > 0) return 0;
  const ev = state.boardState.activeGlobalEvent;
  if (ev?.type === 'cyberattack' && (tile.color === 'blue' || tile.color === 'pink')) return 0;
  if (payingPlayerId && owned.id === payingPlayerId) return 0;
  const base = tile.rent ?? 0;
  let amount = base;
  if (owned.houses > 0 && tile.rentTiers) amount = tile.rentTiers[owned.houses - 1];
  else if (ownsFullGroup(state, owned.id, tile.color ?? '')) amount = tile.monopolyRent ?? (base * 2);
  if (ev?.type === 'consumer_boom' && (tile.color === 'yellow' || tile.color === 'green')) {
    amount = Math.floor(amount * 1.5);
  }
  return amount;
};

// Rent owed for landing on an automotive company: $25 for 1, $50 for 2, $100 for 3, $200 for 4.
// Count includes all cars owned by the owner (even mortgaged ones, as mortgage does not revoke ownership).
export const carRent = (state: GameState, tileIndex: number, payingPlayerId?: string): number => {
  const owned = state.boardState.ownedProps[tileIndex];
  const tile = tileState[tileIndex];
  if (!owned || owned.mortgaged) return 0;
  if ((owned.sealedRounds ?? 0) > 0) return 0;
  if (payingPlayerId && owned.id === payingPlayerId) return 0;

  // Count all cars of this owner across all car tiles (mortgaged cars count toward ownership).
  const carCount = carTiles.filter(
    (t) => state.boardState.ownedProps[t]?.id === owned.id,
  ).length;

  if (carCount === 0) return 0;
  const tiers = tile.carRentTiers ?? [25, 50, 100, 200];
  const index = Math.min(carCount, tiers.length) - 1;
  let amount = tiers[index] ?? 0;
  if (state.boardState.activeGlobalEvent?.type === 'logistics_crisis') {
    amount = Math.floor(amount * 0.5);
  }
  return amount;
};

// Rent owed for landing on a gamedev company: 10x dice sum for 1 company, 25x for 2.
// Uses actual dice roll sum; mortgaged companies count toward ownership tier.
export const gamedevRent = (
  state: GameState,
  tileIndex: number,
  diceResult: number,
  payingPlayerId?: string,
): number => {
  if (typeof diceResult !== 'number' || !Number.isFinite(diceResult) || diceResult <= 0) return 0;
  const owned = state.boardState.ownedProps[tileIndex];
  const tile = tileState[tileIndex];
  if (!owned || owned.mortgaged) return 0;
  if ((owned.sealedRounds ?? 0) > 0) return 0;
  if (payingPlayerId && owned.id === payingPlayerId) return 0;

  // Count all gamedev companies owned by this owner (mortgaged companies count toward ownership).
  const companyCount = gamedevTiles.filter(
    (t) => state.boardState.ownedProps[t]?.id === owned.id,
  ).length;

  if (companyCount === 0) return 0;
  const multipliers = tile.gamedevMultipliers ?? [10, 25];
  const multiplier = multipliers[Math.min(companyCount, multipliers.length) - 1] ?? 10;
  return multiplier * diceResult;
};

// Mandatory bet amount for a bookmaker calculated through central shared configuration:
// 0 houses without monopoly: $20
// 0 houses with monopoly: $40
// 1 house: $50
// 2 houses: $100
// 3 houses: $180
// 4 houses: $250
// 5 houses (headquarters): $400
export const getBookmakerBet = (state: GameState, tileIndex: number): number => {
  const tile = tileState[tileIndex];
  if (!tile || tile.tileType !== 'bookmaker') return 0;
  const owned = state.boardState.ownedProps[tileIndex];
  if (!owned) return 0;
  const hasMonopoly = ownsFullGroup(state, owned.id, tile.color ?? 'brown');
  return calculateBookmakerBet(hasMonopoly, owned.houses ?? 0);
};

export interface BookmakerBetResult {
  success: boolean;
  error?: string;
  diceSum?: number;
  dice?: DiceValue;
  won?: boolean;
  cancelled?: boolean;
  betAmount?: number;
  payout?: number;
}

interface BookmakerContext {
  player: Player;
  owner: Player;
  ownerId: string;
  tileIndex: number;
  betAmount: number;
}

const getBookmakerContext = (
  state: GameState,
  playerId: string,
): { error: string } | BookmakerContext => {
  if (!state.boardState.gameStarted || state.boardState.winner) {
    return { error: 'Игра не запущена' };
  }
  if (!state.turnInfo.pendingBookmakerBet) {
    return { error: 'Ставка не ожидается' };
  }
  if (state.boardState.currentPlayer.id !== playerId) {
    return { error: 'Сейчас не ваш ход' };
  }
  const player = state.players[playerId];
  if (!player) return { error: 'Игрок не найден' };

  const tileIndex = player.currentTile;
  const tile = tileState[tileIndex];
  const owned = state.boardState.ownedProps[tileIndex];
  if (!tile || tile.tileType !== 'bookmaker' || !owned || owned.id === playerId || owned.mortgaged) {
    return { error: 'Некорректная клетка букмекера' };
  }

  const owner = state.players[owned.id];
  if (!owner) {
    return { error: 'Владелец конторы не найден' };
  }

  const betAmount = getBookmakerBet(state, tileIndex);
  return { player, owner, ownerId: owned.id, tileIndex, betAmount };
};

// Common financial transfer for a lost bookmaker bet (both manual loss and timeout loss).
// Deducts the mandatory bet amount from the guest and transfers it directly to the owner.
// Owner receives the funds even if currently in jail (without diverting to restFund).
const applyBookmakerLossPayment = (
  player: Player,
  owner: Player,
  betAmount: number,
): void => {
  player.accountBalance = roundMoney(player.accountBalance - betAmount);
  owner.accountBalance = roundMoney(owner.accountBalance + betAmount);
};

// Resolve a visitor's mandatory bet at a bookmaker (predicting dice sum 2..12).
export const resolveBookmakerBet = (
  state: GameState,
  playerId: string,
  targetSum: number,
  mockDice?: DiceValue,
  options?: { rareTraitRoll?: number },
): BookmakerBetResult => {
  const ctx = getBookmakerContext(state, playerId);
  if ('error' in ctx) {
    return { success: false, error: ctx.error };
  }
  if (!Number.isInteger(targetSum) || targetSum < 2 || targetSum > 12) {
    return { success: false, error: 'Некорректная сумма ставки (допустимо 2-12)' };
  }

  // Single-roll guarantee: if a dice roll was already generated for this pending bet
  // (e.g., owner couldn't pay on the first attempt), reuse it and reject changing targetSum.
  const existingRoll = state.turnInfo.bookmakerDiceRoll;
  if (existingRoll) {
    if (
      state.turnInfo.bookmakerTargetSum !== undefined
      && state.turnInfo.bookmakerTargetSum !== targetSum
    ) {
      return { success: false, error: 'Бросок уже выполнен для другого прогноза' };
    }
  }

  const dice = existingRoll ?? mockDice ?? rollDice();
  if (!existingRoll) {
    state.turnInfo.bookmakerDiceRoll = dice;
    state.turnInfo.bookmakerTargetSum = targetSum;
  }
  const diceSum = dice.dice1 + dice.dice2;

  // Rare trait (5%): cancel bet completely — nobody pays anyone.
  // When mockDice is supplied without explicit rareTraitRoll, skip random roll so deterministic tests don't flake.
  const shouldRollRare = options?.rareTraitRoll !== undefined || !mockDice;
  if (!existingRoll && shouldRollRare) {
    const r = options?.rareTraitRoll ?? Math.random();
    if (r < RARE_TRAIT_CHANCE_DEFAULT) {
      state.boardState.diceValue = dice;
      sendToLog(state, `${ctx.player.name}: редкая особенность букмекеров — ставка полностью отменена!`);
      state.turnInfo.lastRareTraitNotification = {
        kind: 'bookmaker_cancel',
        title: 'Ставка отменена',
        description: 'Редкая особенность букмекеров – никто никому ничего не платит.',
        playerName: ctx.player.name,
        tileName: tileState[ctx.tileIndex]?.streetName,
      };
      state.turnInfo.pendingBookmakerBet = false;
      delete state.turnInfo.bookmakerDiceRoll;
      delete state.turnInfo.bookmakerTargetSum;
      checkBalance(state);
      nextTurn(state);
      return { success: true, won: false, cancelled: true, dice, diceSum, betAmount: ctx.betAmount, payout: 0 };
    }
  }
  const won = diceSum === targetSum;

  if (won) {
    const payout = ctx.betAmount * 2;
    if (ctx.owner.accountBalance < payout) {
      state.boardState.diceValue = dice;
      if (!state.turnInfo.pendingDebtResolution) {
        createDebtResolution(state, {
          debtorId: ctx.ownerId,
          creditorType: 'player',
          creditorId: playerId,
          amount: payout,
          reason: 'bookmaker_payout',
          tileIndex: ctx.tileIndex,
          resumeNextTurn: true,
        });
      }
      return {
        success: false,
        error: 'У владельца конторы недостаточно средств для выплаты выигрыша',
        won: true,
        dice,
        diceSum,
        betAmount: ctx.betAmount,
        payout,
      };
    }
    ctx.owner.accountBalance = roundMoney(ctx.owner.accountBalance - payout);
    ctx.player.accountBalance = roundMoney(ctx.player.accountBalance + payout);
    state.boardState.diceValue = dice;
    sendToLog(
      state,
      `${ctx.player.name} угадал сумму ${targetSum} (выпало ${dice.dice1}+${dice.dice2}=${diceSum})! Владелец ${ctx.owner.name} выплачивает $${payout}.`,
    );
  } else {
    if (ctx.player.accountBalance < ctx.betAmount) {
      state.boardState.diceValue = dice;
      if (!state.turnInfo.pendingDebtResolution) {
        createDebtResolution(state, {
          debtorId: playerId,
          creditorType: 'player',
          creditorId: ctx.ownerId,
          amount: ctx.betAmount,
          reason: 'bookmaker_bet',
          tileIndex: ctx.tileIndex,
          resumeNextTurn: true,
        });
      }
      return {
        success: false,
        error: 'У игрока недостаточно средств для оплаты обязательной ставки',
        won: false,
        dice,
        diceSum,
        betAmount: ctx.betAmount,
        payout: 0,
      };
    }
    applyBookmakerLossPayment(ctx.player, ctx.owner, ctx.betAmount);
    state.boardState.diceValue = dice;
    sendToLog(
      state,
      `${ctx.player.name} не угадал сумму ${targetSum} (выпало ${dice.dice1}+${dice.dice2}=${diceSum}). Ставка $${ctx.betAmount} выплачена владельцу ${ctx.owner.name}.`,
    );
  }

  state.turnInfo.pendingBookmakerBet = false;
  delete state.turnInfo.bookmakerDiceRoll;
  delete state.turnInfo.bookmakerTargetSum;
  checkBalance(state);
  nextTurn(state);
  return {
    success: true,
    won,
    dice,
    diceSum,
    betAmount: ctx.betAmount,
    payout: won ? ctx.betAmount * 2 : 0,
  };
};

// Resolve a visitor's mandatory bet forfeiture upon turn timeout.
// No dice are rolled, no random number/guess is made.
// Bet amount is deducted from the player and paid directly to the owner (even in jail).
export const resolveBookmakerTimeout = (
  state: GameState,
  playerId: string,
): BookmakerBetResult => {
  const ctx = getBookmakerContext(state, playerId);
  if ('error' in ctx) {
    return { success: false, error: ctx.error };
  }
  if (state.turnInfo.bookmakerDiceRoll) {
    return { success: false, error: 'Ставка уже разыграна и ожидает завершения расчёта' };
  }
  if (ctx.player.accountBalance < ctx.betAmount) {
    createDebtResolution(state, {
      debtorId: playerId,
      creditorType: 'player',
      creditorId: ctx.ownerId,
      amount: ctx.betAmount,
      reason: 'bookmaker_bet',
      tileIndex: ctx.tileIndex,
      resumeNextTurn: true,
    });
    return {
      success: false,
      error: 'У игрока недостаточно средств для оплаты обязательной ставки',
      won: false,
      betAmount: ctx.betAmount,
      payout: 0,
    };
  }

  applyBookmakerLossPayment(ctx.player, ctx.owner, ctx.betAmount);
  sendToLog(
    state,
    `Время на ход истекло. ${ctx.player.name} автоматически проигрывает ставку у букмекера. $${ctx.betAmount} перечислено владельцу ${ctx.owner.name}.`,
  );
  state.turnInfo.pendingBookmakerBet = false;
  checkBalance(state);
  nextTurn(state);
  return {
    success: true,
    won: false,
    betAmount: ctx.betAmount,
    payout: 0,
  };
};

// Build one house (or a headquarters at level 5) on a monopolised street, respecting the
// even-building rule and available funds.
export const buildHouse = (state: GameState, playerId: string, tileID: number): boolean => {
  if (!state.boardState.gameStarted || state.boardState.winner) return false;
  if (typeof tileID !== 'number' || !Number.isInteger(tileID) || tileID < 0 || tileID >= 40) return false;
  const owned = state.boardState.ownedProps[tileID];
  const tile = tileState[tileID];
  const player = state.players[playerId];
  if (!player || !owned || owned.id !== playerId) return false;
  if (owned.mortgaged) return false;
  if (!tile || !['normal', 'bookmaker'].includes(tile.tileType) || !tile.houseCost) return false;
  if (tile.tileType === 'normal' && !tile.rentTiers) return false;
  if (!ownsFullGroup(state, playerId, tile.color ?? '')) return false;
  if (owned.houses >= 5) return false;
  const group = colorGroups[tile.color ?? ''] ?? [];
  // Can't build while any tile in the group is mortgaged.
  if (group.some((t) => state.boardState.ownedProps[t]?.mortgaged)) return false;
  // Even building: only add to a tile currently at the group's minimum.
  const minHouses = Math.min(...group.map((t) => state.boardState.ownedProps[t]?.houses ?? 0));
  if (owned.houses !== minHouses) return false;
  if (player.accountBalance < tile.houseCost) {
    sendToLog(state, `${player.name} не может позволить себе постройку на ${tile.streetName}.`);
    return false;
  }
  player.accountBalance = roundMoney(player.accountBalance - tile.houseCost);
  owned.houses += 1;
  const label = owned.houses === 5 ? 'штаб-квартиру' : `${owned.houses}-й филиал`;
  sendToLog(state, `${player.name} построил ${label} на объекте ${tile.streetName} за $${tile.houseCost}.`);
  return true;
};

// Sell one house back to the bank for 100% of its build cost, keeping the group even.
// Selling headquarters drops level from 5 to 4 and refunds 100% of 1 branch cost.
export const sellHouse = (state: GameState, playerId: string, tileID: number): boolean => {
  if (!state.boardState.gameStarted || state.boardState.winner) return false;
  if (typeof tileID !== 'number' || !Number.isInteger(tileID) || tileID < 0 || tileID >= 40) return false;
  const owned = state.boardState.ownedProps[tileID];
  const tile = tileState[tileID];
  const player = state.players[playerId];
  if (!player || !owned || owned.id !== playerId) return false;
  if (!tile || !['normal', 'bookmaker'].includes(tile.tileType) || !tile.houseCost || owned.houses <= 0) return false;
  const group = colorGroups[tile.color ?? ''] ?? [];
  // Even selling: only remove from a tile currently at the group's maximum.
  const maxHouses = Math.max(...group.map((t) => state.boardState.ownedProps[t]?.houses ?? 0));
  if (owned.houses !== maxHouses) return false;
  owned.houses -= 1;
  const refund = tile.houseCost; // 100% refund as per rules
  player.accountBalance = roundMoney(player.accountBalance + refund);
  const label = owned.houses === 4 ? 'штаб-квартиру (возврат к 4 филиалам)' : 'филиал';
  sendToLog(state, `${player.name} продал ${label} на объекте ${tile.streetName} за $${refund}.`);
  return true;
};

// Mortgage a property for half its price (50%). Allowed only with no houses in the group.
// Works for all buyable property types (normal, bookmaker, car, gamedev).
export const mortgageProperty = (state: GameState, playerId: string, tileID: number): boolean => {
  if (!state.boardState.gameStarted || state.boardState.winner) return false;
  if (typeof tileID !== 'number' || !Number.isInteger(tileID) || tileID < 0 || tileID >= 40) return false;
  const owned = state.boardState.ownedProps[tileID];
  const tile = tileState[tileID];
  const player = state.players[playerId];
  if (!player || !owned || owned.id !== playerId) return false;
  if (!tile || !isPurchasableTile(tile)) return false;
  if (owned.mortgaged || owned.houses > 0) return false;
  const group = tile.color ? (colorGroups[tile.color] ?? []) : [];
  // Group cannot have any active buildings when mortgaging a property
  if (group.some((t) => (state.boardState.ownedProps[t]?.houses ?? 0) > 0)) return false;
  const value = tile.mortgage ?? Math.floor((tile.price ?? 0) / 2);
  if (value <= 0) return false;
  owned.mortgaged = true;
  player.accountBalance = roundMoney(player.accountBalance + value);
  sendToLog(state, `${player.name} заложил ${tile.streetName} за $${value}.`);
  return true;
};

// Lift a mortgage for 60% of the nominal purchase price (50% principal + 10% bank fee).
export const unmortgageProperty = (state: GameState, playerId: string, tileID: number): boolean => {
  if (!state.boardState.gameStarted || state.boardState.winner) return false;
  if (typeof tileID !== 'number' || !Number.isInteger(tileID) || tileID < 0 || tileID >= 40) return false;
  const owned = state.boardState.ownedProps[tileID];
  const tile = tileState[tileID];
  const player = state.players[playerId];
  if (!player || !owned || owned.id !== playerId) return false;
  if (!tile || !isPurchasableTile(tile)) return false;
  if (!owned.mortgaged) return false;
  const baseCost = calculateUnmortgageCost(tile.price ?? 0);
  const mortgageValue = tile.mortgage ?? Math.floor((tile.price ?? 0) / 2);
  const cost = state.boardState.activeGlobalEvent?.type === 'black_friday'
    ? Math.max(mortgageValue, Math.floor(baseCost * (1 - BLACK_FRIDAY_DISCOUNT)))
    : baseCost;
  if (player.accountBalance < cost) {
    sendToLog(state, `${player.name} не может позволить себе выкуп ${tile.streetName} за $${cost}.`);
    return false;
  }
  owned.mortgaged = false;
  player.accountBalance = roundMoney(player.accountBalance - cost);
  sendToLog(state, `${player.name} выкупил из залога ${tile.streetName} за $${cost}.`);
  return true;
};
