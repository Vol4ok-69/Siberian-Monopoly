import { useContext } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import stateContext from '../../internal';
import { useModalMotion } from './useModalMotion';
import '../style/GuideModal.css';
import '../style/ModalPanels.css';

// Game-over modal announcing the last player standing, tinted with their colour.
export default function WinnerBanner() {
  const { state } = useContext(stateContext);
  const { backdropMotion, modalMotion } = useModalMotion();

  return (
    <AnimatePresence>
      {state.loaded && state.boardState.winner ? (
        <motion.div key="winner-modal" className="guide-backdrop guide-backdrop--winner" {...backdropMotion}>
          <motion.div
            className="guide-modal modal-panel--compact"
            role="dialog"
            aria-modal="true"
            aria-label="Игра окончена"
            {...modalMotion}
          >
            <div className="guide-header">
              <h2 className="guide-header__title">🏆 Игра окончена!</h2>
            </div>
            <div className="guide-body" style={{ textAlign: 'center' }}>
              <div className="guide-item">
                <p className="guide-item__text">Победитель партии</p>
                <p
                  className="guide-header__title"
                  style={{ color: state.boardState.winner.color, fontSize: '24px', marginTop: '6px' }}
                >
                  {state.boardState.winner.name}
                </p>
              </div>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
