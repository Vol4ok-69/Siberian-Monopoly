import { useContext } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { tileState } from '@monopoly/shared';
import stateContext from '../../internal';
import { useModalMotion } from './useModalMotion';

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

  return (
    <AnimatePresence>
      {show
        ? (
          <motion.div key="buy-modal" className="modal__overlay" {...backdropMotion}>
            <motion.div className="modal__card" {...modalMotion}>
              {myPlayer && tileState[myPlayer.currentTile]
                ? (
                  <h3 className="open-market__sell-toast__title">
                    {`Купить ${tileState[myPlayer.currentTile].streetName} за $${tileState[myPlayer.currentTile].price}?`}
                  </h3>
                )
                : <h3 className="open-market__sell-toast__title">Купить эту собственность?</h3>}
              <section className="center__dashboard__button__purchase">
                <button className="button__purchase--yes" type="button" onClick={() => socketFunctions.buyProperty()}>
                  Купить
                </button>
                <button className="button__purchase--no" type="button" onClick={() => socketFunctions.declineProperty()}>
                  На аукцион
                </button>
              </section>
            </motion.div>
          </motion.div>
        )
        : null}
    </AnimatePresence>
  );
}
