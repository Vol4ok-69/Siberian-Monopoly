import {
  tileState,
  RARE_TRAIT_CHANCE_DEFAULT,
  RARE_TRAIT_CHANCE_BREWERY,
  roundMoney,
  type GameState,
} from '@monopoly/shared';
import { sendToLog } from './text';

export interface RareTraitRng {
  roll?: () => number;         // returns 0..1
  randomTile?: () => number;   // returns 0..39
  aurusSteps?: () => number;   // returns 5..10
}

export const isPropertySealed = (state: GameState, tileIndex: number): boolean =>
  (state.boardState.ownedProps[tileIndex]?.sealedRounds ?? 0) > 0;

export const isCyberattackedIndustry = (state: GameState, tileIndex: number): boolean => {
  const ev = state.boardState.activeGlobalEvent;
  if (!ev || ev.type !== 'cyberattack' || ev.remainingRounds <= 0) return false;
  const color = tileState[tileIndex]?.color;
  return color === 'blue' || color === 'pink';
};

export const addSkipTurnEffect = (
  state: GameState,
  playerId: string,
  remainingTurns: number,
  reason: string,
): void => {
  const player = state.players[playerId];
  if (!player) return;
  if (!player.temporaryEffects) player.temporaryEffects = [];
  player.temporaryEffects.push({ type: 'skip_turn', remainingTurns, reason });
};

export const addHrOfferEffect = (
  state: GameState,
  playerId: string,
  payerId: string,
  tileIndex: number,
  remainingRounds: number,
): void => {
  const player = state.players[playerId];
  if (!player) return;
  if (!player.temporaryEffects) player.temporaryEffects = [];
  player.temporaryEffects.push({ type: 'hr_offer', payerId, tileIndex, remainingRounds });
};

export const getRareTraitChance = (tileIndex: number): number => {
  const tile = tileState[tileIndex];
  if (!tile) return 0;
  // Lada (5) and Kamaz (15) have NO rare trait.
  if (tileIndex === 5 || tileIndex === 15) return 0;
  // Breweries (orange: 16, 18, 19) have 15% chance.
  if (tile.color === 'orange') return RARE_TRAIT_CHANCE_BREWERY;
  return RARE_TRAIT_CHANCE_DEFAULT;
};

export type RareTraitOutcome =
  | { triggered: false }
  | { triggered: true; kind: 'electronics_fine' }
  | { triggered: true; kind: 'social_shadow_ban' }
  | { triggered: true; kind: 'brewery_teleport'; targetTile: number }
  | { triggered: true; kind: 'marketplace_lost_parcel' }
  | { triggered: true; kind: 'restaurant_food_poisoning' }
  | { triggered: true; kind: 'grocery_expired' }
  | { triggered: true; kind: 'it_hr_offer' }
  | { triggered: true; kind: 'car_zhiguli_start' }
  | { triggered: true; kind: 'car_aurus_boost'; targetTile: number; steps: number }
  | { triggered: true; kind: 'gamedev_wipe' };

export const rollRareTraitForTile = (
  state: GameState,
  playerId: string,
  tileIndex: number,
  rng?: RareTraitRng,
): RareTraitOutcome => {
  const owned = state.boardState.ownedProps[tileIndex];
  const tile = tileState[tileIndex];
  if (!owned || !tile) return { triggered: false };
  // Rare traits trigger ONLY for guests on active, unmortgaged, unsealed, non-cyberattacked tiles
  // whose owner is not in jail.
  if (owned.id === playerId) return { triggered: false };
  if (state.players[owned.id]?.isJail) return { triggered: false };
  if (owned.mortgaged) return { triggered: false };
  if (isPropertySealed(state, tileIndex)) return { triggered: false };
  if (isCyberattackedIndustry(state, tileIndex)) return { triggered: false };

  const chance = getRareTraitChance(tileIndex);
  if (chance <= 0) return { triggered: false };

  const rollVal = rng?.roll ? rng.roll() : Math.random();
  if (rollVal >= chance) return { triggered: false };

  const player = state.players[playerId];
  const playerName = player?.name ?? playerId;

  // Cars: Zhiguli (25) -> Start (no bonus); Aurus (35) -> +5..10 steps
  if (tileIndex === 25) {
    sendToLog(state, `${playerName} словил редкую особенность «Жигули» — перемещение на «Старт» без выплаты!`);
    state.turnInfo.lastRareTraitNotification = {
      kind: 'car_zhiguli_start',
      title: 'На Старт на Жигулях',
      description: 'Перемещение на клетку «Старт» без выплаты бонуса.',
      playerName,
      tileName: tile.streetName,
    };
    return { triggered: true, kind: 'car_zhiguli_start' };
  }
  if (tileIndex === 35) {
    const steps = rng?.aurusSteps ? rng.aurusSteps() : (Math.floor(Math.random() * 6) + 5);
    const targetTile = (tileIndex + steps) % 40;
    sendToLog(state, `${playerName} поймал рывок на «Aurus» (+${steps} клеток)!`);
    state.turnInfo.lastRareTraitNotification = {
      kind: 'car_aurus_boost',
      title: 'Рывок на Aurus',
      description: `Ускорение вперёд на ${steps} клеток.`,
      playerName,
      tileName: tile.streetName,
    };
    return { triggered: true, kind: 'car_aurus_boost', targetTile, steps };
  }

  if (tile.tileType === 'gamedev') {
    sendToLog(state, `${playerName} поймал «Голова-Глаза» в ${tile.streetName} — изъятие наличных сверх $500 в Кубышку!`);
    state.turnInfo.lastRareTraitNotification = {
      kind: 'gamedev_wipe',
      title: 'Голова-Глаза',
      description: 'Изъятие наличных сверх $500 в Кубышку.',
      playerName,
      tileName: tile.streetName,
    };
    return { triggered: true, kind: 'gamedev_wipe' };
  }

  switch (tile.color) {
    case 'lightblue': // Электроника
      sendToLog(state, `${playerName} уронил витринный iPhone в ${tile.streetName}! Штраф $50 в Кубышку.`);
      state.turnInfo.lastRareTraitNotification = {
        kind: 'electronics_fine',
        title: 'Уронил витринный iPhone',
        description: 'Штраф $50 в Кубышку.',
        playerName,
        tileName: tile.streetName,
      };
      return { triggered: true, kind: 'electronics_fine' };
    case 'pink': // Соцсети
      sendToLog(state, `${playerName} получил «Теневой бан» в ${tile.streetName} — аренда не платится, пропуск следующего хода.`);
      state.turnInfo.lastRareTraitNotification = {
        kind: 'social_shadow_ban',
        title: 'Теневой бан',
        description: 'Аренда не платится, но следующий ход пропускается.',
        playerName,
        tileName: tile.streetName,
      };
      return { triggered: true, kind: 'social_shadow_ban' };
    case 'orange': { // Пивоварни (15%) — exclude current tile so teleport always moves elsewhere.
      let targetTile = rng?.randomTile ? rng.randomTile() : Math.floor(Math.random() * 40);
      if (targetTile === tileIndex) {
        targetTile = (tileIndex + 1) % 40;
      }
      sendToLog(state, `${playerName} поймал «Пьяный угар» в ${tile.streetName} — телепорт на клетку #${targetTile + 1}!`);
      state.turnInfo.lastRareTraitNotification = {
        kind: 'brewery_teleport',
        title: 'Пьяный угар',
        description: `Телепорт на клетку #${targetTile + 1}.`,
        playerName,
        tileName: tile.streetName,
      };
      return { triggered: true, kind: 'brewery_teleport', targetTile };
    }
    case 'red': // Маркетплейсы
      sendToLog(state, `${playerName}: «Потерянная посылка» в ${tile.streetName} — владелец выплачивает $100.`);
      state.turnInfo.lastRareTraitNotification = {
        kind: 'marketplace_lost_parcel',
        title: 'Потерянная посылка',
        description: 'Владелец выплачивает компенсацию $100.',
        playerName,
        tileName: tile.streetName,
      };
      return { triggered: true, kind: 'marketplace_lost_parcel' };
    case 'yellow': // Рестораны
      sendToLog(state, `${playerName}: «Пищевое отравление» в ${tile.streetName} — 50% аренды, тюрьма и пропуск хода.`);
      state.turnInfo.lastRareTraitNotification = {
        kind: 'restaurant_food_poisoning',
        title: 'Пищевое отравление',
        description: '50% аренды, отправка в тюрьму и пропуск хода.',
        playerName,
        tileName: tile.streetName,
      };
      return { triggered: true, kind: 'restaurant_food_poisoning' };
    case 'green': // Продукты
      sendToLog(state, `${playerName} обнаружил «Просрочку» в ${tile.streetName} — магазин опечатан на 1 раунд, аренда не взимается.`);
      state.turnInfo.lastRareTraitNotification = {
        kind: 'grocery_expired',
        title: 'Просрочка',
        description: 'Магазин опечатан на 1 раунд, аренда не взимается.',
        playerName,
        tileName: tile.streetName,
      };
      return { triggered: true, kind: 'grocery_expired' };
    case 'blue': // IT и разработка
      sendToLog(state, `${playerName} получил «Оффер от эйчаров» в ${tile.streetName} — 5% аренды от владельца на 3 раунда.`);
      state.turnInfo.lastRareTraitNotification = {
        kind: 'it_hr_offer',
        title: 'Оффер от эйчаров',
        description: '5% аренды от владельца на 3 раунда.',
        playerName,
        tileName: tile.streetName,
      };
      return { triggered: true, kind: 'it_hr_offer' };
    default:
      return { triggered: false };
  }
};

export const applyGamedevWipe = (state: GameState, playerId: string): number => {
  const player = state.players[playerId];
  if (!player || player.accountBalance <= 500) return 0;
  const excess = roundMoney(player.accountBalance - 500);
  player.accountBalance = 500;
  state.boardState.restFund = roundMoney(state.boardState.restFund + excess);
  return excess;
};
