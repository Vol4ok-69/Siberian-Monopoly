// End-to-end typed Socket.IO event contracts. The server types its `Server` with
// these and the client types its `Socket`, so every emit/listener is checked
// against the same definitions.

import type {
  GameState,
  SaleInfo,
  TurnTimerSetting,
  LoanTerm,
  ActiveTrade,
  GlobalEventNotification,
  RareTraitNotification,
  AccelerationNotification,
  ChatMessage,
} from './types';

export interface SendWhisperPayload {
  recipientId: string;
  message: string;
}

export interface CyberattackContributionPayload {
  amount: number;
}

export interface ReconnectPlayerPayload {
  sessionToken: string;
  roomId: string;
}

export interface SessionAssignedPayload {
  sessionToken: string;
  playerId: string;
  roomId: string;
}

export interface CreateTradeOfferPayload {
  targetPlayerId: string;
  offeredMoney: number;
  offeredPropertyIndices: number[];
  requestedMoney: number;
  requestedPropertyIndices: number[];
  isDebtBuyout?: boolean;
}

export interface CounterTradeOfferPayload {
  tradeId: string;
  // Semantics match ActiveTrade: `offered*` = from initiatorId, `requested*` = from targetId.
  offeredMoney: number;
  offeredPropertyIndices: number[];
  requestedMoney: number;
  requestedPropertyIndices: number[];
}

export type TradeOfferDetails = ActiveTrade;

export interface TradeResolutionDetails {
  tradeId: string;
  status: 'accepted' | 'declined' | 'expired';
  initiatorId: string;
  targetId: string;
  isDebtBuyout?: boolean;
  reason?: string;
}

export interface MiniDiceResultPayload {
  kind: 'bookmaker' | 'casino';
  playerId: string;
  playerName: string;
  dice: number[];
  targetLabel: string;
  won: boolean;
  cancelled?: boolean;
  summary: string;
}

export interface ServerToClientEvents {
  update: (state: GameState) => void;
  'trade requested': (offer: TradeOfferDetails) => void;
  'trade resolved': (result: TradeResolutionDetails) => void;
  'session assigned': (payload: SessionAssignedPayload) => void;
  'global event started': (event: GlobalEventNotification) => void;
  'rare trait triggered': (notification: RareTraitNotification) => void;
  'acceleration warning': (warning: AccelerationNotification) => void;
  'chat message': (msg: ChatMessage) => void;
  'mini dice result': (payload: MiniDiceResultPayload) => void;
}

export interface BookmakerBetPayload {
  targetSum: number; // 2..12
}

export interface TakeLoanPayload {
  amount: number;
  term: LoanTerm;
}

export type RestActionPayload =
  | { action: 'kubyshka' }
  | { action: 'casino'; chosenNumbers: (1 | 2 | 3 | 4 | 5 | 6)[] }
  | { action: 'portal_generate'; poolSize: number }
  | { action: 'portal_select'; targetTileIndex: number }
  | { action: 'buyout'; tileIndex: number };

export interface ClientToServerEvents {
  'new player': (name: string, roomId: string) => void;
  'start game': (payload?: string | { turnDuration?: TurnTimerSetting }) => void;
  'restart game': () => void;
  'select color': (color: string) => void;
  'host force skip': (targetPlayerId: string) => void;
  'host kick player': (targetPlayerId: string) => void;
  'set turn timer': (duration: TurnTimerSetting) => void;
  'send chat': (message: string) => void;
  'send whisper': (payload: SendWhisperPayload) => void;
  // The server rolls the dice, moves the player, and resolves the tile it lands
  // on — clients no longer generate dice or drive movement (anti-cheat).
  'roll dice': () => void;
  'pay rent': () => void;
  'buy property': (payload: boolean) => void;
  'put on open market': (saleInfo: SaleInfo) => void;
  'make sale': (item: string) => void;
  'remove sale': (item: string) => void;
  // Building / mortgaging (property owner only).
  'build house': (tileID: number) => void;
  'sell house': (tileID: number) => void;
  'mortgage property': (tileID: number) => void;
  'unmortgage property': (tileID: number) => void;
  // Jail actions (current player only, while jailed).
  'pay bail': () => void;
  'use jail card': () => void;
  // The current player declined to buy the tile they landed on — auction it.
  'decline property': () => void;
  // Auction participation (current turn player in sequential auction).
  'place bid': () => void;
  'pass bid': () => void;
  // Mandatory bet at a bookmaker (predicting dice sum 2..12).
  'bookmaker bet': (payload: BookmakerBetPayload) => void;
  // Banking credit system.
  'take loan': (payload: TakeLoanPayload) => void;
  'repay loan': () => void;
  // Rest cell (#21) 4 mutually exclusive actions.
  'rest action': (payload: RestActionPayload) => void;
  // Complex trade offers, counter-offers, and debt resolution.
  'trade offer': (payload: CreateTradeOfferPayload) => void;
  'trade counter': (payload: CounterTradeOfferPayload) => void;
  'trade accept': (tradeId: string) => void;
  'trade decline': (tradeId: string) => void;
  'pay debt': () => void;
  'declare bankruptcy': () => void;
  // Global events & session reconnection.
  'cyberattack contribute': (payload: CyberattackContributionPayload) => void;
  'reconnect player': (payload: ReconnectPlayerPayload) => void;
}

// Inter-server events (unused here) + per-socket data placeholder.
export type InterServerEvents = Record<string, never>;

export interface SocketData {
  roomId?: string;
  playerId?: string;
}
