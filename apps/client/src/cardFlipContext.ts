import { createContext, type Dispatch } from 'react';

export interface CardFlipItem {
  id: number;
  clicked: boolean;
}

export interface CardFlipAction {
  type: 'FLIP_CARD';
  payload: CardFlipItem[];
}

export interface CardFlipContextValue {
  cardsBack: CardFlipItem[];
  dispatch: Dispatch<CardFlipAction>;
}

const cardFlipContext = createContext<CardFlipContextValue>({} as CardFlipContextValue);
export default cardFlipContext;
