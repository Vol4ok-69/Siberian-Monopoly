import {
  useState, useContext, useEffect, useLayoutEffect, useRef, type CSSProperties,
} from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import {
  tileState,
  colorGroups,
  BLACK_FRIDAY_DISCOUNT,
  BOOKMAKER_BET_CONFIG,
  calculateUnmortgageCost,
  isPropertyTradable,
} from '@monopoly/shared';
import stateContext from '../internal';
import sellPromptContext from '../sellPromptContext';
import './style/BackOfCard.css';

interface BackOfCardProps {
  id: number;
  handleCardClick: () => void;
  position: string;
}

const BackOfCard = ({ id, handleCardClick, position }: BackOfCardProps) => {
  const [ownership, setOwnership] = useState<string | false>(false);
  const [clampOffset, setClampOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const cardRef = useRef<HTMLElement | null>(null);
  const { state, playerId, socketFunctions } = useContext(stateContext);
  const { handlePutOpenMarket } = useContext(sellPromptContext);
  const reduced = useReducedMotion() ?? false;
  const owned = state.boardState.ownedProps[id];
  const tile = tileState[id];

  // Mirror the server's build/mortgage rules so buttons can be enabled/disabled
  // (the server still validates every action authoritatively).
  const isBuildable = (tile?.tileType === 'normal' || tile?.tileType === 'bookmaker') && typeof tile.houseCost === 'number';
  const group = tile?.color ? colorGroups[tile.color] : undefined;
  const ownsGroup = !!group && group.every(t => state.boardState.ownedProps[t]?.id === playerId);
  const groupHouses = group ? group.map(t => state.boardState.ownedProps[t]?.houses ?? 0) : [];
  const minGroupHouses = groupHouses.length ? Math.min(...groupHouses) : 0;
  const maxGroupHouses = groupHouses.length ? Math.max(...groupHouses) : 0;
  const groupHasMortgage = !!group && group.some(t => state.boardState.ownedProps[t]?.mortgaged);
  const myBalance = typeof playerId === 'string' ? state.players[playerId]?.accountBalance ?? 0 : 0;
  const houseCost = tile?.houseCost ?? 0;
  const houses = owned?.houses ?? 0;
  const isMortgaged = !!owned?.mortgaged;
  const mortgageValue = tile?.mortgage ?? Math.floor((tile?.price ?? 0) / 2);
  const baseUnmortgageCost = calculateUnmortgageCost(tile?.price ?? 0);
  const isBlackFriday = state.boardState.activeGlobalEvent?.type === 'black_friday';
  const unmortgageCost = isBlackFriday
    ? Math.max(mortgageValue, Math.floor(baseUnmortgageCost * (1 - BLACK_FRIDAY_DISCOUNT)))
    : baseUnmortgageCost;
  const gameActive = Boolean(state.boardState.gameStarted && !state.boardState.winner);
  const isBlockedByDebtOrLoan = Boolean(
    state.turnInfo.pendingDebtResolution?.debtorId === playerId
    || (state.boardState.currentPlayer.id === playerId && state.turnInfo.pendingLoanPayment),
  );

  const groupHasHouses = group ? group.some(t => (state.boardState.ownedProps[t]?.houses ?? 0) > 0) : false;
  const canBuild = gameActive && !isBlockedByDebtOrLoan && isBuildable && ownsGroup && !groupHasMortgage && !isMortgaged
    && houses < 5 && houses === minGroupHouses && myBalance >= houseCost;
  const canSellHouse = gameActive && isBuildable && houses > 0 && houses === maxGroupHouses;
  const canMortgage = gameActive && !isMortgaged && houses === 0 && !groupHasHouses && !!tile?.price;
  const canUnmortgage = gameActive && !isBlockedByDebtOrLoan && isMortgaged && myBalance >= unmortgageCost;
  const canSellOnMarket = gameActive && typeof playerId === 'string' && isPropertyTradable(state, playerId, id);

  const buildTitle = (() => {
    if (canBuild) return `Построить филиал ($${houseCost})`;
    if (!ownsGroup) return 'Для строительства соберите монополию отрасли';
    if (groupHasMortgage || isMortgaged) return 'Сначала снимите залог';
    if (houses >= 5) return 'Максимальный уровень (Штаб-квартира)';
    if (houses !== minGroupHouses) return 'Стройте равномерно по всей отрасли';
    return `Недостаточно средств ($${houseCost})`;
  })();
  const sellHouseTitle = (() => {
    if (canSellHouse) return `Продать филиал (+100% возврат $${houseCost})`;
    if (houses === 0) return 'Нет филиалов для продажи';
    return 'Продавайте с самого застроенного объекта';
  })();
  const mortgageTitle = (() => {
    if (canMortgage) return `Заложить за $${mortgageValue}`;
    if (houses > 0 || groupHasHouses) return 'Сначала продайте все филиалы отрасли';
    return 'Уже в залоге';
  })();
  const unmortgageTitle = canUnmortgage
    ? `Выкупить из залога за $${unmortgageCost}`
    : `Выкуп стоит $${unmortgageCost} - недостаточно средств`;

  useEffect(() => {
    if (Object.prototype.hasOwnProperty.call(state.boardState.ownedProps, id)) {
      setOwnership(state.boardState.ownedProps[id].id);
    } else {
      setOwnership(false);
    }
  }, [state.boardState.ownedProps, id]);

  // Clamp the expanded card inside the viewport with an 8px margin without accumulating drift on resize.
  useLayoutEffect(() => {
    const updateClamp = () => {
      const el = cardRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      // Subtract current CSS clamp offset to measure the natural un-clamped position first.
      const currentLeft = Number.parseFloat(el.style.getPropertyValue('--clamp-x') || '0') || 0;
      const currentTop = Number.parseFloat(el.style.getPropertyValue('--clamp-y') || '0') || 0;
      const baseLeft = rect.left - currentLeft;
      const baseRight = rect.right - currentLeft;
      const baseTop = rect.top - currentTop;
      const baseBottom = rect.bottom - currentTop;
      const pad = 8;
      let x = 0;
      let y = 0;
      if (baseBottom > window.innerHeight - pad) {
        y = (window.innerHeight - pad) - baseBottom;
      } else if (baseTop < pad) {
        y = pad - baseTop;
      }
      if (baseRight > window.innerWidth - pad) {
        x = (window.innerWidth - pad) - baseRight;
      } else if (baseLeft < pad) {
        x = pad - baseLeft;
      }
      setClampOffset({ x: Math.round(x), y: Math.round(y) });
    };

    const raf = window.requestAnimationFrame(updateClamp);
    window.addEventListener('resize', updateClamp);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', updateClamp);
    };
  }, [id, ownership, houses, isMortgaged]);

  const renderDetails = () => {
    if (tile.tileType === 'normal' && tile.rentTiers) {
      return (
        <>
          {typeof tile.monopolyRent === 'number' ? (
            <section className="tile-back__details--wrapper">
              <p className="tile-back__details">С монополией (без филиалов)</p>
              <span className="tile-back__details--price">${tile.monopolyRent}</span>
            </section>
          ) : null}
          <section className="tile-back__details--wrapper">
            <p className="tile-back__details">С 1 филиалом</p>
            <span className="tile-back__details--price">${tile.rentTiers[0]}</span>
          </section>
          <section className="tile-back__details--wrapper">
            <p className="tile-back__details">С 2 филиалами</p>
            <span className="tile-back__details--price">${tile.rentTiers[1]}</span>
          </section>
          <section className="tile-back__details--wrapper">
            <p className="tile-back__details">С 3 филиалами</p>
            <span className="tile-back__details--price">${tile.rentTiers[2]}</span>
          </section>
          <section className="tile-back__details--wrapper">
            <p className="tile-back__details">С 4 филиалами</p>
            <span className="tile-back__details--price">${tile.rentTiers[3]}</span>
          </section>
          <section className="tile-back__details--wrapper">
            <p className="tile-back__details">Со штаб-квартирой</p>
            <span className="tile-back__details--price">${tile.rentTiers[4]}</span>
          </section>
          {tile.houseCost ? (
            <section className="tile-back__details--wrapper">
              <p className="tile-back__details">Стоимость филиала</p>
              <span className="tile-back__details--price">${tile.houseCost}</span>
            </section>
          ) : null}
        </>
      );
    }

    if (tile.tileType === 'bookmaker') {
      return (
        <>
          <p className="tile-back__details" style={{ fontWeight: 'bold', margin: '0.2vmin 0' }}>Обязательная ставка:</p>
          <section className="tile-back__details--wrapper">
            <p className="tile-back__details">Без монополии</p>
            <span className="tile-back__details--price">${BOOKMAKER_BET_CONFIG.base}</span>
          </section>
          <section className="tile-back__details--wrapper">
            <p className="tile-back__details">С монополией (без филиалов)</p>
            <span className="tile-back__details--price">${BOOKMAKER_BET_CONFIG.monopoly}</span>
          </section>
          <section className="tile-back__details--wrapper">
            <p className="tile-back__details">С 1 филиалом</p>
            <span className="tile-back__details--price">${BOOKMAKER_BET_CONFIG.houseTiers[0]}</span>
          </section>
          <section className="tile-back__details--wrapper">
            <p className="tile-back__details">С 2 филиалами</p>
            <span className="tile-back__details--price">${BOOKMAKER_BET_CONFIG.houseTiers[1]}</span>
          </section>
          <section className="tile-back__details--wrapper">
            <p className="tile-back__details">С 3 филиалами</p>
            <span className="tile-back__details--price">${BOOKMAKER_BET_CONFIG.houseTiers[2]}</span>
          </section>
          <section className="tile-back__details--wrapper">
            <p className="tile-back__details">С 4 филиалами</p>
            <span className="tile-back__details--price">${BOOKMAKER_BET_CONFIG.houseTiers[3]}</span>
          </section>
          <section className="tile-back__details--wrapper">
            <p className="tile-back__details">Со штаб-квартирой</p>
            <span className="tile-back__details--price">${BOOKMAKER_BET_CONFIG.houseTiers[4]}</span>
          </section>
          {tile.houseCost ? (
            <section className="tile-back__details--wrapper">
              <p className="tile-back__details">Стоимость филиала</p>
              <span className="tile-back__details--price">${tile.houseCost}</span>
            </section>
          ) : null}
        </>
      );
    }

    if (tile.tileType === 'car' && tile.carRentTiers) {
      return (
        <>
          <p className="tile-back__details" style={{ fontWeight: 'bold', margin: '0.2vmin 0' }}>Аренда автопарка:</p>
          <section className="tile-back__details--wrapper">
            <p className="tile-back__details">1 автомобиль</p>
            <span className="tile-back__details--price">${tile.carRentTiers[0]}</span>
          </section>
          <section className="tile-back__details--wrapper">
            <p className="tile-back__details">2 автомобиля</p>
            <span className="tile-back__details--price">${tile.carRentTiers[1]}</span>
          </section>
          <section className="tile-back__details--wrapper">
            <p className="tile-back__details">3 автомобиля</p>
            <span className="tile-back__details--price">${tile.carRentTiers[2]}</span>
          </section>
          <section className="tile-back__details--wrapper">
            <p className="tile-back__details">4 автомобиля</p>
            <span className="tile-back__details--price">${tile.carRentTiers[3]}</span>
          </section>
        </>
      );
    }

    if (tile.tileType === 'gamedev') {
      return (
        <>
          <p className="tile-back__details" style={{ fontWeight: 'bold', margin: '0.2vmin 0' }}>Аренда (от кубиков):</p>
          <section className="tile-back__details--wrapper">
            <p className="tile-back__details">1 компания</p>
            <span className="tile-back__details--price">10x бросок</span>
          </section>
          <section className="tile-back__details--wrapper">
            <p className="tile-back__details">2 компании</p>
            <span className="tile-back__details--price">25x бросок</span>
          </section>
        </>
      );
    }

    if (tile.tileType === 'rest') {
      return (
        <section className="tile-back__details--wrapper" style={{ display: 'flex', flexDirection: 'column', gap: '0.35vmin', padding: '0.2vmin 0.3vmin' }}>
          <p className="tile-back__details"><strong>Выберите 1 из 4 действий:</strong></p>
          <p className="tile-back__details"><strong>1. Кубышка</strong> - забрать весь фонд «Отдых» (налоги, залоги, штрафы «Шанса», аренда в тюрьме).</p>
          <p className="tile-back__details"><strong>2. Казино ($100)</strong> - выбрать 1–3 числа (1–6) и бросить кубик: угадано за 1 число → $600, за 2 → $400, за 3 → $200; проигрыш → $100 в «Кубышку».</p>
          <p className="tile-back__details"><strong>3. Портал</strong> - пул из 3–10 клеток (+$20 за каждую сверх 3), затем перенос на выбранную.</p>
          <p className="tile-back__details"><strong>4. Срочный выкуп</strong> - продать свою компанию банку за 150% цены (заложенную - 150% от выкупа).</p>
        </section>
      );
    }

    if (tile.tileType === 'chance') {
      return (
        <section className="tile-back__details--wrapper" style={{ display: 'flex', flexDirection: 'column', gap: '0.3vmin', padding: '0.2vmin 0.3vmin' }}>
          <p className="tile-back__details"><strong>Колода «Шанс» (24 карты):</strong></p>
          <p className="tile-back__details">• <strong>5</strong> бонусов от банка (+$75…+$200)</p>
          <p className="tile-back__details">• <strong>2</strong> сбора с каждого игрока (+$25 / +$50)</p>
          <p className="tile-back__details">• <strong>5</strong> штрафов в «Кубышку» (−$50…−$150)</p>
          <p className="tile-back__details">• <strong>1</strong> выплата каждому игроку (−$50)</p>
          <p className="tile-back__details">• <strong>1</strong> капремонт ($25/филиал, $75/ШК)</p>
          <p className="tile-back__details">• <strong>8</strong> перемещений (с бонусом «Старт»)</p>
          <p className="tile-back__details">• <strong>1</strong> в тюрьму • <strong>1</strong> выход из тюрьмы</p>
        </section>
      );
    }

    if (tile.specialMechanic) {
      return (
        <section className="tile-back__details--wrapper" style={{ display: 'block', padding: '0.3vmin' }}>
          <p className="tile-back__details" style={{ fontSize: '1.15vmin', lineHeight: '1.25' }}>{tile.specialMechanic}</p>
        </section>
      );
    }

    return null;
  };

  return (
    <motion.div
      className={`tile-back--container tile${id}`}
      initial={reduced ? { opacity: 0 } : { rotateY: -90, opacity: 0 }}
      animate={reduced ? { opacity: 1 } : { rotateY: 0, opacity: 1 }}
      transition={reduced ? { duration: 0 } : { duration: 0.35, ease: 'easeOut' }}
      style={{ transformPerspective: 600 }}
    >
      <article
        ref={cardRef}
        role="presentation"
        onClick={handleCardClick}
        className={`Tile-back tile-back__${position}`}
        style={{
          '--clamp-x': `${clampOffset.x}px`,
          '--clamp-y': `${clampOffset.y}px`,
        } as CSSProperties}
      >
        <p className="tile-back__name" style={tile.colorHex ? { backgroundColor: tile.colorHex } : undefined}>
          {tile.streetName}
        </p>
        {tile.logo ? (
          <img className="tile-back__logo" src={`/logos/${tile.logo}`} alt={tile.streetName} />
        ) : null}
        {tile.price ? (
          <section className="tile-back__prices">
            <p className="tile-back__price">{`Цена: $${tile.price}`}</p>
            {typeof tile.rent === 'number' && tile.tileType === 'normal' ? (
              <p className="tile-back__rent">{`Базовая аренда: $${tile.rent}`}</p>
            ) : null}
            <p className="tile-back__mortgage-info" style={{ fontSize: '1.02vmin', color: '#555', margin: '0.1vmin 0' }}>
              {`Залог: +$${mortgageValue} | Выкуп: -$${unmortgageCost}`}
            </p>
          </section>
        ) : null}
        {tile.price ? (
          <div className="tile-back__owner-status" style={{ fontSize: '1.12vmin', margin: '0.15vmin 0', fontWeight: 600 }}>
            {ownership ? (() => {
              const ownerColor = state.boardState.ownedProps[id]?.color ?? '#222';
              return (
                <span
                  className="tile-back__owner-pill"
                  style={{
                    backgroundColor: `color-mix(in srgb, ${ownerColor} 20%, #ffffff)`,
                    borderBottom: `3px solid ${ownerColor}`,
                  }}
                >
                  <span className="tile-back__owner-dot" style={{ backgroundColor: ownerColor }} />
                  <span className="tile-back__owner-name">
                    {`Владелец: ${state.players[ownership]?.name ?? 'Игрок'}`}
                  </span>
                </span>
              );
            })() : (
              <span style={{ color: '#2e7d32' }}>Свободна</span>
            )}
          </div>
        ) : null}
        <p className="tile-back__line" />
        {renderDetails()}
        {owned?.mortgaged ? <p className="tile-back__mortgaged">В ЗАЛОГЕ</p> : null}
        {owned && owned.houses > 0 ? (
          <p className="tile-back__houses">
            {owned.houses === 5 ? '🏢 Штаб-квартира' : `🏠 ${owned.houses} ${owned.houses === 1 ? 'филиал' : owned.houses < 5 ? 'филиала' : 'филиалов'}`}
          </p>
        ) : null}
        {ownership && ownership === playerId ? (
          <section className="tile-back__buttons">
            {isBuildable && !isMortgaged ? (
              <>
                <button type="button" disabled={!canBuild} title={buildTitle} onClick={e => { e.stopPropagation(); socketFunctions.buildHouse(id); }} className="tile-back__button">Филиал</button>
                <button type="button" disabled={!canSellHouse} title={sellHouseTitle} onClick={e => { e.stopPropagation(); socketFunctions.sellHouse(id); }} className="tile-back__button">Продать ф.</button>
              </>
            ) : null}
            {isMortgaged ? (
              <button type="button" disabled={!canUnmortgage} title={unmortgageTitle} onClick={e => { e.stopPropagation(); socketFunctions.unmortgageProperty(id); }} className="tile-back__button">Выкупить</button>
            ) : (
              <button type="button" disabled={!canMortgage} title={mortgageTitle} onClick={e => { e.stopPropagation(); socketFunctions.mortgageProperty(id); }} className="tile-back__button">Заложить</button>
            )}
            <button
              type="button"
              disabled={!canSellOnMarket}
              title={canSellOnMarket ? 'Выставить на открытый рынок' : 'Сначала продайте все филиалы в отрасли'}
              onClick={e => { e.stopPropagation(); handlePutOpenMarket(id); }}
              className="tile-back__button"
            >
              Продать
            </button>
          </section>
        ) : null}
      </article>
    </motion.div>
  );
};

export default BackOfCard;
