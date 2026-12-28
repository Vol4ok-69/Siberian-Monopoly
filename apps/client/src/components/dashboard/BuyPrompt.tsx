import { useContext } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { tileState } from '@monopoly/shared';
import stateContext from '../../internal';
import { useModalMotion } from './useModalMotion';
import '../style/GuideModal.css';
import '../style/ModalPanels.css';

// Offered to the current player when they land on an unowned property: buy it at
// list price, or send it to auction. `tokenArrived` lets Dashboard hold the
// prompt until the player's token has finished walking to the landing tile.
export default function BuyPrompt({ tokenArrived }: { tokenArrived: boolean }) {
  const { state, socketFunctions, playerId } = useContext(stateContext);
  const { backdropMotion, modalMotion } = useModalMotion();
  const myPlayer = typeof playerId === 'string' ? state.players[playerId] : undefined;

  const show = state.loaded
    && state.boardState.currentPlayer.id === playerId
    && state.turnInfo.canBuyProp
    && tokenArrived;

  const tile = myPlayer ? tileState[myPlayer.currentTile] : undefined;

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
              {tile && typeof tile.price === 'number' ? (
                <span className="guide-badge guide-badge--good">{`$${tile.price}`}</span>
              ) : null}
            </div>

            <div className="guide-body">
              <div className="guide-item">
                <p className="guide-item__text">
                  {tile
                    ? `Купить «${tile.streetName}» за $${tile.price} или отправить компанию на аукцион?`
                    : 'Купить эту компанию или отправить её на аукцион?'}
                </p>
              </div>

              <div className="modal-actions">
                <button
                  className="modal-btn-primary"
                  type="button"
                  onClick={() => socketFunctions.buyProperty()}
                >
                  Купить
                </button>
                <button
                  className="modal-btn-danger"
                  type="button"
                  onClick={() => socketFunctions.declineProperty()}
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
