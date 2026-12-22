import { useContext, useState } from 'react';
import {
  LOAN_MIN_AMOUNT,
  LOAN_MAX_AMOUNT,
  LOAN_AMOUNT_STEP,
  LOAN_TERMS,
  calculateLoanSchedule,
  type LoanTerm,
} from '@monopoly/shared';
import stateContext from '../../internal';
import { formatMoney } from './format';

const TERMS = Object.keys(LOAN_TERMS).map(Number) as LoanTerm[];

export default function CreditPanel() {
  const { state, socketFunctions, playerId } = useContext(stateContext);
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState<number>(500);
  const [term, setTerm] = useState<LoanTerm>(5);

  if (!state.loaded || !state.boardState.gameStarted || typeof playerId !== 'string') {
    return null;
  }

  const player = state.players[playerId];
  if (!player) return null;

  const isMyTurn = state.boardState.currentPlayer.id === playerId;
  const isDebtDebtor = state.turnInfo.pendingDebtResolution?.debtorId === playerId;
  const canTakeLoan = isMyTurn || isDebtDebtor;
  const loan = player.activeLoan;
  const schedule = calculateLoanSchedule(amount, term);
  const isLoanBlocked = isMyTurn && Boolean(state.turnInfo.pendingLoanPayment) && loan !== null;
  const requiredPayment = loan
    ? (loan.remainingTurns <= 1 ? loan.remainingBalance : Math.min(loan.paymentPerTurn, loan.remainingBalance))
    : 0;

  return (
    <div style={{ marginTop: '6px', textAlign: 'center' }}>
      {isLoanBlocked ? (
        <div
          style={{
            marginBottom: '6px',
            padding: '6px 8px',
            border: '1px solid #d32f2f',
            borderRadius: '6px',
            background: '#ffebee',
            color: '#b71c1c',
            fontSize: '12px',
            textAlign: 'left',
          }}
        >
          {`Не хватает средств на платёж по кредиту (${formatMoney(requiredPayment)}). Продайте филиалы, заложите компанию или погасите кредит.`}
        </div>
      ) : null}
      <button
        type="button"
        className="button__purchase--yes"
        style={{ padding: '4px 10px', fontSize: '12px' }}
        onClick={() => setOpen((prev) => !prev)}
      >
        {loan ? `Кредит: ${formatMoney(loan.remainingBalance)} (${loan.remainingTurns} х.)` : 'Кредит'}
      </button>

      {open ? (
        <div
          style={{
            marginTop: '6px',
            padding: '8px',
            border: '1px solid #ccc',
            borderRadius: '6px',
            background: '#fff',
            fontSize: '12px',
            textAlign: 'left',
          }}
        >
          {loan ? (
            <div>
              <p style={{ margin: '2px 0' }}>
                <strong>Активный кредит:</strong> {formatMoney(loan.principal)} ({loan.interestRate}%)
              </p>
              <p style={{ margin: '2px 0' }}>
                Остаток долга: <strong>{formatMoney(loan.remainingBalance)}</strong>
              </p>
              <p style={{ margin: '2px 0' }}>
                Осталось ходов: <strong>{loan.remainingTurns}</strong> (платёж {formatMoney(loan.paymentPerTurn)})
              </p>
              <button
                type="button"
                className="button__purchase--yes"
                style={{ marginTop: '6px', width: '100%' }}
                disabled={player.accountBalance < loan.remainingBalance}
                onClick={() => socketFunctions.repayLoan()}
              >
                {`Погасить досрочно (${formatMoney(loan.remainingBalance)})`}
              </button>
            </div>
          ) : (
            <div>
              <label style={{ display: 'block', marginBottom: '4px' }}>
                Сумма: <strong>{formatMoney(amount)}</strong>
                <input
                  type="range"
                  min={LOAN_MIN_AMOUNT}
                  max={LOAN_MAX_AMOUNT}
                  step={LOAN_AMOUNT_STEP}
                  value={amount}
                  onChange={(e) => setAmount(Number(e.target.value))}
                  style={{ width: '100%' }}
                />
              </label>
              <div style={{ display: 'flex', gap: '4px', margin: '4px 0', flexWrap: 'wrap' }}>
                {TERMS.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTerm(t)}
                    style={{
                      padding: '2px 6px',
                      borderRadius: '4px',
                      border: term === t ? '2px solid #2196f3' : '1px solid #ccc',
                      background: term === t ? '#e3f2fd' : '#fff',
                    }}
                  >
                    {`${t} х. (${LOAN_TERMS[t]}%)`}
                  </button>
                ))}
              </div>
              <p style={{ margin: '4px 0', color: '#555' }}>
                {`Возврат: ${formatMoney(schedule.totalRepayment)} | Платёж: ${formatMoney(schedule.paymentPerTurn)}/ход`}
              </p>
              <button
                type="button"
                className="button__purchase--yes"
                style={{ width: '100%' }}
                disabled={!canTakeLoan}
                onClick={() => socketFunctions.takeLoan(amount, term)}
              >
                {canTakeLoan ? 'Взять кредит' : 'Доступно только в свой ход'}
              </button>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
