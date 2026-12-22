import { useContext, useState } from 'react';
import { MAX_DEBT_BUYOUT_OFFERS } from '@monopoly/shared';
import stateContext from '../../internal';
import { formatMoney } from './format';
import TradePanel from './TradePanel';

export default function DebtResolutionPanel() {
  const { state, socketFunctions, playerId } = useContext(stateContext);
  const [showBuyout, setShowBuyout] = useState(false);
  const [confirmBankrupt, setConfirmBankrupt] = useState(false);

  const debt = state.turnInfo.pendingDebtResolution;
  if (!state.loaded || !debt) return null;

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
    <div
      style={{
        marginTop: '6px',
        padding: '8px',
        border: '2px solid #d32f2f',
        borderRadius: '6px',
        background: '#ffebee',
        color: '#b71c1c',
        fontSize: '12px',
        textAlign: 'left',
      }}
    >
      <p style={{ margin: '0 0 4px 0', fontWeight: 'bold' }}>
        {`Урегулирование долга: ${debtor?.name ?? debt.debtorId} → ${creditorLabel} (${formatMoney(debt.amount)})`}
      </p>
      {isDebtor && debtor ? (
        <>
          <p style={{ margin: '0 0 6px 0' }}>
            {`Ваш баланс: ${formatMoney(debtor.accountBalance)}. Продайте филиалы, заложите компании или возьмите кредит.`}
          </p>
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="button__purchase--yes"
              disabled={!canPay}
              onClick={() => socketFunctions.payDebt()}
            >
              {`Оплатить долг (${formatMoney(debt.amount)})`}
            </button>
            {canBuyout ? (
              <button
                type="button"
                onClick={() => setShowBuyout((prev) => !prev)}
              >
                {`Предложить откуп имуществом (${MAX_DEBT_BUYOUT_OFFERS - debt.buyoutOffersUsed}/${MAX_DEBT_BUYOUT_OFFERS})`}
              </button>
            ) : null}
            {!confirmBankrupt ? (
              <button type="button" onClick={() => setConfirmBankrupt(true)}>
                Объявить банкротство
              </button>
            ) : (
              <>
                <button
                  type="button"
                  style={{ background: '#d32f2f', color: '#fff', border: 'none', padding: '4px 8px', borderRadius: '4px' }}
                  onClick={() => {
                    setConfirmBankrupt(false);
                    socketFunctions.declareBankruptcy();
                  }}
                >
                  Подтвердить банкротство
                </button>
                <button type="button" onClick={() => setConfirmBankrupt(false)}>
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
        <p style={{ margin: 0 }}>
          Ожидание погашения долга...
        </p>
      )}
    </div>
  );
}
