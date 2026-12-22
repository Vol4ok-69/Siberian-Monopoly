import { useContext } from 'react';
import stateContext from '../../internal';

// Shown to the current player while they're in jail on their own turn: pay bail
// or spend a Get Out Of Jail Free card (they can still roll for a double too).
export default function JailPanel() {
  const { state, socketFunctions, playerId } = useContext(stateContext);
  const myPlayer = typeof playerId === 'string' ? state.players[playerId] : undefined;

  if (!state.loaded
    || state.boardState.currentPlayer.id !== playerId
    || !myPlayer?.isJail) {
    return null;
  }

  const bailBlocked = myPlayer.accountBalance < 50
    || Boolean(state.turnInfo.pendingLoanPayment)
    || Boolean(state.turnInfo.pendingDebtResolution);

  return (
    <section className="jail-panel">
      <h3 className="jail-panel__title">Вы в тюрьме</h3>
      <p className="jail-panel__hint">Выбросьте дубль или выберите действие:</p>
      <div className="jail-panel__actions">
        <button
          className="button__purchase--yes"
          type="button"
          disabled={bailBlocked}
          onClick={() => socketFunctions.payBail()}
        >
          Заплатить залог $50
        </button>
        {myPlayer.getOutOfJailCards > 0
          ? (
            <button
              className="button__purchase--yes"
              type="button"
              onClick={() => socketFunctions.useJailCard()}
            >
              {`Использовать карту выхода (${myPlayer.getOutOfJailCards})`}
            </button>
          )
          : null}
      </div>
    </section>
  );
}
