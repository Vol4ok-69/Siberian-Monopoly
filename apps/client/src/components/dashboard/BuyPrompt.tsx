import { useContext, useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { BLACK_FRIDAY_DISCOUNT, tileState } from '@monopoly/shared';
import stateContext from '../../internal';
import { useModalMotion } from './useModalMotion';
import '../style/GuideModal.css';
import '../style/ModalPanels.css';

// Offered to the current player when they land on an unowned property: buy it at
// list price (respecting Black Friday discount), or send it to auction. `tokenArrived`
// lets Dashboard hold the prompt until the player's token has finished walking.
export default function BuyPrompt({ tokenArrived }: { tokenArrived: boolean }) {
  const { state, socketFunctions, playerId } = useContext(stateContext);
  const { backdropMotion, modalMotion } = useModalMotion();
  const [submitting, setSubmitting] = useState(false);
  const myPlayer = typeof playerId === 'string' ? state.players[playerId] : undefined;

  const show = state.loaded
    && state.boardState.currentPlayer.id === playerId
    && state.turnInfo.canBuyProp
    && tokenArrived;

  useEffect(() => {
    setSubmitting(false);
  }, [state, show]);

  useEffect(() => {
    if (!submitting) return undefined;
    const timer = window.setTimeout(() => setSubmitting(false), 2000);
    return () => window.clearTimeout(timer);
  }, [submitting]);

  const tile = myPlayer ? tileState[myPlayer.currentTile] : undefined;
  const isBlackFriday = state.boardState.activeGlobalEvent?.type === 'black_friday';
  const basePrice = tile?.price;
  const effectivePrice = typeof basePrice === 'number'
    ? (isBlackFriday ? Math.floor(basePrice * (1 - BLACK_FRIDAY_DISCOUNT)) : basePrice)
    : undefined;
  const canAfford = typeof effectivePrice === 'number' && myPlayer
    ? myPlayer.accountBalance >= effectivePrice
    : false;

  return (
    <AnimatePresence>
      {show ? (
        <motion.div key="buy-modal" className="guide-backdrop" {...backdropMotion}>
          <motion.div
            className="guide-modal modal-panel--compact"
            role="dialog"
            aria-modal="true"
            aria-label="Покупка компании"
            {...modalMotion}
          >
            <div className="guide-header">
              <h2 className="guide-header__title">
                {tile ? tile.streetName : 'Покупка компании'}
              </h2>
              {typeof effectivePrice === 'number' ? (
                <span className="guide-badge guide-badge--good">
                  {isBlackFriday ? `$${effectivePrice} (-30%)` : `$${effectivePrice}`}
                </span>
              ) : null}
            </div>

            <div className="guide-body">
              <div className="guide-item">
                <p className="guide-item__text">
                  {tile && typeof effectivePrice === 'number'
                    ? `Купить «${tile.streetName}» за $${effectivePrice} или отправить компанию на аукцион?`
                    : 'Купить эту компанию или отправить её на аукцион?'}
                </p>
              </div>

              <div className="modal-actions">
                <button
                  className="modal-btn-primary"
                  type="button"
                  disabled={!canAfford || submitting}
                  onClick={() => {
                    if (!canAfford || submitting) return;
                    setSubmitting(true);
                    socketFunctions.buyProperty();
                  }}
                >
                  {canAfford ? 'Купить' : 'Недостаточно средств'}
                </button>
                <button
                  className="modal-btn-danger"
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    if (submitting) return;
                    setSubmitting(true);
                    socketFunctions.declineProperty();
                  }}
                >
                  На аукцион
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
