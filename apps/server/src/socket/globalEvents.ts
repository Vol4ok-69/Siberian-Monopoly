import { contributeToCyberattack } from '../game';
import { getRoom, getSocketPlayerId, isGameActive } from '../rooms';
import type { AppServer, AppSocket } from './types';

export function registerGlobalEventHandlers(io: AppServer, socket: AppSocket): void {
  socket.on('cyberattack contribute', (payload) => {
    const room = getRoom(socket.data.roomId);
    if (!room || !payload || typeof payload.amount !== 'number') return;
    if (!isGameActive(room.state)) return;
    const playerId = getSocketPlayerId(socket);
    const res = contributeToCyberattack(room.state, playerId, payload.amount);
    if (!res.success) return;
    io.to(room.id).emit('update', room.state);
  });
}
