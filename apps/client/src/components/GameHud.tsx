import { useContext } from 'react';
import { ACCELERATION_TIERS, GLOBAL_EVENT_INTERVAL_ROUNDS } from '@monopoly/shared';
import stateContext from '../internal';
import { formatMoney } from './dashboard/format';
import SoundToggle from './SoundToggle';

export default function GameHud() {
  const { state } = useContext(stateContext);

  if (!state.loaded || !state.boardState.gameStarted) {
    return null;
  }

  const round = state.boardState.roundCount ?? 0;
  const roundsLeft = GLOBAL_EVENT_INTERVAL_ROUNDS - (round % GLOBAL_EVENT_INTERVAL_ROUNDS);
  const tierIdx = Math.min(
    ACCELERATION_TIERS.length - 1,
    Math.max(0, state.boardState.accelerationTier ?? 0),
  );
  const tierCfg = ACCELERATION_TIERS[tierIdx];
  const activeEvent = state.boardState.activeGlobalEvent;

  return (
    <header className="center__hud" aria-label="Сводка партии">
      <span
        className="hud-badge hud-badge--neutral"
        title={`До следующего глобального события: ${roundsLeft} р.`}
      >
        {`Раунд ${round} · событие через ${roundsLeft} р.`}
      </span>
      <span className="hud-badge hud-badge--fund" title="Накопленный фонд клетки «Отдых»">
        {`Кубышка: ${formatMoney(state.boardState.restFund)}`}
      </span>
      {tierIdx === 0 ? (
        <span className="hud-badge hud-badge--neutral" title="Ступень 0: налог на аренду 0%">
          {`Старт: $${tierCfg.passStart}/$${tierCfg.exactStart}`}
        </span>
      ) : (
        <span
          className="hud-badge hud-badge--warn"
          title={`Ускорение партии, ступень ${tierIdx}`}
        >
          {`Налог ${Math.round(tierCfg.rentTax * 100)}% · Старт $${tierCfg.passStart}`}
        </span>
      )}
      {activeEvent ? (
        <span className="hud-badge hud-badge--purple" title={activeEvent.description}>
          {`${activeEvent.title} (${activeEvent.remainingRounds} р.)`}
        </span>
      ) : null}
      <SoundToggle className="hud-badge hud-badge--neutral hud-sound-btn" />
    </header>
  );
}
