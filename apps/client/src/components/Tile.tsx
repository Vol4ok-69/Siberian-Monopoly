import { useContext, type CSSProperties } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import './style/Board.css';
import stateContext from '../internal';
import displayPositionsContext from '../displayPositionsContext';
import BackOfCard from './BackOfCard';
import cardFlipContext from '../cardFlipContext';
import { tileState, type Tile as TileData } from '@monopoly/shared';

interface TileProps {
  id: number;
  position: string;
  tile?: TileData;
}

// Renders the tokens of every player currently standing on this tile. Each token
// carries a stable `layoutId`, so when a player moves the token glides from its
// old tile to the new one (framer-motion shared-layout animation).
function PlayerTokens({ tileId }: { tileId: number }) {
  const { state } = useContext(stateContext);
  const displayPositions = useContext(displayPositionsContext);
  const reduced = useReducedMotion() ?? false;
  return (
    <div className="player__token--wrapper">
      {Object.keys(state.players)
        .filter(playerKey => (displayPositions[playerKey] ?? state.players[playerKey].currentTile)
          === tileId)
        .map(playerKey => (
          <motion.div
            key={playerKey}
            layoutId={`token-${playerKey}`}
            className="player__token"
            style={{ backgroundColor: state.players[playerKey].color }}
            transition={reduced
              ? { duration: 0 }
              : { type: 'tween', ease: 'linear', duration: 0.18 }}
          >
            <span className="player__token-initial">
              {state.players[playerKey].name.slice(0, 1).toUpperCase()}
            </span>
          </motion.div>
        ))}
    </div>
  );
}

function Tile({ id, position, tile: propsTile }: TileProps) {
  const tile = propsTile ?? tileState[id];
  const { state } = useContext(stateContext);
  const { cardsBack, dispatch } = useContext(cardFlipContext);

  const handleCardClick = () => {
    const cardsFlipped = cardsBack.map((card, index) => {
      if (card.clicked) return { ...card, clicked: false };
      if (index === id) return { ...card, clicked: true };
      return card;
    });
    dispatch({ type: 'FLIP_CARD', payload: cardsFlipped });
  };

  const isOwned = state.loaded
    && Object.prototype.hasOwnProperty.call(state.boardState.ownedProps, id);
  const owned = isOwned ? state.boardState.ownedProps[id] : undefined;

  if (!cardsBack[id]?.clicked) {
    const isCompany = typeof tile.price === 'number';

    return (
      <article
        role="presentation"
        onClick={handleCardClick}
        className={`Tile tile${id} ${position}${owned ? ' tile--owned' : ''}${owned?.mortgaged ? ' tile--mortgaged' : ''}`}
        id={String(id)}
        style={owned ? ({ '--owner-color': owned.color } as CSSProperties) : undefined}
      >
        {owned
          ? (
            <div
              className={`tile__owner-frame${owned.mortgaged ? ' tile__owner-frame--mortgaged' : ''}`}
              title={`Владелец: ${state.players[owned.id]?.name ?? 'Игрок'}`}
            />
          )
          : null}
        {owned && owned.mortgaged
          ? <div className="tile__mortgaged" title="Заложено — не приносит аренду">З</div>
          : null}
        {owned && (owned.sealedRounds ?? 0) > 0
          ? (
            <span
              title="Опечатано: аренда не взимается"
              style={{ position: 'absolute', top: '2px', right: '2px', fontSize: '12px', zIndex: 5 }}
            >
              ⛔
            </span>
          )
          : null}
        {state.loaded
          && state.boardState.activeGlobalEvent?.type === 'cyberattack'
          && (tile.color === 'blue' || tile.color === 'pink')
          ? (
            <span
              title="Отключено кибератакой"
              style={{ position: 'absolute', bottom: '2px', right: '2px', fontSize: '12px', zIndex: 5 }}
            >
              ⚡
            </span>
          )
          : null}
        {owned && owned.houses > 0
          ? (
            <div
              className="tile__buildings"
              title={owned.houses === 5 ? 'Штаб-квартира' : `${owned.houses} филиал(а)`}
            >
              {owned.houses === 5
                ? <span className="tile__building tile__building--hotel" />
                : Array.from({ length: owned.houses }).map((_unused, index) => (
                  <span key={`house-${index}`} className="tile__building" />
                ))}
            </div>
          )
          : null}
        {isCompany
          ? (
            <>
              {tile.colorHex ? (
                <div className="tile__color-box" style={{ backgroundColor: tile.colorHex }} />
              ) : null}
              <div className="tile__wrapper">
                <p className="tile__street-name">{tile.streetName}</p>
                {tile.logo ? (
                  <img
                    className="tile__logo"
                    src={`/logos/${tile.logo}`}
                    alt={tile.streetName}
                    loading="lazy"
                  />
                ) : null}
                <PlayerTokens tileId={id} />
                <p className="tile__price">{`$${tile.price}`}</p>
              </div>
            </>
          )
          : (
            <div className="tile__special--wrapper">
              <p className="tile__special-name">{tile.streetName}</p>
              {tile.logo ? (
                <img
                  className="tile__logo"
                  src={`/logos/${tile.logo}`}
                  alt={tile.streetName}
                  loading="lazy"
                />
              ) : (
                (() => {
                  const iconMap: Record<string, string> = {
                    start: '/icons/go.gif',
                    chance: '/icons/chance.png',
                    tax: '/icons/tax.png',
                    jail: '/icons/jail.png',
                    gojail: '/icons/gotojail.gif',
                  };
                  const src = iconMap[tile.tileType];
                  return src ? (
                    <img
                      className="tile__logo"
                      src={src}
                      alt={tile.streetName}
                      loading="lazy"
                    />
                  ) : null;
                })()
              )}
              <PlayerTokens tileId={id} />
              {tile.taxAmount ? (
                <p className="tile__special--price">{`$${tile.taxAmount}`}</p>
              ) : tile.taxPercent ? (
                <p className="tile__special--price">{`${tile.taxPercent}%`}</p>
              ) : null}
            </div>
          )}
      </article>
    );
  }
  return <BackOfCard id={id} handleCardClick={handleCardClick} position={position} />;
}

export default Tile;
