import { useContext, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { tileState, colorGroups, calculateBookmakerBet } from '@monopoly/shared';
import stateContext from '../../internal';
import { useModalMotion } from './useModalMotion';

export default function BookmakerPrompt() {
  const { state, socketFunctions, playerId } = useContext(stateContext);
  const { backdropMotion, modalMotion } = useModalMotion();
  const [selectedSum, setSelectedSum] = useState<number>(7);

  const myPlayer = typeof playerId === 'string' ? state.players[playerId] : undefined;
  const show = state.loaded
    && state.boardState.currentPlayer.id === playerId
    && Boolean(state.turnInfo.pendingBookmakerBet)
    && !state.turnInfo.pendingDebtResolution;

  if (!show || !myPlayer) return null;

  const currentTile = myPlayer.currentTile;
  const tile = tileState[currentTile];
  const owned = state.boardState.ownedProps[currentTile];
  const group = tile?.color ? colorGroups[tile.color] : undefined;
  const hasMonopoly = Boolean(
    owned && group && group.every((t) => state.boardState.ownedProps[t]?.id === owned.id),
  );
  const betAmount = calculateBookmakerBet(hasMonopoly, owned?.houses ?? 0);

  return (
    <AnimatePresence>
      <motion.div key="bookmaker-modal" className="modal__overlay" {...backdropMotion}>
        <motion.div className="modal__card" {...modalMotion}>
          <h3 className="open-market__sell-toast__title">
            {`Обязательная ставка: ${tile?.streetName ?? 'Букмекер'}`}
          </h3>
          <p style={{ margin: '8px 0', fontSize: '14px', color: '#555' }}>
            {`Размер обязательной ставки: $${betAmount}. Выигрыш: $${betAmount * 2}.`}
          </p>
          <p style={{ margin: '8px 0', fontSize: '14px' }}>
            Выберите прогнозируемую сумму двух кубиков (2–12):
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', justifyContent: 'center', margin: '12px 0' }}>
            {[2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((num) => (
              <button
                key={num}
                type="button"
                style={{
                  padding: '6px 10px',
                  borderRadius: '4px',
                  border: selectedSum === num ? '2px solid #2196f3' : '1px solid #ccc',
                  background: selectedSum === num ? '#e3f2fd' : '#fff',
                  cursor: 'pointer',
                  fontWeight: selectedSum === num ? 'bold' : 'normal',
                }}
                onClick={() => setSelectedSum(num)}
              >
                {num}
              </button>
            ))}
          </div>
          <section className="center__dashboard__button__purchase">
            <button
              className="button__purchase--yes"
              type="button"
              onClick={() => socketFunctions.placeBookmakerBet(selectedSum)}
            >
              {`Поставить на ${selectedSum}`}
            </button>
          </section>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
