import { resolveRestAction } from '../game';
import { getRoom, getSocketPlayerId } from '../rooms';
import type { AppServer, AppSocket } from './types';
import { syncTurnTimer } from './auction';

export function registerRestHandlers(io: AppServer, socket: AppSocket): void {
  socket.on('rest action', (payload) => {
    const room = getRoom(socket.data.roomId);
    if (!room) return;
    if (!payload || typeof payload !== 'object' || !('action' in payload)) return;

    const result = resolveRestAction(room.state, getSocketPlayerId(socket), payload);
    if (!result.success) return;

    syncTurnTimer(io, room);
    io.to(room.id).emit('update', room.state);
  });
}
