import { resolveRestAction } from '../game';
import { getRoom, getSocketPlayerId, isGameActive } from '../rooms';
import type { AppServer, AppSocket } from './types';
import { syncTurnTimer } from './auction';

export function registerRestHandlers(io: AppServer, socket: AppSocket): void {
  socket.on('rest action', (payload) => {
    const room = getRoom(socket.data.roomId);
    if (!room || !isGameActive(room.state)) return;
    if (!payload || typeof payload !== 'object' || !('action' in payload)) return;

    const playerId = getSocketPlayerId(socket);
    const playerName = room.state.players[playerId]?.name ?? 'Игрок';
    const result = resolveRestAction(room.state, playerId, payload);
    if (!result.success) return;

    if (payload.action === 'casino' && typeof result.die === 'number') {
      const won = Boolean(result.won);
      io.to(room.id).emit('mini dice result', {
        kind: 'casino',
        playerId,
        playerName,
        dice: [result.die],
        targetLabel: `Выбор: ${payload.chosenNumbers.join(', ')}`,
        won,
        summary: won
          ? `Выпало ${result.die} – выигрыш $${result.payout ?? 0}`
          : `Выпало ${result.die} – ставка $100 ушла в Кубышку`,
      });
    }

    syncTurnTimer(io, room);
    io.to(room.id).emit('update', room.state);
  });
}
