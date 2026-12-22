import {
  tileState,
  colorGroups,
  CYBERATTACK_TARGET_AMOUNT,
  GLOBAL_EVENT_INTERVAL_ROUNDS,
  roundMoney,
  type ActiveGlobalEvent,
  type GlobalEventNotification,
  type GlobalEventType,
  type GameState,
} from '@monopoly/shared';
import { sendToLog } from './text';
import { ownsFullGroup, streetRent } from './property';

export const ALL_GLOBAL_EVENTS: GlobalEventType[] = [
  'uav_attack',
  'arrest',
  'commodity_dividends',
  'tax_audit',
  'cyberattack',
  'logistics_crisis',
  'import_substitution',
  'capital_amnesty',
  'consumer_boom',
  'antimonopoly_law',
  'black_friday',
];

const getAllPurchasableTileIndices = (): number[] => {
  const out: number[] = [];
  for (let i = 0; i < tileState.length; i += 1) {
    if (typeof tileState[i]?.price === 'number' && (tileState[i].price ?? 0) > 0) {
      out.push(i);
    }
  }
  return out;
};

const pickRandom = <T>(arr: T[], count: number): T[] => {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, Math.min(count, copy.length));
};

export interface GlobalEventRng {
  pickTiles?: (all: number[], count: number) => number[];
  pickColor?: (colors: string[]) => string;
}

export const triggerGlobalEvent = (
  state: GameState,
  forcedType?: GlobalEventType,
  rng?: GlobalEventRng,
): GlobalEventNotification => {
  const type = forcedType ?? ALL_GLOBAL_EVENTS[Math.floor(Math.random() * ALL_GLOBAL_EVENTS.length)];
  const allBuyable = getAllPurchasableTileIndices();

  let title = '';
  let description = '';
  let remainingRounds = 0;
  let activeEvent: ActiveGlobalEvent | null = null;

  switch (type) {
    case 'uav_attack': {
      title = 'Атака БПЛА';
      const targets = (rng?.pickTiles ?? pickRandom)(allBuyable, 5);
      for (const idx of targets) {
        const owned = state.boardState.ownedProps[idx];
        const tile = tileState[idx];
        if (!owned || !tile) continue;
        if (owned.houses > 0) {
          owned.houses -= 1;
          sendToLog(state, `Атака БПЛА: на ${tile.streetName} снесён 1 уровень постройки (осталось ${owned.houses}).`);
        } else {
          const repair = Math.floor((tile.price ?? 0) * 0.25);
          const owner = state.players[owned.id];
          if (owner && repair > 0) {
            const paid = roundMoney(Math.min(owner.accountBalance, repair));
            owner.accountBalance = roundMoney(owner.accountBalance - paid);
            state.boardState.restFund = roundMoney(state.boardState.restFund + paid);
            sendToLog(state, `Атака БПЛА: ${owner.name} заплатил $${paid} за ремонт ${tile.streetName} в фонд «Отдых».`);
          }
        }
      }
      description = '5 случайных компаний поражены: -1 уровень постройки или ремонт 25% номинала в фонд «Отдых».';
      break;
    }

    case 'arrest': {
      title = 'Следственные действия / Арест';
      remainingRounds = 3;
      const targets = (rng?.pickTiles ?? pickRandom)(allBuyable, 5);
      for (const idx of targets) {
        const owned = state.boardState.ownedProps[idx];
        if (owned) {
          owned.sealedRounds = Math.max(owned.sealedRounds ?? 0, 3);
        }
      }
      description = '5 случайных компаний опечатаны на 3 полных раунда (аренда = 0).';
      break;
    }

    case 'commodity_dividends': {
      title = 'Сырьевые дивиденды';
      for (const player of Object.values(state.players)) {
        player.accountBalance = roundMoney(player.accountBalance + 250);
      }
      description = 'Каждый активный игрок получает по +$250 от государства.';
      break;
    }

    case 'tax_audit': {
      title = 'Налоговая проверка ФНС';
      for (const [ownerId, player] of Object.entries(state.players)) {
        let total = 0;
        for (const owned of Object.values(state.boardState.ownedProps)) {
          if (!owned || owned.id !== ownerId) continue;
          if (owned.houses === 5) total += 80;
          else if (owned.houses > 0) total += owned.houses * 30;
        }
        if (total > 0) {
          const paid = roundMoney(Math.min(player.accountBalance, total));
          player.accountBalance = roundMoney(player.accountBalance - paid);
          state.boardState.restFund = roundMoney(state.boardState.restFund + paid);
          sendToLog(state, `Налоговая проверка ФНС: ${player.name} перечислил $${paid} в фонд «Отдых».`);
        }
      }
      description = 'Списание в фонд «Отдых»: $30 за филиал и $80 за штаб-квартиру.';
      break;
    }

    case 'cyberattack': {
      title = 'Кибератака и сбой инфраструктуры';
      remainingRounds = 5;
      description = 'IT и Соцсети отключены на 5 раундов. Соберите $300 взносов для досрочного восстановления.';
      activeEvent = {
        type,
        title,
        description,
        remainingRounds,
        cyberattackCollected: 0,
        cyberattackTarget: CYBERATTACK_TARGET_AMOUNT,
      };
      break;
    }

    case 'logistics_crisis': {
      title = 'Кризис логистики и топлива';
      remainingRounds = 3;
      description = 'Аренда всех 4 автомобильных компаний снижена вдвое на 3 раунда.';
      activeEvent = { type, title, description, remainingRounds };
      break;
    }

    case 'import_substitution': {
      title = 'Госпрограмма импортозамещения';
      const validMonopolies: { color: string; ownerId: string; tiles: number[] }[] = [];
      for (const [color, tiles] of Object.entries(colorGroups)) {
        const firstOwner = state.boardState.ownedProps[tiles[0]]?.id;
        if (!firstOwner || !state.players[firstOwner]) continue;
        if (!ownsFullGroup(state, firstOwner, color)) continue;
        if (tiles.some((idx) => state.boardState.ownedProps[idx]?.mortgaged)) continue;
        validMonopolies.push({ color, ownerId: firstOwner, tiles });
      }
      if (validMonopolies.length === 0) {
        sendToLog(state, 'Госпрограмма импортозамещения: нет подходящих монополий без залога.');
      } else {
        const chosenColor = rng?.pickColor
          ? rng.pickColor(validMonopolies.map((m) => m.color))
          : validMonopolies[Math.floor(Math.random() * validMonopolies.length)].color;
        const target = validMonopolies.find((m) => m.color === chosenColor) ?? validMonopolies[0];
        const buildable = target.tiles.filter((idx) => (state.boardState.ownedProps[idx]?.houses ?? 0) < 5);
        if (buildable.length === 0) {
          const grant = target.tiles.length * 200;
          state.players[target.ownerId].accountBalance = roundMoney(
            state.players[target.ownerId].accountBalance + grant,
          );
          sendToLog(state, `Импортозамещение: все объекты монополии ${target.color} уже с ШК — грант +$${grant}.`);
        } else {
          // Even building: add +1 to the tiles at minimum house level up to 5.
          const minHouses = Math.min(...target.tiles.map((idx) => state.boardState.ownedProps[idx]?.houses ?? 0));
          for (const idx of buildable) {
            const owned = state.boardState.ownedProps[idx];
            if (owned && owned.houses === minHouses && owned.houses < 5) {
              owned.houses += 1;
            }
          }
          sendToLog(state, `Импортозамещение: бесплатные филиалы построены в монополии ${target.color}.`);
        }
      }
      description = 'Бесплатный +1 филиал в случайной монополии (или $200 за компанию, если все на уровне ШК).';
      break;
    }

    case 'capital_amnesty': {
      title = 'Амнистия капитала';
      for (const player of Object.values(state.players)) {
        if (player.isJail) {
          player.isJail = false;
          player.jailRounds = 0;
        }
      }
      state.boardState.restFund = roundMoney(state.boardState.restFund + 300);
      description = 'Все заключённые освобождены бесплатно, +$300 в фонд «Отдых».';
      break;
    }

    case 'consumer_boom': {
      title = 'Потребительский бум';
      remainingRounds = 3;
      description = 'Аренда в Ресторанах и Продуктах увеличена в 1.5 раза на 3 раунда.';
      activeEvent = { type, title, description, remainingRounds };
      break;
    }

    case 'antimonopoly_law': {
      title = 'Антимонопольный закон';
      const hqCounts: Record<string, number> = {};
      for (const [idxStr, owned] of Object.entries(state.boardState.ownedProps)) {
        if (!owned || owned.houses !== 5) continue;
        if (!state.players[owned.id]) continue;
        hqCounts[owned.id] = (hqCounts[owned.id] ?? 0) + 1;
        void idxStr;
      }
      const maxHq = Math.max(0, ...Object.values(hqCounts));
      if (maxHq > 0) {
        for (const [ownerId, count] of Object.entries(hqCounts)) {
          if (count !== maxHq) continue;
          const hqTile = Object.entries(state.boardState.ownedProps).find(
            ([, owned]) => owned?.id === ownerId && owned.houses === 5,
          );
          if (hqTile) {
            const idx = Number(hqTile[0]);
            const tile = tileState[idx];
            hqTile[1].houses = 4;
            const refund = tile?.houseCost ?? 0;
            state.players[ownerId].accountBalance = roundMoney(
              state.players[ownerId].accountBalance + refund,
            );
            sendToLog(state, `Антимонопольный закон: ${state.players[ownerId].name} продал 1 ШК на ${tile?.streetName ?? idx} за $${refund}.`);
          }
        }
      }
      description = 'Игроки с максимумом штаб-квартир принудительно продают 1 ШК банку по номиналу.';
      break;
    }

    case 'black_friday': {
      title = 'Чёрная пятница';
      remainingRounds = 1;
      description = 'Скидка 30% на покупку свободных компаний и снятие залога на 1 раунд.';
      activeEvent = { type, title, description, remainingRounds };
      break;
    }
  }

  state.boardState.activeGlobalEvent = activeEvent;
  sendToLog(state, `Глобальное событие: ${title} — ${description}`);
  return { type, title, description, remainingRounds };
};

export const contributeToCyberattack = (
  state: GameState,
  playerId: string,
  rawAmount: number,
): { success: boolean; error?: string; contributed?: number; restored?: boolean } => {
  const ev = state.boardState.activeGlobalEvent;
  if (!ev || ev.type !== 'cyberattack') {
    return { success: false, error: 'Кибератака не активна' };
  }
  const player = state.players[playerId];
  if (!player) return { success: false, error: 'Игрок не найден' };
  if (typeof rawAmount !== 'number' || !Number.isFinite(rawAmount) || rawAmount <= 0) {
    return { success: false, error: 'Некорректная сумма взноса' };
  }

  const target = ev.cyberattackTarget ?? CYBERATTACK_TARGET_AMOUNT;
  const collected = ev.cyberattackCollected ?? 0;
  const remaining = roundMoney(Math.max(0, target - collected));
  if (remaining <= 0) {
    return { success: false, error: 'Целевая сумма уже собрана' };
  }

  const effectiveAmount = roundMoney(Math.min(rawAmount, remaining));
  if (player.accountBalance < effectiveAmount) {
    return { success: false, error: `Недостаточно средств ($${effectiveAmount})` };
  }

  player.accountBalance = roundMoney(player.accountBalance - effectiveAmount);
  ev.cyberattackCollected = roundMoney(collected + effectiveAmount);
  sendToLog(state, `${player.name} внёс $${effectiveAmount} на восстановление после кибератаки (${ev.cyberattackCollected}/${target}).`);

  if (ev.cyberattackCollected >= target) {
    state.boardState.activeGlobalEvent = null;
    sendToLog(state, 'Кибератака отражена! IT и Соцсети восстановлены досрочно.');
    return { success: true, contributed: effectiveAmount, restored: true };
  }

  return { success: true, contributed: effectiveAmount, restored: false };
};

export const onRoundCompleted = (
  state: GameState,
): GlobalEventNotification | null => {
  // 1. Tick sealedRounds on properties
  for (const owned of Object.values(state.boardState.ownedProps)) {
    if (owned && typeof owned.sealedRounds === 'number' && owned.sealedRounds > 0) {
      owned.sealedRounds -= 1;
      if (owned.sealedRounds <= 0) delete owned.sealedRounds;
    }
  }

  // 2. Tick hr_offer effects on players
  for (const [playerId, player] of Object.entries(state.players)) {
    if (!player.temporaryEffects || player.temporaryEffects.length === 0) continue;
    const nextEffects = [];
    for (const eff of player.temporaryEffects) {
      if (eff.type === 'hr_offer') {
        const payer = state.players[eff.payerId];
        if (payer) {
          const baseRent = streetRent(state, eff.tileIndex);
          const payout = roundMoney(baseRent * 0.05);
          if (payout > 0 && payer.accountBalance >= payout) {
            payer.accountBalance = roundMoney(payer.accountBalance - payout);
            player.accountBalance = roundMoney(player.accountBalance + payout);
            sendToLog(state, `Оффер от эйчаров: ${payer.name} выплатил $${payout} игроку ${player.name}.`);
          }
        }
        const left = eff.remainingRounds - 1;
        if (left > 0) nextEffects.push({ ...eff, remainingRounds: left });
      } else {
        nextEffects.push(eff);
      }
    }
    player.temporaryEffects = nextEffects;
    void playerId;
  }

  // 3. Tick active global event
  const activeEv = state.boardState.activeGlobalEvent;
  if (activeEv) {
    activeEv.remainingRounds -= 1;
    if (activeEv.remainingRounds <= 0) {
      if (activeEv.type === 'cyberattack') {
        sendToLog(state, 'Кибератака завершилась по истечении 5 раундов. Частичные взносы сгорели.');
      } else {
        sendToLog(state, `Глобальное событие «${activeEv.title}» завершилось.`);
      }
      state.boardState.activeGlobalEvent = null;
    }
  }

  // 4. Trigger new global event every 10 rounds
  const round = state.boardState.roundCount ?? 0;
  if (round > 0 && round % GLOBAL_EVENT_INTERVAL_ROUNDS === 0) {
    return triggerGlobalEvent(state);
  }
  return null;
};
