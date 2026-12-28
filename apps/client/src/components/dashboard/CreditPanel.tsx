import { useContext, useEffect, useState } from 'react';
import {
  LOAN_MIN_AMOUNT,
  LOAN_MAX_AMOUNT,
  LOAN_AMOUNT_STEP,
  LOAN_TERMS,
  calculateLoanSchedule,
  roundMoney,
  type LoanTerm,
} from '@monopoly/shared';
import stateContext from '../../internal';
import { formatMoney } from './format';
import '../style/GuideModal.css';
import '../style/ModalPanels.css';

const TERMS = Object.keys(LOAN_TERMS).map(Number) as LoanTerm[];

export default function CreditPanel() {
  const { state, socketFunctions, playerId } = useContext(stateContext);
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState<number>(500);
  const [term, setTerm] = useState<LoanTerm>(5);
  const [submitting, setSubmitting] = useState(false);

  const currentPlayer = typeof playerId === 'string' ? state.players[playerId] : undefined;
  const activeLoan = currentPlayer?.activeLoan;
  const accountBalance = currentPlayer?.accountBalance;

  useEffect(() => {
    setSubmitting(false);
  }, [activeLoan, accountBalance]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  if (!state.loaded || !state.boardState.gameStarted || typeof playerId !== 'string') {
    return null;
  }

  const player = state.players[playerId];
  if (!player) return null;

  const isMyTurn = state.boardState.currentPlayer.id === playerId;
  const isDebtDebtor = state.turnInfo.pendingDebtResolution?.debtorId === playerId;
  const isAuctionParticipant = Boolean(state.boardState.auction?.active.includes(playerId));
  const canTakeLoan = isMyTurn || isDebtDebtor || isAuctionParticipant;
  const loan = player.activeLoan;
  const schedule = calculateLoanSchedule(amount, term);
  const overpayment = roundMoney(schedule.totalRepayment - amount);
  const isLoanBlocked = isMyTurn && Boolean(state.turnInfo.pendingLoanPayment) && loan !== null;
  const requiredPayment = loan
    ? (loan.remainingTurns <= 1 ? loan.remainingBalance : Math.min(loan.paymentPerTurn, loan.remainingBalance))
    : 0;

  return (
    <div className="panel-trigger-wrap">
      {isLoanBlocked ? (
        <div className="panel-alert">
          {`Не хватает средств на платёж по кредиту (${formatMoney(requiredPayment)}). Продайте филиалы, заложите компанию или погасите кредит.`}
        </div>
      ) : null}

      <button
        type="button"
        className="panel-trigger-btn"
        onClick={() => setOpen(true)}
      >
        {loan ? `Кредит: ${formatMoney(loan.remainingBalance)} (${loan.remainingTurns} х.)` : 'Кредит'}
      </button>

      {open ? (
        <div
          className="guide-backdrop guide-backdrop--aux"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <div className="guide-modal modal-panel--compact" role="dialog" aria-modal="true" aria-label="Банковский кредит">
            <div className="guide-header">
              <h2 className="guide-header__title">Банковский кредит</h2>
              <button
                type="button"
                className="guide-close-btn"
                aria-label="Закрыть"
                onClick={() => setOpen(false)}
              >
                ×
              </button>
            </div>

            <div className="guide-body">
              {loan ? (
                <>
                  <div className="guide-metrics">
                    <div className="guide-metric-card">
                      <div className="guide-metric-card__label">Основной долг</div>
                      <div className="guide-metric-card__value">{formatMoney(loan.principal)}</div>
                    </div>
                    <div className="guide-metric-card">
                      <div className="guide-metric-card__label">Ставка</div>
                      <div className="guide-metric-card__value">{`${loan.interestRate}%`}</div>
                    </div>
                    <div className="guide-metric-card">
                      <div className="guide-metric-card__label">Остаток</div>
                      <div className="guide-metric-card__value">{formatMoney(loan.remainingBalance)}</div>
                    </div>
                    <div className="guide-metric-card">
                      <div className="guide-metric-card__label">Осталось ходов</div>
                      <div className="guide-metric-card__value">{loan.remainingTurns}</div>
                      <div className="guide-metric-card__sub">{`Платёж за ход: ${formatMoney(loan.paymentPerTurn)}`}</div>
                    </div>
                  </div>

                  <p className="guide-note">
                    {`Ваш текущий баланс: ${formatMoney(player.accountBalance)}. Платёж списывается автоматически в начале каждого вашего хода.`}
                  </p>

                  <div className="modal-actions">
                    <button
                      type="button"
                      className="modal-btn-primary"
                      disabled={player.accountBalance < loan.remainingBalance || submitting}
                      onClick={() => {
                        if (submitting) return;
                        setSubmitting(true);
                        socketFunctions.repayLoan();
                      }}
                    >
                      {`Погасить досрочно (${formatMoney(loan.remainingBalance)})`}
                    </button>
                    <button
                      type="button"
                      className="modal-btn-secondary"
                      onClick={() => setOpen(false)}
                    >
                      Закрыть
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="guide-item">
                    <div className="guide-item__head">
                      <span className="guide-item__title">Сумма кредита</span>
                      <span className="guide-badge guide-badge--good">{formatMoney(amount)}</span>
                    </div>
                    <input
                      type="range"
                      className="modal-slider"
                      min={LOAN_MIN_AMOUNT}
                      max={LOAN_MAX_AMOUNT}
                      step={LOAN_AMOUNT_STEP}
                      value={amount}
                      onChange={(e) => setAmount(Number(e.target.value))}
                    />
                    <div className="modal-range-labels">
                      <span>{formatMoney(LOAN_MIN_AMOUNT)}</span>
                      <span>{`шаг ${formatMoney(LOAN_AMOUNT_STEP)}`}</span>
                      <span>{formatMoney(LOAN_MAX_AMOUNT)}</span>
                    </div>

                    <div className="guide-item__head">
                      <span className="guide-item__title">Срок и ставка</span>
                    </div>
                    <div className="guide-filter-group">
                      {TERMS.map((t) => (
                        <button
                          key={t}
                          type="button"
                          className={`guide-chip${term === t ? ' guide-chip--active' : ''}`}
                          onClick={() => setTerm(t)}
                        >
                          {`${t} х. (${LOAN_TERMS[t]}%)`}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="guide-metrics" style={{ marginTop: '12px', marginBottom: 0 }}>
                    <div className="guide-metric-card">
                      <div className="guide-metric-card__label">Итого к возврату</div>
                      <div className="guide-metric-card__value">{formatMoney(schedule.totalRepayment)}</div>
                    </div>
                    <div className="guide-metric-card">
                      <div className="guide-metric-card__label">Платёж за ход</div>
                      <div className="guide-metric-card__value">{formatMoney(schedule.paymentPerTurn)}</div>
                    </div>
                    <div className="guide-metric-card">
                      <div className="guide-metric-card__label">Переплата</div>
                      <div className="guide-metric-card__value">{formatMoney(overpayment)}</div>
                    </div>
                  </div>

                  <div className="modal-actions">
                    <button
                      type="button"
                      className="modal-btn-primary"
                      disabled={!canTakeLoan || submitting}
                      onClick={() => {
                        if (!canTakeLoan || submitting) return;
                        setSubmitting(true);
                        socketFunctions.takeLoan(amount, term);
                      }}
                    >
                      {canTakeLoan ? 'Взять кредит' : 'Доступно только в свой ход'}
                    </button>
                    <button
                      type="button"
                      className="modal-btn-secondary"
                      onClick={() => setOpen(false)}
                    >
                      Закрыть
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
