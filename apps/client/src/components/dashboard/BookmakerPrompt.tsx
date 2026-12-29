import { useContext, useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { tileState, colorGroups, calculateBookmakerBet } from '@monopoly/shared';
import stateContext from '../../internal';
import { useModalMotion } from './useModalMotion';
import '../style/GuideModal.css';
import '../style/ModalPanels.css';

export default function BookmakerPrompt({ tokensSettled = true }: { tokensSettled?: boolean }) {
  const { state, socketFunctions, playerId } = useContext(stateContext);
  const { backdropMotion, modalMotion } = useModalMotion();
  const [selectedSum, setSelectedSum] = useState<number>(7);
  const [submitting, setSubmitting] = useState(false);

  const myPlayer = typeof playerId === 'string' ? state.players[playerId] : undefined;
  const show = state.loaded
    && state.boardState.currentPlayer.id === playerId
    && Boolean(state.turnInfo.pendingBookmakerBet)
    && !state.turnInfo.pendingDebtResolution
    && tokensSettled
    && Boolean(myPlayer);

  useEffect(() => {
    setSubmitting(false);
  }, [state, show]);

  useEffect(() => {
    if (!submitting) return undefined;
    const timer = window.setTimeout(() => setSubmitting(false), 2000);
    return () => window.clearTimeout(timer);
  }, [submitting]);

  const currentTile = myPlayer?.currentTile ?? 0;
  const tile = tileState[currentTile];
  const owned = state.boardState.ownedProps[currentTile];
  const group = tile?.color ? colorGroups[tile.color] : undefined;
  const hasMonopoly = Boolean(
    owned && group && group.every((t) => state.boardState.ownedProps[t]?.id === owned.id),
  );
  const betAmount = calculateBookmakerBet(hasMonopoly, owned?.houses ?? 0);

  return (
    <AnimatePresence>
      {show ? (
        <motion.div key="bookmaker-modal" className="guide-backdrop" {...backdropMotion}>
          <motion.div
            className="guide-modal modal-panel--compact"
            role="dialog"
            aria-modal="true"
            aria-label="Обязательная ставка у букмекера"
            {...modalMotion}
          >
            <div className="guide-header">
              <h2 className="guide-header__title">
                {`Ставка: ${tile?.streetName ?? 'Букмекер'}`}
              </h2>
              <span className="guide-badge guide-badge--warn">{`$${betAmount}`}</span>
            </div>

            <div className="guide-body">
              <div className="guide-item">
                <p className="guide-item__text">
                  {`Обязательная ставка: $${betAmount}. При точном попадании выигрыш составит $${betAmount * 2}.`}
                </p>
                <p className="guide-item__text" style={{ marginTop: '8px', fontWeight: 600 }}>
                  Выберите прогнозируемую сумму двух кубиков (2–12):
                </p>
                <div className="guide-filter-group" style={{ marginTop: '8px' }}>
                  {[2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((num) => (
                    <button
                      key={num}
                      type="button"
                      className={`guide-chip${selectedSum === num ? ' guide-chip--active' : ''}`}
                      onClick={() => setSelectedSum(num)}
                    >
                      {num}
                    </button>
                  ))}
                </div>
              </div>

              <div className="modal-actions">
                <button
                  className="modal-btn-primary"
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    if (submitting) return;
                    setSubmitting(true);
                    socketFunctions.placeBookmakerBet(selectedSum);
                  }}
                >
                  {`Поставить на ${selectedSum}`}
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
