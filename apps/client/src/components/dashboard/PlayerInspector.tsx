import { useContext } from 'react';
import { calculateTotalAssets, tileState } from '@monopoly/shared';
import stateContext from '../../internal';
import inspectedPlayerContext from '../../inspectedPlayerContext';
import cardFlipContext from '../../cardFlipContext';
import { formatMoney } from './format';
import '../style/GuideModal.css';

export default function PlayerInspector() {
  const { state } = useContext(stateContext);
  const { inspectedPlayerId, setInspectedPlayerId } = useContext(inspectedPlayerContext);
  const { cardsBack, dispatch } = useContext(cardFlipContext);

  if (!state.loaded || !state.boardState.gameStarted || !inspectedPlayerId) {
    return null;
  }

  const player = state.players[inspectedPlayerId];
  if (!player) {
    return null;
  }

  const totalAssets = calculateTotalAssets(state, inspectedPlayerId);
  const ownedEntries = Object.entries(state.boardState.ownedProps)
    .filter(([, owned]) => owned && owned.id === inspectedPlayerId)
    .map(([idxStr, owned]) => ({ tileIndex: Number(idxStr), owned }))
    .sort((a, b) => a.tileIndex - b.tileIndex);

  const handleOpenTileCard = (tileIndex: number) => {
    dispatch({
      type: 'FLIP_CARD',
      payload: cardsBack.map((card, index) => ({ ...card, clicked: index === tileIndex })),
    });
  };

  return (
    <aside className="player-inspector" aria-label={`Имущество игрока ${player.name}`}>
      <div className="player-inspector__head">
        <span className="player-inspector__title">
          <span className="guide-player-dot" style={{ backgroundColor: player.color }} />
          <span className="player-inspector__name">{player.name}</span>
        </span>
        <button
          type="button"
          className="player-inspector__close"
          aria-label="Закрыть инспектор"
          title="Закрыть (Esc)"
          onClick={() => setInspectedPlayerId(null)}
        >
          ×
        </button>
      </div>

      <div className="player-inspector__stats">
        <div className="player-inspector__stat">
          <span className="player-inspector__stat-label">Наличные</span>
          <span className="player-inspector__stat-value">{formatMoney(player.accountBalance)}</span>
        </div>
        <div className="player-inspector__stat">
          <span className="player-inspector__stat-label">Всего активов</span>
          <span className="player-inspector__stat-value">{formatMoney(totalAssets)}</span>
        </div>
      </div>

      {(player.isJail || player.getOutOfJailCards > 0 || player.activeLoan) ? (
        <div className="player-inspector__badges">
          {player.isJail ? <span className="guide-badge guide-badge--danger">В тюрьме</span> : null}
          {player.getOutOfJailCards > 0 ? (
            <span className="guide-badge guide-badge--good">{`🔑 ×${player.getOutOfJailCards}`}</span>
          ) : null}
          {player.activeLoan ? (
            <span className="guide-badge guide-badge--warn">
              {`Кредит: остаток ${formatMoney(player.activeLoan.remainingBalance)} (${player.activeLoan.remainingTurns} х., ${formatMoney(player.activeLoan.paymentPerTurn)}/ход)`}
            </span>
          ) : null}
        </div>
      ) : null}

      <div className="player-inspector__props">
        {ownedEntries.length === 0 ? (
          <p className="player-inspector__empty">Компаний пока нет</p>
        ) : (
          ownedEntries.map(({ tileIndex, owned }) => {
            const tile = tileState[tileIndex];
            if (!tile) return null;
            return (
              <button
                key={tileIndex}
                type="button"
                className="player-inspector__prop-btn"
                onClick={() => handleOpenTileCard(tileIndex)}
              >
                <span className="player-inspector__prop-main">
                  <span
                    className="player-inspector__prop-dot"
                    style={{ backgroundColor: tile.colorHex ?? '#90a4ae' }}
                  />
                  <span className="player-inspector__prop-name">{tile.streetName}</span>
                </span>
                <span className="player-inspector__prop-tags">
                  {owned.houses === 5 ? (
                    <span className="guide-badge guide-badge--danger">ШК</span>
                  ) : owned.houses > 0 ? (
                    <span className="guide-badge guide-badge--good">{`Ф×${owned.houses}`}</span>
                  ) : null}
                  {owned.mortgaged ? <span className="guide-badge">Залог</span> : null}
                  {(owned.sealedRounds ?? 0) > 0 ? (
                    <span className="guide-badge guide-badge--warn">{`Опечатано (${owned.sealedRounds} р.)`}</span>
                  ) : null}
                </span>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
}
