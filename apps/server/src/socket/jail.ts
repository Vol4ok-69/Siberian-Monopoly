import { JAIL_BAIL_AMOUNT, JAIL_TILE_INDEX, roundMoney } from '@monopoly/shared';
import { sendToLog } from '../game';
import { getRoom, getSocketPlayerId, isGameActive } from '../rooms';
import type { AppServer, AppSocket } from './types';

export function registerJailHandlers(io: AppServer, socket: AppSocket): void {
  // Pay $50 bail to leave jail (current player, on their turn, while jailed).
  socket.on('pay bail', () => {
    const room = getRoom(socket.data.roomId);
    if (!room) return;
    const { state } = room;
    if (!isGameActive(state)) return;
    const playerId = getSocketPlayerId(socket);
    const player = state.players[playerId];
    if (!player || !player.isJail) return;
    if (state.boardState.currentPlayer.id !== playerId) return;
    if (state.turnInfo.pendingLoanPayment) return;
    if (state.turnInfo.pendingDebtResolution) return;
    if (player.accountBalance < JAIL_BAIL_AMOUNT) {
      sendToLog(state, `${player.name} недостаточно средств для залога $${JAIL_BAIL_AMOUNT}.`);
      io.to(room.id).emit('update', state);
      return;
    }
    player.accountBalance = roundMoney(player.accountBalance - JAIL_BAIL_AMOUNT);
    state.boardState.restFund = roundMoney(state.boardState.restFund + JAIL_BAIL_AMOUNT);
    player.currentTile = JAIL_TILE_INDEX;
    player.isJail = false;
    player.jailRounds = 0;
    sendToLog(state, `${player.name} оплатил залог $${JAIL_BAIL_AMOUNT} в фонд «Отдых» и вышел из тюрьмы.`);
    io.to(room.id).emit('update', state);
  });

  // Use a Get Out Of Jail Free card (current player, on their turn, while jailed).
  socket.on('use jail card', () => {
    const room = getRoom(socket.data.roomId);
    if (!room) return;
    const { state } = room;
    if (!isGameActive(state)) return;
    const playerId = getSocketPlayerId(socket);
    const player = state.players[playerId];
    if (!player || !player.isJail) return;
    if (state.boardState.currentPlayer.id !== playerId) return;
    if (player.getOutOfJailCards < 1) return;
    player.getOutOfJailCards -= 1;
    player.currentTile = JAIL_TILE_INDEX;
    player.isJail = false;
    player.jailRounds = 0;
    sendToLog(state, `${player.name} использовал карту освобождения из тюрьмы.`);
    io.to(room.id).emit('update', state);
  });
}
