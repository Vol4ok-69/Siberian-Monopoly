import { useContext } from 'react';
import stateContext from '../../internal';
import '../style/GuideModal.css';
import '../style/ModalPanels.css';

// Shown to the current player while they're in jail on their own turn: pay bail
// or spend a Get Out Of Jail Free card (they can still roll for a double too).
export default function JailPanel({ tokensSettled = true }: { tokensSettled?: boolean }) {
  const { state, socketFunctions, playerId } = useContext(stateContext);
  const myPlayer = typeof playerId === 'string' ? state.players[playerId] : undefined;

  if (!state.loaded
    || state.boardState.currentPlayer.id !== playerId
    || !myPlayer?.isJail
    || !tokensSettled) {
    return null;
  }

  const bailBlocked = myPlayer.accountBalance < 50
    || Boolean(state.turnInfo.pendingLoanPayment)
    || Boolean(state.turnInfo.pendingDebtResolution);

  return (
    <section className="guide-item" style={{ marginTop: '6px' }}>
      <div className="guide-item__head">
        <span className="guide-item__title">Вы в тюрьме</span>
        <span className="guide-badge guide-badge--warn">Залог $50</span>
      </div>
      <p className="guide-item__text">Выбросьте дубль или выберите действие:</p>
      <div className="modal-actions" style={{ marginTop: '8px' }}>
        <button
          className="modal-btn-primary"
          type="button"
          disabled={bailBlocked}
          onClick={() => socketFunctions.payBail()}
        >
          Заплатить залог $50
        </button>
        {myPlayer.getOutOfJailCards > 0 ? (
          <button
            className="modal-btn-secondary"
            type="button"
            onClick={() => socketFunctions.useJailCard()}
          >
            {`Карта выхода (${myPlayer.getOutOfJailCards})`}
          </button>
        ) : null}
      </div>
    </section>
  );
}
