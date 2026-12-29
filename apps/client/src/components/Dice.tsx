import {
  useContext, useEffect, useRef, useState,
} from 'react';
import { useReducedMotion } from 'framer-motion';
import './style/Dice.css';
import stateContext from '../internal';
import displayPositionsContext from '../displayPositionsContext';
import DieCube from './DieCube';

export default function Dice() {
  const { state, socketFunctions, playerId } = useContext(stateContext);
  const displayPositions = useContext(displayPositionsContext);
  const reduced = useReducedMotion() ?? false;

  // Hold off rolling until every token has finished its stepped walk, so the next
  // player can't start moving while the previous token is still travelling.
  const tokensSettled = Object.keys(state.players).every(
    (id) => (displayPositions[id] ?? state.players[id].currentTile) === state.players[id].currentTile,
  );

  // The server owns the dice now: rolling, movement and tile resolution all
  // happen server-side, so the client only asks to roll on its turn.
  const isMyTurn = state.boardState.currentPlayer.id === playerId;
  const pendingRent = state.turnInfo.pendingRentPayment;
  const mustPayRent = Boolean(
    pendingRent && typeof playerId === 'string' && pendingRent.payerId === playerId,
  );
  const hasPendingBlock = Boolean(
    state.turnInfo.pendingBookmakerBet
    || state.turnInfo.pendingRentPayment
    || state.turnInfo.pendingRestAction
    || state.turnInfo.pendingLoanPayment
    || state.turnInfo.pendingDebtResolution,
  );
  const canRoll = isMyTurn && !state.boardState.currentPlayer.hasMoved && tokensSettled && !hasPendingBlock;

  const dice = state.boardState.diceValue;
  const first = dice.dice1;
  const second = dice.dice2;

  // Bump a spin counter whenever a new roll arrives so the cubes always tumble,
  // even when the same total (or same face) comes up twice in a row.
  const [spins, setSpins] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const previous = useRef('');
  useEffect(() => {
    const key = `${first}-${second}`;
    if (key !== previous.current) {
      previous.current = key;
      if (first > 0 || second > 0) setSpins((count) => count + 1);
    }
  }, [first, second]);

  useEffect(() => {
    setSubmitting(false);
  }, [state]);

  useEffect(() => {
    if (!submitting) return undefined;
    const timer = window.setTimeout(() => setSubmitting(false), 2000);
    return () => window.clearTimeout(timer);
  }, [submitting]);

  return (
    <>
      {state.loaded && playerId ? (
        <section className="dice">
          {mustPayRent && pendingRent && tokensSettled ? (
            <button
              className="dice__button"
              type="button"
              disabled={submitting}
              onClick={() => {
                if (submitting) return;
                setSubmitting(true);
                socketFunctions.payRent();
              }}
            >
              {`Оплатить аренду ($${pendingRent.amount})`}
            </button>
          ) : (
            <button
              className="dice__button"
              type="button"
              disabled={!canRoll || submitting}
              onClick={() => {
                if (!canRoll || submitting) return;
                setSubmitting(true);
                socketFunctions.rollDice();
              }}
            >
              Бросить кости
            </button>
          )}
          <div className="dice__cubes">
            <DieCube value={first} spins={spins} reduced={reduced} />
            <DieCube value={second} spins={spins + 1} reduced={reduced} />
          </div>
          <p className="dice__result">{`Выпало: ${first + second}`}</p>
        </section>
      ) : null}
    </>
  );
}
