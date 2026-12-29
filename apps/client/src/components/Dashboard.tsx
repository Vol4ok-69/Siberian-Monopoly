import { useContext, useState, useEffect, useRef } from 'react';
import { PLAYER_COLORS, type TurnTimerSetting } from '@monopoly/shared';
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
import PlayerInspector from './dashboard/PlayerInspector';
import WinnerBanner from './dashboard/WinnerBanner';
import GuideModal from './dashboard/GuideModal';
import MiniDiceModal from './dashboard/MiniDiceModal';
import SoundToggle from './SoundToggle';

const COLOR_LABELS: Record<string, string> = {
  black: 'Чёрный',
  orange: 'Оранжевый',
  red: 'Красный',
  blue: 'Синий',
  green: 'Зелёный',
  yellow: 'Жёлтый',
};

const copyTextWithFallback = async (text: string): Promise<boolean> => {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below for non-HTTPS LAN origins.
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
};

export default function Dashboard() {
  const { state, playerId, socketFunctions } = useContext(stateContext);
  const displayPositions = useContext(displayPositionsContext);
  const [guideOpen, setGuideOpen] = useState(false);
  const [lanAddresses, setLanAddresses] = useState<string[]>([]);
  const [copiedLink, setCopiedLink] = useState(false);
  const copyTimerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/network-info')
      .then((res) => (res.ok ? res.json() as Promise<{ addresses?: unknown }> : null))
      .then((data) => {
        if (cancelled || !data || !Array.isArray(data.addresses)) return;
        const valid = data.addresses.filter((a): a is string => typeof a === 'string' && a.length > 0);
        setLanAddresses(valid);
      })
      .catch(() => {
        // Ignore network info fetch failures in offline/test contexts.
      });
    return () => {
      cancelled = true;
      if (copyTimerRef.current !== undefined) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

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
          <PlayerInspector />
          <CreditPanel />
          <TradePanel />
          <SellPrompts />
          <AuctionPanel tokensSettled={tokensSettled} />
          <WinnerBanner />
          {state.loaded && !state.boardState.gameStarted ? (() => {
            const currentDur = state.boardState.turnDuration ?? 90;
            const isHost = typeof playerId === 'string' && state.boardState.hostId === playerId;
            const roomCode = state.boardState.roomId ?? 'LOBBY';
            const isLocalHost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
            const portPart = window.location.port ? `:${window.location.port}` : '';
            const baseOrigin = (isLocalHost && lanAddresses[0])
              ? `${window.location.protocol}//${lanAddresses[0]}${portPart}`
              : window.location.origin;
            const shareUrl = `${baseOrigin}/?room=${encodeURIComponent(roomCode)}`;
            const handleCopyLink = () => {
              void copyTextWithFallback(shareUrl).then((ok) => {
                if (!ok) return;
                setCopiedLink(true);
                if (copyTimerRef.current !== undefined) {
                  window.clearTimeout(copyTimerRef.current);
                }
                copyTimerRef.current = window.setTimeout(() => setCopiedLink(false), 2000);
              });
            };
            const takenColors = new Set(
              Object.entries(state.players)
                .filter(([id]) => id !== playerId)
                .map(([, p]) => p.color),
            );
            const myColor = myPlayer?.color;
            return (
              <div className="lobby-panel">
                <div className="lobby-room-row">
                  <span className="lobby-room-code" title={shareUrl}>
                    {`Комната: ${roomCode}`}
                  </span>
                  <button
                    type="button"
                    className="lobby-copy-btn"
                    onClick={handleCopyLink}
                    title={shareUrl}
                  >
                    {copiedLink ? 'Скопировано!' : 'Скопировать ссылку'}
                  </button>
                  <SoundToggle className="lobby-copy-btn" />
                </div>
                {myPlayer ? (
                  <div className="lobby-colors" role="group" aria-label="Выбор цвета фишки">
                    <span className="lobby-colors__label">Цвет фишки:</span>
                    <div className="lobby-colors__swatches">
                      {PLAYER_COLORS.map((color) => {
                        const isSelected = myColor === color;
                        const isTaken = takenColors.has(color);
                        return (
                          <button
                            key={color}
                            type="button"
                            className={`lobby-color-dot${isSelected ? ' lobby-color-dot--selected' : ''}${isTaken ? ' lobby-color-dot--taken' : ''}`}
                            style={{ backgroundColor: color }}
                            disabled={isTaken}
                            aria-label={COLOR_LABELS[color] ?? color}
                            aria-pressed={isSelected}
                            title={isTaken ? `${COLOR_LABELS[color] ?? color} (занят)` : (COLOR_LABELS[color] ?? color)}
                            onClick={() => socketFunctions.selectColor(color)}
                          />
                        );
                      })}
                    </div>
                  </div>
                ) : null}
                <p className="lobby-timer-label">
                  {`Таймер хода: ${currentDur === 0 ? 'Выкл' : `${currentDur} с`}`}
                </p>
                {isHost ? (
                  <>
                    <div className="lobby-timer-buttons">
                      {([0, 30, 60, 90, 120] as TurnTimerSetting[]).map((dur) => (
                        <button
                          key={dur}
                          type="button"
                          className={`lobby-timer-btn${currentDur === dur ? ' lobby-timer-btn--active' : ''}`}
                          onClick={() => socketFunctions.setTurnTimer(dur)}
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
                  <p className="lobby-wait-note">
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
