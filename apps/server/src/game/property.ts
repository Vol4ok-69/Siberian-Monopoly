import {
  tileState,
  colorGroups,
  type GameState,
  type Player,
  type Tile,
} from '@monopoly/shared';
import { sendToLog } from './text';
import { nextTurn } from './turn';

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

  const price = tile.price ?? 0;
  if (player.accountBalance < price) {
    sendToLog(state, `${player.name} не может позволить себе ${tile.streetName} за $${price}.`);
    return { success: false, error: 'Недостаточно средств' };
  }

  player.accountBalance -= price;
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
  if (payingPlayerId && owned.id === payingPlayerId) return 0;
  const base = tile.rent ?? 0;
  if (owned.houses > 0 && tile.rentTiers) return tile.rentTiers[owned.houses - 1];
  if (ownsFullGroup(state, owned.id, tile.color ?? '')) return tile.monopolyRent ?? (base * 2);
  return base;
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
  if (!tile || tile.tileType !== 'normal' || !tile.houseCost || !tile.rentTiers) return false;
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
  player.accountBalance -= tile.houseCost;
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
  if (!tile || tile.tileType !== 'normal' || !tile.houseCost || owned.houses <= 0) return false;
  const group = colorGroups[tile.color ?? ''] ?? [];
  // Even selling: only remove from a tile currently at the group's maximum.
  const maxHouses = Math.max(...group.map((t) => state.boardState.ownedProps[t]?.houses ?? 0));
  if (owned.houses !== maxHouses) return false;
  owned.houses -= 1;
  const refund = tile.houseCost; // 100% refund as per rules
  player.accountBalance += refund;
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
  player.accountBalance += value;
  sendToLog(state, `${player.name} заложил ${tile.streetName} за $${value}.`);
  return true;
};

// Lift a mortgage for 55% of the nominal purchase price (50% principal + 10% bank fee).
export const unmortgageProperty = (state: GameState, playerId: string, tileID: number): boolean => {
  if (!state.boardState.gameStarted || state.boardState.winner) return false;
  if (typeof tileID !== 'number' || !Number.isInteger(tileID) || tileID < 0 || tileID >= 40) return false;
  const owned = state.boardState.ownedProps[tileID];
  const tile = tileState[tileID];
  const player = state.players[playerId];
  if (!player || !owned || owned.id !== playerId) return false;
  if (!tile || !isPurchasableTile(tile)) return false;
  if (!owned.mortgaged) return false;
  const cost = Math.ceil(((tile.price ?? 0) * 55) / 100);
  if (player.accountBalance < cost) {
    sendToLog(state, `${player.name} не может позволить себе выкуп ${tile.streetName} за $${cost}.`);
    return false;
  }
  owned.mortgaged = false;
  player.accountBalance -= cost;
  sendToLog(state, `${player.name} выкупил из залога ${tile.streetName} за $${cost}.`);
  return true;
};
