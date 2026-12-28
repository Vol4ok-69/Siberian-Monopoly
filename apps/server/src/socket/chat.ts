import { randomUUID } from 'node:crypto';
import type { ChatMessage } from '@monopoly/shared';
import { date } from '../game';
import { getRoom, getSocketPlayerId } from '../rooms';
import type { AppServer, AppSocket } from './types';

const MAX_CHAT_LENGTH = 300;
const MAX_STORED_CHAT_MESSAGES = 100;

const sanitizeChatText = (raw: string): string =>
  // eslint-disable-next-line no-control-regex
  raw.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim().slice(0, MAX_CHAT_LENGTH);

export function registerChatHandlers(io: AppServer, socket: AppSocket): void {
  // Public room chat message (NEVER added to boardState.logs).
  socket.on('send chat', (rawMessage) => {
    const room = getRoom(socket.data.roomId);
    if (!room) return;
    if (typeof rawMessage !== 'string') return;
    const trimmed = sanitizeChatText(rawMessage);
    if (!trimmed) return;

    const { state } = room;
    const playerId = getSocketPlayerId(socket);
    const activePlayer = state.players[playerId];
    const finishedPlayer = state.boardState.finishedPlayers[playerId];

    const senderName = activePlayer?.name ?? finishedPlayer?.name ?? 'Spectator';
    const senderColor = activePlayer?.color ?? finishedPlayer?.color ?? 'grey';

    const msg: ChatMessage = {
      id: randomUUID(),
      senderId: playerId,
      senderName,
      senderColor,
      text: trimmed,
      timestamp: date(),
    };

    if (!state.boardState.chatMessages) state.boardState.chatMessages = [];
    state.boardState.chatMessages.push(msg);
    if (state.boardState.chatMessages.length > MAX_STORED_CHAT_MESSAGES) {
      state.boardState.chatMessages = state.boardState.chatMessages.slice(-MAX_STORED_CHAT_MESSAGES);
    }

    io.to(room.id).emit('chat message', msg);
    io.to(room.id).emit('update', state);
  });

  // Private whisper message (NEVER stored in GameState, chatMessages, or logs).
  socket.on('send whisper', (payload) => {
    const room = getRoom(socket.data.roomId);
    if (!room || !payload || typeof payload !== 'object') return;
    const { recipientId, message } = payload;
    if (typeof recipientId !== 'string' || typeof message !== 'string') return;

    const trimmed = sanitizeChatText(message);
    if (!trimmed) return;

    const { state } = room;
    const senderId = getSocketPlayerId(socket);
    if (senderId === recipientId) return;

    const sender = Object.prototype.hasOwnProperty.call(state.players, senderId) ? state.players[senderId] : undefined;
    const recipient = Object.prototype.hasOwnProperty.call(state.players, recipientId) ? state.players[recipientId] : undefined;
    if (!sender || !recipient) return;

    const msg: ChatMessage = {
      id: randomUUID(),
      senderId,
      senderName: sender.name,
      senderColor: sender.color,
      text: trimmed,
      timestamp: date(),
      isWhisper: true,
      recipientId,
      recipientName: recipient.name,
    };

    // Deliver strictly to sender and recipient rooms (never broadcast or persisted in GameState).
    io.to(senderId).emit('chat message', msg);
    io.to(recipientId).emit('chat message', msg);
  });
}
