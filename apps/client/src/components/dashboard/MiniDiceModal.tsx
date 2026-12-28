import { useContext, useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import type { MiniDiceResultPayload } from '@monopoly/shared';
import stateContext from '../../internal';
import DieCube from '../DieCube';
import { useModalMotion } from './useModalMotion';
import '../style/GuideModal.css';
import '../style/ModalPanels.css';

export default function MiniDiceModal() {
  const { socket } = useContext(stateContext);
  const reduced = useReducedMotion() ?? false;
  const { backdropMotion, modalMotion } = useModalMotion();

  const [payload, setPayload] = useState<MiniDiceResultPayload | null>(null);
  const [spins, setSpins] = useState(0);
  const [revealed, setRevealed] = useState(false);

  const revealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimers = () => {
    if (revealTimerRef.current) {
      clearTimeout(revealTimerRef.current);
      revealTimerRef.current = null;
    }
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const close = () => {
    clearTimers();
    setPayload(null);
    setRevealed(false);
  };

  useEffect(() => {
    const onResult = (data: MiniDiceResultPayload) => {
      clearTimers();
      setPayload(data);
      setRevealed(reduced);
      setSpins((prev) => prev + 2);

      const revealDelay = reduced ? 0 : 700;
      revealTimerRef.current = setTimeout(() => {
        setRevealed(true);
        closeTimerRef.current = setTimeout(() => {
          setPayload(null);
          setRevealed(false);
        }, 3500);
      }, revealDelay);
    };

    socket.on('mini dice result', onResult);
    return () => {
      socket.off('mini dice result', onResult);
      clearTimers();
    };
  }, [socket, reduced]);

  useEffect(() => {
    if (!payload) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        clearTimers();
        setPayload(null);
        setRevealed(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [payload]);

  const badgeInfo = payload?.cancelled
    ? { label: 'Ставка отменена', cls: 'guide-badge guide-badge--warn' }
    : payload?.won
      ? { label: 'Выигрыш', cls: 'guide-badge guide-badge--good' }
      : { label: 'Проигрыш', cls: 'guide-badge guide-badge--danger' };

  return (
    <AnimatePresence>
      {payload ? (
        <motion.div
          key="mini-dice-modal"
          className="guide-backdrop guide-backdrop--minidice"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) close();
          }}
          {...backdropMotion}
        >
          <motion.div
            className="guide-modal modal-panel--compact"
            role="dialog"
            aria-modal="true"
            aria-label={payload.kind === 'bookmaker' ? 'Бросок букмекера' : 'Бросок в Казино'}
            onClick={(e) => e.stopPropagation()}
            {...modalMotion}
          >
            <div className="guide-header">
              <h2 className="guide-header__title">
                {payload.kind === 'bookmaker'
                  ? `Букмекер: ${payload.playerName}`
                  : `Казино: ${payload.playerName}`}
              </h2>
              <button
                type="button"
                className="guide-close-btn"
                aria-label="Закрыть"
                onClick={close}
              >
                ×
              </button>
            </div>

            <div className="guide-body" style={{ textAlign: 'center' }}>
              <div className="dice__cubes" style={{ margin: '12px 0 16px' }}>
                {payload.dice.map((val, idx) => (
                  <DieCube
                    key={idx}
                    value={val}
                    spins={spins + idx}
                    reduced={reduced}
                  />
                ))}
              </div>

              {revealed ? (
                <div className="guide-item">
                  <div className="guide-item__head" style={{ justifyContent: 'center' }}>
                    <span className="guide-badge guide-badge--purple">{payload.targetLabel}</span>
                    <span className={badgeInfo.cls}>{badgeInfo.label}</span>
                  </div>
                  <p className="guide-item__text" style={{ marginTop: '6px', fontWeight: 600 }}>
                    {payload.summary}
                  </p>
                </div>
              ) : (
                <p className="guide-note">Кубики вращаются...</p>
              )}

              <div className="modal-actions">
                <button type="button" className="modal-btn-primary" onClick={close}>
                  Ок
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
