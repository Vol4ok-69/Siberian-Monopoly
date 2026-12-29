import { useContext, useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  tileState,
  CASINO_STAKE,
  CASINO_PAYOUTS,
  PORTAL_MIN_POOL,
  PORTAL_MAX_POOL,
  PORTAL_EXTRA_TILE_COST,
  calculatePortalCost,
  calculateUrgentBuyoutPayout,
  getEligibleBuyoutTiles,
  type RestActionPayload,
} from '@monopoly/shared';
import stateContext from '../../internal';
import { useModalMotion } from './useModalMotion';
import { formatMoney } from './format';
import '../style/GuideModal.css';
import '../style/ModalPanels.css';

export default function RestPanel({ tokensSettled = true }: { tokensSettled?: boolean }) {
  const { state, socketFunctions, playerId } = useContext(stateContext);
  const { backdropMotion, modalMotion } = useModalMotion();
  const [chosenNumbers, setChosenNumbers] = useState<(1 | 2 | 3 | 4 | 5 | 6)[]>([1]);
  const [poolSize, setPoolSize] = useState<number>(3);
  const [selectedBuyout, setSelectedBuyout] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const show = state.loaded && Boolean(state.turnInfo.pendingRestAction) && tokensSettled;
  const isMyTurn = typeof playerId === 'string' && state.boardState.currentPlayer.id === playerId;
  const currentPlayer = state.players[state.boardState.currentPlayer.id];
  const portalPool = state.turnInfo.portalPool;

  useEffect(() => {
    setSubmitting(false);
  }, [state, show]);

  useEffect(() => {
    if (!submitting) return undefined;
    const timer = window.setTimeout(() => setSubmitting(false), 2000);
    return () => window.clearTimeout(timer);
  }, [submitting]);

  const sendRest = (payload: RestActionPayload) => {
    if (submitting) return;
    setSubmitting(true);
    socketFunctions.restAction(payload);
  };

  const balance = currentPlayer?.accountBalance ?? 0;
  const canCasino = balance >= CASINO_STAKE;
  const eligibleBuyouts = isMyTurn && typeof playerId === 'string' ? getEligibleBuyoutTiles(state, playerId) : [];
  const activeBuyoutTile = selectedBuyout !== null && eligibleBuyouts.includes(selectedBuyout)
    ? selectedBuyout
    : (eligibleBuyouts[0] ?? null);

  const toggleCasinoNumber = (num: 1 | 2 | 3 | 4 | 5 | 6) => {
    setChosenNumbers((prev) => {
      if (prev.includes(num)) {
        return prev.length > 1 ? prev.filter((n) => n !== num) : prev;
      }
      if (prev.length >= 3) return prev;
      return [...prev, num];
    });
  };

  return (
    <AnimatePresence>
      {show && (!isMyTurn || !currentPlayer) ? (
        <motion.div key="rest-wait-modal" className="guide-backdrop" {...backdropMotion}>
          <motion.div
            className="guide-modal modal-panel--compact"
            role="dialog"
            aria-modal="true"
            aria-label="Клетка Отдых"
            {...modalMotion}
          >
            <div className="guide-header">
              <h2 className="guide-header__title">Клетка «Отдых»</h2>
            </div>
            <div className="guide-body">
              <div className="guide-item">
                <p className="guide-item__text">
                  {`${currentPlayer?.name ?? 'Игрок'} выбирает действие на клетке «Отдых»...`}
                </p>
              </div>
            </div>
          </motion.div>
        </motion.div>
      ) : show ? (
        <motion.div key="rest-action-modal" className="guide-backdrop" {...backdropMotion}>
          <motion.div
            className="guide-modal modal-panel--compact"
            role="dialog"
            aria-modal="true"
            aria-label="Клетка Отдых"
            {...modalMotion}
          >
            <div className="guide-header">
              <h2 className="guide-header__title">Клетка «Отдых»</h2>
              <span className="guide-badge guide-badge--good">{`Кубышка: ${formatMoney(state.boardState.restFund)}`}</span>
            </div>

            <div className="guide-body">
              {Array.isArray(portalPool) && portalPool.length > 0 ? (
                <div className="guide-list">
                  <p className="guide-note">
                    Выберите целевую клетку из сгенерированного пула Портала:
                  </p>
                  {portalPool.map((tileIdx) => {
                    const t = tileState[tileIdx];
                    return (
                      <button
                        key={tileIdx}
                        type="button"
                        disabled={submitting}
                        className="modal-btn-secondary"
                        style={{ textAlign: 'left' }}
                        onClick={() => sendRest({ action: 'portal_select', targetTileIndex: tileIdx })}
                      >
                        {`#${t?.cellNumber ?? tileIdx + 1} ${t?.streetName ?? `Клетка ${tileIdx}`} (${t?.industry ?? t?.tileType ?? ''})`}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="guide-list">
                  <div className="guide-item">
                    <div className="guide-item__head">
                      <span className="guide-item__title">1. Кубышка</span>
                      <span className="guide-badge guide-badge--good">{formatMoney(state.boardState.restFund)}</span>
                    </div>
                    <p className="guide-item__text">
                      {`Забрать весь накопленный фонд «Отдых» (${formatMoney(state.boardState.restFund)}).`}
                    </p>
                    <div className="modal-actions">
                      <button
                        type="button"
                        className="modal-btn-primary"
                        disabled={submitting}
                        onClick={() => sendRest({ action: 'kubyshka' })}
                      >
                        {`Забрать ${formatMoney(state.boardState.restFund)}`}
                      </button>
                    </div>
                  </div>

                  <div className="guide-item" style={{ opacity: canCasino ? 1 : 0.7 }}>
                    <div className="guide-item__head">
                      <span className="guide-item__title">{`2. Казино (${formatMoney(CASINO_STAKE)})`}</span>
                      <span className="guide-badge guide-badge--warn">
                        {`Выигрыш: ${formatMoney(CASINO_PAYOUTS[chosenNumbers.length as 1 | 2 | 3])}`}
                      </span>
                    </div>
                    <p className="guide-item__text">
                      Выберите от 1 до 3 уникальных чисел от 1 до 6:
                    </p>
                    <div className="guide-filter-group" style={{ marginTop: '8px' }}>
                      {([1, 2, 3, 4, 5, 6] as const).map((n) => (
                        <button
                          key={n}
                          type="button"
                          disabled={!canCasino || submitting}
                          className={`guide-chip${chosenNumbers.includes(n) ? ' guide-chip--active' : ''}`}
                          onClick={() => toggleCasinoNumber(n)}
                        >
                          {n}
                        </button>
                      ))}
                    </div>
                    <div className="modal-actions">
                      <button
                        type="button"
                        className="modal-btn-primary"
                        disabled={!canCasino || submitting}
                        onClick={() => sendRest({ action: 'casino', chosenNumbers })}
                      >
                        {canCasino ? `Сыграть за ${formatMoney(CASINO_STAKE)}` : `Недостаточно средств (${formatMoney(CASINO_STAKE)})`}
                      </button>
                    </div>
                  </div>

                  <div className="guide-item">
                    <div className="guide-item__head">
                      <span className="guide-item__title">3. Портал</span>
                      <span className="guide-badge guide-badge--purple">
                        {`${poolSize} кл. (${formatMoney(calculatePortalCost(poolSize))})`}
                      </span>
                    </div>
                    <p className="guide-item__text">
                      {`Размер пула (3 клетки бесплатно, каждая доп. клетка +$${PORTAL_EXTRA_TILE_COST}):`}
                    </p>
                    <div className="guide-filter-group" style={{ marginTop: '8px' }}>
                      {Array.from({ length: PORTAL_MAX_POOL - PORTAL_MIN_POOL + 1 }, (_, i) => PORTAL_MIN_POOL + i).map((size) => {
                        const cost = calculatePortalCost(size);
                        const affordable = balance >= cost;
                        return (
                          <button
                            key={size}
                            type="button"
                            disabled={!affordable || submitting}
                            className={`guide-chip${poolSize === size ? ' guide-chip--active' : ''}`}
                            onClick={() => setPoolSize(size)}
                          >
                            {size}
                          </button>
                        );
                      })}
                    </div>
                    <div className="modal-actions">
                      <button
                        type="button"
                        className="modal-btn-primary"
                        disabled={balance < calculatePortalCost(poolSize) || submitting}
                        onClick={() => sendRest({ action: 'portal_generate', poolSize })}
                      >
                        Открыть Портал
                      </button>
                    </div>
                  </div>

                  <div className="guide-item" style={{ opacity: eligibleBuyouts.length > 0 ? 1 : 0.7 }}>
                    <div className="guide-item__head">
                      <span className="guide-item__title">4. Срочный выкуп</span>
                      <span className="guide-badge">150% банку</span>
                    </div>
                    {eligibleBuyouts.length > 0 && activeBuyoutTile !== null ? (
                      <>
                        <select
                          className="trade-select"
                          value={activeBuyoutTile}
                          onChange={(e) => setSelectedBuyout(Number(e.target.value))}
                        >
                          {eligibleBuyouts.map((idx) => {
                            const t = tileState[idx];
                            const owned = state.boardState.ownedProps[idx];
                            const payout = calculateUrgentBuyoutPayout(t?.price ?? 0, Boolean(owned?.mortgaged));
                            return (
                              <option key={idx} value={idx}>
                                {`${t?.streetName ?? idx} (${owned?.mortgaged ? 'залог' : 'активна'}) – ${formatMoney(payout)}`}
                              </option>
                            );
                          })}
                        </select>
                        <div className="modal-actions">
                          <button
                            type="button"
                            className="modal-btn-primary"
                            disabled={submitting}
                            onClick={() => sendRest({ action: 'buyout', tileIndex: activeBuyoutTile })}
                          >
                            Продать банку
                          </button>
                        </div>
                      </>
                    ) : (
                      <p className="guide-item__text">
                        Нет доступных компаний без построек в отрасли.
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
