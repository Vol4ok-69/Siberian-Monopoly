import { useEffect, useReducer, useState } from 'react';
import { io } from 'socket.io-client';
import type {
  GameState,
  GlobalEventNotification,
  AccelerationNotification,
} from '@monopoly/shared';
import Board from './components/Board';
import JoinForm from './components/JoinForm';
import stateContext from './internal';
import type { AppSocket, SocketFunctions } from './types';
import './App.css';

// __SOCKET_URL__ is injected by Vite's `define` (see vite.config.ts) at build
// time. The `typeof` guard keeps this safe in dev too, where it resolves to
// same-origin (empty) and the Vite proxy forwards socket.io traffic.
const socketUrl = typeof __SOCKET_URL__ !== 'undefined' ? __SOCKET_URL__ : '';
const socket: AppSocket = io(socketUrl || undefined);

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
  const [toast, setToast] = useState<string | null>(null);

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
    let toastTimer: ReturnType<typeof setTimeout> | undefined;
    const showToast = (msg: string) => {
      setToast(msg);
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => setToast((prev) => (prev === msg ? null : prev)), 6000);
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
    const onGlobalEvent = (ev: GlobalEventNotification) => {
      showToast(`Глобальное событие: ${ev.title} — ${ev.description}`);
    };
    const onAccelerationWarning = (w: AccelerationNotification) => {
      showToast(`Через ${w.secondsUntilChange} с начнётся ступень ускорения ${w.nextTier} (налог на аренду ${Math.round(w.nextRentTax * 100)}%).`);
    };
    const onUpdate = (newState: GameState) => dispatch({ type: 'updateGameState', payload: newState });

    if (socket.connected) onConnect();
    socket.on('connect', onConnect);
    socket.on('session assigned', onSessionAssigned);
    socket.on('global event started', onGlobalEvent);
    socket.on('acceleration warning', onAccelerationWarning);
    socket.on('update', onUpdate);

    const preventUnload = () => false;
    window.onbeforeunload = preventUnload;

    return () => {
      socket.off('connect', onConnect);
      socket.off('session assigned', onSessionAssigned);
      socket.off('global event started', onGlobalEvent);
      socket.off('acceleration warning', onAccelerationWarning);
      socket.off('update', onUpdate);
      if (toastTimer) clearTimeout(toastTimer);
      if (window.onbeforeunload === preventUnload) window.onbeforeunload = null;
    };
  }, []);

  return (
    <stateContext.Provider value={{
      state, socketFunctions, playerId, socket,
    }}
    >
      <main className="App">
        {toast ? (
          <div
            role="status"
            style={{
              position: 'fixed',
              top: '12px',
              left: '50%',
              transform: 'translateX(-50%)',
              zIndex: 9999,
              padding: '8px 16px',
              borderRadius: '8px',
              background: '#323232',
              color: '#fff',
              fontSize: '13px',
              boxShadow: '0 2px 10px rgba(0,0,0,0.3)',
            }}
          >
            {toast}
          </div>
        ) : null}
        {joined ? <Board /> : <JoinForm onJoin={handleJoin} />}
      </main>
    </stateContext.Provider>
  );
}
