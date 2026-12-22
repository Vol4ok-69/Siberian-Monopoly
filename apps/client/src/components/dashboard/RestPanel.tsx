import { useContext, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  tileState,
  CASINO_STAKE,
  CASINO_PAYOUTS,
  PORTAL_MIN_POOL,
  PORTAL_MAX_POOL,
  calculatePortalCost,
  calculateUrgentBuyoutPayout,
  getEligibleBuyoutTiles,
} from '@monopoly/shared';
import stateContext from '../../internal';
import { useModalMotion } from './useModalMotion';
import { formatMoney } from './format';

export default function RestPanel() {
  const { state, socketFunctions, playerId } = useContext(stateContext);
  const { backdropMotion, modalMotion } = useModalMotion();
  const [chosenNumbers, setChosenNumbers] = useState<(1 | 2 | 3 | 4 | 5 | 6)[]>([1]);
  const [poolSize, setPoolSize] = useState<number>(3);
  const [selectedBuyout, setSelectedBuyout] = useState<number | null>(null);

  const show = state.loaded && Boolean(state.turnInfo.pendingRestAction);
  if (!show) return null;

  const isMyTurn = typeof playerId === 'string' && state.boardState.currentPlayer.id === playerId;
  const currentPlayer = state.players[state.boardState.currentPlayer.id];
  const portalPool = state.turnInfo.portalPool;

  if (!isMyTurn || !currentPlayer) {
    return (
      <AnimatePresence>
        <motion.div key="rest-wait-modal" className="modal__overlay" {...backdropMotion}>
          <motion.div className="modal__card" {...modalMotion}>
            <h3 className="open-market__sell-toast__title">Клетка «Отдых»</h3>
            <p style={{ margin: '8px 0', fontSize: '14px', color: '#555' }}>
              {`${currentPlayer?.name ?? 'Игрок'} выбирает действие на клетке «Отдых»...`}
            </p>
          </motion.div>
        </motion.div>
      </AnimatePresence>
    );
  }

  const balance = currentPlayer.accountBalance;
  const canCasino = balance >= CASINO_STAKE;
  const eligibleBuyouts = getEligibleBuyoutTiles(state, playerId);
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
      <motion.div key="rest-action-modal" className="modal__overlay" {...backdropMotion}>
        <motion.div className="modal__card" {...modalMotion} style={{ maxWidth: '460px' }}>
          <h3 className="open-market__sell-toast__title">Клетка «Отдых»</h3>

          {Array.isArray(portalPool) && portalPool.length > 0 ? (
            <div>
              <p style={{ margin: '8px 0', fontSize: '14px' }}>
                Выберите целевую клетку из сгенерированного пула Портала:
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '240px', overflowY: 'auto' }}>
                {portalPool.map((tileIdx) => {
                  const t = tileState[tileIdx];
                  return (
                    <button
                      key={tileIdx}
                      type="button"
                      className="button__purchase--yes"
                      style={{ textAlign: 'left', padding: '6px 10px' }}
                      onClick={() => socketFunctions.restAction({ action: 'portal_select', targetTileIndex: tileIdx })}
                    >
                      {`#${t?.cellNumber ?? tileIdx + 1} ${t?.streetName ?? `Клетка ${tileIdx}`} (${t?.industry ?? t?.tileType ?? ''})`}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '8px' }}>
              <div style={{ border: '1px solid #ddd', borderRadius: '6px', padding: '8px' }}>
                <strong>1. Кубышка</strong>
                <p style={{ margin: '4px 0', fontSize: '13px', color: '#555' }}>
                  {`Забрать накопленный фонд: ${formatMoney(state.boardState.restFund)}`}
                </p>
                <button
                  type="button"
                  className="button__purchase--yes"
                  onClick={() => socketFunctions.restAction({ action: 'kubyshka' })}
                >
                  {`Забрать ${formatMoney(state.boardState.restFund)}`}
                </button>
              </div>

              <div style={{ border: '1px solid #ddd', borderRadius: '6px', padding: '8px', opacity: canCasino ? 1 : 0.6 }}>
                <strong>2. Казино ($100)</strong>
                <p style={{ margin: '4px 0', fontSize: '13px', color: '#555' }}>
                  {`Выберите 1–3 числа (выигрыш: ${formatMoney(CASINO_PAYOUTS[chosenNumbers.length as 1 | 2 | 3])})`}
                </p>
                <div style={{ display: 'flex', gap: '6px', margin: '6px 0' }}>
                  {([1, 2, 3, 4, 5, 6] as const).map((n) => (
                    <button
                      key={n}
                      type="button"
                      disabled={!canCasino}
                      onClick={() => toggleCasinoNumber(n)}
                      style={{
                        padding: '4px 8px',
                        borderRadius: '4px',
                        border: chosenNumbers.includes(n) ? '2px solid #2196f3' : '1px solid #ccc',
                        background: chosenNumbers.includes(n) ? '#e3f2fd' : '#fff',
                        cursor: canCasino ? 'pointer' : 'not-allowed',
                      }}
                    >
                      {n}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="button__purchase--yes"
                  disabled={!canCasino}
                  onClick={() => socketFunctions.restAction({ action: 'casino', chosenNumbers })}
                >
                  {canCasino ? 'Сыграть за $100' : 'Недостаточно средств ($100)'}
                </button>
              </div>

              <div style={{ border: '1px solid #ddd', borderRadius: '6px', padding: '8px' }}>
                <strong>3. Портал</strong>
                <p style={{ margin: '4px 0', fontSize: '13px', color: '#555' }}>
                  {`Размер пула (3 бесплатно, доп. клетка +$20): ${poolSize} — ${formatMoney(calculatePortalCost(poolSize))}`}
                </p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', margin: '6px 0' }}>
                  {Array.from({ length: PORTAL_MAX_POOL - PORTAL_MIN_POOL + 1 }, (_, i) => PORTAL_MIN_POOL + i).map((size) => {
                    const cost = calculatePortalCost(size);
                    const affordable = balance >= cost;
                    return (
                      <button
                        key={size}
                        type="button"
                        disabled={!affordable}
                        onClick={() => setPoolSize(size)}
                        style={{
                          padding: '4px 7px',
                          borderRadius: '4px',
                          border: poolSize === size ? '2px solid #2196f3' : '1px solid #ccc',
                          background: poolSize === size ? '#e3f2fd' : '#fff',
                          opacity: affordable ? 1 : 0.5,
                        }}
                      >
                        {size}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  className="button__purchase--yes"
                  disabled={balance < calculatePortalCost(poolSize)}
                  onClick={() => socketFunctions.restAction({ action: 'portal_generate', poolSize })}
                >
                  Открыть Портал
                </button>
              </div>

              <div style={{ border: '1px solid #ddd', borderRadius: '6px', padding: '8px', opacity: eligibleBuyouts.length > 0 ? 1 : 0.6 }}>
                <strong>4. Срочный выкуп</strong>
                {eligibleBuyouts.length > 0 && activeBuyoutTile !== null ? (
                  <>
                    <select
                      value={activeBuyoutTile}
                      onChange={(e) => setSelectedBuyout(Number(e.target.value))}
                      style={{ width: '100%', margin: '6px 0', padding: '4px' }}
                    >
                      {eligibleBuyouts.map((idx) => {
                        const t = tileState[idx];
                        const owned = state.boardState.ownedProps[idx];
                        const payout = calculateUrgentBuyoutPayout(t?.price ?? 0, Boolean(owned?.mortgaged));
                        return (
                          <option key={idx} value={idx}>
                            {`${t?.streetName ?? idx} (${owned?.mortgaged ? 'залог' : 'активна'}) — ${formatMoney(payout)}`}
                          </option>
                        );
                      })}
                    </select>
                    <button
                      type="button"
                      className="button__purchase--yes"
                      onClick={() => socketFunctions.restAction({ action: 'buyout', tileIndex: activeBuyoutTile })}
                    >
                      Продать банку
                    </button>
                  </>
                ) : (
                  <p style={{ margin: '4px 0', fontSize: '13px', color: '#888' }}>
                    Нет доступных компаний без построек в отрасли
                  </p>
                )}
              </div>
            </div>
          )}
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
