import { useContext, useState } from 'react';
import { ACCELERATION_TIERS } from '@monopoly/shared';
import stateContext from '../../internal';
import { formatMoney } from './format';
import '../style/GuideModal.css';
import '../style/ModalPanels.css';

export default function EventBanner() {
  const { state, socketFunctions, playerId } = useContext(stateContext);
  const [contribution, setContribution] = useState<number>(50);

  if (!state.loaded || !state.boardState.gameStarted) return null;

  const tierIdx = state.boardState.accelerationTier ?? 0;
  const tierCfg = ACCELERATION_TIERS[Math.min(ACCELERATION_TIERS.length - 1, Math.max(0, tierIdx))];
  const activeEvent = state.boardState.activeGlobalEvent;
  const myBalance = typeof playerId === 'string' ? (state.players[playerId]?.accountBalance ?? 0) : 0;

  if (tierIdx === 0 && !activeEvent) return null;

  const collected = activeEvent?.cyberattackCollected ?? 0;
  const target = activeEvent?.cyberattackTarget ?? 300;
  const pct = Math.min(100, Math.round((collected / Math.max(1, target)) * 100));

  return (
    <div className="guide-list" style={{ marginTop: '6px' }}>
      {tierIdx > 0 ? (
        <div className="guide-item" style={{ borderColor: '#ffe0b2', background: '#fff8ee' }}>
          <div className="guide-item__head">
            <span className="guide-item__title">{`Ускорение (ступень ${tierIdx})`}</span>
            <span className="guide-badge guide-badge--warn">{`Налог ${Math.round(tierCfg.rentTax * 100)}%`}</span>
          </div>
          <p className="guide-item__text">
            {`Проход «Старта»: ${formatMoney(tierCfg.passStart)}, точный «Старт»: ${formatMoney(tierCfg.exactStart)}`}
          </p>
        </div>
      ) : null}

      {activeEvent ? (
        <div className="guide-item guide-item--active">
          <div className="guide-item__head">
            <span className="guide-item__title">{activeEvent.title}</span>
            <span className="guide-badge guide-badge--purple">{`${activeEvent.remainingRounds} р.`}</span>
          </div>
          <p className="guide-item__text">{activeEvent.description}</p>

          {activeEvent.type === 'cyberattack' ? (
            <>
              <div className="guide-badges">
                <span className="guide-badge guide-badge--purple">
                  {`Собрано: ${formatMoney(collected)} / ${formatMoney(target)}`}
                </span>
              </div>
              <div className="guide-progress">
                <div className="guide-progress__fill" style={{ width: `${pct}%` }} />
              </div>
              {typeof playerId === 'string' && state.players[playerId] ? (
                <div className="modal-actions" style={{ marginTop: '8px', alignItems: 'center' }}>
                  <input
                    type="number"
                    className="trade-input"
                    min={1}
                    max={Math.max(1, Math.min(myBalance, target - collected))}
                    value={contribution}
                    onChange={(e) => setContribution(Math.max(1, Number(e.target.value)))}
                    style={{ width: '90px', marginTop: 0 }}
                  />
                  <button
                    type="button"
                    className="modal-btn-primary"
                    disabled={myBalance <= 0 || contribution <= 0}
                    onClick={() => socketFunctions.cyberattackContribute(contribution)}
                  >
                    Внести взнос
                  </button>
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
