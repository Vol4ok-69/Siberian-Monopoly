import {
  useContext,
  useEffect,
  useMemo,
  useState,
  type RefObject,
} from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import stateContext from '../internal';
import displayPositionsContext from '../displayPositionsContext';

interface TileRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

// Compute the 11x11 CSS grid slot (row, col) 0-indexed for board tile index 0..39.
const getGridSlot = (tileIndex: number): { row: number; col: number } => {
  if (tileIndex >= 0 && tileIndex <= 10) {
    return { row: 10, col: 10 - tileIndex };
  }
  if (tileIndex >= 11 && tileIndex <= 19) {
    return { row: 10 - (tileIndex - 10), col: 0 };
  }
  if (tileIndex >= 20 && tileIndex <= 30) {
    return { row: 0, col: tileIndex - 20 };
  }
  return { row: tileIndex - 30, col: 10 };
};

// Offsets inside a tile when multiple tokens share the same cell.
const getTokenOffset = (slotIndex: number, total: number, spread: number): { dx: number; dy: number } => {
  if (total <= 1) return { dx: 0, dy: 0 };
  if (total === 2) {
    return { dx: slotIndex === 0 ? -spread * 0.6 : spread * 0.6, dy: 0 };
  }
  if (total <= 4) {
    const col = slotIndex % 2;
    const row = Math.floor(slotIndex / 2);
    return {
      dx: (col === 0 ? -1 : 1) * spread * 0.58,
      dy: (row === 0 ? -1 : 1) * spread * 0.58,
    };
  }
  const angle = (slotIndex / total) * Math.PI * 2 - Math.PI / 2;
  return {
    dx: Math.cos(angle) * spread * 0.85,
    dy: Math.sin(angle) * spread * 0.85,
  };
};

interface BoardTokensOverlayProps {
  boardRef: RefObject<HTMLElement | null>;
}

// Renders every player's token in a dedicated overlay layer above the entire `.Board`
// so tokens are never clipped by tile `overflow: hidden` or trapped in local stacking contexts.
export default function BoardTokensOverlay({ boardRef }: BoardTokensOverlayProps) {
  const { state } = useContext(stateContext);
  const displayPositions = useContext(displayPositionsContext);
  const reduced = useReducedMotion() ?? false;
  const [boardSize, setBoardSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const [tileRects, setTileRects] = useState<Record<number, TileRect>>({});

  useEffect(() => {
    const measure = () => {
      const boardEl = boardRef.current;
      if (!boardEl) return;
      const boardRect = boardEl.getBoundingClientRect();
      if (boardRect.width === 0 || boardRect.height === 0) return;

      setBoardSize({ width: boardRect.width, height: boardRect.height });

      const nextRects: Record<number, TileRect> = {};
      for (let i = 0; i < 40; i += 1) {
        const tileEl = boardEl.querySelector<HTMLElement>(`.tile${i}`);
        if (tileEl) {
          nextRects[i] = {
            x: tileEl.offsetLeft,
            y: tileEl.offsetTop,
            width: tileEl.offsetWidth,
            height: tileEl.offsetHeight,
          };
        }
      }
      setTileRects(nextRects);
    };

    measure();
    const boardEl = boardRef.current;
    let observer: ResizeObserver | undefined;
    if (boardEl && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(measure);
      observer.observe(boardEl);
    }
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [boardRef]);

  const tokenSize = useMemo(() => {
    const minSide = Math.min(window.innerWidth || boardSize.width, window.innerHeight || boardSize.height);
    if (minSide <= 0) return 22;
    return Math.max(16, Math.min(34, minSide * 0.025));
  }, [boardSize.width, boardSize.height]);

  const groupedByTile = useMemo(() => {
    const groups: Record<number, string[]> = {};
    Object.keys(state.players).forEach((playerKey) => {
      const tileId = displayPositions[playerKey] ?? state.players[playerKey].currentTile;
      if (!groups[tileId]) groups[tileId] = [];
      groups[tileId].push(playerKey);
    });
    return groups;
  }, [state.players, displayPositions]);

  const getTileRect = (tileId: number): TileRect => {
    const measured = tileRects[tileId];
    if (measured && measured.width > 0 && measured.height > 0) return measured;
    const cellW = boardSize.width / 11;
    const cellH = boardSize.height / 11;
    const { row, col } = getGridSlot(tileId);
    return {
      x: col * cellW,
      y: row * cellH,
      width: cellW,
      height: cellH,
    };
  };

  if (boardSize.width === 0 || boardSize.height === 0) return null;

  const currentPlayerId = state.boardState.currentPlayer.id;

  return (
    <div className="board-tokens-overlay" aria-hidden="true">
      {Object.keys(state.players).map((playerKey) => {
        const player = state.players[playerKey];
        const displayTile = displayPositions[playerKey] ?? player.currentTile;
        const group = groupedByTile[displayTile] ?? [playerKey];
        const slotIndex = Math.max(0, group.indexOf(playerKey));
        const rect = getTileRect(displayTile);
        const spread = Math.min(rect.width, rect.height) * 0.28;
        const { dx, dy } = getTokenOffset(slotIndex, group.length, spread);

        const x = rect.x + rect.width / 2 - tokenSize / 2 + dx;
        const y = rect.y + rect.height / 2 - tokenSize / 2 + dy;
        const isMoving = displayTile !== player.currentTile;
        const isCurrent = state.boardState.gameStarted && playerKey === currentPlayerId;
        const isHighlighted = isMoving || isCurrent;

        return (
          <motion.div
            key={playerKey}
            className={`player__token player__token--overlay${isHighlighted ? ' player__token--active' : ''}`}
            style={{
              backgroundColor: player.color,
              width: `${tokenSize}px`,
              height: `${tokenSize}px`,
              zIndex: isMoving ? 43 : (isCurrent ? 42 : 41),
            }}
            initial={false}
            animate={{ x, y }}
            transition={reduced
              ? { duration: 0 }
              : { type: 'tween', ease: 'easeInOut', duration: 0.17 }}
          >
            <span className="player__token-initial">
              {player.name.slice(0, 1).toUpperCase()}
            </span>
          </motion.div>
        );
      })}
    </div>
  );
}
