import {
  LOAN_MIN_AMOUNT,
  LOAN_MAX_AMOUNT,
  LOAN_AMOUNT_STEP,
  LOAN_TERMS,
  calculateLoanSchedule,
  roundMoney,
  type GameState,
  type LoanTerm,
} from '@monopoly/shared';
import { sendToLog } from './text';
import { createDebtResolution, clearDebtFlags } from './debt';

export interface CreditActionResult {
  success: boolean;
  error?: string;
  payment?: number;
}

export const takeLoan = (
  state: GameState,
  playerId: string,
  amount: number,
  term: LoanTerm,
): CreditActionResult => {
  if (!state.boardState.gameStarted || state.boardState.winner) {
    return { success: false, error: 'Игра не запущена' };
  }
  const isDebtDebtor = state.turnInfo.pendingDebtResolution?.debtorId === playerId;
  const isAuctionParticipant = Boolean(state.boardState.auction?.active.includes(playerId));
  if (state.boardState.currentPlayer.id !== playerId && !isDebtDebtor && !isAuctionParticipant) {
    return { success: false, error: 'Кредит можно оформить только в свой ход, при долге или в аукционе' };
  }
  const player = state.players[playerId];
  if (!player) {
    return { success: false, error: 'Игрок не найден' };
  }
  if (player.activeLoan !== null) {
    return { success: false, error: 'У вас уже есть активный кредит' };
  }
  if (
    !Number.isInteger(amount)
    || amount < LOAN_MIN_AMOUNT
    || amount > LOAN_MAX_AMOUNT
    || amount % LOAN_AMOUNT_STEP !== 0
  ) {
    return { success: false, error: 'Сумма кредита должна быть от $100 до $1000 с шагом $100' };
  }
  if (!Object.prototype.hasOwnProperty.call(LOAN_TERMS, term)) {
    return { success: false, error: 'Недопустимый срок кредита' };
  }

  const schedule = calculateLoanSchedule(amount, term);
  player.activeLoan = {
    principal: schedule.principal,
    interestRate: schedule.interestRate,
    totalRepayment: schedule.totalRepayment,
    remainingBalance: schedule.totalRepayment,
    term,
    remainingTurns: term,
    paymentPerTurn: schedule.paymentPerTurn,
  };
  player.accountBalance = roundMoney(player.accountBalance + amount);
  sendToLog(
    state,
    `${player.name} оформил кредит $${amount} на ${term} ходов (ставка ${schedule.interestRate}%, платёж $${schedule.paymentPerTurn}/ход).`,
  );
  return { success: true };
};

export const repayLoan = (state: GameState, playerId: string): CreditActionResult => {
  if (!state.boardState.gameStarted || state.boardState.winner) {
    return { success: false, error: 'Игра не запущена' };
  }
  const player = state.players[playerId];
  if (!player) {
    return { success: false, error: 'Игрок не найден' };
  }
  if (!player.activeLoan) {
    return { success: false, error: 'У вас нет активного кредита' };
  }
  const activeDebt = state.turnInfo.pendingDebtResolution;
  if (activeDebt && !(activeDebt.debtorId === playerId && activeDebt.reason === 'loan')) {
    return { success: false, error: 'Нельзя досрочно погасить кредит во время урегулирования другого долга' };
  }

  const payoff = player.activeLoan.remainingBalance;
  if (player.accountBalance < payoff) {
    return { success: false, error: `Недостаточно средств для досрочного погашения ($${payoff})` };
  }

  player.accountBalance = roundMoney(player.accountBalance - payoff);
  player.activeLoan = null;
  if (state.boardState.currentPlayer.id === playerId && state.turnInfo.pendingLoanPayment) {
    state.turnInfo.pendingLoanPayment = false;
  }
  if (
    state.turnInfo.pendingDebtResolution?.debtorId === playerId
    && state.turnInfo.pendingDebtResolution.reason === 'loan'
  ) {
    clearDebtFlags(state, 'loan');
  }
  sendToLog(state, `${player.name} досрочно погасил кредит ($${payoff}).`);
  return { success: true, payment: payoff };
};

export const processLoanPayment = (
  state: GameState,
  playerId: string,
  options?: { silentOnInsufficient?: boolean },
): CreditActionResult => {
  const player = state.players[playerId];
  if (!player || !player.activeLoan) {
    return { success: true, payment: 0 };
  }

  const loan = player.activeLoan;
  const payment = loan.remainingTurns <= 1
    ? loan.remainingBalance
    : Math.min(loan.paymentPerTurn, loan.remainingBalance);

  if (player.accountBalance < payment) {
    state.turnInfo.pendingLoanPayment = true;
    if (!options?.silentOnInsufficient && !state.turnInfo.pendingDebtResolution) {
      createDebtResolution(state, {
        debtorId: playerId,
        creditorType: 'bank',
        amount: payment,
        reason: 'loan',
        resumeNextTurn: false,
      });
    }
    return {
      success: false,
      error: 'Недостаточно средств для очередного платежа по кредиту',
      payment,
    };
  }

  player.accountBalance = roundMoney(player.accountBalance - payment);
  loan.remainingBalance = roundMoney(loan.remainingBalance - payment);
  loan.remainingTurns -= 1;
  state.turnInfo.pendingLoanPayment = false;

  if (loan.remainingTurns <= 0 || loan.remainingBalance <= 0) {
    player.activeLoan = null;
    sendToLog(state, `${player.name} полностью погасил банковский кредит ($${payment}).`);
  } else {
    sendToLog(
      state,
      `${player.name} внёс платёж по кредиту $${payment} (остаток: $${loan.remainingBalance}, ходов: ${loan.remainingTurns}).`,
    );
  }
  return { success: true, payment };
};
