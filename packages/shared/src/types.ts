// Shared game data + state types, used by both the server and the client so the
// two sides always agree on the shape of the game state and its data tables.

export type TileType =
  | 'start'
  | 'normal'
  | 'bookmaker'
  | 'car'
  | 'gamedev'
  | 'chance'
  | 'tax'
  | 'jail'
  | 'gojail'
  | 'rest';

export interface Tile {
  id: number;
  cellNumber: number;
  streetName: string;
  tileType: TileType;
  color?: string;
  colorHex?: string;
  industry?: string;
  logo?: string;
  price?: number;
  mortgage?: number;
  // Base rent (no houses, not a monopoly).
  rent?: number;
  // Rent with an unbuilt monopoly (without branches).
  monopolyRent?: number;
  // Rent with [1, 2, 3, 4 houses, hotel/HQ]. Only on buildable street tiles.
  rentTiers?: number[];
  // Cost of one house/hotel on this tile's colour group.
  houseCost?: number;
  // Mandatory bet tiers for bookmakers [no branch, 1, 2, 3, 4, HQ].
  bookmakerBets?: number[];
  // Car company rent tiers [1, 2, 3, 4 cars].
  carRentTiers?: number[];
  // Gamedev company rent multipliers [1 company, 2 companies].
  gamedevMultipliers?: number[];
  // Fixed tax amount.
  taxAmount?: number;
  // Tax percentage.
  taxPercent?: number;
  // Special mechanic description.
  specialMechanic?: string;
}

// A Chance / Community Chest card. Every field except `message` is an optional
// effect; the server applies whichever ones are present (see `applyCard`).
export interface GameCard {
  // Optional short title for the card.
  title?: string;
  // Text shown in the game log when the card is drawn.
  message: string;
  // Collect this amount from the bank.
  reward?: number;
  // Pay this amount to the bank.
  penalty?: number;
  // Pay this amount to the Rest fund (restFund); opens DEBT_RESOLUTION on shortfall.
  penaltyToRestFund?: number;
  // Capital repair cost per house (1..4) and per hotel (houses === 5), paid to restFund.
  repairPerHouse?: number;
  repairPerHotel?: number;
  // Move to an absolute tile index.
  moveToTile?: number;
  // Move relative to the current tile (negative = backwards); wraps the board.
  moveBy?: number;
  // Grant current passStart bonus only when passing through tile 0 (or landing on tile 0 via moveToTile).
  passStartIfWrapped?: boolean;
  // Resolve the landing tile fully after moving (buy / rent / rare trait / Rest).
  resolveLandingTile?: boolean;
  // Send the player straight to jail (no "pass GO" bonus).
  goToJail?: boolean;
  // Collect this amount from every other player.
  collectFromEachPlayer?: number;
  // Pay this amount to every other player.
  payEachPlayer?: number;
  // Grant a "Get out of jail free" card the player can keep and use later.
  getOutOfJailFree?: boolean;
}

export type LoanTerm = 5 | 7 | 10 | 12 | 15;

export interface PlayerLoan {
  principal: number;
  interestRate: number; // 7 | 10 | 16 | 23 | 33
  totalRepayment: number;
  remainingBalance: number;
  term: LoanTerm;
  remainingTurns: number;
  paymentPerTurn: number;
}

export type TemporaryPlayerEffect =
  | { type: 'skip_turn'; remainingTurns: number; reason: string }
  | { type: 'hr_offer'; payerId: string; tileIndex: number; remainingRounds: number };

export type GlobalEventType =
  | 'uav_attack'
  | 'arrest'
  | 'commodity_dividends'
  | 'tax_audit'
  | 'cyberattack'
  | 'logistics_crisis'
  | 'import_substitution'
  | 'capital_amnesty'
  | 'consumer_boom'
  | 'antimonopoly_law'
  | 'black_friday';

export interface ActiveGlobalEvent {
  type: GlobalEventType;
  title: string;
  description: string;
  remainingRounds: number;
  cyberattackCollected?: number;
  cyberattackTarget?: number;
}

export interface GlobalEventNotification {
  type: GlobalEventType;
  title: string;
  description: string;
  remainingRounds: number;
}

export interface RareTraitNotification {
  kind:
    | 'bookmaker_cancel'
    | 'electronics_fine'
    | 'social_shadow_ban'
    | 'brewery_teleport'
    | 'marketplace_lost_parcel'
    | 'restaurant_food_poisoning'
    | 'grocery_expired'
    | 'it_hr_offer'
    | 'car_zhiguli_start'
    | 'car_aurus_boost'
    | 'gamedev_wipe';
  title: string;
  description: string;
  playerName: string;
  tileName?: string;
}

export interface AccelerationNotification {
  nextTier: number;
  secondsUntilChange: number;
  nextPassStart: number;
  nextExactStart: number;
  nextRentTax: number;
}

export interface Player {
  name: string;
  currentTile: number;
  color: string;
  accountBalance: number;
  isJail: boolean;
  jailRounds: number;
  // Number of "Get out of jail free" cards the player is holding.
  getOutOfJailCards: number;
  activeLoan: PlayerLoan | null;
  connected?: boolean;
  temporaryEffects?: TemporaryPlayerEffect[];
}

export interface FinishedPlayer {
  name: string;
  color: string;
}

export interface OwnedProp {
  id: string;
  color: string;
  // Houses built on this street (0-4 houses, 5 = a hotel).
  houses: number;
  // Whether the property is mortgaged (collects no rent while mortgaged).
  mortgaged: boolean;
  // Remaining full rounds this property is sealed (rent = 0, rare traits disabled).
  sealedRounds?: number;
}

export interface OpenMarketEntry {
  seller: string;
  price: number;
  sellerName: string;
  tileName: string;
}

// A single die's pip value, 1-6 (0 before the first roll). The client renders
// the pips from this number; the old Unicode glyph column is no longer used.
export type Die = number;

export interface DiceValue {
  dice1: Die;
  dice2: Die;
}

export interface CurrentPlayer {
  id: string;
  hasMoved: boolean;
}

export type TradeStatus = 'pending' | 'countered' | 'accepted' | 'declined' | 'expired';

export interface ActiveTrade {
  id: string;
  initiatorId: string;
  targetId: string;
  proposerId: string;
  responderId: string;
  // Money & properties offered by `initiatorId` -> `targetId`.
  offeredMoney: number;
  offeredPropertyIndices: number[];
  // Money & properties offered by `targetId` -> `initiatorId`.
  requestedMoney: number;
  requestedPropertyIndices: number[];
  status: TradeStatus;
  counterCount: number; // 0 or 1 (max 1 counter-offer)
  isDebtBuyout?: boolean;
  expiresAt?: number;
  timer?: number;
}

export type DebtCreditorType = 'player' | 'restFund' | 'bank';
export type DebtReason = 'rent' | 'tax' | 'loan' | 'bookmaker_bet' | 'bookmaker_payout' | 'jail_fine';

export interface DebtResolutionInfo {
  debtorId: string;
  creditorType: DebtCreditorType;
  creditorId?: string;
  amount: number;
  reason: DebtReason;
  tileIndex?: number;
  buyoutOffersUsed: number;
  resumeNextTurn: boolean;
  afterEffect?: 'restaurant_food_poisoning' | 'gamedev_wipe';
  pendingRentAfterDebt?: PendingRentPayment;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  senderColor: string;
  text: string;
  timestamp: string;
  isWhisper?: boolean;
  recipientId?: string;
  recipientName?: string;
}

export interface PendingRentPayment {
  payerId: string;
  ownerId: string;
  amount: number;
  tileIndex: number;
  tileName: string;
  afterEffect?: 'restaurant_food_poisoning' | 'gamedev_wipe';
}

export interface TurnInfo {
  canBuyProp?: boolean;
  // A mandatory bet must be placed at a bookmaker before the turn can advance.
  pendingBookmakerBet?: boolean;
  // Fixed server dice roll for the active pending bookmaker bet (prevents re-rolling on retry).
  bookmakerDiceRoll?: DiceValue;
  // Fixed target sum chosen on the first attempt for the active pending bookmaker bet.
  bookmakerTargetSum?: number;
  // Manual rent confirmation waiting for the current player to click "Оплатить аренду".
  pendingRentPayment?: PendingRentPayment | null;
  // Player landed on Rest cell (#21 / index 20) and must choose 1 of 4 actions.
  pendingRestAction?: boolean;
  // Generated pool of unique tile indices for Portal step 2.
  portalPool?: number[];
  // Player cannot afford the scheduled loan payment at the start of their turn.
  pendingLoanPayment?: boolean;
  // Number of initial regular trade offers initiated during the current turn (max 3).
  tradeOffersMadeThisTurn?: number;
  // Active mandatory debt that blocks turn progression until settled, bought out, or bankrupted.
  pendingDebtResolution?: DebtResolutionInfo;
  // Transient notification emitted to room clients once when a global event starts.
  lastGlobalEventNotification?: GlobalEventNotification;
  // Transient notification emitted to room clients once when a rare industry trait triggers.
  lastRareTraitNotification?: RareTraitNotification;
  // Doubles mechanic (section 8.10): 1st/2nd double grants another roll; 3rd sends to jail.
  consecutiveDoubles?: number;
  pendingDoubleRoll?: boolean;
}

// A live auction for a property the current player declined to buy. Any active
// player can bid; the highest bidder when it ends buys the tile.
export interface Auction {
  tileID: number;
  tileName: string;
  price: number;
  // Starting price (80% of nominal price).
  startingPrice?: number;
  highestBid: number;
  highestBidder: string | null;
  highestBidderName: string | null;
  // Player ids taking part in the auction (active participants who have not passed).
  active: string[];
  // Player ids who have permanently declined / passed in this auction.
  passed: string[];
  // Current player whose turn it is to act (bid or pass).
  currentTurn: string | null;
  // Seconds remaining before the auction resolves.
  timer: number;
}

export interface GameStats {
  rentEarnedByPlayer: Record<string, { name: string; color: string; amount: number }>;
  jailCountByPlayer: Record<string, { name: string; color: string; count: number }>;
  tileRentEarned: Record<number, number>;
  gameEndTime?: number;
}

export interface BoardState {
  roomId?: string;
  gameStarted: boolean;
  players: string[];
  finishedPlayers: Record<string, FinishedPlayer>;
  currentPlayer: CurrentPlayer;
  logs: string[];
  diceValue: DiceValue;
  ownedProps: Record<number, OwnedProp>;
  openMarket: Record<number, OpenMarketEntry>;
  // Set once a single player remains; drives the win screen.
  winner: FinishedPlayer | null;
  // The live property auction, or null when none is running.
  auction: Auction | null;
  // Accumulated fund for the "Rest" tile ("Кубышка").
  restFund: number;
  // Current party turn duration in seconds (0 = off, 30, 60, 90, 120). Default is 90.
  turnDuration?: number;
  // Unix timestamp (ms) when the current player's turn timer expires, or null when off/paused.
  turnEndsAt?: number | null;
  // Stage 4C: Dynamic acceleration / deflation & global events.
  gameStartTime?: number;
  accelerationTier?: number;
  currentRentTax?: number;
  roundCount?: number;
  activeGlobalEvent?: ActiveGlobalEvent | null;
  // Stage 5: Separated public chat (whispers are NEVER stored here) and current lobby host.
  chatMessages?: ChatMessage[];
  hostId?: string;
  // Stage A: End-of-game party telemetry stats.
  stats?: GameStats;
}

export type TurnTimerSetting = 0 | 30 | 60 | 90 | 120;

export interface GameState {
  boardState: BoardState;
  players: Record<string, Player>;
  turnInfo: TurnInfo;
  activeTrades?: Record<string, ActiveTrade>;
  loaded: boolean;
}

// ---- Trade / open-market payloads ----

// Sent by the client when listing a property on the open market.
export interface SaleInfo {
  tileID: number;
  playerId: string;
  price: number;
}
