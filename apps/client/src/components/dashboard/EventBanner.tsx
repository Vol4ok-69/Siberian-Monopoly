import { useContext, useState } from 'react';
import { ACCELERATION_TIERS } from '@monopoly/shared';
import stateContext from '../../internal';
import { formatMoney } from './format';

export default function EventBanner() {
  const { state, socketFunctions, playerId } = useContext(stateContext);
  const [contribution, setContribution] = useState<number>(50);

  if (!state.loaded || !state.boardState.gameStarted) return null;

  const tierIdx = state.boardState.accelerationTier ?? 0;
  const tierCfg = ACCELERATION_TIERS[Math.min(ACCELERATION_TIERS.length - 1, Math.max(0, tierIdx))];
  const activeEvent = state.boardState.activeGlobalEvent;
  const myBalance = typeof playerId === 'string' ? (state.players[playerId]?.accountBalance ?? 0) : 0;

  if (tierIdx === 0 && !activeEvent) return null;

  return (
    <div style={{ marginTop: '6px', display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '12px', textAlign: 'left' }}>
      {tierIdx > 0 ? (
        <div
          style={{
            padding: '5px 8px',
            borderRadius: '6px',
            border: '1px solid #f57c00',
            background: '#fff3e0',
            color: '#e65100',
          }}
        >
          <strong>{`Ускорение (ступень ${tierIdx}):`}</strong>{' '}
          {`налог на аренду ${Math.round(tierCfg.rentTax * 100)}%, проход «Старта» ${formatMoney(tierCfg.passStart)}, точный «Старт» ${formatMoney(tierCfg.exactStart)}`}
        </div>
      ) : null}

      {activeEvent ? (
        <div
          style={{
            padding: '6px 8px',
            borderRadius: '6px',
            border: '1px solid #7b1fa2',
            background: '#f3e5f5',
            color: '#4a148c',
          }}
        >
          <p style={{ margin: '0 0 2px 0' }}>
            <strong>{activeEvent.title}</strong>
            {` (осталось раундов: ${activeEvent.remainingRounds})`}
          </p>
          <p style={{ margin: 0 }}>{activeEvent.description}</p>

          {activeEvent.type === 'cyberattack' ? (
            <div style={{ marginTop: '6px' }}>
              <div style={{ marginBottom: '4px' }}>
                {`Собрано: ${formatMoney(activeEvent.cyberattackCollected ?? 0)} / ${formatMoney(activeEvent.cyberattackTarget ?? 300)}`}
              </div>
              <div style={{ width: '100%', height: '6px', background: '#e1bee7', borderRadius: '3px', overflow: 'hidden', marginBottom: '6px' }}>
                <div
                  style={{
                    width: `${Math.min(100, Math.round(((activeEvent.cyberattackCollected ?? 0) / (activeEvent.cyberattackTarget ?? 300)) * 100))}%`,
                    height: '100%',
                    background: '#7b1fa2',
                  }}
                />
              </div>
              {typeof playerId === 'string' && state.players[playerId] ? (
                <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                  <input
                    type="number"
                    min={1}
                    max={Math.max(1, Math.min(myBalance, (activeEvent.cyberattackTarget ?? 300) - (activeEvent.cyberattackCollected ?? 0)))}
                    value={contribution}
                    onChange={(e) => setContribution(Math.max(1, Number(e.target.value)))}
                    style={{ width: '70px' }}
                  />
                  <button
                    type="button"
                    className="button__purchase--yes"
                    disabled={myBalance <= 0 || contribution <= 0}
                    onClick={() => socketFunctions.cyberattackContribute(contribution)}
                  >
                    Внести взнос
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
