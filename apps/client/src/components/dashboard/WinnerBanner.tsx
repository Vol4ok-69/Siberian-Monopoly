import { useContext } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { tileState } from '@monopoly/shared';
import stateContext from '../../internal';
import { formatMoney } from './format';
import { useModalMotion } from './useModalMotion';
import '../style/GuideModal.css';
import '../style/ModalPanels.css';

const formatDuration = (startMs?: number, endMs?: number): string => {
  if (typeof startMs !== 'number' || typeof endMs !== 'number' || endMs < startMs) {
    return '00:00';
  }
  const totalSeconds = Math.floor((endMs - startMs) / 1000);
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
};

// Game-over modal announcing the last player standing, final telemetry stats, and rematch action.
export default function WinnerBanner() {
  const { state, playerId, socketFunctions } = useContext(stateContext);
  const { backdropMotion, modalMotion } = useModalMotion();

  const stats = state.boardState.stats;
  const isHost = typeof playerId === 'string' && state.boardState.hostId === playerId;
  const durationText = formatDuration(state.boardState.gameStartTime, stats?.gameEndTime);
  const roundsText = String(state.boardState.roundCount ?? 0);

  let topRentPlayer: { name: string; color: string; amount: number } | null = null;
  if (stats) {
    for (const entry of Object.values(stats.rentEarnedByPlayer)) {
      if (entry.amount > 0 && (!topRentPlayer || entry.amount > topRentPlayer.amount)) {
        topRentPlayer = entry;
      }
    }
  }

  let topJailPlayer: { name: string; color: string; count: number } | null = null;
  if (stats) {
    for (const entry of Object.values(stats.jailCountByPlayer)) {
      if (entry.count > 0 && (!topJailPlayer || entry.count > topJailPlayer.count)) {
        topJailPlayer = entry;
      }
    }
  }

  let topTile: { name: string; amount: number } | null = null;
  if (stats) {
    for (const [idxStr, amount] of Object.entries(stats.tileRentEarned)) {
      if (amount > 0 && (!topTile || amount > topTile.amount)) {
        const tileIdx = Number(idxStr);
        topTile = {
          name: tileState[tileIdx]?.streetName ?? `Клетка #${tileIdx + 1}`,
          amount,
        };
      }
    }
  }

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
            <div className="guide-body">
              <div className="guide-item" style={{ textAlign: 'center', marginBottom: '12px' }}>
                <p className="guide-item__text">Победитель партии</p>
                <p
                  className="guide-header__title"
                  style={{ color: state.boardState.winner.color, fontSize: '24px', marginTop: '6px' }}
                >
                  {state.boardState.winner.name}
                </p>
              </div>

              <div className="guide-metrics" style={{ marginBottom: '8px' }}>
                <div className="guide-metric-card">
                  <div className="guide-metric-card__label">Длительность</div>
                  <div className="guide-metric-card__value">{durationText}</div>
                  <div className="guide-metric-card__sub">{`Раундов: ${roundsText}`}</div>
                </div>

                <div className="guide-metric-card">
                  <div className="guide-metric-card__label">Лучший рантье</div>
                  {topRentPlayer ? (
                    <>
                      <div className="guide-metric-card__value">
                        <span className="guide-player-dot" style={{ backgroundColor: topRentPlayer.color }} />
                        {topRentPlayer.name}
                      </div>
                      <div className="guide-metric-card__sub">{formatMoney(topRentPlayer.amount)}</div>
                    </>
                  ) : (
                    <div className="guide-metric-card__sub">Нет данных</div>
                  )}
                </div>

                {topJailPlayer ? (
                  <div className="guide-metric-card">
                    <div className="guide-metric-card__label">Чаще всех в тюрьме</div>
                    <div className="guide-metric-card__value">
                      <span className="guide-player-dot" style={{ backgroundColor: topJailPlayer.color }} />
                      {topJailPlayer.name}
                    </div>
                    <div className="guide-metric-card__sub">{`Посадок: ${topJailPlayer.count}`}</div>
                  </div>
                ) : null}

                <div className="guide-metric-card">
                  <div className="guide-metric-card__label">Самая прибыльная компания</div>
                  {topTile ? (
                    <>
                      <div className="guide-metric-card__value">{topTile.name}</div>
                      <div className="guide-metric-card__sub">{formatMoney(topTile.amount)}</div>
                    </>
                  ) : (
                    <div className="guide-metric-card__sub">Нет данных</div>
                  )}
                </div>
              </div>

              {isHost ? (
                <div className="modal-actions">
                  <button
                    type="button"
                    className="modal-btn-primary"
                    onClick={() => socketFunctions.restartGame()}
                  >
                    Новая игра (Реванш)
                  </button>
                </div>
              ) : (
                <p className="guide-note" style={{ textAlign: 'center', marginTop: '12px', marginBottom: 0 }}>
                  Ожидание хоста для запуска новой партии...
                </p>
              )}
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
