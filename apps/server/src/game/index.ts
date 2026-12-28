// Pure game logic, grouped by concern. This barrel keeps the public surface a
// single `./game` import for the socket handlers and the test suite.
export {
  date, escapeHtml, sanitizeName, sendToLog,
} from './text';
export { checkBalance, checkWinner, nextTurn } from './turn';
export { rollDice, movePlayer } from './dice';
export {
  isPurchasableTile,
  buyProperty,
  ownsFullGroup,
  getRentRecipient,
  streetRent,
  carRent,
  gamedevRent,
  getBookmakerBet,
  resolveBookmakerBet,
  resolveBookmakerTimeout,
  type BookmakerBetResult,
  buildHouse,
  sellHouse,
  mortgageProperty,
  unmortgageProperty,
} from './property';
export {
  getNextAuctionTurn,
  startAuction,
  placeAuctionBid,
  passAuctionBid,
  finalizeAuction,
} from './auction';
export {
  ensureGameStats,
  recordRentEarned,
  recordJailVisit,
} from './stats';
export {
  checkOwned, applyCard, resolveTile, payPendingRent, handleJailRoll,
} from './tiles';
export {
  resolveRestAction,
  resolveRestTimeout,
  type RestActionResult,
} from './restCell';
export {
  takeLoan,
  repayLoan,
  processLoanPayment,
  type CreditActionResult,
} from './credit';
export {
  createDebtResolution,
  settleDebt,
  declareBankruptcy,
  clearPlayerTrades,
  clearDebtFlags,
  type CreateDebtInput,
  type DebtActionResult,
} from './debt';
export {
  createTradeOffer,
  counterTradeOffer,
  acceptTradeOffer,
  declineTradeOffer,
  type TradeActionResult,
} from './trade';
export {
  getCurrentAcceleration,
  updateAccelerationTier,
  checkAccelerationWarning,
  applyStartBonus,
} from './acceleration';
export {
  isPropertySealed,
  isCyberattackedIndustry,
  addSkipTurnEffect,
  addHrOfferEffect,
  getRareTraitChance,
  rollRareTraitForTile,
  applyGamedevWipe,
  type RareTraitRng,
  type RareTraitOutcome,
} from './rareTraits';
export {
  ALL_GLOBAL_EVENTS,
  triggerGlobalEvent,
  contributeToCyberattack,
  onRoundCompleted,
  type GlobalEventRng,
} from './globalEvents';
