import { useContext } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import stateContext from '../../internal';
import { useModalMotion } from './useModalMotion';
import { formatMoney } from './format';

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
        <motion.div key="auction-modal" className="modal__overlay" {...backdropMotion}>
          <motion.div className="modal__card modal__card--offers" {...modalMotion}>
            <h3 className="open-market__offer__title">
              {`Аукцион: ${auction.tileName}`}
            </h3>
            <p>{`Номинал: ${formatMoney(auction.price)}`}</p>
            <p>
              {auction.highestBidder
                ? `Текущая ставка: ${formatMoney(auction.highestBid)} (${auction.highestBidderName})`
                : `Начальная ставка (80%): ${formatMoney(auction.startingPrice ?? Math.floor((auction.price ?? 0) * 0.8))}`}
            </p>
            <p style={{ fontWeight: 'bold' }}>
              {`Ход: ${auction.currentTurn ? state.players[auction.currentTurn]?.name ?? auction.currentTurn : '—'}`}
            </p>
            <p>
              {auction.timer > 0
                ? `Осталось времени: ${auction.timer} с`
                : 'Таймер: выключен'}
            </p>
            {auction.passed.length > 0 ? (
              <p style={{ fontSize: '0.85em', opacity: 0.8 }}>
                {`Выбыли из торгов: ${auction.passed.map((id) => state.players[id]?.name ?? id).join(', ')}`}
              </p>
            ) : null}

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
                  <div className="open-market__offer__buttons" style={{ display: 'flex', gap: '8px', marginTop: '12px' }}>
                    <button
                      className="open-market__sell-toast__button--yes"
                      type="button"
                      disabled={!canAfford}
                      onClick={() => socketFunctions.placeBid()}
                      title={canAfford ? `Повысить ставку до ${formatMoney(nextBid)}` : 'Недостаточно средств'}
                    >
                      {canAfford ? `Повысить (${formatMoney(nextBid)})` : `Не хватает средств ($${nextBid})`}
                    </button>
                    <button
                      className="open-market__sell-toast__button--no"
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
                  <p style={{ color: '#2e7d32', fontWeight: 600 }}>
                    {`Вы отказались от дальнейшего повышения. Ваша ставка (${formatMoney(auction.highestBid)}) сохраняется и выиграет, если соперники спасуют.`}
                  </p>
                );
              }

              if (isLeader) {
                return (
                  <p style={{ color: '#2e7d32', fontWeight: 600 }}>
                    {`Ваша ставка лидирует (${formatMoney(auction.highestBid)}). Ожидайте решений остальных участников.`}
                  </p>
                );
              }

              if (hasPassed) {
                return <p style={{ color: '#c62828' }}>Вы отказались от участия в этом аукционе.</p>;
              }

              if (isParticipant) {
                return <p style={{ color: '#1565c0' }}>Ожидайте своей очереди хода...</p>;
              }

              return <p style={{ opacity: 0.7 }}>Вы наблюдаете за ходом аукциона.</p>;
            })()}
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
