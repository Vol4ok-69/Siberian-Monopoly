import type { GameState } from '@monopoly/shared';
import { sendToLog } from './text';
import { processLoanPayment } from './credit';
import { clearPlayerTrades } from './debt';
import { onRoundCompleted } from './globalEvents';
import { ensureGameStats } from './stats';

// Remove any player whose balance dropped below 0, releasing their properties
// and market listings. When `advanceTurn` is true, hand the turn on afterwards.
export const checkBalance = (state: GameState, advanceTurn?: boolean): void => {
  Object.keys(state.players).forEach((e) => {
    if (state.players[e].accountBalance < 0) {
      state.boardState.finishedPlayers[e] = {
        name: state.players[e].name,
        color: state.players[e].color,
      };
      sendToLog(
        state,
        `${state.players[e].name} обанкротился и выбывает из игры. Его компании снова доступны для покупки!`,
      );
      delete state.players[e];
      if (e === state.boardState.currentPlayer.id) {
        const currentPlayer = state.boardState.currentPlayer.id;
        const indexOfCurrentPlayer = state.boardState.players.indexOf(currentPlayer);
        if (indexOfCurrentPlayer > 0) {
          state.boardState.currentPlayer.id = state.boardState.players[indexOfCurrentPlayer - 1];
        } else {
          const playersLength = state.boardState.players;
          state.boardState.currentPlayer.id = state.boardState.players[playersLength.length - 1];
        }
        const { hasMoved } = state.boardState.currentPlayer;
        if (hasMoved) state.boardState.currentPlayer.hasMoved = false;
      }
      state.boardState.players = Object.keys(state.players);
      clearPlayerTrades(state, e);
      for (let i = 0; i < 40; i++) {
        if (state.boardState.ownedProps[i] && state.boardState.ownedProps[i].id === e) {
          delete state.boardState.ownedProps[i];
        }
        if (state.boardState.openMarket[i] && state.boardState.openMarket[i].seller === e) {
          delete state.boardState.openMarket[i];
        }
      }
      if (advanceTurn) nextTurn(state);
    }
  });
  checkWinner(state);
};

// Declare a winner once only one player is left standing and at least one other
// has already gone bankrupt (so a solo game in progress is never "won").
export const checkWinner = (state: GameState): void => {
  if (state.boardState.winner) return;
  if (!state.boardState.gameStarted) return;
  const remaining = Object.keys(state.players);
  const someoneEliminated = Object.keys(state.boardState.finishedPlayers).length > 0;
  if (remaining.length === 1 && someoneEliminated) {
    const [id] = remaining;
    state.boardState.winner = { name: state.players[id].name, color: state.players[id].color };
    ensureGameStats(state).gameEndTime = Date.now();
    sendToLog(state, `${state.players[id].name} победил в игре!`);
  }
};

// Advance the turn to the next player (wrapping around), tracking full rounds, doubles, and skip_turn effects.
export const nextTurn = (state: GameState): void => {
  // Remove any bankrupt players first.
  checkBalance(state);

  const numberOfPlayers = state.boardState.players.length;
  if (numberOfPlayers === 0) return;

  // Doubles mechanic (section 8.10): keep turn if player rolled a 1st/2nd double,
  // is not jailed, and did not receive a skip_turn effect (which burns the double).
  const curId = state.boardState.currentPlayer.id;
  const curPlayer = state.players[curId];
  const hasSkipTurn = Boolean(
    curPlayer?.temporaryEffects?.some((eff) => eff.type === 'skip_turn' && eff.remainingTurns > 0),
  );
  const pendingRareTraitNotification = state.turnInfo.lastRareTraitNotification;
  if (state.turnInfo.pendingDoubleRoll && curPlayer && !curPlayer.isJail && !hasSkipTurn) {
    const keepDoubles = state.turnInfo.consecutiveDoubles ?? 1;
    state.boardState.currentPlayer.hasMoved = false;
    state.turnInfo = { consecutiveDoubles: keepDoubles };
    if (pendingRareTraitNotification) {
      state.turnInfo.lastRareTraitNotification = pendingRareTraitNotification;
    }
    state.activeTrades = {};
    sendToLog(state, `${curPlayer.name} выбросил дубль! Право на повторный бросок.`);
    return;
  }

  let attempts = 0;
  let pendingGlobalEventNotification: GameState['turnInfo']['lastGlobalEventNotification'];
  while (attempts <= numberOfPlayers) {
    attempts += 1;
    const currentPlayerIndex = state.boardState.players.indexOf(state.boardState.currentPlayer.id);
    let wrappedRound = false;
    if (currentPlayerIndex >= 0 && currentPlayerIndex + 1 < numberOfPlayers) {
      state.boardState.currentPlayer.id = state.boardState.players[currentPlayerIndex + 1];
    } else {
      if (currentPlayerIndex >= 0) {
        wrappedRound = true;
      }
      state.boardState.currentPlayer.id = state.boardState.players[0];
    }

    if (wrappedRound) {
      state.boardState.roundCount = (state.boardState.roundCount ?? 0) + 1;
      const notif = onRoundCompleted(state);
      if (notif) pendingGlobalEventNotification = notif;
    }

    // A fresh turn always starts before the player has rolled.
    state.boardState.currentPlayer.hasMoved = false;
    state.turnInfo = {};
    state.activeTrades = {};

    const newCurrentId = state.boardState.currentPlayer.id;
    const newPlayer = state.players[newCurrentId];
    if (!newPlayer || state.boardState.winner) break;

    // Check skip_turn temporary effect (shadow ban / food poisoning).
    // A skipped turn STILL counts toward closing the full round!
    const skipIdx = newPlayer.temporaryEffects?.findIndex(
      (eff) => eff.type === 'skip_turn' && eff.remainingTurns > 0,
    ) ?? -1;
    if (skipIdx >= 0 && newPlayer.temporaryEffects) {
      const eff = newPlayer.temporaryEffects[skipIdx];
      if (eff.type === 'skip_turn') {
        eff.remainingTurns -= 1;
        sendToLog(state, `${newPlayer.name} пропускает ход (${eff.reason}).`);
        if (eff.remainingTurns <= 0) {
          newPlayer.temporaryEffects.splice(skipIdx, 1);
        }
        continue;
      }
    }

    if (newCurrentId) {
      processLoanPayment(state, newCurrentId);
    }
    break;
  }
  if (pendingGlobalEventNotification) {
    state.turnInfo.lastGlobalEventNotification = pendingGlobalEventNotification;
  }
  if (pendingRareTraitNotification) {
    state.turnInfo.lastRareTraitNotification = pendingRareTraitNotification;
  }
};
