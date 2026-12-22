import {
  tileState,
  chestCards,
  chanceCards,
  calculateLuxuryTax,
  JAIL_BAIL_AMOUNT,
  roundMoney,
  type GameCard,
  type GameState,
  type DiceValue,
} from '@monopoly/shared';
import { sendToLog } from './text';
import { nextTurn } from './turn';
import { createDebtResolution } from './debt';
import { applyStartBonus } from './acceleration';
import {
  addSkipTurnEffect,
  addHrOfferEffect,
  applyGamedevWipe,
  rollRareTraitForTile,
  type RareTraitRng,
} from './rareTraits';
import {
  streetRent,
  getRentRecipient,
  carRent,
  gamedevRent,
  getBookmakerBet,
} from './property';

const railRoadTiles = [5, 15, 25, 35];

// Decide what happens when a player lands on a property tile: offer to buy an
// unowned tile, run `payRent` on someone else's tile, or just pass the turn on
// when the player already owns it.
export const checkOwned = (
  state: GameState,
  playerId: string,
  currentTile: number,
  payRent: () => boolean | void,
): void => {
  if (!Object.prototype.hasOwnProperty.call(state.boardState.ownedProps, currentTile)) {
    state.turnInfo.canBuyProp = true;
  } else if (state.boardState.ownedProps[currentTile].id !== playerId) {
    const delegated = payRent();
    if (!delegated && !state.turnInfo.pendingBookmakerBet && !state.turnInfo.pendingDebtResolution) {
      nextTurn(state);
    }
  } else {
    const tile = tileState[currentTile];
    const player = state.players[playerId];
    if (tile && player) {
      sendToLog(state, `${player.name} landed on their own property ${tile.streetName}.`);
    }
    nextTurn(state);
  }
};

export interface ResolveTileOptions {
  rareTraitRng?: RareTraitRng;
  fromRareTrait?: boolean;
  disableRareTraits?: boolean;
  fromChanceCard?: boolean;
}

// Apply the effects of a drawn Chance / Community Chest card to a player, then
// log the card's message. Returns `{ delegatedTurn: true }` when turn progression
// is already handled by `resolveTile` or `pendingDebtResolution`.
export const applyCard = (
  state: GameState,
  playerId: string,
  card: GameCard,
  options?: ResolveTileOptions,
): { delegatedTurn: boolean } => {
  const player = state.players[playerId];
  if (!player) return { delegatedTurn: false };

  sendToLog(state, `${player.name}: ${card.message}`);

  if (card.reward) player.accountBalance = roundMoney(player.accountBalance + card.reward);
  if (card.penalty) player.accountBalance = roundMoney(player.accountBalance - card.penalty);

  if (typeof card.penaltyToRestFund === 'number' && card.penaltyToRestFund > 0) {
    const fine = roundMoney(card.penaltyToRestFund);
    if (player.accountBalance >= fine) {
      player.accountBalance = roundMoney(player.accountBalance - fine);
      state.boardState.restFund = roundMoney(state.boardState.restFund + fine);
    } else {
      createDebtResolution(state, {
        debtorId: playerId,
        creditorType: 'restFund',
        amount: fine,
        reason: 'tax',
        tileIndex: player.currentTile,
        resumeNextTurn: true,
      });
      return { delegatedTurn: true };
    }
  }

  if (typeof card.repairPerHouse === 'number' || typeof card.repairPerHotel === 'number') {
    const perHouse = card.repairPerHouse ?? 0;
    const perHotel = card.repairPerHotel ?? 0;
    let total = 0;
    for (const owned of Object.values(state.boardState.ownedProps)) {
      if (!owned || owned.id !== playerId) continue;
      if (owned.houses === 5) total += perHotel;
      else if (owned.houses > 0) total += owned.houses * perHouse;
    }
    if (total > 0) {
      const repair = roundMoney(total);
      if (player.accountBalance >= repair) {
        player.accountBalance = roundMoney(player.accountBalance - repair);
        state.boardState.restFund = roundMoney(state.boardState.restFund + repair);
        sendToLog(state, `${player.name} оплатил капремонт $${repair} в фонд «Отдых».`);
      } else {
        createDebtResolution(state, {
          debtorId: playerId,
          creditorType: 'restFund',
          amount: repair,
          reason: 'tax',
          tileIndex: player.currentTile,
          resumeNextTurn: true,
        });
        return { delegatedTurn: true };
      }
    }
  }

  if (typeof card.collectFromEachPlayer === 'number') {
    const amount = roundMoney(card.collectFromEachPlayer);
    let firstDebtorId: string | null = null;
    Object.keys(state.players).forEach((otherId) => {
      if (otherId === playerId) return;
      const other = state.players[otherId];
      if (!other) return;
      if (other.accountBalance >= amount) {
        other.accountBalance = roundMoney(other.accountBalance - amount);
        player.accountBalance = roundMoney(player.accountBalance + amount);
      } else if (!firstDebtorId && !state.turnInfo.pendingDebtResolution) {
        firstDebtorId = otherId;
      }
    });
    if (firstDebtorId) {
      createDebtResolution(state, {
        debtorId: firstDebtorId,
        creditorType: 'player',
        creditorId: playerId,
        amount,
        reason: 'rent',
        tileIndex: player.currentTile,
        resumeNextTurn: true,
      });
      return { delegatedTurn: true };
    }
  }

  if (typeof card.payEachPlayer === 'number') {
    const amount = roundMoney(card.payEachPlayer);
    const otherIds = Object.keys(state.players).filter((id) => id !== playerId);
    const totalDue = roundMoney(amount * otherIds.length);
    if (totalDue > 0) {
      if (player.accountBalance >= totalDue) {
        otherIds.forEach((otherId) => {
          state.players[otherId].accountBalance = roundMoney(state.players[otherId].accountBalance + amount);
          player.accountBalance = roundMoney(player.accountBalance - amount);
        });
      } else {
        createDebtResolution(state, {
          debtorId: playerId,
          creditorType: 'bank',
          amount: totalDue,
          reason: 'tax',
          tileIndex: player.currentTile,
          resumeNextTurn: true,
        });
        return { delegatedTurn: true };
      }
    }
  }

  if (card.getOutOfJailFree) {
    player.getOutOfJailCards += 1;
  }

  const fromTile = player.currentTile;
  let moved = false;

  if (card.goToJail) {
    player.currentTile = 10;
    player.isJail = true;
    player.jailRounds = 0;
  } else if (typeof card.moveToTile === 'number') {
    if (card.passStartIfWrapped && (card.moveToTile === 0 || card.moveToTile < fromTile)) {
      const bonus = applyStartBonus(state, playerId, false);
      if (bonus > 0) {
        sendToLog(state, `${player.name} прошёл через «Старт» и получил $${bonus}.`);
      }
    }
    player.currentTile = card.moveToTile;
    moved = true;
  } else if (typeof card.moveBy === 'number') {
    if (card.passStartIfWrapped && card.moveBy > 0 && fromTile + card.moveBy >= 40) {
      const bonus = applyStartBonus(state, playerId, false);
      if (bonus > 0) {
        sendToLog(state, `${player.name} прошёл через «Старт» и получил $${bonus}.`);
      }
    }
    player.currentTile = ((fromTile + card.moveBy) % 40 + 40) % 40;
    moved = true;
  }

  if (moved && card.resolveLandingTile && !state.turnInfo.pendingDebtResolution) {
    const currentDiceSum = (state.boardState.diceValue.dice1 ?? 0) + (state.boardState.diceValue.dice2 ?? 0);
    resolveTile(state, playerId, currentDiceSum, { ...options, fromChanceCard: true });
    return { delegatedTurn: true };
  }

  return { delegatedTurn: Boolean(state.turnInfo.pendingDebtResolution) };
};

// Resolve whatever tile a player has just landed on: pay rent, draw a card, go to
// jail, pay tax, or offer to buy an unowned property. Advances the turn itself for
// every outcome except an unowned buyable tile (which waits for buy / end turn).

const applyRentWithTax = (
  state: GameState,
  playerId: string,
  ownerId: string,
  rentDue: number,
  tileName: string,
  currentTile: number,
): boolean => {
  const player = state.players[playerId];
  const owner = state.players[ownerId];
  const recipient = getRentRecipient(state, ownerId);
  if (player.accountBalance < rentDue) {
    createDebtResolution(state, {
      debtorId: playerId,
      creditorType: recipient ? 'player' : (owner && owner.isJail ? 'restFund' : 'bank'),
      creditorId: recipient ? ownerId : undefined,
      amount: rentDue,
      reason: 'rent',
      tileIndex: currentTile,
      resumeNextTurn: true,
    });
    return false;
  }
  player.accountBalance = roundMoney(player.accountBalance - rentDue);
  if (recipient) {
    const taxRate = state.boardState.currentRentTax ?? 0;
    const netPayout = taxRate > 0 ? roundMoney(rentDue * (1 - taxRate)) : rentDue;
    recipient.accountBalance = roundMoney(recipient.accountBalance + netPayout);
    if (taxRate > 0) {
      const burned = roundMoney(rentDue - netPayout);
      sendToLog(state, `${player.name} paid rent $${rentDue} to ${recipient.name} for ${tileName} (received $${netPayout}, deflation tax $${burned} burned).`);
    } else {
      sendToLog(state, `${player.name} have paid rent $${rentDue} to ${recipient.name} for ${tileName}.`);
    }
  } else if (owner && owner.isJail) {
    state.boardState.restFund = roundMoney(state.boardState.restFund + rentDue);
    sendToLog(state, `${player.name} paid rent $${rentDue}, but ${owner.name} is in jail (rent transferred to Rest fund).`);
  } else {
    sendToLog(state, `${player.name} paid rent $${rentDue}.`);
  }
  return true;
};

export const resolveTile = (
  state: GameState,
  playerId: string,
  diceResult: number,
  options?: ResolveTileOptions,
): void => {
  const player = state.players[playerId];
  if (!player) return;
  const { currentTile } = player;
  const playerName = player.name;
  const tile = tileState[currentTile];
  const rent = tile.rent ?? 0;

  switch (tile.tileType) {
    case 'normal':
      checkOwned(state, playerId, currentTile, () => {
        const owned = state.boardState.ownedProps[currentTile];
        const currentTileOwner = owned.id;
        if (owned.mortgaged) {
          sendToLog(state, `${playerName} landed on ${tile.streetName} (mortgaged) — no rent due.`);
          return;
        }
        const rentDue = streetRent(state, currentTile, playerId);
        const trait = (!options?.disableRareTraits && !options?.fromRareTrait)
          ? rollRareTraitForTile(state, playerId, currentTile, options?.rareTraitRng)
          : { triggered: false as const };

        if (trait.triggered) {
          if (trait.kind === 'social_shadow_ban') {
            addSkipTurnEffect(state, playerId, 1, 'Теневой бан');
            return;
          }
          if (trait.kind === 'grocery_expired') {
            owned.sealedRounds = Math.max(owned.sealedRounds ?? 0, 1);
            return;
          }
          if (trait.kind === 'brewery_teleport') {
            player.currentTile = trait.targetTile;
            resolveTile(state, playerId, diceResult, { ...options, fromRareTrait: true });
            return true;
          }
          if (trait.kind === 'restaurant_food_poisoning') {
            const halfRent = roundMoney(rentDue * 0.5);
            if (halfRent > 0) applyRentWithTax(state, playerId, currentTileOwner, halfRent, tile.streetName, currentTile);
            player.isJail = true;
            player.jailRounds = 0;
            player.currentTile = 10;
            addSkipTurnEffect(state, playerId, 1, 'Пищевое отравление');
            return;
          }
          if (trait.kind === 'it_hr_offer') {
            addHrOfferEffect(state, playerId, currentTileOwner, currentTile, 3);
          }
          if (trait.kind === 'marketplace_lost_parcel') {
            const ownerObj = state.players[currentTileOwner];
            if (ownerObj) {
              if (ownerObj.accountBalance >= 100) {
                ownerObj.accountBalance = roundMoney(ownerObj.accountBalance - 100);
                player.accountBalance = roundMoney(player.accountBalance + 100);
              } else {
                createDebtResolution(state, {
                  debtorId: currentTileOwner,
                  creditorType: 'player',
                  creditorId: playerId,
                  amount: 100,
                  reason: 'rent',
                  tileIndex: currentTile,
                  resumeNextTurn: true,
                });
                return;
              }
            }
          }
        }

        if (rentDue > 0) {
          applyRentWithTax(state, playerId, currentTileOwner, rentDue, tile.streetName, currentTile);
        } else {
          sendToLog(state, `${playerName} landed on ${tile.streetName} — no rent due.`);
        }

        if (trait.triggered && trait.kind === 'electronics_fine' && !state.turnInfo.pendingDebtResolution) {
          if (player.accountBalance >= 50) {
            player.accountBalance = roundMoney(player.accountBalance - 50);
            state.boardState.restFund = roundMoney(state.boardState.restFund + 50);
          } else {
            createDebtResolution(state, {
              debtorId: playerId,
              creditorType: 'restFund',
              amount: 50,
              reason: 'tax',
              tileIndex: currentTile,
              resumeNextTurn: true,
            });
          }
        }
      });
      break;
    case 'bookmaker':
      checkOwned(state, playerId, currentTile, () => {
        const owned = state.boardState.ownedProps[currentTile];
        if (owned.mortgaged) {
          sendToLog(state, `${playerName} landed on ${tile.streetName} (mortgaged) — no bet required.`);
          return;
        }
        if ((owned.sealedRounds ?? 0) > 0) {
          sendToLog(state, `${playerName} landed on ${tile.streetName} (sealed) — no bet required.`);
          return;
        }
        const betAmount = getBookmakerBet(state, currentTile);
        state.turnInfo.pendingBookmakerBet = true;
        sendToLog(
          state,
          `${playerName} landed on ${tile.streetName}. Mandatory bet of $${betAmount} required! Predict dice sum (2-12).`,
        );
      });
      break;
    case 'car':
      checkOwned(state, playerId, currentTile, () => {
        const owned = state.boardState.ownedProps[currentTile];
        const currentTileOwner = owned.id;
        if (owned.mortgaged) {
          sendToLog(state, `${playerName} landed on ${tile.streetName} (mortgaged) — no rent due.`);
          return;
        }
        const trait = (!options?.disableRareTraits && !options?.fromRareTrait)
          ? rollRareTraitForTile(state, playerId, currentTile, options?.rareTraitRng)
          : { triggered: false as const };
        if (trait.triggered && trait.kind === 'car_zhiguli_start') {
          player.currentTile = 0; // No Start bonus!
          return;
        }
        if (trait.triggered && trait.kind === 'car_aurus_boost') {
          player.currentTile = trait.targetTile;
          resolveTile(state, playerId, diceResult, { ...options, fromRareTrait: true });
          return true;
        }
        const rentDue = carRent(state, currentTile, playerId);
        if (rentDue <= 0) {
          sendToLog(state, `${playerName} landed on ${tile.streetName} — no rent due.`);
          return;
        }
        applyRentWithTax(state, playerId, currentTileOwner, rentDue, tile.streetName, currentTile);
      });
      break;
    case 'gamedev':
      checkOwned(state, playerId, currentTile, () => {
        const owned = state.boardState.ownedProps[currentTile];
        const currentTileOwner = owned.id;
        if (owned.mortgaged) {
          sendToLog(state, `${playerName} landed on ${tile.streetName} (mortgaged) — no rent due.`);
          return;
        }
        const rentDue = gamedevRent(state, currentTile, diceResult, playerId);
        if (rentDue > 0) {
          applyRentWithTax(state, playerId, currentTileOwner, rentDue, tile.streetName, currentTile);
        } else {
          sendToLog(state, `${playerName} landed on ${tile.streetName} — no rent due.`);
        }
        const trait = (!options?.disableRareTraits && !options?.fromRareTrait && !state.turnInfo.pendingDebtResolution)
          ? rollRareTraitForTile(state, playerId, currentTile, options?.rareTraitRng)
          : { triggered: false as const };
        if (trait.triggered && trait.kind === 'gamedev_wipe') {
          applyGamedevWipe(state, playerId);
        }
      });
      break;
    case 'tax': {
      const taxAmount = typeof tile.taxPercent === 'number'
        ? calculateLuxuryTax(state, playerId)
        : (tile.taxAmount ?? rent);
      if (taxAmount > 0 && player.accountBalance >= taxAmount) {
        player.accountBalance = roundMoney(player.accountBalance - taxAmount);
        state.boardState.restFund = roundMoney(state.boardState.restFund + taxAmount);
        sendToLog(state, `${playerName} оплатил налог $${taxAmount} (${tile.streetName}) в фонд «Отдых».`);
      } else if (taxAmount > 0) {
        createDebtResolution(state, {
          debtorId: playerId,
          creditorType: 'restFund',
          amount: taxAmount,
          reason: 'tax',
          tileIndex: currentTile,
          resumeNextTurn: true,
        });
        break;
      } else {
        sendToLog(state, `${playerName} на клетке ${tile.streetName} — налог $0.`);
      }
      nextTurn(state);
      break;
    }
    case 'rest': {
      state.turnInfo.pendingRestAction = true;
      delete state.turnInfo.portalPool;
      sendToLog(state, `${playerName} остановился на клетке «Отдых». Выберите одно из 4 действий.`);
      break;
    }
    case 'expense': {
      const taxAmount = tile.taxAmount ?? rent;
      player.accountBalance = roundMoney(player.accountBalance - taxAmount);
      sendToLog(state, `${playerName} paid ${taxAmount} in taxes.`);
      nextTurn(state);
      break;
    }
    case 'railroad':
      checkOwned(state, playerId, currentTile, () => {
        const ownerId = state.boardState.ownedProps[currentTile].id;
        if (state.boardState.ownedProps[currentTile].mortgaged) {
          sendToLog(state, `${playerName} landed on ${tile.streetName} (mortgaged) — no rent due.`);
          return;
        }
        let ownedRailroads = 0;
        railRoadTiles.forEach((tileNumb) => {
          if (
            state.boardState.ownedProps[tileNumb]
            && state.boardState.ownedProps[tileNumb].id === ownerId
            && !state.boardState.ownedProps[tileNumb].mortgaged
          ) {
            ownedRailroads += 1;
          }
        });
        const priceToPay = 25 * 2 ** (ownedRailroads - 1);
        player.accountBalance = roundMoney(player.accountBalance - priceToPay);
        state.players[ownerId].accountBalance = roundMoney(state.players[ownerId].accountBalance + priceToPay);
        if (ownedRailroads > 1) {
          sendToLog(state, `${playerName} have paid rent $${priceToPay} for ${ownedRailroads} owned railroads to ${state.players[ownerId].name}`);
        } else {
          sendToLog(state, `${playerName} have paid rent $${priceToPay} to ${state.players[ownerId].name}`);
        }
      });
      break;
    case 'gojail':
      player.isJail = true;
      player.jailRounds = 0;
      player.currentTile = 10;
      sendToLog(state, `${playerName} was sent to jail for tax fraud.`);
      nextTurn(state);
      break;
    case 'jail':
      sendToLog(state, `${playerName}, don't worry! You're just visiting.`);
      nextTurn(state);
      break;
    case 'company':
      checkOwned(state, playerId, currentTile, () => {
        const ownerId = state.boardState.ownedProps[currentTile].id;
        if (state.boardState.ownedProps[currentTile].mortgaged) {
          sendToLog(state, `${playerName} landed on ${tile.streetName} (mortgaged) — no rent due.`);
          return;
        }
        const ownsBothUtilities = Boolean(
          state.boardState.ownedProps[12]
          && state.boardState.ownedProps[28]
          && state.boardState.ownedProps[12].id === ownerId
          && state.boardState.ownedProps[28].id === ownerId,
        );
        const priceToPay = ownsBothUtilities ? diceResult * 10 : diceResult * 4;
        player.accountBalance = roundMoney(player.accountBalance - priceToPay);
        state.players[ownerId].accountBalance = roundMoney(state.players[ownerId].accountBalance + priceToPay);
        sendToLog(state, `${playerName} have paid rent $${priceToPay} to ${state.players[ownerId].name}`);
      });
      break;
    case 'chance':
    case 'chest': {
      if (options?.fromChanceCard) {
        nextTurn(state);
        break;
      }
      const deck = tile.tileType === 'chance' ? chanceCards : chestCards;
      const card = deck[Math.floor(Math.random() * deck.length)];
      const { delegatedTurn } = applyCard(state, playerId, card, options);
      if (!delegatedTurn) {
        nextTurn(state);
      }
      break;
    }
    default:
      nextTurn(state);
      break;
  }
};

// Resolve a roll made from jail: escape on a double or after waiting two rounds,
// otherwise stay put. Either way the turn passes on.
export const handleJailRoll = (state: GameState, playerId: string, dice: DiceValue): void => {
  const player = state.players[playerId];
  if (!player) return;
  const { jailRounds, currentTile, name } = player;
  const diceResult = dice.dice1 + dice.dice2;
  state.boardState.diceValue = dice;

  let escaped = false;
  if (dice.dice1 === dice.dice2) {
    player.currentTile = (currentTile + diceResult) % 40;
    player.isJail = false;
    player.jailRounds = 0;
    sendToLog(state, `${name} got lucky and escaped jail!`);
    escaped = true;
  } else if (jailRounds === 2) {
    if (player.accountBalance < JAIL_BAIL_AMOUNT) {
      createDebtResolution(state, {
        debtorId: playerId,
        creditorType: 'restFund',
        amount: JAIL_BAIL_AMOUNT,
        reason: 'jail_fine',
        tileIndex: currentTile,
        resumeNextTurn: true,
      });
      return;
    }
    player.accountBalance = roundMoney(player.accountBalance - JAIL_BAIL_AMOUNT);
    state.boardState.restFund = roundMoney(state.boardState.restFund + JAIL_BAIL_AMOUNT);
    player.currentTile = (currentTile + diceResult) % 40;
    player.isJail = false;
    player.jailRounds = 0;
    sendToLog(state, `${name} paid $${JAIL_BAIL_AMOUNT} fine into Rest fund and got out of jail.`);
    escaped = true;
  } else {
    player.jailRounds += 1;
    sendToLog(state, `${name} has to stay in jail.`);
  }
  if (escaped) {
    resolveTile(state, playerId, diceResult);
    return;
  }
  nextTurn(state);
};
