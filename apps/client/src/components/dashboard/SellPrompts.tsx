import { useContext, useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { tileState } from '@monopoly/shared';
import stateContext from '../../internal';
import sellPromptContext from '../../sellPromptContext';
import { useModalMotion } from './useModalMotion';

// Owner-initiated open market sale dialog, driven by sellPromptContext.
// Dismissible by clicking the backdrop or the ❌.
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

  const removeSellPropPrompt = () => {
    setOpenSale(false);
  };

  return (
    <AnimatePresence>
      {state.loaded && openSale
        ? (
          <motion.div
            key="open-sale-modal"
            className="modal__overlay"
            role="presentation"
            onClick={removeSellPropPrompt}
            {...backdropMotion}
          >
            <motion.article
              className="modal__card open-market__sell-toast"
              role="presentation"
              onClick={e => e.stopPropagation()}
              {...modalMotion}
            >
              <h3 role="presentation" className="open-market__sell-toast__close" onClick={removeSellPropPrompt}>❌</h3>
              <h3 className="open-market__sell-toast__title">
                Продать
                {' '}
                {tileState[openSale.tileID].streetName}
                {' '}
                за:
              </h3>
              <form
                onSubmit={e => {
                  e.preventDefault();
                  if (openSale) {
                    socketFunctions.putOpenMarket({ ...openSale, price: priceInput });
                  }
                  setPriceInput(0);
                  setOpenSale(false);
                }}
                className="open-market__sell-toast__form"
              >
                <label htmlFor="open-sale-price">Укажите цену продажи ($):</label>
                <div className="open-market__sell-toast__input--container">
                  <input
                    id="open-sale-price"
                    className="open-market__sell-toast__input"
                    value={Number.isFinite(priceInput) && priceInput > 0 ? priceInput : ''}
                    onChange={e => setPriceInput(parseInt(e.target.value, 10) || 0)}
                    type="number"
                    min="1"
                    autoFocus
                  />
                  <button className="open-market__sell-toast__button" type="submit">На рынок</button>
                </div>
              </form>
            </motion.article>
          </motion.div>
        )
        : null}
    </AnimatePresence>
  );
}
