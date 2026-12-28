import { useContext, useState } from 'react';
import { MAX_DEBT_BUYOUT_OFFERS } from '@monopoly/shared';
import stateContext from '../../internal';
import { formatMoney } from './format';
import TradePanel from './TradePanel';
import '../style/GuideModal.css';
import '../style/ModalPanels.css';

export default function DebtResolutionPanel({ tokensSettled = true }: { tokensSettled?: boolean }) {
  const { state, socketFunctions, playerId } = useContext(stateContext);
  const [showBuyout, setShowBuyout] = useState(false);
  const [confirmBankrupt, setConfirmBankrupt] = useState(false);

  const debt = state.turnInfo.pendingDebtResolution;
  if (!state.loaded || !debt || !tokensSettled) return null;

  const debtor = state.players[debt.debtorId];
  const isDebtor = typeof playerId === 'string' && playerId === debt.debtorId;

  let creditorLabel = 'Банк';
  if (debt.creditorType === 'restFund') {
    creditorLabel = 'фонд «Отдых»';
  } else if (debt.creditorType === 'player' && debt.creditorId) {
    creditorLabel = state.players[debt.creditorId]?.name ?? debt.creditorId;
  }

  const canPay = Boolean(debtor && debtor.accountBalance >= debt.amount);
  const canBuyout = isDebtor
    && debt.creditorType === 'player'
    && Boolean(debt.creditorId)
    && debt.buyoutOffersUsed < MAX_DEBT_BUYOUT_OFFERS;

  return (
    <div className="guide-item" style={{ borderColor: '#e5b3b3', background: '#fff5f5', marginTop: '6px' }}>
      <div className="guide-item__head">
        <span className="guide-item__title" style={{ color: '#b71c1c' }}>
          {`Долг: ${debtor?.name ?? debt.debtorId} → ${creditorLabel}`}
        </span>
        <span className="guide-badge guide-badge--danger">{formatMoney(debt.amount)}</span>
      </div>

      {isDebtor && debtor ? (
        <>
          <p className="guide-item__text">
            {`Ваш баланс: ${formatMoney(debtor.accountBalance)}. Продайте филиалы, заложите компании или возьмите кредит.`}
          </p>
          <div className="modal-actions" style={{ marginTop: '8px' }}>
            <button
              type="button"
              className="modal-btn-primary"
              disabled={!canPay}
              onClick={() => socketFunctions.payDebt()}
            >
              {`Оплатить (${formatMoney(debt.amount)})`}
            </button>
            {canBuyout ? (
              <button
                type="button"
                className="modal-btn-secondary"
                onClick={() => setShowBuyout((prev) => !prev)}
              >
                {`Откуп (${MAX_DEBT_BUYOUT_OFFERS - debt.buyoutOffersUsed}/${MAX_DEBT_BUYOUT_OFFERS})`}
              </button>
            ) : null}
            {!confirmBankrupt ? (
              <button
                type="button"
                className="modal-btn-danger"
                onClick={() => setConfirmBankrupt(true)}
              >
                Банкротство
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="modal-btn-danger"
                  style={{ background: '#b71c1c', color: '#fff', borderColor: '#b71c1c' }}
                  onClick={() => {
                    setConfirmBankrupt(false);
                    socketFunctions.declareBankruptcy();
                  }}
                >
                  Подтвердить
                </button>
                <button
                  type="button"
                  className="modal-btn-secondary"
                  onClick={() => setConfirmBankrupt(false)}
                >
                  Отмена
                </button>
              </>
            )}
          </div>
          {showBuyout && debt.creditorId ? (
            <TradePanel
              buyoutTargetId={debt.creditorId}
              onCloseBuyout={() => setShowBuyout(false)}
            />
          ) : null}
        </>
      ) : (
        <p className="guide-item__text">Ожидание погашения долга...</p>
      )}
    </div>
  );
}
