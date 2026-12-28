import { useContext, useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { tileState } from '@monopoly/shared';
import stateContext from '../../internal';
import sellPromptContext from '../../sellPromptContext';
import { useModalMotion } from './useModalMotion';
import '../style/GuideModal.css';
import '../style/ModalPanels.css';

// Owner-initiated open market sale dialog, driven by sellPromptContext.
// Dismissible by clicking the backdrop, the × button, or pressing Escape.
export default function SellPrompts() {
  const { state, socketFunctions } = useContext(stateContext);
  const { openSale, setOpenSale } = useContext(sellPromptContext);
  const { backdropMotion, modalMotion } = useModalMotion();
  const [priceInput, setPriceInput] = useState(0);

  useEffect(() => {
    if (openSale) {
      setPriceInput(tileState[openSale.tileID]?.price ?? 0);
    }
  }, [openSale]);

  useEffect(() => {
    if (!openSale) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenSale(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openSale, setOpenSale]);

  const removeSellPropPrompt = () => {
    setOpenSale(false);
  };

  return (
    <AnimatePresence>
      {state.loaded && openSale ? (
        <motion.div
          key="open-sale-modal"
          className="guide-backdrop guide-backdrop--aux"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) removeSellPropPrompt();
          }}
          {...backdropMotion}
        >
          <motion.article
            className="guide-modal modal-panel--compact"
            role="dialog"
            aria-modal="true"
            aria-label="Выставить на открытый рынок"
            onClick={(e) => e.stopPropagation()}
            {...modalMotion}
          >
            <div className="guide-header">
              <h2 className="guide-header__title">
                {`Продажа: ${tileState[openSale.tileID].streetName}`}
              </h2>
              <button
                type="button"
                className="guide-close-btn"
                aria-label="Закрыть"
                onClick={removeSellPropPrompt}
              >
                ×
              </button>
            </div>

            <div className="guide-body">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (openSale && priceInput > 0) {
                    socketFunctions.putOpenMarket({ ...openSale, price: priceInput });
                  }
                  setPriceInput(0);
                  setOpenSale(false);
                }}
              >
                <div className="guide-item">
                  <label className="trade-field-label" htmlFor="open-sale-price">
                    Укажите цену продажи ($)
                    <input
                      id="open-sale-price"
                      className="trade-input"
                      value={Number.isFinite(priceInput) && priceInput > 0 ? priceInput : ''}
                      onChange={(e) => setPriceInput(parseInt(e.target.value, 10) || 0)}
                      type="number"
                      min="1"
                      autoFocus
                    />
                  </label>
                </div>

                <div className="modal-actions">
                  <button
                    className="modal-btn-primary"
                    type="submit"
                    disabled={!(priceInput > 0)}
                  >
                    На рынок
                  </button>
                  <button
                    className="modal-btn-secondary"
                    type="button"
                    onClick={removeSellPropPrompt}
                  >
                    Отмена
                  </button>
                </div>
              </form>
            </div>
          </motion.article>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
