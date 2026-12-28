import { useContext } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import stateContext from '../../internal';
import { useModalMotion } from './useModalMotion';
import { formatMoney } from './format';
import '../style/GuideModal.css';
import '../style/ModalPanels.css';

// Live sequential auction modal: displays the lot, list price, highest bid, current turn,
// countdown timer, and sequential action buttons («Повысить» and «Отказаться (Пас)»)
// strictly for the active participant whose turn it is.
export default function AuctionPanel() {
  const { state, socketFunctions, playerId } = useContext(stateContext);
  const { backdropMotion, modalMotion } = useModalMotion();

  const { auction } = state.boardState;

  return (
    <AnimatePresence>
      {state.loaded && auction ? (
        <motion.div key="auction-modal" className="guide-backdrop" {...backdropMotion}>
          <motion.div
            className="guide-modal modal-panel--compact"
            role="dialog"
            aria-modal="true"
            aria-label={`Аукцион: ${auction.tileName}`}
            {...modalMotion}
          >
            <div className="guide-header">
              <h2 className="guide-header__title">{`Аукцион: ${auction.tileName}`}</h2>
              <span className="guide-badge guide-badge--purple">
                {auction.timer > 0 ? `${auction.timer} с` : 'Без таймера'}
              </span>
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
                      : formatMoney(auction.startingPrice ?? Math.floor((auction.price ?? 0) * 0.8))}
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

              {(() => {
                const myId = typeof playerId === 'string' ? playerId : '';
                const isMyTurn = Boolean(auction.currentTurn && auction.currentTurn === myId);
                const isParticipant = auction.active.includes(myId);
                const hasPassed = auction.passed.includes(myId);
                const isLeader = auction.highestBidder === myId;

                const startingPrice = auction.startingPrice ?? Math.floor((auction.price ?? 0) * 0.8);
                const nextBid = auction.highestBidder ? auction.highestBid + 100 : startingPrice;
                const myBalance = myId ? state.players[myId]?.accountBalance ?? 0 : 0;
                const canAfford = myBalance >= nextBid;

                if (isMyTurn) {
                  return (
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
                  );
                }

                if (hasPassed && isLeader) {
                  return (
                    <div className="guide-badges" style={{ marginTop: '10px' }}>
                      <span className="guide-badge guide-badge--good">
                        {`Вы отказались от дальнейшего повышения. Ваша ставка (${formatMoney(auction.highestBid)}) сохраняется.`}
                      </span>
                    </div>
                  );
                }

                if (isLeader) {
                  return (
                    <div className="guide-badges" style={{ marginTop: '10px' }}>
                      <span className="guide-badge guide-badge--good">
                        {`Ваша ставка лидирует (${formatMoney(auction.highestBid)}). Ожидайте решений соперников.`}
                      </span>
                    </div>
                  );
                }

                if (hasPassed) {
                  return (
                    <div className="guide-badges" style={{ marginTop: '10px' }}>
                      <span className="guide-badge guide-badge--danger">
                        Вы отказались от участия в этом аукционе.
                      </span>
                    </div>
                  );
                }

                if (isParticipant) {
                  return (
                    <div className="guide-badges" style={{ marginTop: '10px' }}>
                      <span className="guide-badge guide-badge--purple">
                        Ожидайте своей очереди хода...
                      </span>
                    </div>
                  );
                }

                return (
                  <p className="guide-note" style={{ marginTop: '10px', marginBottom: 0 }}>
                    Вы наблюдаете за ходом аукциона.
                  </p>
                );
              })()}
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
