import { useEffect, useReducer, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import type {
  GameState,
  GlobalEventNotification,
  RareTraitNotification,
  AccelerationNotification,
  TradeOfferDetails,
} from '@monopoly/shared';
import Board from './components/Board';
import JoinForm from './components/JoinForm';
import { useToast } from './components/Toast';
import {
  playDiceRoll,
  playBuy,
  playRent,
  playJail,
  playTradeRequest,
  playRareTrait,
  playGlobalEvent,
  playWarning,
  playWin,
} from './sound';
import stateContext from './internal';
import type { AppSocket, SocketFunctions } from './types';
import './App.css';

// __SOCKET_URL__ is injected by Vite's `define` (see vite.config.ts) at build
// time. The `typeof` guard keeps this safe in dev too, where it resolves to
// same-origin (empty) and the Vite proxy forwards socket.io traffic.
const socketUrl = typeof __SOCKET_URL__ !== 'undefined' ? __SOCKET_URL__ : '';
const socket: AppSocket = io(socketUrl || undefined);

const sumRentEarned = (gameState: GameState): number => {
  const map = gameState.boardState.stats?.rentEarnedByPlayer;
  if (!map) return 0;
  let total = 0;
  for (const entry of Object.values(map)) {
    total += entry.amount;
  }
  return total;
};

const socketFunctions: SocketFunctions = {
  newPlayer: (name, roomId) => socket.emit('new player', name, roomId),
  rollDice: () => socket.emit('roll dice'),
  payRent: () => socket.emit('pay rent'),
  buyProperty: () => socket.emit('buy property', true),
  sendChat: (message) => socket.emit('send chat', message),
  sendWhisper: (payload) => socket.emit('send whisper', payload),
  setTurnTimer: (duration) => socket.emit('set turn timer', duration),
  putOpenMarket: (saleInfo) => socket.emit('put on open market', saleInfo),
  makeSale: (item) => socket.emit('make sale', item),
  startGame: () => socket.emit('start game'),
  restartGame: () => socket.emit('restart game'),
  selectColor: (color) => socket.emit('select color', color),
  hostForceSkip: (targetPlayerId) => socket.emit('host force skip', targetPlayerId),
  hostKickPlayer: (targetPlayerId) => socket.emit('host kick player', targetPlayerId),
  removeSale: (item) => socket.emit('remove sale', item),
  buildHouse: (tileID) => socket.emit('build house', tileID),
  sellHouse: (tileID) => socket.emit('sell house', tileID),
  mortgageProperty: (tileID) => socket.emit('mortgage property', tileID),
  unmortgageProperty: (tileID) => socket.emit('unmortgage property', tileID),
  payBail: () => socket.emit('pay bail'),
  useJailCard: () => socket.emit('use jail card'),
  declineProperty: () => socket.emit('decline property'),
  placeBid: () => socket.emit('place bid'),
  passBid: () => socket.emit('pass bid'),
  placeBookmakerBet: (targetSum) => socket.emit('bookmaker bet', { targetSum }),
  restAction: (payload) => socket.emit('rest action', payload),
  takeLoan: (amount, term) => socket.emit('take loan', { amount, term }),
  repayLoan: () => socket.emit('repay loan'),
  tradeOffer: (payload) => socket.emit('trade offer', payload),
  tradeCounter: (payload) => socket.emit('trade counter', payload),
  tradeAccept: (tradeId) => socket.emit('trade accept', tradeId),
  tradeDecline: (tradeId) => socket.emit('trade decline', tradeId),
  payDebt: () => socket.emit('pay debt'),
  declareBankruptcy: () => socket.emit('declare bankruptcy'),
  cyberattackContribute: (amount) => socket.emit('cyberattack contribute', { amount }),
};

const SESSION_KEY = 'monopoly_session';

const initialState: GameState = {
  boardState: {
    gameStarted: false,
    players: [],
    finishedPlayers: {},
    currentPlayer: { id: '', hasMoved: false },
    logs: [],
    diceValue: { dice1: 0, dice2: 0 },
    ownedProps: {},
    openMarket: {},
    winner: null,
    auction: null,
    restFund: 0,
  },
  players: {},
  turnInfo: {},
  activeTrades: {},
  loaded: false,
};

type Action = { type: 'updateGameState'; payload: GameState };

const reducer = (state: GameState, action: Action): GameState => {
  switch (action.type) {
    case 'updateGameState':
      return { ...action.payload };
    default:
      return state;
  }
};

export default function App() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [playerId, setPlayerId] = useState<string | false>(false);
  const [joined, setJoined] = useState(false);
  const toast = useToast();
  const prevStateRef = useRef<GameState | null>(null);
  const stateRef = useRef<GameState>(initialState);

  const handleJoin = (name: string, roomId: string) => {
    socketFunctions.newPlayer(name, roomId);
    setJoined(true);
  };

  useEffect(() => {
    const onConnect = () => {
      try {
        const raw = sessionStorage.getItem(SESSION_KEY);
        if (raw) {
          const saved = JSON.parse(raw) as { sessionToken?: string; roomId?: string; playerId?: string };
          if (saved.sessionToken && saved.roomId) {
            socket.emit('reconnect player', { sessionToken: saved.sessionToken, roomId: saved.roomId });
            if (saved.playerId) setPlayerId(saved.playerId);
            return;
          }
        }
      } catch {
        // Ignore invalid sessionStorage data.
      }
      setPlayerId(socket.id ?? false);
    };
    const onSessionAssigned = (payload: { sessionToken: string; playerId: string; roomId: string }) => {
      setPlayerId(payload.playerId);
      setJoined(true);
      try {
        sessionStorage.setItem(SESSION_KEY, JSON.stringify(payload));
      } catch {
        // Ignore storage quota errors.
      }
    };
    const onRareTrait = (ev: RareTraitNotification) => {
      playRareTrait();
      toast.show({
        variant: 'rare',
        title: `Редкое событие: ${ev.title}`,
        message: `${ev.playerName}${ev.tileName ? ` (${ev.tileName})` : ''} – ${ev.description}`,
        durationMs: 7000,
      });
    };
    const onGlobalEvent = (ev: GlobalEventNotification) => {
      playGlobalEvent();
      toast.show({
        variant: 'global',
        title: ev.title,
        message: ev.description,
        durationMs: 7000,
      });
    };
    const onAccelerationWarning = (w: AccelerationNotification) => {
      playWarning();
      toast.show({
        variant: 'warn',
        title: `Ускорение партии (ступень ${w.nextTier})`,
        message: `Через ${w.secondsUntilChange} с налог на аренду станет ${Math.round(w.nextRentTax * 100)}%, бонус «Старта» – $${w.nextPassStart}.`,
        durationMs: 6500,
      });
    };
    const onTradeRequested = (offer: TradeOfferDetails) => {
      playTradeRequest();
      const fromName = stateRef.current.players[offer.proposerId]?.name ?? 'Игрок';
      toast.show({
        variant: 'trade',
        title: 'Входящая сделка',
        message: `${fromName} предложил сделку${offer.isDebtBuyout ? ' (откуп)' : ''}.`,
        durationMs: 5500,
      });
    };
    const onUpdate = (newState: GameState) => {
      const prev = prevStateRef.current;
      prevStateRef.current = newState;
      stateRef.current = newState;

      if (prev && prev.loaded && newState.loaded && prev.boardState.gameStarted && newState.boardState.gameStarted) {
        const diceChanged = newState.boardState.diceValue.dice1 > 0
          && newState.boardState.diceValue.dice2 > 0
          && (
            newState.boardState.diceValue.dice1 !== prev.boardState.diceValue.dice1
            || newState.boardState.diceValue.dice2 !== prev.boardState.diceValue.dice2
            || (!prev.boardState.currentPlayer.hasMoved && newState.boardState.currentPlayer.hasMoved)
          );
        if (diceChanged) playDiceRoll();

        if (Object.keys(newState.boardState.ownedProps).length > Object.keys(prev.boardState.ownedProps).length) {
          playBuy();
        }
        if (sumRentEarned(newState) > sumRentEarned(prev)) {
          playRent();
        }
        const newlyJailed = Object.entries(newState.players).some(
          ([id, p]) => p.isJail && Boolean(prev.players[id] && !prev.players[id].isJail),
        );
        if (newlyJailed) playJail();

        if (!prev.boardState.winner && newState.boardState.winner) {
          playWin();
        }
      }

      dispatch({ type: 'updateGameState', payload: newState });
    };

    if (socket.connected) onConnect();
    socket.on('connect', onConnect);
    socket.on('session assigned', onSessionAssigned);
    socket.on('rare trait triggered', onRareTrait);
    socket.on('global event started', onGlobalEvent);
    socket.on('acceleration warning', onAccelerationWarning);
    socket.on('trade requested', onTradeRequested);
    socket.on('update', onUpdate);

    const preventUnload = () => false;
    window.onbeforeunload = preventUnload;

    return () => {
      socket.off('connect', onConnect);
      socket.off('session assigned', onSessionAssigned);
      socket.off('rare trait triggered', onRareTrait);
      socket.off('global event started', onGlobalEvent);
      socket.off('acceleration warning', onAccelerationWarning);
      socket.off('trade requested', onTradeRequested);
      socket.off('update', onUpdate);
      if (window.onbeforeunload === preventUnload) window.onbeforeunload = null;
    };
  }, [toast]);

  return (
    <stateContext.Provider value={{
      state, socketFunctions, playerId, socket,
    }}
    >
      <main className="App">
        {joined ? <Board /> : <JoinForm onJoin={handleJoin} />}
      </main>
    </stateContext.Provider>
  );
}
