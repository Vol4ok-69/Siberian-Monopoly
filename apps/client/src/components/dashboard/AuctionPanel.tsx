import { useContext, useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import stateContext from '../../internal';
import { useModalMotion } from './useModalMotion';
import { formatMoney } from './format';
import '../style/GuideModal.css';
import '../style/ModalPanels.css';

// Live sequential auction modal: displays the lot, list price, highest bid, current turn,
// countdown timer, and sequential action buttons («Повысить» and «Отказаться (Пас)»).
// The modal can be minimized (×, backdrop click, or Escape) so participants can sell houses,
// mortgage properties, or take a loan without leaving the auction.
export default function AuctionPanel({ tokensSettled = true }: { tokensSettled?: boolean }) {
  const { state, socketFunctions, playerId } = useContext(stateContext);
  const { backdropMotion, modalMotion } = useModalMotion();
  const [minimized, setMinimized] = useState(false);

  const { auction } = state.boardState;
  const auctionTileId = auction?.tileID ?? null;
  const show = state.loaded && Boolean(auction) && tokensSettled;

  // Reset minimized state only when a new auction starts or the current one ends.
  useEffect(() => {
    setMinimized(false);
  }, [auctionTileId]);

  useEffect(() => {
    if (!show || minimized) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMinimized(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [show, minimized]);

  const myId = typeof playerId === 'string' ? playerId : '';
  const isMyTurn = Boolean(auction?.currentTurn && auction.currentTurn === myId);
  const isParticipant = Boolean(auction?.active.includes(myId));
  const hasPassed = Boolean(auction?.passed.includes(myId));
  const isLeader = Boolean(auction && auction.highestBidder === myId);

  const startingPrice = auction ? (auction.startingPrice ?? Math.floor((auction.price ?? 0) * 0.8)) : 0;
  const nextBid = auction ? (auction.highestBidder ? auction.highestBid + 100 : startingPrice) : 0;
  const myBalance = myId ? state.players[myId]?.accountBalance ?? 0 : 0;
  const canAfford = myBalance >= nextBid;

  if (show && auction && minimized) {
    return (
      <div className="panel-trigger-wrap">
        <button
          type="button"
          className="panel-trigger-btn"
          onClick={() => setMinimized(false)}
        >
          {`Аукцион: ${auction.tileName}`}
          <span className="panel-trade-badge">
            {auction.timer > 0 ? `${auction.timer} с` : 'Без таймера'}
            {isMyTurn ? ' • Ваш ход' : ''}
          </span>
        </button>
      </div>
    );
  }

  return (
    <AnimatePresence>
      {show && auction ? (
        <motion.div
          key="auction-modal"
          className="guide-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMinimized(true);
          }}
          {...backdropMotion}
        >
          <motion.div
            className="guide-modal modal-panel--compact"
            role="dialog"
            aria-modal="true"
            aria-label={`Аукцион: ${auction.tileName}`}
            onClick={(e) => e.stopPropagation()}
            {...modalMotion}
          >
            <div className="guide-header">
              <h2 className="guide-header__title">{`Аукцион: ${auction.tileName}`}</h2>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span className="guide-badge guide-badge--purple">
                  {auction.timer > 0 ? `${auction.timer} с` : 'Без таймера'}
                </span>
                <button
                  type="button"
                  className="guide-close-btn"
                  aria-label="Свернуть аукцион"
                  title="Свернуть окно, чтобы заложить компании или взять кредит"
                  onClick={() => setMinimized(true)}
                >
                  ×
                </button>
              </div>
            </div>

            <div className="guide-body">
              <div className="guide-metrics">
                <div className="guide-metric-card">
                  <div className="guide-metric-card__label">Номинал</div>
                  <div className="guide-metric-card__value">{formatMoney(auction.price)}</div>
                </div>
                <div className="guide-metric-card">
                  <div className="guide-metric-card__label">
                    {auction.highestBidder ? 'Текущая ставка' : 'Стартовая (80%)'}
                  </div>
                  <div className="guide-metric-card__value">
                    {auction.highestBidder
                      ? formatMoney(auction.highestBid)
                      : formatMoney(startingPrice)}
                  </div>
                  {auction.highestBidderName ? (
                    <div className="guide-metric-card__sub">{auction.highestBidderName}</div>
                  ) : null}
                </div>
              </div>

              <div className="guide-item">
                <div className="guide-item__head">
                  <span className="guide-item__title">
                    {`Ход: ${auction.currentTurn ? state.players[auction.currentTurn]?.name ?? auction.currentTurn : '–'}`}
                  </span>
                </div>
                {auction.passed.length > 0 ? (
                  <p className="guide-item__text">
                    {`Выбыли из торгов: ${auction.passed.map((id) => state.players[id]?.name ?? id).join(', ')}`}
                  </p>
                ) : null}
              </div>

              {isMyTurn ? (
                <>
                  <div className="modal-actions">
                    <button
                      className="modal-btn-primary"
                      type="button"
                      disabled={!canAfford}
                      onClick={() => socketFunctions.placeBid()}
                      title={canAfford ? `Повысить ставку до ${formatMoney(nextBid)}` : 'Недостаточно средств'}
                    >
                      {canAfford ? `Повысить (${formatMoney(nextBid)})` : `Не хватает средств ($${nextBid})`}
                    </button>
                    <button
                      className="modal-btn-danger"
                      type="button"
                      onClick={() => socketFunctions.passBid()}
                      title={
                        isLeader
                          ? `Отказаться от дальнейшего повышения (ваша ставка ${formatMoney(auction.highestBid)} сохраняется)`
                          : 'Окончательно выйти из торгов по этому лоту'
                      }
                    >
                      {isLeader ? 'Отказаться (сохранить ставку)' : 'Отказаться (Пас)'}
                    </button>
                  </div>
                  {!canAfford ? (
                    <p className="guide-note" style={{ marginTop: '8px', marginBottom: 0 }}>
                      Не хватает средств? Сверните окно (×), чтобы заложить компании, продать филиалы или взять кредит.
                    </p>
                  ) : null}
                </>
              ) : hasPassed && isLeader ? (
                <div className="guide-badges" style={{ marginTop: '10px' }}>
                  <span className="guide-badge guide-badge--good">
                    {`Вы отказались от дальнейшего повышения. Ваша ставка (${formatMoney(auction.highestBid)}) сохраняется.`}
                  </span>
                </div>
              ) : isLeader ? (
                <div className="guide-badges" style={{ marginTop: '10px' }}>
                  <span className="guide-badge guide-badge--good">
                    {`Ваша ставка лидирует (${formatMoney(auction.highestBid)}). Ожидайте решений соперников.`}
                  </span>
                </div>
              ) : hasPassed ? (
                <div className="guide-badges" style={{ marginTop: '10px' }}>
                  <span className="guide-badge guide-badge--danger">
                    Вы отказались от участия в этом аукционе.
                  </span>
                </div>
              ) : isParticipant ? (
                <div className="guide-badges" style={{ marginTop: '10px' }}>
                  <span className="guide-badge guide-badge--purple">
                    Ожидайте своей очереди хода...
                  </span>
                </div>
              ) : (
                <p className="guide-note" style={{ marginTop: '10px', marginBottom: 0 }}>
                  Вы наблюдаете за ходом аукциона.
                </p>
              )}
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
