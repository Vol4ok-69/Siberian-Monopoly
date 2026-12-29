import { useContext, useEffect, useRef, useState } from 'react';
import stateContext from '../../internal';
import inspectedPlayerContext from '../../inspectedPlayerContext';
import { playTimerTick } from '../../sound';
import { formatMoney } from './format';

// The "Players" panel: the active roster (with balances, jail/card badges and a
// "Turn" marker with live countdown) plus a "Bankrupt" list once players start dropping out.
// `activePlayerId` is held by Dashboard so the turn marker only moves once every
// token has finished walking, rather than the instant the server flips turns.
export default function PlayerList({ activePlayerId }: { activePlayerId: string }) {
  const { state, playerId, socketFunctions } = useContext(stateContext);
  const { inspectedPlayerId, setInspectedPlayerId } = useContext(inspectedPlayerContext);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [confirmKickId, setConfirmKickId] = useState<string | null>(null);
  const confirmTimerRef = useRef<number | undefined>(undefined);

  const isHost = typeof playerId === 'string' && state.boardState.hostId === playerId;
  const isGameActive = state.loaded && state.boardState.gameStarted && !state.boardState.winner;

  useEffect(() => () => {
    if (confirmTimerRef.current !== undefined) {
      window.clearTimeout(confirmTimerRef.current);
    }
  }, []);

  const handleKickClick = (targetId: string) => {
    if (confirmKickId === targetId) {
      if (confirmTimerRef.current !== undefined) {
        window.clearTimeout(confirmTimerRef.current);
        confirmTimerRef.current = undefined;
      }
      setConfirmKickId(null);
      socketFunctions.hostKickPlayer(targetId);
      return;
    }
    setConfirmKickId(targetId);
    if (confirmTimerRef.current !== undefined) {
      window.clearTimeout(confirmTimerRef.current);
    }
    confirmTimerRef.current = window.setTimeout(() => {
      setConfirmKickId((prev) => (prev === targetId ? null : prev));
    }, 4000);
  };

  const turnEndsAt = state.boardState.turnEndsAt;
  const showCountdown = state.loaded
    && state.boardState.gameStarted
    && !state.boardState.winner
    && typeof turnEndsAt === 'number'
    && turnEndsAt > 0;

  useEffect(() => {
    if (!showCountdown) return undefined;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [showCountdown, turnEndsAt]);

  const secsLeft = showCountdown && typeof turnEndsAt === 'number'
    ? Math.max(0, Math.ceil((turnEndsAt - nowMs) / 1000))
    : null;

  const myUrgentSeconds = state.loaded
    && state.boardState.gameStarted
    && !state.boardState.winner
    && typeof playerId === 'string'
    ? state.boardState.auction
      ? (state.boardState.auction.currentTurn === playerId && (state.boardState.turnDuration ?? 90) > 0
        ? state.boardState.auction.timer
        : null)
      : (state.boardState.currentPlayer.id === playerId ? secsLeft : null)
    : null;

  const lastTickSecRef = useRef<number | null>(null);
  useEffect(() => {
    if (myUrgentSeconds !== null && myUrgentSeconds >= 1 && myUrgentSeconds <= 5) {
      if (lastTickSecRef.current !== myUrgentSeconds) {
        lastTickSecRef.current = myUrgentSeconds;
        playTimerTick();
      }
    } else if (myUrgentSeconds === null || myUrgentSeconds > 5) {
      lastTickSecRef.current = null;
    }
  }, [myUrgentSeconds]);

  return (
    <section className="center__dashboard__block center__dashboard__block--players">
      <h3 className="center__dashboard__title">Игроки</h3>

      {state.loaded
        ? (
          <ul className="player-list">
            {Object.keys(state.players).map((player) => {
              const {
                name, color, accountBalance, isJail, getOutOfJailCards, connected, temporaryEffects,
              } = state.players[player];
              const isCurrent = activePlayerId === player;
              const isDisconnected = connected === false;
              const isInspected = inspectedPlayerId === player;
              const canInspect = state.boardState.gameStarted;
              const hasSkipTurn = Boolean(temporaryEffects?.some((e) => e.type === 'skip_turn' && e.remainingTurns > 0));
              return (
                <li
                  key={player}
                  className={`player-card${isCurrent ? ' player-card--active' : ''}${canInspect ? ' player-card--interactive' : ''}${isInspected ? ' player-card--inspected' : ''}`}
                  style={{ borderLeftColor: color, opacity: isDisconnected ? 0.55 : 1 }}
                  title={canInspect ? 'Нажмите, чтобы подсветить компании и посмотреть активы игрока' : undefined}
                  onClick={canInspect ? () => setInspectedPlayerId((prev) => (prev === player ? null : player)) : undefined}
                >
                  <span className="player-card__disc" style={{ backgroundColor: color }}>
                    <span className="player-card__initial">{name.slice(0, 1).toUpperCase()}</span>
                  </span>
                  <div className="player-card__info">
                    <span className="player-card__name-row">
                      <span className="player-card__name">{name}</span>
                      <span className="player-card__tags">
                        {isDisconnected
                          ? <span className="player-card__tag" title="Отключён (ожидание переподключения)">🔌</span>
                          : null}
                        {hasSkipTurn
                          ? <span className="player-card__tag" title="Пропуск следующего хода">⏭</span>
                          : null}
                        {isJail
                          ? <span className="player-card__tag" title="В тюрьме">🔒</span>
                          : null}
                        {getOutOfJailCards > 0
                          ? (
                            <span
                              className="player-card__tag"
                              title={`Карт освобождения из тюрьмы: ${getOutOfJailCards}`}
                            >
                              {getOutOfJailCards > 1 ? `🔑×${getOutOfJailCards}` : '🔑'}
                            </span>
                          )
                          : null}
                      </span>
                    </span>
                    <span className="player-card__balance">{formatMoney(accountBalance)}</span>
                  </div>
                  {isCurrent
                    ? (
                      <span
                        className={`player-card__turn${secsLeft !== null && secsLeft <= 5 ? ' player-card__timer--urgent' : secsLeft !== null && secsLeft <= 15 ? ' player-card__timer--warn' : ''}`}
                        title="Сейчас ходит"
                      >
                        <span className="player-card__turn-dot" />
                        {secsLeft !== null ? `Ход · ${secsLeft} с` : 'Ход'}
                      </span>
                    )
                    : null}
                  {isHost && isGameActive && isDisconnected && player !== playerId
                    ? (() => {
                      const canSkip = state.boardState.currentPlayer.id === player
                        || state.boardState.auction?.currentTurn === player;
                      const isConfirming = confirmKickId === player;
                      return (
                        <span className="player-card__host-actions">
                          <button
                            type="button"
                            className="player-card__host-btn"
                            title="Пропустить ход отключённого игрока"
                            disabled={!canSkip}
                            onClick={(e) => {
                              e.stopPropagation();
                              socketFunctions.hostForceSkip(player);
                            }}
                          >
                            ⏭
                          </button>
                          <button
                            type="button"
                            className={`player-card__host-btn player-card__host-btn--danger${isConfirming ? ' player-card__host-btn--confirm' : ''}`}
                            title={isConfirming ? 'Нажмите ещё раз для подтверждения' : 'Исключить отключённого игрока (банкротство)'}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleKickClick(player);
                            }}
                          >
                            {isConfirming ? 'Точно?' : '✖'}
                          </button>
                        </span>
                      );
                    })()
                    : null}
                </li>
              );
            })}
          </ul>
        )
        : 'Загрузка...'}

      {state.loaded && Object.keys(state.boardState.finishedPlayers).length > 0
        ? (
          <>
            <h3 className="center__dashboard__title center__dashboard__title--sub">Банкроты</h3>
            <ul className="player-list">
              {Object.keys(state.boardState.finishedPlayers).map((player) => {
                const { name, color } = state.boardState.finishedPlayers[player];
                return (
                  <li
                    key={player}
                    className="player-card player-card--out"
                    style={{ borderLeftColor: color }}
                  >
                    <span className="player-card__disc" style={{ backgroundColor: color }}>
                      <span className="player-card__initial">{name.slice(0, 1).toUpperCase()}</span>
                    </span>
                    <div className="player-card__info">
                      <span className="player-card__name">{name}</span>
                      <span className="player-card__balance">Банкрот</span>
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )
        : null}
    </section>
  );
}
