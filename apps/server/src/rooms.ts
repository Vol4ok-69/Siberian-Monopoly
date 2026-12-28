import type { GameState } from '@monopoly/shared';

// One independent game per room. `state` is mutated in place by the game logic
// and socket handlers; `colors` is that room's pool of player colours (taken
// with pop() on join, returned with push() on disconnect).
export interface PlayerSession {
  sessionToken: string;
  playerId: string;
  socketId: string;
  roomId: string;
  name: string;
  color: string;
  connected: boolean;
  disconnectedAt?: number;
}

export const DEBT_DISCONNECT_GRACE_MS = 120_000;
export const EMPTY_ROOM_CLEANUP_MS = 10 * 60_000;

export const isGameActive = (state: GameState): boolean =>
  Boolean(state.boardState.gameStarted && !state.boardState.winner);

export interface Room {
  id: string;
  state: GameState;
  colors: string[];
  hostId?: string;
  // Turn timer setting in seconds: 0 (disabled), 30, 60, 90, 120. Defaults to 90.
  turnDuration?: number;
  // Interval handle for the regular turn countdown, if running.
  turnTimer?: ReturnType<typeof setInterval>;
  // Player ID whose turn timer is currently active.
  activeTurnPlayerId?: string;
  // Remaining turn time saved while a trade pauses the turn timer.
  pausedTurnRemainingMs?: number;
  pausedTurnPlayerId?: string;
  // Interval handle for a running property auction's countdown, if any.
  auctionTimer?: ReturnType<typeof setInterval>;
  // Timeout handles for active trade offers (30s expiration), keyed by tradeId.
  tradeTimers?: Map<string, ReturnType<typeof setTimeout>>;
  // Interval handle for party acceleration / deflation checks.
  accelerationTimer?: ReturnType<typeof setInterval>;
  // Grace timer for auto-bankrupting a disconnected debtor.
  debtGraceTimer?: ReturnType<typeof setTimeout>;
  // Grace timer when turnDuration === 0 and active turn / auction participant disconnects.
  disconnectActionTimer?: ReturnType<typeof setTimeout>;
  // Cleanup timer scheduled when all players in an active game disconnect.
  emptyRoomTimer?: ReturnType<typeof setTimeout>;
  // Set of acceleration tiers for which a 60s warning was already emitted.
  warnedAccelerationTiers?: Set<number>;
  // Server-only session tokens mapped by token (NEVER stored inside GameState).
  sessions?: Map<string, PlayerSession>;
}

export const getSocketPlayerId = (socket: { id: string; data: { playerId?: string } }): string =>
  socket.data.playerId ?? socket.id;

const rooms = new Map<string, Room>();

const freshColors = (): string[] => [
  'black',
  'orange',
  'red',
  'blue',
  'green',
  'yellow',
];

const freshState = (): GameState => ({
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
    turnDuration: 90,
    accelerationTier: 0,
    currentRentTax: 0,
    roundCount: 0,
    activeGlobalEvent: null,
    chatMessages: [],
  },
  players: {},
  turnInfo: {},
  activeTrades: {},
  loaded: true,
});

// Normalise a raw room code to a safe, shareable id; blank falls back to LOBBY.
export const normalizeRoomId = (raw: unknown): string => {
  const value = (typeof raw === 'string' ? raw : '')
    .replace(/[^a-zA-Z0-9-]/g, '')
    .trim()
    .slice(0, 20)
    .toUpperCase();
  return value || 'LOBBY';
};

export const getOrCreateRoom = (id: string): Room => {
  let room = rooms.get(id);
  if (!room) {
    room = { id, state: freshState(), colors: freshColors() };
    rooms.set(id, room);
  }
  return room;
};

export const getRoom = (id: string | undefined): Room | undefined => (
  id ? rooms.get(id) : undefined
);

export const deleteRoom = (id: string): void => {
  rooms.delete(id);
};
