import type { Server as HttpServer } from 'http';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { io as Client, type Socket as ClientSocket } from 'socket.io-client';
import type { ChatMessage, GameState, Player } from '@monopoly/shared';
import { nextTurn, addSkipTurnEffect } from './game';
import { createServer } from './createServer';
import { registerSocketHandlers } from './socket';
import { deleteRoom, getRoom } from './rooms';
import type { AppServer } from './socket/types';

const makeState = (): GameState => ({
  boardState: {
    gameStarted: true,
    players: [],
    finishedPlayers: {},
    currentPlayer: { id: '', hasMoved: false },
    logs: [],
    chatMessages: [],
    diceValue: { dice1: 3, dice2: 4 },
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
  },
  players: {},
  turnInfo: {},
  activeTrades: {},
  loaded: true,
});

const addPlayer = (state: GameState, id: string, over: Partial<Player> = {}): Player => {
  const player: Player = {
    name: id,
    currentTile: 0,
    color: id === 'p1' ? 'red' : 'blue',
    accountBalance: 1500,
    isJail: false,
    jailRounds: 0,
    getOutOfJailCards: 0,
    activeLoan: null,
    connected: true,
    temporaryEffects: [],
    ...over,
  };
  state.players[id] = player;
  state.boardState.players = Object.keys(state.players);
  if (!state.boardState.currentPlayer.id) state.boardState.currentPlayer.id = id;
  return player;
};

describe('Stage 5: Doubles mechanic (section 8.10)', () => {
  it('keeps turn on pendingDoubleRoll with hasMoved=false and preserves consecutiveDoubles', () => {
    const state = makeState();
    addPlayer(state, 'p1');
    addPlayer(state, 'p2');
    state.boardState.currentPlayer.hasMoved = true;
    state.turnInfo.pendingDoubleRoll = true;
    state.turnInfo.consecutiveDoubles = 1;

    nextTurn(state);
    expect(state.boardState.currentPlayer.id).toBe('p1');
    expect(state.boardState.currentPlayer.hasMoved).toBe(false);
    expect(state.turnInfo.consecutiveDoubles).toBe(1);
    expect(state.turnInfo.pendingDoubleRoll).toBeUndefined();
    expect(state.boardState.roundCount).toBe(0);
  });

  it('burns double when player is jailed or has skip_turn effect', () => {
    // Jailed
    const s1 = makeState();
    addPlayer(s1, 'p1', { isJail: true });
    addPlayer(s1, 'p2');
    s1.turnInfo.pendingDoubleRoll = true;
    s1.turnInfo.consecutiveDoubles = 1;
    nextTurn(s1);
    expect(s1.boardState.currentPlayer.id).toBe('p2');

    // skip_turn burns double
    const s2 = makeState();
    addPlayer(s2, 'p1');
    addPlayer(s2, 'p2');
    addSkipTurnEffect(s2, 'p1', 1, 'Теневой бан');
    s2.turnInfo.pendingDoubleRoll = true;
    s2.turnInfo.consecutiveDoubles = 2;
    nextTurn(s2);
    expect(s2.boardState.currentPlayer.id).toBe('p2');
  });
});

describe('Stage 5: Socket.IO Chat, Private Whisper & Host Sync', () => {
  let io: AppServer;
  let server: HttpServer;
  let port: number;
  const ROOM = 'STAGE5-CHAT-ROOM';

  const waitForState = (
    client: ClientSocket,
    predicate: (s: GameState) => boolean,
    trigger?: () => void,
  ): Promise<GameState> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        client.off('update', onUpdate);
        reject(new Error('Timed out waiting for state update'));
      }, 3000);
      const onUpdate = (s: GameState) => {
        if (predicate(s)) {
          clearTimeout(timer);
          client.off('update', onUpdate);
          resolve(s);
        }
      };
      client.on('update', onUpdate);
      if (trigger) trigger();
    });

  beforeAll(async () => {
    deleteRoom(ROOM);
    const s = createServer();
    server = s.server;
    io = s.io;
    registerSocketHandlers(io);
    await new Promise<void>((resolve) => {
      server.listen(0, () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') port = addr.port;
        resolve();
      });
    });
  });

  afterAll(async () => {
    deleteRoom(ROOM);
    await io?.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('separates public chat from logs, keeps whispers strictly private, and syncs hostId in lobby', async () => {
    const connect = (name: string): Promise<ClientSocket> =>
      new Promise((resolve) => {
        const sock = Client(`http://localhost:${port}`);
        sock.on('connect', () => {
          sock.emit('new player', name, ROOM);
          sock.once('update', () => resolve(sock));
        });
      });

    const cA = await connect('Alice');
    const cB = await connect('Bob');
    const cC = await connect('Charlie');
    const room = getRoom(ROOM)!;

    try {
      // 1. Host synced in BoardState
      expect(room.state.boardState.hostId).toBe(cA.id);

      // 2. Public chat escapes HTML, saves to chatMessages, NOT logs
      const logsBefore = room.state.boardState.logs.length;
      const publicMsgPromise = new Promise<ChatMessage>((resolve) => {
        cC.once('chat message', (m: ChatMessage) => resolve(m));
      });
      cA.emit('send chat', '<b>Hello</b> everyone');
      const publicMsg = await publicMsgPromise;
      expect(publicMsg.text).toBe('&lt;b&gt;Hello&lt;/b&gt; everyone');
      expect(publicMsg.isWhisper).toBeUndefined();
      expect(room.state.boardState.chatMessages).toHaveLength(1);
      expect(room.state.boardState.logs.length).toBe(logsBefore);

      // 3. Private whisper A -> B: delivered ONLY to A and B, NOT C, NOT in GameState
      let charlieGotWhisper = false;
      cC.on('chat message', () => { charlieGotWhisper = true; });
      const whisperA = new Promise<ChatMessage>((resolve) => {
        cA.once('chat message', (m: ChatMessage) => resolve(m));
      });
      const whisperB = new Promise<ChatMessage>((resolve) => {
        cB.once('chat message', (m: ChatMessage) => resolve(m));
      });
      cA.emit('send whisper', { recipientId: cB.id!, message: 'secret-token-42' });
      const [mA, mB] = await Promise.all([whisperA, whisperB]);
      await new Promise((r) => setTimeout(r, 50));

      expect(mA.isWhisper).toBe(true);
      expect(mB.isWhisper).toBe(true);
      expect(charlieGotWhisper).toBe(false);
      expect(JSON.stringify(room.state)).not.toContain('secret-token-42');
      expect(room.state.boardState.chatMessages).toHaveLength(1);
      expect(room.state.boardState.logs.length).toBe(logsBefore);

      // 4. Host disconnect in lobby migrates boardState.hostId to Bob
      const afterHostLeave = await waitForState(
        cB,
        (st) => st.boardState.hostId === cB.id,
        () => cA.disconnect(),
      );
      expect(afterHostLeave.boardState.hostId).toBe(cB.id);
    } finally {
      cA.disconnect();
      cB.disconnect();
      cC.disconnect();
    }
  });
});
