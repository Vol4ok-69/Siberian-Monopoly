import { useContext, useState, useEffect } from 'react';
import type { TurnTimerSetting } from '@monopoly/shared';
import './style/Dashboard.css';
import stateContext from '../internal';
import displayPositionsContext from '../displayPositionsContext';
import PlayerList from './dashboard/PlayerList';
import JailPanel from './dashboard/JailPanel';
import BuyPrompt from './dashboard/BuyPrompt';
import SellPrompts from './dashboard/SellPrompts';
import AuctionPanel from './dashboard/AuctionPanel';
import BookmakerPrompt from './dashboard/BookmakerPrompt';
import RestPanel from './dashboard/RestPanel';
import CreditPanel from './dashboard/CreditPanel';
import TradePanel from './dashboard/TradePanel';
import DebtResolutionPanel from './dashboard/DebtResolutionPanel';
import EventBanner from './dashboard/EventBanner';
import WinnerBanner from './dashboard/WinnerBanner';
import GuideModal from './dashboard/GuideModal';
import MiniDiceModal from './dashboard/MiniDiceModal';

export default function Dashboard() {
  const { state, playerId, socketFunctions } = useContext(stateContext);
  const displayPositions = useContext(displayPositionsContext);
  const [guideOpen, setGuideOpen] = useState(false);

  // The buy prompt is driven by authoritative server state, which updates the
  // instant the move resolves — but the token is still walking there. Hold the
  // prompt until our token has actually reached its destination tile.
  const myPlayer = typeof playerId === 'string' ? state.players[playerId] : undefined;
  const tokenArrived = !myPlayer
    || (displayPositions[playerId as string] ?? myPlayer.currentTile) === myPlayer.currentTile;

  // Every token has finished its stepped walk when each player's displayed tile
  // matches the authoritative server tile.
  const tokensSettled = Object.keys(state.players).every(
    id => (displayPositions[id] ?? state.players[id].currentTile) === state.players[id].currentTile,
  );

  // The server flips `currentPlayer` the instant a move resolves, but a token may
  // still be walking to its landing tile. Hold the "now playing" indicator on the
  // last value until every token has settled, so the turn hand-off doesn't spoil
  // watching the current token finish moving.
  const serverActiveId = state.boardState.currentPlayer.id;
  const [activePlayerId, setActivePlayerId] = useState(serverActiveId);
  useEffect(() => {
    if (tokensSettled) setActivePlayerId(serverActiveId);
  }, [tokensSettled, serverActiveId]);

  return (
    <section className="center__dashboard--container">
      <section className="center__dashboard">
        <PlayerList activePlayerId={activePlayerId} />

        <section className="center__dashboard__block">
          <JailPanel tokensSettled={tokensSettled} />
          <BuyPrompt tokenArrived={tokenArrived} />
          <BookmakerPrompt tokensSettled={tokensSettled} />
          <RestPanel tokensSettled={tokensSettled} />
          <DebtResolutionPanel tokensSettled={tokensSettled} />
          <EventBanner />
          <CreditPanel />
          <TradePanel />
          <SellPrompts />
          <AuctionPanel tokensSettled={tokensSettled} />
          <WinnerBanner />
          {state.loaded && !state.boardState.gameStarted ? (() => {
            const currentDur = state.boardState.turnDuration ?? 90;
            const isHost = typeof playerId === 'string' && state.boardState.hostId === playerId;
            return (
              <div style={{ textAlign: 'center', fontSize: '13px' }}>
                <p style={{ margin: '4px 0' }}>
                  {`Таймер хода: ${currentDur === 0 ? 'Выкл' : `${currentDur} с`}`}
                </p>
                {isHost ? (
                  <>
                    <div style={{ display: 'flex', gap: '4px', justifyContent: 'center', margin: '6px 0' }}>
                      {([0, 30, 60, 90, 120] as TurnTimerSetting[]).map((dur) => (
                        <button
                          key={dur}
                          type="button"
                          onClick={() => socketFunctions.setTurnTimer(dur)}
                          style={{
                            padding: '3px 7px',
                            borderRadius: '4px',
                            border: currentDur === dur ? '2px solid #2196f3' : '1px solid #ccc',
                            background: currentDur === dur ? '#e3f2fd' : '#fff',
                            cursor: 'pointer',
                          }}
                        >
                          {dur === 0 ? 'Выкл' : `${dur}с`}
                        </button>
                      ))}
                    </div>
                    <button className="button__start-game" type="button" onClick={() => socketFunctions.startGame()}>
                      Начать игру
                    </button>
                  </>
                ) : (
                  <p style={{ margin: '6px 0', color: '#666' }}>
                    Ожидание запуска партии организатором...
                  </p>
                )}
              </div>
            );
          })() : null}
          <button type="button" className="guide-open-btn" onClick={() => setGuideOpen(true)}>
            Справочник
          </button>
        </section>
      </section>
      <GuideModal open={guideOpen} onClose={() => setGuideOpen(false)} />
      <MiniDiceModal />
    </section>
  );
}
