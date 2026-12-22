import { useContext, useEffect, useState } from 'react';
import {
  tileState,
  MAX_TRADE_OFFERS_PER_TURN,
  isPropertyTradable,
  type ActiveTrade,
  type GameState,
} from '@monopoly/shared';
import stateContext from '../../internal';
import { formatMoney } from './format';

interface TradePanelProps {
  buyoutTargetId?: string;
  onCloseBuyout?: () => void;
}

const getTradableTiles = (state: GameState, ownerId: string): number[] =>
  Object.keys(state.boardState.ownedProps)
    .map(Number)
    .filter((idx) => isPropertyTradable(state, ownerId, idx))
    .sort((a, b) => a - b);

export default function TradePanel({ buyoutTargetId, onCloseBuyout }: TradePanelProps) {
  const { state, socketFunctions, playerId } = useContext(stateContext);
  const [open, setOpen] = useState(Boolean(buyoutTargetId));
  const [targetId, setTargetId] = useState<string>(buyoutTargetId ?? '');
  const [offeredMoney, setOfferedMoney] = useState<number>(0);
  const [requestedMoney, setRequestedMoney] = useState<number>(0);
  const [offeredProps, setOfferedProps] = useState<number[]>([]);
  const [requestedProps, setRequestedProps] = useState<number[]>([]);
  const [counterTradeId, setCounterTradeId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const activeTrades = Object.values(state.activeTrades ?? {});
  const hasCountered = activeTrades.some((t) => t.status === 'countered' && t.expiresAt);

  useEffect(() => {
    if (!hasCountered) return undefined;
    const interval = setInterval(() => setNowMs(Date.now()), 500);
    return () => clearInterval(interval);
  }, [hasCountered]);

  if (!state.loaded || !state.boardState.gameStarted || typeof playerId !== 'string') {
    return null;
  }

  const me = state.players[playerId];
  if (!me) return null;

  const isBuyoutMode = Boolean(buyoutTargetId);
  const otherPlayers = Object.entries(state.players).filter(([id]) => id !== playerId);
  const effectiveTargetId = isBuyoutMode
    ? (buyoutTargetId ?? '')
    : (otherPlayers.some(([id]) => id === targetId) ? targetId : (otherPlayers[0]?.[0] ?? ''));
  const targetPlayer = state.players[effectiveTargetId];

  const isMyTurn = state.boardState.currentPlayer.id === playerId;
  const offersUsed = state.turnInfo.tradeOffersMadeThisTurn ?? 0;
  const canStartRegularTrade = isMyTurn
    && !state.turnInfo.pendingDebtResolution
    && !state.boardState.auction
    && offersUsed < MAX_TRADE_OFFERS_PER_TURN
    && otherPlayers.length > 0;

  const myTrades = activeTrades.filter((t) => t.initiatorId === playerId || t.targetId === playerId);
  const myTradable = getTradableTiles(state, playerId);
  const targetTradable = effectiveTargetId ? getTradableTiles(state, effectiveTargetId) : [];

  const toggleProp = (list: number[], setList: (next: number[]) => void, idx: number) => {
    setList(list.includes(idx) ? list.filter((i) => i !== idx) : [...list, idx]);
  };

  const resetForm = () => {
    setOfferedMoney(0);
    setRequestedMoney(0);
    setOfferedProps([]);
    setRequestedProps([]);
    setCounterTradeId(null);
  };

  const handleSendOffer = () => {
    if (!effectiveTargetId) return;
    socketFunctions.tradeOffer({
      targetPlayerId: effectiveTargetId,
      offeredMoney,
      offeredPropertyIndices: offeredProps,
      requestedMoney: isBuyoutMode ? 0 : requestedMoney,
      requestedPropertyIndices: isBuyoutMode ? [] : requestedProps,
      isDebtBuyout: isBuyoutMode,
    });
    resetForm();
    setOpen(false);
    onCloseBuyout?.();
  };

  const startCounter = (trade: ActiveTrade) => {
    setCounterTradeId(trade.id);
    setOfferedMoney(trade.offeredMoney);
    setRequestedMoney(trade.requestedMoney);
    setOfferedProps([...trade.offeredPropertyIndices]);
    setRequestedProps([...trade.requestedPropertyIndices]);
  };

  const handleSendCounter = (trade: ActiveTrade) => {
    socketFunctions.tradeCounter({
      tradeId: trade.id,
      offeredMoney,
      offeredPropertyIndices: offeredProps,
      requestedMoney: trade.isDebtBuyout ? 0 : requestedMoney,
      requestedPropertyIndices: trade.isDebtBuyout ? [] : requestedProps,
    });
    resetForm();
  };

  return (
    <div style={{ marginTop: '6px', textAlign: 'center' }}>
      {!isBuyoutMode ? (
        <button
          type="button"
          className="button__purchase--yes"
          style={{ padding: '4px 10px', fontSize: '12px' }}
          disabled={!canStartRegularTrade && !open}
          onClick={() => {
            resetForm();
            setOpen((prev) => !prev);
          }}
        >
          {`Сделка (${MAX_TRADE_OFFERS_PER_TURN - offersUsed}/${MAX_TRADE_OFFERS_PER_TURN})`}
        </button>
      ) : null}

      {myTrades.length > 0 && !isBuyoutMode ? (
        <div style={{ marginTop: '6px', display: 'flex', flexDirection: 'column', gap: '6px', textAlign: 'left' }}>
          {myTrades.map((trade) => {
            const isResponder = trade.responderId === playerId;
            const initiatorName = state.players[trade.initiatorId]?.name ?? trade.initiatorId;
            const targetName = state.players[trade.targetId]?.name ?? trade.targetId;
            const secsLeft = trade.expiresAt
              ? Math.max(0, Math.ceil((trade.expiresAt - nowMs) / 1000))
              : undefined;

            return (
              <div
                key={trade.id}
                style={{ padding: '6px 8px', border: '1px solid #1976d2', borderRadius: '6px', background: '#f5f9ff', fontSize: '12px' }}
              >
                <p style={{ margin: '2px 0' }}>
                  <strong>{trade.isDebtBuyout ? 'Откуп имуществом' : 'Обмен'}</strong>
                  {`: ${initiatorName} ↔ ${targetName}`}
                  {trade.status === 'countered' && secsLeft !== undefined ? ` (встречное, ${secsLeft} с)` : ''}
                </p>
                <p style={{ margin: '2px 0' }}>
                  {`${initiatorName} отдаёт: ${formatMoney(trade.offeredMoney)}`}
                  {trade.offeredPropertyIndices.length > 0
                    ? `, [${trade.offeredPropertyIndices.map((i) => tileState[i]?.streetName ?? i).join(', ')}]`
                    : ''}
                </p>
                {!trade.isDebtBuyout ? (
                  <p style={{ margin: '2px 0' }}>
                    {`${targetName} отдаёт: ${formatMoney(trade.requestedMoney)}`}
                    {trade.requestedPropertyIndices.length > 0
                      ? `, [${trade.requestedPropertyIndices.map((i) => tileState[i]?.streetName ?? i).join(', ')}]`
                      : ''}
                  </p>
                ) : null}

                {isResponder && counterTradeId === trade.id ? (
                  <div style={{ marginTop: '6px', paddingTop: '6px', borderTop: '1px solid #ccc' }}>
                    <label style={{ display: 'block' }}>
                      {`${initiatorName} отдаёт ($): `}
                      <input type="number" min={0} value={offeredMoney} onChange={(e) => setOfferedMoney(Math.max(0, Number(e.target.value)))} style={{ width: '70px' }} />
                    </label>
                    {getTradableTiles(state, trade.initiatorId).length > 0 ? (
                      <div style={{ margin: '4px 0', maxHeight: '70px', overflowY: 'auto' }}>
                        {getTradableTiles(state, trade.initiatorId).map((idx) => (
                          <label key={idx} style={{ display: 'block' }}>
                            <input
                              type="checkbox"
                              checked={offeredProps.includes(idx)}
                              onChange={() => toggleProp(offeredProps, setOfferedProps, idx)}
                            />{' '}
                            {`${tileState[idx]?.streetName ?? idx}${state.boardState.ownedProps[idx]?.mortgaged ? ' (залог)' : ''}`}
                          </label>
                        ))}
                      </div>
                    ) : null}
                    {!trade.isDebtBuyout ? (
                      <>
                        <label style={{ display: 'block', marginTop: '4px' }}>
                          {`${targetName} отдаёт ($): `}
                          <input type="number" min={0} value={requestedMoney} onChange={(e) => setRequestedMoney(Math.max(0, Number(e.target.value)))} style={{ width: '70px' }} />
                        </label>
                        {getTradableTiles(state, trade.targetId).length > 0 ? (
                          <div style={{ margin: '4px 0', maxHeight: '70px', overflowY: 'auto' }}>
                            {getTradableTiles(state, trade.targetId).map((idx) => (
                              <label key={idx} style={{ display: 'block' }}>
                                <input
                                  type="checkbox"
                                  checked={requestedProps.includes(idx)}
                                  onChange={() => toggleProp(requestedProps, setRequestedProps, idx)}
                                />{' '}
                                {`${tileState[idx]?.streetName ?? idx}${state.boardState.ownedProps[idx]?.mortgaged ? ' (залог)' : ''}`}
                              </label>
                            ))}
                          </div>
                        ) : null}
                      </>
                    ) : null}
                    <div style={{ display: 'flex', gap: '4px', marginTop: '6px' }}>
                      <button type="button" className="button__purchase--yes" onClick={() => handleSendCounter(trade)}>
                        Отправить встречное
                      </button>
                      <button type="button" onClick={() => setCounterTradeId(null)}>Отмена</button>
                    </div>
                  </div>
                ) : isResponder ? (
                  <div style={{ display: 'flex', gap: '4px', marginTop: '6px', flexWrap: 'wrap' }}>
                    <button type="button" className="button__purchase--yes" onClick={() => socketFunctions.tradeAccept(trade.id)}>
                      Принять
                    </button>
                    <button type="button" onClick={() => socketFunctions.tradeDecline(trade.id)}>
                      Отклонить
                    </button>
                    {trade.counterCount === 0 ? (
                      <button type="button" onClick={() => startCounter(trade)}>
                        Встречное предложение
                      </button>
                    ) : null}
                  </div>
                ) : (
                  <div style={{ marginTop: '4px', color: '#555' }}>
                    Ожидается ответ собеседника...
                    {trade.status === 'pending' ? (
                      <button type="button" style={{ marginLeft: '6px' }} onClick={() => socketFunctions.tradeDecline(trade.id)}>
                        Отменить
                      </button>
                    ) : null}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : null}

      {(open || isBuyoutMode) && targetPlayer ? (
        <div
          style={{
            marginTop: '6px',
            padding: '8px',
            border: '1px solid #ccc',
            borderRadius: '6px',
            background: '#fff',
            fontSize: '12px',
            textAlign: 'left',
          }}
        >
          {!isBuyoutMode ? (
            <label style={{ display: 'block', marginBottom: '4px' }}>
              Партнёр:{' '}
              <select value={effectiveTargetId} onChange={(e) => { setTargetId(e.target.value); setRequestedProps([]); }}>
                {otherPlayers.map(([id, p]) => (
                  <option key={id} value={id}>{p.name}</option>
                ))}
              </select>
            </label>
          ) : (
            <p style={{ margin: '0 0 4px 0' }}>
              <strong>{`Откуп перед ${targetPlayer.name}`}</strong>
            </p>
          )}

          <label style={{ display: 'block', marginBottom: '4px' }}>
            Вы отдаёте ($):{' '}
            <input
              type="number"
              min={0}
              max={me.accountBalance}
              value={offeredMoney}
              onChange={(e) => setOfferedMoney(Math.max(0, Number(e.target.value)))}
              style={{ width: '80px' }}
            />
          </label>
          {myTradable.length > 0 ? (
            <div style={{ marginBottom: '6px', maxHeight: '80px', overflowY: 'auto' }}>
              {myTradable.map((idx) => (
                <label key={idx} style={{ display: 'block' }}>
                  <input
                    type="checkbox"
                    checked={offeredProps.includes(idx)}
                    onChange={() => toggleProp(offeredProps, setOfferedProps, idx)}
                  />{' '}
                  {`${tileState[idx]?.streetName ?? idx}${state.boardState.ownedProps[idx]?.mortgaged ? ' (залог)' : ''}`}
                </label>
              ))}
            </div>
          ) : null}

          {!isBuyoutMode ? (
            <>
              <label style={{ display: 'block', marginBottom: '4px' }}>
                Вы просите ($):{' '}
                <input
                  type="number"
                  min={0}
                  max={targetPlayer.accountBalance}
                  value={requestedMoney}
                  onChange={(e) => setRequestedMoney(Math.max(0, Number(e.target.value)))}
                  style={{ width: '80px' }}
                />
              </label>
              {targetTradable.length > 0 ? (
                <div style={{ marginBottom: '6px', maxHeight: '80px', overflowY: 'auto' }}>
                  {targetTradable.map((idx) => (
                    <label key={idx} style={{ display: 'block' }}>
                      <input
                        type="checkbox"
                        checked={requestedProps.includes(idx)}
                        onChange={() => toggleProp(requestedProps, setRequestedProps, idx)}
                      />{' '}
                      {`${tileState[idx]?.streetName ?? idx}${state.boardState.ownedProps[idx]?.mortgaged ? ' (залог)' : ''}`}
                    </label>
                  ))}
                </div>
              ) : null}
            </>
          ) : null}

          <div style={{ display: 'flex', gap: '4px', marginTop: '6px' }}>
            <button type="button" className="button__purchase--yes" onClick={handleSendOffer}>
              {isBuyoutMode ? 'Предложить откуп' : 'Отправить предложение'}
            </button>
            <button
              type="button"
              onClick={() => {
                resetForm();
                setOpen(false);
                onCloseBuyout?.();
              }}
            >
              Закрыть
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
