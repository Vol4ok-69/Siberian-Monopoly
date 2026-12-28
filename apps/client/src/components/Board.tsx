import {
  useState,
  useEffect,
  useContext,
  useReducer,
  useMemo,
  useRef,
} from 'react';
import './style/Board.css';
import stateContext from '../internal';
import displayPositionsContext from '../displayPositionsContext';
import useSteppedPositions from '../useSteppedPositions';
import Tile from './Tile';
import BoardTokensOverlay from './BoardTokensOverlay';
import { tileState } from '@monopoly/shared';
import Dice from './Dice';
import Log from './Log';
import Dashboard from './Dashboard';
import MarketPlace from './MarketPlace';
import GameHud from './GameHud';
import cardFlipContext, { type CardFlipAction, type CardFlipItem } from '../cardFlipContext';
import inspectedPlayerContext from '../inspectedPlayerContext';
import sellPromptContext from '../sellPromptContext';
import type { SalePrompt } from '../types';

const initialCardFlips: CardFlipItem[] = tileState.map((_, id) => ({ id, clicked: false }));

const reducer = (state: CardFlipItem[], action: CardFlipAction): CardFlipItem[] => {
  switch (action.type) {
    case 'FLIP_CARD':
      return [...action.payload];
    default:
      return state;
  }
};

function Board() {
  const [cardsBack, dispatch] = useReducer(reducer, initialCardFlips);
  const { playerId, state } = useContext(stateContext);
  const boardRef = useRef<HTMLElement | null>(null);

  // Authoritative tile per player, from the server. The stepper walks the shown
  // positions toward these one tile at a time.
  const actualPositions = useMemo(() => {
    const positions: Record<string, number> = {};
    Object.keys(state.players).forEach((key) => {
      positions[key] = state.players[key].currentTile;
    });
    return positions;
  }, [state.players]);
  const displayPositions = useSteppedPositions(actualPositions);

  const tiles = tileState;
  const [openSale, setOpenSale] = useState<SalePrompt | false>(false);
  const [inspectedPlayerId, setInspectedPlayerId] = useState<string | null>(null);

  // Clear inspected player if the game resets or the player leaves/goes bankrupt.
  useEffect(() => {
    if (inspectedPlayerId === null) return;
    if (!state.boardState.gameStarted || !state.players[inspectedPlayerId]) {
      setInspectedPlayerId(null);
    }
  }, [inspectedPlayerId, state.boardState.gameStarted, state.players]);

  // Clear player inspection on Escape (unless a modal dialog is open).
  useEffect(() => {
    if (inspectedPlayerId === null) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (document.querySelector('[role="dialog"]')) return;
      setInspectedPlayerId(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inspectedPlayerId]);

  // Unflip any open card when the user clicks anywhere that isn't a tile or the
  // flipped card itself (e.g. the centre panel, dashboard, log).
  useEffect(() => {
    const anyFlipped = cardsBack.some(card => card.clicked);
    if (!anyFlipped) return undefined;
    const onDocumentClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && target.closest('.Tile, .tile-back--container, .player-inspector')) return;
      dispatch({
        type: 'FLIP_CARD',
        payload: cardsBack.map(card => (card.clicked ? { ...card, clicked: false } : card)),
      });
    };
    document.addEventListener('click', onDocumentClick);
    return () => document.removeEventListener('click', onDocumentClick);
  }, [cardsBack]);

  const handlePutOpenMarket = (tileID: number) => {
    if (typeof playerId === 'string') setOpenSale({ tileID, playerId });
  };

  return (
    <sellPromptContext.Provider value={{
      handlePutOpenMarket,
      openSale,
      setOpenSale,
    }}
    >
      <cardFlipContext.Provider value={{ cardsBack, dispatch }}>
        <inspectedPlayerContext.Provider value={{ inspectedPlayerId, setInspectedPlayerId }}>
          <displayPositionsContext.Provider value={displayPositions}>
            <section className="Board" ref={boardRef}>
              {
                tiles.map((tile, index) => {
                  if (index === 0) {
                    return <Tile key={index} position="tile__start" id={index} tile={tile} />;
                  }
                  if (index > 0 && index <= 10) {
                    return <Tile key={index} position="tile__horizontal--bottom" id={index} tile={tile} />;
                  }
                  if (index >= 11 && index <= 19) {
                    return <Tile key={index} position="tile__vertical--left" id={index} tile={tile} />;
                  }
                  if (index >= 20 && index <= 30) {
                    return <Tile key={index} position="tile__horizontal--top" id={index} tile={tile} />;
                  }
                  if (index >= 31 && index <= 39) {
                    return <Tile key={index} position="tile__vertical--right" id={index} tile={tile} />;
                  }
                  return null;
                })
              }
              <section className="center">
                <GameHud />
                <div className="center__body">
                  <Dice />
                  <Log />
                  <MarketPlace />
                  <Dashboard />
                </div>
              </section>
              <BoardTokensOverlay boardRef={boardRef} />
            </section>
          </displayPositionsContext.Provider>
        </inspectedPlayerContext.Provider>
      </cardFlipContext.Provider>
    </sellPromptContext.Provider>
  );
}

export default Board;
