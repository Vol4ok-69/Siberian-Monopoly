import { useContext, useEffect, useRef, useState } from 'react';
import {
  tileState,
  MAX_TRADE_OFFERS_PER_TURN,
  isPropertyTradable,
  type ActiveTrade,
  type GameState,
  type TradeOfferDetails,
} from '@monopoly/shared';
import stateContext from '../../internal';
import { formatMoney } from './format';
import '../style/GuideModal.css';
import '../style/ModalPanels.css';

interface TradePanelProps {
  buyoutTargetId?: string;
  onCloseBuyout?: () => void;
}

type TradeModalTab = 'new' | 'active';

const getTradableTiles = (state: GameState, ownerId: string): number[] =>
  Object.keys(state.boardState.ownedProps)
    .map(Number)
    .filter((idx) => isPropertyTradable(state, ownerId, idx))
    .sort((a, b) => a - b);

export default function TradePanel({ buyoutTargetId, onCloseBuyout }: TradePanelProps) {
  const { state, socketFunctions, socket, playerId } = useContext(stateContext);
  const isBuyoutMode = Boolean(buyoutTargetId);
  const [open, setOpen] = useState(isBuyoutMode);
  const [tab, setTab] = useState<TradeModalTab>('new');
  const [targetId, setTargetId] = useState<string>(buyoutTargetId ?? '');
  const [offeredMoney, setOfferedMoney] = useState<number>(0);
  const [requestedMoney, setRequestedMoney] = useState<number>(0);
  const [offeredProps, setOfferedProps] = useState<number[]>([]);
  const [requestedProps, setRequestedProps] = useState<number[]>([]);
  const [counterTradeId, setCounterTradeId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const seenIncomingKeysRef = useRef<Set<string>>(new Set());

  const activeTrades = Object.values(state.activeTrades ?? {});
  const hasTimedTrade = activeTrades.some((t) => Boolean(t.expiresAt));

  useEffect(() => {
    if (!hasTimedTrade) return undefined;
    const interval = setInterval(() => setNowMs(Date.now()), 500);
    return () => clearInterval(interval);
  }, [hasTimedTrade]);

  // Auto-open the modal on the "Активные сделки" tab when a new incoming trade or counter-offer arrives.
  useEffect(() => {
    if (isBuyoutMode || typeof playerId !== 'string') return undefined;
    const onTradeRequested = (offer: TradeOfferDetails) => {
      if (offer.responderId !== playerId) return;
      const key = `${offer.id}:${offer.status}`;
      if (!seenIncomingKeysRef.current.has(key)) {
        seenIncomingKeysRef.current.add(key);
        setTab('active');
        setOpen(true);
      }
    };
    socket.on('trade requested', onTradeRequested);
    return () => {
      socket.off('trade requested', onTradeRequested);
    };
  }, [socket, playerId, isBuyoutMode]);

  useEffect(() => {
    if (isBuyoutMode || typeof playerId !== 'string') return;
    let shouldOpen = false;
    for (const trade of Object.values(state.activeTrades ?? {})) {
      if (trade.responderId !== playerId) continue;
      const key = `${trade.id}:${trade.status}`;
      if (!seenIncomingKeysRef.current.has(key)) {
        seenIncomingKeysRef.current.add(key);
        shouldOpen = true;
      }
    }
    if (shouldOpen) {
      setTab('active');
      setOpen(true);
    }
  }, [state.activeTrades, playerId, isBuyoutMode]);

  const closeModal = () => {
    setOfferedMoney(0);
    setRequestedMoney(0);
    setOfferedProps([]);
    setRequestedProps([]);
    setCounterTradeId(null);
    setOpen(false);
    onCloseBuyout?.();
  };

  useEffect(() => {
    if (!(open || isBuyoutMode)) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOfferedMoney(0);
        setRequestedMoney(0);
        setOfferedProps([]);
        setRequestedProps([]);
        setCounterTradeId(null);
        setOpen(false);
        onCloseBuyout?.();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, isBuyoutMode, onCloseBuyout]);

  if (!state.loaded || !state.boardState.gameStarted || typeof playerId !== 'string') {
    return null;
  }

  const me = state.players[playerId];
  if (!me) return null;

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
  const incomingCount = myTrades.filter((t) => t.responderId === playerId).length;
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

  const handleOpenRegular = () => {
    resetForm();
    if (incomingCount > 0 || (!canStartRegularTrade && myTrades.length > 0)) {
      setTab('active');
    } else {
      setTab('new');
    }
    setOpen(true);
  };

  const handleSendOffer = () => {
    if (!effectiveTargetId || !targetPlayer) return;
    const reqMoney = isBuyoutMode ? 0 : requestedMoney;
    const reqProps = isBuyoutMode ? [] : requestedProps;
    const isEmpty = offeredMoney === 0 && offeredProps.length === 0 && reqMoney === 0 && reqProps.length === 0;
    if (isEmpty || offeredMoney > me.accountBalance || reqMoney > targetPlayer.accountBalance) {
      return;
    }
    socketFunctions.tradeOffer({
      targetPlayerId: effectiveTargetId,
      offeredMoney,
      offeredPropertyIndices: offeredProps,
      requestedMoney: reqMoney,
      requestedPropertyIndices: reqProps,
      isDebtBuyout: isBuyoutMode,
    });
    closeModal();
  };

  const startCounter = (trade: ActiveTrade) => {
    setCounterTradeId(trade.id);
    setOfferedMoney(trade.offeredMoney);
    setRequestedMoney(trade.requestedMoney);
    setOfferedProps([...trade.offeredPropertyIndices]);
    setRequestedProps([...trade.requestedPropertyIndices]);
  };

  const handleSendCounter = (trade: ActiveTrade) => {
    const reqMoney = trade.isDebtBuyout ? 0 : requestedMoney;
    const reqProps = trade.isDebtBuyout ? [] : requestedProps;
    const isEmpty = offeredMoney === 0 && offeredProps.length === 0 && reqMoney === 0 && reqProps.length === 0;
    const initBal = state.players[trade.initiatorId]?.accountBalance ?? 0;
    const targBal = state.players[trade.targetId]?.accountBalance ?? 0;
    if (isEmpty || offeredMoney > initBal || reqMoney > targBal) {
      return;
    }
    socketFunctions.tradeCounter({
      tradeId: trade.id,
      offeredMoney,
      offeredPropertyIndices: offeredProps,
      requestedMoney: reqMoney,
      requestedPropertyIndices: reqProps,
    });
    resetForm();
  };

  const isModalVisible = open || isBuyoutMode;

  const renderNewTradeForm = () => {
    if (!targetPlayer) {
      return <div className="guide-empty">Нет доступных партнёров для сделки.</div>;
    }

    return (
      <>
        {!isBuyoutMode ? (
          <label className="trade-field-label">
            Партнёр по сделке
            <select
              className="trade-select"
              value={effectiveTargetId}
              onChange={(e) => {
                setTargetId(e.target.value);
                setRequestedProps([]);
              }}
            >
              {otherPlayers.map(([id, p]) => (
                <option key={id} value={id}>{p.name}</option>
              ))}
            </select>
          </label>
        ) : (
          <p className="guide-note">
            <strong>{`Откуп имуществом перед ${targetPlayer.name}.`}</strong>{' '}
            Предложите деньги и/или компании без построек в счёт погашения долга.
          </p>
        )}

        <div className="trade-columns">
          <div className="trade-column">
            <h3 className="trade-column__title">Вы отдаёте</h3>
            <label className="trade-field-label">
              {`Сумма ($) (доступно ${formatMoney(me.accountBalance)})`}
              <input
                type="number"
                className="trade-input"
                min={0}
                max={me.accountBalance}
                value={offeredMoney}
                onChange={(e) => setOfferedMoney(Math.max(0, Number(e.target.value)))}
              />
            </label>
            {myTradable.length > 0 ? (
              <div className="trade-props-list">
                {myTradable.map((idx) => (
                  <label key={idx} className="trade-prop-item">
                    <input
                      type="checkbox"
                      checked={offeredProps.includes(idx)}
                      onChange={() => toggleProp(offeredProps, setOfferedProps, idx)}
                    />
                    <span>
                      {`${tileState[idx]?.streetName ?? idx}${state.boardState.ownedProps[idx]?.mortgaged ? ' (залог)' : ''}`}
                    </span>
                  </label>
                ))}
              </div>
            ) : (
              <p className="guide-item__text">Нет компаний, доступных для передачи.</p>
            )}
          </div>

          {!isBuyoutMode ? (
            <div className="trade-column">
              <h3 className="trade-column__title">{`Вы просите (${targetPlayer.name})`}</h3>
              <label className="trade-field-label">
                {`Сумма ($) (доступно ${formatMoney(targetPlayer.accountBalance)})`}
                <input
                  type="number"
                  className="trade-input"
                  min={0}
                  max={targetPlayer.accountBalance}
                  value={requestedMoney}
                  onChange={(e) => setRequestedMoney(Math.max(0, Number(e.target.value)))}
                />
              </label>
              {targetTradable.length > 0 ? (
                <div className="trade-props-list">
                  {targetTradable.map((idx) => (
                    <label key={idx} className="trade-prop-item">
                      <input
                        type="checkbox"
                        checked={requestedProps.includes(idx)}
                        onChange={() => toggleProp(requestedProps, setRequestedProps, idx)}
                      />
                      <span>
                        {`${tileState[idx]?.streetName ?? idx}${state.boardState.ownedProps[idx]?.mortgaged ? ' (залог)' : ''}`}
                      </span>
                    </label>
                  ))}
                </div>
              ) : (
                <p className="guide-item__text">У партнёра нет компаний для обмена.</p>
              )}
            </div>
          ) : null}
        </div>

        <div className="modal-actions">
          <button
            type="button"
            className="modal-btn-primary"
            disabled={!isBuyoutMode && !canStartRegularTrade}
            onClick={handleSendOffer}
          >
            {isBuyoutMode ? 'Предложить откуп' : 'Отправить предложение'}
          </button>
          <button
            type="button"
            className="modal-btn-secondary"
            onClick={closeModal}
          >
            Закрыть
          </button>
        </div>
      </>
    );
  };

  const renderActiveTrades = () => {
    if (myTrades.length === 0) {
      return <div className="guide-empty">Активных сделок с вашим участием пока нет.</div>;
    }

    return (
      <div className="guide-list">
        {myTrades.map((trade) => {
          const isResponder = trade.responderId === playerId;
          const responderName = state.players[trade.responderId]?.name ?? trade.responderId;
          const initiatorName = state.players[trade.initiatorId]?.name ?? trade.initiatorId;
          const targetName = state.players[trade.targetId]?.name ?? trade.targetId;
          const secsLeft = trade.expiresAt
            ? Math.max(0, Math.ceil((trade.expiresAt - nowMs) / 1000))
            : undefined;

          return (
            <div
              key={trade.id}
              className={`guide-item${isResponder ? ' guide-item--active' : ''}`}
            >
              <div className="guide-item__head">
                <span className="guide-item__title">
                  {`${trade.isDebtBuyout ? 'Откуп имуществом' : 'Обмен'}: ${initiatorName} ↔ ${targetName}`}
                </span>
                <div className="guide-badges" style={{ marginTop: 0 }}>
                  {secsLeft !== undefined ? (
                    <span className="guide-badge guide-badge--purple">
                      {trade.status === 'countered'
                        ? `Встречное: ${secsLeft} с`
                        : `Осталось: ${secsLeft} с`}
                    </span>
                  ) : null}
                  {isResponder ? (
                    <span className="guide-badge guide-badge--warn">Ждёт вашего ответа</span>
                  ) : (
                    <span className="guide-badge">Ожидание</span>
                  )}
                </div>
              </div>

              <p className="guide-item__text">
                <strong>{`${initiatorName} отдаёт:`}</strong>{' '}
                {formatMoney(trade.offeredMoney)}
                {trade.offeredPropertyIndices.length > 0
                  ? `, [${trade.offeredPropertyIndices.map((i) => tileState[i]?.streetName ?? i).join(', ')}]`
                  : ''}
              </p>
              {!trade.isDebtBuyout ? (
                <p className="guide-item__text">
                  <strong>{`${targetName} отдаёт:`}</strong>{' '}
                  {formatMoney(trade.requestedMoney)}
                  {trade.requestedPropertyIndices.length > 0
                    ? `, [${trade.requestedPropertyIndices.map((i) => tileState[i]?.streetName ?? i).join(', ')}]`
                    : ''}
                </p>
              ) : null}

              {isResponder && counterTradeId === trade.id ? (
                <div className="trade-counter-box">
                  <div className="trade-columns" style={{ marginTop: 0 }}>
                    <div className="trade-column">
                      <h3 className="trade-column__title">{`${initiatorName} отдаёт`}</h3>
                      <label className="trade-field-label">
                        Сумма ($)
                        <input
                          type="number"
                          className="trade-input"
                          min={0}
                          max={state.players[trade.initiatorId]?.accountBalance ?? 0}
                          value={offeredMoney}
                          onChange={(e) => setOfferedMoney(Math.max(0, Number(e.target.value)))}
                        />
                      </label>
                      {getTradableTiles(state, trade.initiatorId).length > 0 ? (
                        <div className="trade-props-list">
                          {getTradableTiles(state, trade.initiatorId).map((idx) => (
                            <label key={idx} className="trade-prop-item">
                              <input
                                type="checkbox"
                                checked={offeredProps.includes(idx)}
                                onChange={() => toggleProp(offeredProps, setOfferedProps, idx)}
                              />
                              <span>
                                {`${tileState[idx]?.streetName ?? idx}${state.boardState.ownedProps[idx]?.mortgaged ? ' (залог)' : ''}`}
                              </span>
                            </label>
                          ))}
                        </div>
                      ) : null}
                    </div>

                    {!trade.isDebtBuyout ? (
                      <div className="trade-column">
                        <h3 className="trade-column__title">{`${targetName} отдаёт`}</h3>
                        <label className="trade-field-label">
                          Сумма ($)
                          <input
                            type="number"
                            className="trade-input"
                            min={0}
                            max={state.players[trade.targetId]?.accountBalance ?? 0}
                            value={requestedMoney}
                            onChange={(e) => setRequestedMoney(Math.max(0, Number(e.target.value)))}
                          />
                        </label>
                        {getTradableTiles(state, trade.targetId).length > 0 ? (
                          <div className="trade-props-list">
                            {getTradableTiles(state, trade.targetId).map((idx) => (
                              <label key={idx} className="trade-prop-item">
                                <input
                                  type="checkbox"
                                  checked={requestedProps.includes(idx)}
                                  onChange={() => toggleProp(requestedProps, setRequestedProps, idx)}
                                />
                                <span>
                                  {`${tileState[idx]?.streetName ?? idx}${state.boardState.ownedProps[idx]?.mortgaged ? ' (залог)' : ''}`}
                                </span>
                              </label>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                  <div className="modal-actions">
                    <button
                      type="button"
                      className="modal-btn-primary"
                      onClick={() => handleSendCounter(trade)}
                    >
                      Отправить встречное
                    </button>
                    <button
                      type="button"
                      className="modal-btn-secondary"
                      onClick={() => setCounterTradeId(null)}
                    >
                      Отмена
                    </button>
                  </div>
                </div>
              ) : isResponder ? (
                <div className="modal-actions">
                  <button
                    type="button"
                    className="modal-btn-primary"
                    onClick={() => socketFunctions.tradeAccept(trade.id)}
                  >
                    Принять
                  </button>
                  <button
                    type="button"
                    className="modal-btn-danger"
                    onClick={() => socketFunctions.tradeDecline(trade.id)}
                  >
                    Отклонить
                  </button>
                  {trade.counterCount === 0 ? (
                    <button
                      type="button"
                      className="modal-btn-secondary"
                      onClick={() => startCounter(trade)}
                    >
                      Встречное предложение
                    </button>
                  ) : null}
                </div>
              ) : (
                <div className="modal-actions">
                  <span className="guide-item__text" style={{ alignSelf: 'center', marginRight: 'auto' }}>
                    {secsLeft !== undefined
                      ? `Ждёт ответа ${responderName} (${secsLeft} с) – таймер хода на паузе`
                      : `Ждёт ответа ${responderName}...`}
                  </span>
                  {trade.status === 'pending' ? (
                    <button
                      type="button"
                      className="modal-btn-danger"
                      onClick={() => socketFunctions.tradeDecline(trade.id)}
                    >
                      Отменить
                    </button>
                  ) : null}
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="panel-trigger-wrap">
      {!isBuyoutMode ? (
        <button
          type="button"
          className="panel-trigger-btn"
          disabled={!canStartRegularTrade && myTrades.length === 0 && !open}
          onClick={handleOpenRegular}
        >
          {`Сделка (${MAX_TRADE_OFFERS_PER_TURN - offersUsed}/${MAX_TRADE_OFFERS_PER_TURN})`}
          {myTrades.length > 0 ? (
            <span className="panel-trade-badge">
              {incomingCount > 0 ? `Вход.: ${incomingCount}` : `Акт.: ${myTrades.length}`}
            </span>
          ) : null}
        </button>
      ) : null}

      {isModalVisible ? (
        <div
          className="guide-backdrop guide-backdrop--aux"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeModal();
          }}
        >
          <div
            className={`guide-modal ${isBuyoutMode ? 'modal-panel--compact' : 'modal-panel--trade'}`}
            role="dialog"
            aria-modal="true"
            aria-label={isBuyoutMode ? 'Откуп имуществом' : 'Сделка обмена'}
          >
            <div className="guide-header">
              <h2 className="guide-header__title">
                {isBuyoutMode ? 'Откуп имуществом' : 'Сделка обмена'}
              </h2>
              <button
                type="button"
                className="guide-close-btn"
                aria-label="Закрыть"
                onClick={closeModal}
              >
                ×
              </button>
            </div>

            {!isBuyoutMode ? (
              <div className="guide-tabs">
                <button
                  type="button"
                  className={`guide-tab${tab === 'new' ? ' guide-tab--active' : ''}`}
                  onClick={() => setTab('new')}
                >
                  Новое предложение
                </button>
                <button
                  type="button"
                  className={`guide-tab${tab === 'active' ? ' guide-tab--active' : ''}`}
                  onClick={() => setTab('active')}
                >
                  {`Активные сделки (${myTrades.length})`}
                </button>
              </div>
            ) : null}

            <div className="guide-body">
              {isBuyoutMode || tab === 'new' ? renderNewTradeForm() : renderActiveTrades()}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
