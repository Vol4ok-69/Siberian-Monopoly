import { useContext, useEffect, useMemo, useState } from 'react';
import {
  ACCELERATION_TIERS,
  CASINO_PAYOUTS,
  CASINO_STAKE,
  GLOBAL_EVENT_INTERVAL_ROUNDS,
  PORTAL_EXTRA_TILE_COST,
  PORTAL_MAX_POOL,
  PORTAL_MIN_POOL,
  RARE_TRAIT_CHANCE_BREWERY,
  RARE_TRAIT_CHANCE_DEFAULT,
  calculateTotalAssets,
  calculateUnmortgageCost,
  calculateUrgentBuyoutPayout,
  chanceCards,
  colorGroups,
  roundMoney,
  tileState,
  type GameCard,
  type GlobalEventType,
} from '@monopoly/shared';
import stateContext from '../../internal';
import { formatMoney } from './format';
import '../style/GuideModal.css';

interface GuideModalProps {
  open: boolean;
  onClose: () => void;
}

type GuideTab = 'telemetry' | 'chance' | 'rest' | 'industries' | 'events';
type ChanceCategory = 'all' | 'bonus' | 'penalty' | 'move' | 'jail';

interface GlobalEventInfo {
  type: GlobalEventType;
  title: string;
  durationLabel: string;
  description: string;
}

const GLOBAL_EVENTS_CATALOG: GlobalEventInfo[] = [
  {
    type: 'uav_attack',
    title: 'Атака БПЛА',
    durationLabel: 'Мгновенно',
    description: '5 случайных компаний поражены: −1 уровень постройки или ремонт 25% номинала в фонд «Отдых».',
  },
  {
    type: 'arrest',
    title: 'Следственные действия / Арест',
    durationLabel: '3 раунда',
    description: '5 случайных компаний опечатаны на 3 полных раунда (аренда = 0, редкие особенности отключены).',
  },
  {
    type: 'commodity_dividends',
    title: 'Сырьевые дивиденды',
    durationLabel: 'Мгновенно',
    description: 'Каждый активный игрок получает по +$250 от государства.',
  },
  {
    type: 'tax_audit',
    title: 'Налоговая проверка ФНС',
    durationLabel: 'Мгновенно',
    description: 'Списание в фонд «Отдых»: $30 за филиал и $80 за штаб-квартиру.',
  },
  {
    type: 'cyberattack',
    title: 'Кибератака и сбой инфраструктуры',
    durationLabel: '5 раундов',
    description: 'IT и Соцсети отключены на 5 раундов. Соберите $300 взносов для досрочного восстановления.',
  },
  {
    type: 'logistics_crisis',
    title: 'Кризис логистики и топлива',
    durationLabel: '3 раунда',
    description: 'Аренда всех 4 автомобильных компаний снижена вдвое на 3 раунда.',
  },
  {
    type: 'import_substitution',
    title: 'Госпрограмма импортозамещения',
    durationLabel: 'Мгновенно',
    description: 'Бесплатный +1 филиал в случайной монополии (или $200 за компанию, если все на уровне ШК).',
  },
  {
    type: 'capital_amnesty',
    title: 'Амнистия капитала',
    durationLabel: 'Мгновенно',
    description: 'Все заключённые освобождены бесплатно, +$300 в фонд «Отдых».',
  },
  {
    type: 'consumer_boom',
    title: 'Потребительский бум',
    durationLabel: '3 раунда',
    description: 'Аренда в Ресторанах и Продуктах увеличена в 1.5 раза на 3 раунда.',
  },
  {
    type: 'antimonopoly_law',
    title: 'Антимонопольный закон',
    durationLabel: 'Мгновенно',
    description: 'Игроки с максимумом штаб-квартир принудительно продают 1 ШК банку по номиналу.',
  },
  {
    type: 'black_friday',
    title: 'Чёрная пятница',
    durationLabel: '1 раунд',
    description: 'Скидка 30% на покупку свободных компаний и снятие залога на 1 раунд.',
  },
];

const INDUSTRY_TRAITS: Record<string, string> = {
  lightblue: 'Уронили витринный iPhone: штраф $50 в «Кубышку».',
  pink: 'Теневой бан: аренда не платится, пропуск следующего хода.',
  orange: 'Пьяный угар: телепорт на случайную клетку поля.',
  red: 'Потерянная посылка: владелец выплачивает гостю $100.',
  yellow: 'Пищевое отравление: 50% аренды, тюрьма и пропуск хода.',
  green: 'Просрочка: магазин опечатан на 1 раунд, аренда = $0.',
  blue: 'Оффер от эйчаров: владелец платит гостю 5% аренды 3 раунда.',
};

const INDUSTRY_NAMES: Record<string, string> = {
  lightblue: 'Электроника',
  pink: 'Соцсети',
  orange: 'Пивоварни',
  red: 'Маркетплейсы',
  yellow: 'Рестораны',
  green: 'Продукты',
  blue: 'IT и разработка',
};

const formatDuration = (totalSeconds: number): string => {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
};

const getCardCategories = (card: GameCard): ChanceCategory[] => {
  const cats: ChanceCategory[] = [];
  if (card.reward || card.collectFromEachPlayer) cats.push('bonus');
  if (card.penalty || card.penaltyToRestFund || card.payEachPlayer || card.repairPerHouse || card.repairPerHotel) {
    cats.push('penalty');
  }
  if (typeof card.moveToTile === 'number' || typeof card.moveBy === 'number') cats.push('move');
  if (card.goToJail || card.getOutOfJailFree) cats.push('jail');
  return cats;
};

const getCardBadges = (card: GameCard): { label: string; variant: 'good' | 'warn' | 'danger' | 'purple' | 'default' }[] => {
  const badges: { label: string; variant: 'good' | 'warn' | 'danger' | 'purple' | 'default' }[] = [];
  if (typeof card.reward === 'number') {
    badges.push({ label: `+$${card.reward} из банка`, variant: 'good' });
  }
  if (typeof card.collectFromEachPlayer === 'number') {
    badges.push({ label: `+$${card.collectFromEachPlayer} с каждого`, variant: 'good' });
  }
  if (typeof card.penaltyToRestFund === 'number') {
    badges.push({ label: `−$${card.penaltyToRestFund} в «Кубышку»`, variant: 'warn' });
  }
  if (typeof card.payEachPlayer === 'number') {
    badges.push({ label: `−$${card.payEachPlayer} каждому`, variant: 'danger' });
  }
  if (typeof card.repairPerHouse === 'number' || typeof card.repairPerHotel === 'number') {
    badges.push({
      label: `$${card.repairPerHouse ?? 0}/филиал, $${card.repairPerHotel ?? 0}/ШК`,
      variant: 'warn',
    });
  }
  if (typeof card.moveToTile === 'number') {
    const dest = tileState[card.moveToTile]?.streetName ?? `#${card.moveToTile + 1}`;
    badges.push({ label: `Перенос: ${dest}`, variant: 'purple' });
  }
  if (typeof card.moveBy === 'number') {
    badges.push({ label: `${card.moveBy > 0 ? `+${card.moveBy}` : card.moveBy} кл.`, variant: 'purple' });
  }
  if (card.passStartIfWrapped) {
    badges.push({ label: 'Бонус «Старт»', variant: 'good' });
  }
  if (card.resolveLandingTile) {
    badges.push({ label: 'Отработка клетки', variant: 'default' });
  }
  if (card.goToJail) {
    badges.push({ label: 'В тюрьму', variant: 'danger' });
  }
  if (card.getOutOfJailFree) {
    badges.push({ label: 'Освобождение из тюрьмы', variant: 'good' });
  }
  return badges;
};

export default function GuideModal({ open, onClose }: GuideModalProps) {
  const { state } = useContext(stateContext);
  const [tab, setTab] = useState<GuideTab>('telemetry');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [chanceQuery, setChanceQuery] = useState('');
  const [chanceCat, setChanceCat] = useState<ChanceCategory>('all');

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !state.boardState.gameStarted) return undefined;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [open, state.boardState.gameStarted]);

  const filteredChance = useMemo(() => {
    const q = chanceQuery.trim().toLowerCase();
    return chanceCards.filter((card) => {
      if (chanceCat !== 'all' && !getCardCategories(card).includes(chanceCat)) return false;
      if (!q) return true;
      return (card.title ?? '').toLowerCase().includes(q) || card.message.toLowerCase().includes(q);
    });
  }, [chanceQuery, chanceCat]);

  if (!open) return null;

  const gameStarted = state.boardState.gameStarted;
  const gameStartTime = state.boardState.gameStartTime;
  const elapsedSec = gameStarted && typeof gameStartTime === 'number'
    ? Math.max(0, (nowMs - gameStartTime) / 1000)
    : null;

  const roundCount = state.boardState.roundCount ?? 0;
  const currentRound = roundCount + 1;
  const roundsUntilEvent = GLOBAL_EVENT_INTERVAL_ROUNDS - (roundCount % GLOBAL_EVENT_INTERVAL_ROUNDS);

  const tierIdx = state.boardState.accelerationTier ?? 0;
  const currentTier = ACCELERATION_TIERS[Math.min(ACCELERATION_TIERS.length - 1, Math.max(0, tierIdx))];
  const nextTier = tierIdx + 1 < ACCELERATION_TIERS.length ? ACCELERATION_TIERS[tierIdx + 1] : null;
  const secUntilNextTier = nextTier && elapsedSec !== null
    ? Math.max(0, nextTier.minMinutes * 60 - elapsedSec)
    : null;

  const activeEvent = state.boardState.activeGlobalEvent;
  const isCyberattack = activeEvent?.type === 'cyberattack' && (activeEvent.remainingRounds ?? 0) > 0;

  const getSealedCount = (indices: number[]) =>
    indices.filter((idx) => (state.boardState.ownedProps[idx]?.sealedRounds ?? 0) > 0).length;

  const badgeClass = (v: 'good' | 'warn' | 'danger' | 'purple' | 'default') =>
    v === 'default' ? 'guide-badge' : `guide-badge guide-badge--${v}`;

  const examplePrice = 200;
  const exampleUnmortgage = calculateUnmortgageCost(examplePrice);
  const exampleBuyoutFree = calculateUrgentBuyoutPayout(examplePrice, false);
  const exampleBuyoutMortgaged = calculateUrgentBuyoutPayout(examplePrice, true);

  return (
    <div
      className="guide-backdrop guide-backdrop--aux"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="guide-modal" role="dialog" aria-modal="true" aria-label="Справочник и телеметрия партии">
        <div className="guide-header">
          <h2 className="guide-header__title">Справочник и телеметрия партии</h2>
          <button type="button" className="guide-close-btn" aria-label="Закрыть" onClick={onClose}>
            ×
          </button>
        </div>

        <div className="guide-tabs">
          <button
            type="button"
            className={`guide-tab${tab === 'telemetry' ? ' guide-tab--active' : ''}`}
            onClick={() => setTab('telemetry')}
          >
            Телеметрия
          </button>
          <button
            type="button"
            className={`guide-tab${tab === 'chance' ? ' guide-tab--active' : ''}`}
            onClick={() => setTab('chance')}
          >
            {`Шанс (${chanceCards.length})`}
          </button>
          <button
            type="button"
            className={`guide-tab${tab === 'rest' ? ' guide-tab--active' : ''}`}
            onClick={() => setTab('rest')}
          >
            Отдых
          </button>
          <button
            type="button"
            className={`guide-tab${tab === 'industries' ? ' guide-tab--active' : ''}`}
            onClick={() => setTab('industries')}
          >
            Отрасли
          </button>
          <button
            type="button"
            className={`guide-tab${tab === 'events' ? ' guide-tab--active' : ''}`}
            onClick={() => setTab('events')}
          >
            {`События (${GLOBAL_EVENTS_CATALOG.length})`}
          </button>
        </div>

        <div className="guide-body">
          {tab === 'telemetry' ? (
            <>
              <div className="guide-metrics">
                <div className="guide-metric-card">
                  <div className="guide-metric-card__label">Длительность игры</div>
                  <div className="guide-metric-card__value">
                    {elapsedSec !== null ? formatDuration(elapsedSec) : '–'}
                  </div>
                  <div className="guide-metric-card__sub">
                    {gameStarted ? `Фонд «Отдых»: ${formatMoney(state.boardState.restFund)}` : 'Партия ещё не началась'}
                  </div>
                </div>

                <div className="guide-metric-card">
                  <div className="guide-metric-card__label">Текущий раунд</div>
                  <div className="guide-metric-card__value">{gameStarted ? currentRound : '–'}</div>
                  <div className="guide-metric-card__sub">
                    {`До след. глобального события: ${roundsUntilEvent} р.`}
                  </div>
                </div>

                <div className="guide-metric-card">
                  <div className="guide-metric-card__label">{`Ускорение (ступень ${tierIdx})`}</div>
                  <div className="guide-metric-card__value">
                    {`Налог ${roundMoney(currentTier.rentTax * 100)}%`}
                  </div>
                  <div className="guide-metric-card__sub">
                    {nextTier
                      ? `Далее через ${secUntilNextTier !== null ? formatDuration(secUntilNextTier) : `${nextTier.minMinutes}:00`}: Старт ${formatMoney(nextTier.passStart)}/${formatMoney(nextTier.exactStart)}, налог ${roundMoney(nextTier.rentTax * 100)}%`
                      : 'Максимальная ступень'}
                  </div>
                </div>
              </div>

              <div className="guide-table-wrap">
                <table className="guide-table">
                  <thead>
                    <tr>
                      <th>Игрок</th>
                      <th>Баланс</th>
                      <th>Компании</th>
                      <th>Постройки</th>
                      <th>Кредит</th>
                      <th>Всего активов</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(state.players).length === 0 ? (
                      <tr>
                        <td colSpan={6} className="guide-empty">Игроков пока нет</td>
                      </tr>
                    ) : Object.entries(state.players).map(([id, player]) => {
                      let totalProps = 0;
                      let mortgagedProps = 0;
                      let sealedProps = 0;
                      let housesValue = 0;
                      for (const [idxStr, owned] of Object.entries(state.boardState.ownedProps)) {
                        if (!owned || owned.id !== id) continue;
                        totalProps += 1;
                        if (owned.mortgaged) mortgagedProps += 1;
                        if ((owned.sealedRounds ?? 0) > 0) sealedProps += 1;
                        const tile = tileState[Number(idxStr)];
                        if (owned.houses > 0 && typeof tile?.houseCost === 'number') {
                          housesValue += owned.houses * tile.houseCost;
                        }
                      }
                      const totalAssets = calculateTotalAssets(state, id);
                      const loan = player.activeLoan;
                      return (
                        <tr key={id}>
                          <td>
                            <span className="guide-player-dot" style={{ backgroundColor: player.color }} />
                            <strong>{player.name}</strong>
                          </td>
                          <td>{formatMoney(player.accountBalance)}</td>
                          <td>
                            {totalProps}
                            {mortgagedProps > 0 ? ` (залог: ${mortgagedProps})` : ''}
                            {sealedProps > 0 ? ` (опеч.: ${sealedProps})` : ''}
                          </td>
                          <td>{formatMoney(housesValue)}</td>
                          <td>
                            {loan
                              ? `${formatMoney(loan.remainingBalance)} (${loan.remainingTurns} х.)`
                              : '–'}
                          </td>
                          <td><strong>{formatMoney(totalAssets)}</strong></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}

          {tab === 'chance' ? (
            <>
              <div className="guide-controls">
                <input
                  type="text"
                  className="guide-search"
                  value={chanceQuery}
                  onChange={(e) => setChanceQuery(e.target.value)}
                  placeholder="Поиск по названию или тексту карты..."
                />
                <div className="guide-filter-group">
                  {([
                    ['all', 'Все'],
                    ['bonus', 'Бонусы'],
                    ['penalty', 'Штрафы'],
                    ['move', 'Перелёты'],
                    ['jail', 'Тюрьма'],
                  ] as [ChanceCategory, string][]).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      className={`guide-chip${chanceCat === key ? ' guide-chip--active' : ''}`}
                      onClick={() => setChanceCat(key)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {filteredChance.length === 0 ? (
                <div className="guide-empty">Карточки не найдены</div>
              ) : (
                <div className="guide-list">
                  {filteredChance.map((card, idx) => (
                    <div key={`${card.title ?? idx}-${idx}`} className="guide-item">
                      <div className="guide-item__head">
                        <span className="guide-item__title">{card.title ?? `Карта #${idx + 1}`}</span>
                      </div>
                      <p className="guide-item__text">{card.message}</p>
                      <div className="guide-badges">
                        {getCardBadges(card).map((b, bi) => (
                          <span key={bi} className={badgeClass(b.variant)}>{b.label}</span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : null}

          {tab === 'rest' ? (
            <div className="guide-list">
              <p className="guide-note">
                Клетка №21 («Отдых») – это особая точка на поле, где вы сами выбираете, как поступить.
                При остановке нужно выбрать ровно <strong>1 из 4 действий</strong>. После выполнения ход переходит к следующему игроку (или повторяется, если вы пришли сюда дублем).
              </p>

              <div className="guide-item">
                <div className="guide-item__head">
                  <span className="guide-item__title">1. Забрать кубышку</span>
                  <span className="guide-badge guide-badge--good">{`Сейчас: ${formatMoney(state.boardState.restFund)}`}</span>
                </div>
                <p className="guide-item__text">
                  Бесплатно забираете все деньги, накопившиеся в общем фонде «Отдых». Туда попадают подоходный налог ($200),
                  налог на роскошь, штрафы из карточек «Шанс», залог за выход из тюрьмы ($50) и аренда тех владельцев,
                  которые сами сидят в тюрьме. После того как вы заберёте кубышку, фонд обнуляется и начинает копиться заново.
                </p>
              </div>

              <div className="guide-item">
                <div className="guide-item__head">
                  <span className="guide-item__title">2. Казино</span>
                  <span className="guide-badge guide-badge--warn">{`Ставка: ${formatMoney(CASINO_STAKE)}`}</span>
                </div>
                <p className="guide-item__text">
                  {`Вы платите ставку ${formatMoney(CASINO_STAKE)} и выбираете от 1 до 3 уникальных чисел от 1 до 6, после чего бросается один кубик. Если выпало одно из выбранных чисел, вы получаете: за 1 число – ${formatMoney(CASINO_PAYOUTS[1])}, за 2 числа – ${formatMoney(CASINO_PAYOUTS[2])}, за 3 числа – ${formatMoney(CASINO_PAYOUTS[3])}. Если не угадали – ставка ${formatMoney(CASINO_STAKE)} уходит в «Кубышку».`}
                </p>
              </div>

              <div className="guide-item">
                <div className="guide-item__head">
                  <span className="guide-item__title">3. Портал</span>
                  <span className="guide-badge guide-badge--purple">
                    {`Пул: ${PORTAL_MIN_POOL}–${PORTAL_MAX_POOL} клеток (+${formatMoney(PORTAL_EXTRA_TILE_COST)}/кл.)`}
                  </span>
                </div>
                <p className="guide-item__text">
                  {`Позволяет телепортироваться в случайное место на поле. Сначала вы выбираете, сколько вариантов показать – от ${PORTAL_MIN_POOL} до ${PORTAL_MAX_POOL}. Первые три клетки бесплатные, а за каждую дополнительную клетку сверх трёх нужно доплатить ${formatMoney(PORTAL_EXTRA_TILE_COST)} в банк. Затем из выпавшего списка вы выбираете любую одну клетку (кроме самого «Отдыха») и переходите на неё – сработает обычное правило этой клетки: покупка, аренда, налог или «Шанс».`}
                </p>
              </div>

              <div className="guide-item">
                <div className="guide-item__head">
                  <span className="guide-item__title">4. Срочный выкуп</span>
                  <span className="guide-badge">150% банку</span>
                </div>
                <p className="guide-item__text">
                  {`Вы можете срочно продать банку одну из своих компаний по повышенной цене. Важное условие: ни на этой компании, ни на других компаниях той же отрасли не должно быть филиалов или штаб-квартиры. Если компания не в залоге, банк заплатит её полную цену плюс ещё половину сверху (например, за компанию ценой $${examplePrice} вы получите ${formatMoney(exampleBuyoutFree)}). Если компания заложена, банк выплатит сумму её выкупа плюс ещё половину сверху с округлением вниз (для компании ценой $${examplePrice}, где выкуп стоит ${formatMoney(exampleUnmortgage)}, вы получите ${formatMoney(exampleBuyoutMortgaged)}).`}
                </p>
              </div>
            </div>
          ) : null}

          {tab === 'industries' ? (
            <div className="guide-list">
              <p className="guide-note">
                Редкие особенности срабатывают <strong>только для гостей</strong> на активных, незаложенных,
                неопечатанных и не отключённых кибератакой объектах.
              </p>

              {Object.entries(colorGroups).map(([color, indices]) => {
                const sample = tileState[indices[0]];
                const chancePct = Math.round(
                  (color === 'orange' ? RARE_TRAIT_CHANCE_BREWERY : RARE_TRAIT_CHANCE_DEFAULT) * 100,
                );
                const sealed = getSealedCount(indices);
                const disabledByCyber = isCyberattack && (color === 'blue' || color === 'pink');
                return (
                  <div key={color} className="guide-item">
                    <div className="guide-item__head">
                      <span className="guide-item__title">
                        <span className="guide-color-swatch" style={{ backgroundColor: sample?.colorHex ?? '#ccc' }} />
                        {INDUSTRY_NAMES[color] ?? sample?.industry ?? color}
                      </span>
                      <div className="guide-badges" style={{ marginTop: 0 }}>
                        <span className={chancePct > 5 ? 'guide-badge guide-badge--warn' : 'guide-badge'}>
                          {`Шанс: ${chancePct}%`}
                        </span>
                        {disabledByCyber ? (
                          <span className="guide-badge guide-badge--danger">Отключена (кибератака)</span>
                        ) : sealed > 0 ? (
                          <span className="guide-badge guide-badge--warn">{`Опечатано: ${sealed}`}</span>
                        ) : (
                          <span className="guide-badge guide-badge--good">Активна</span>
                        )}
                      </div>
                    </div>
                    <p className="guide-item__text">{INDUSTRY_TRAITS[color] ?? 'Специальная особенность отрасли.'}</p>
                  </div>
                );
              })}

              <div className="guide-item">
                <div className="guide-item__head">
                  <span className="guide-item__title">Автомобили (Lada, Камаз, Жигули, Aurus)</span>
                  <div className="guide-badges" style={{ marginTop: 0 }}>
                    <span className="guide-badge">Lada / Камаз: 0%</span>
                    <span className="guide-badge">{`Жигули / Aurus: ${Math.round(RARE_TRAIT_CHANCE_DEFAULT * 100)}%`}</span>
                  </div>
                </div>
                <p className="guide-item__text">
                  Аренда $25/$50/$100/$200. Жигули – перенос на «Старт» без выплаты. Aurus – рывок вперёд на 5–10 клеток.
                </p>
              </div>

              <div className="guide-item">
                <div className="guide-item__head">
                  <span className="guide-item__title">Геймдев (Escape from Tarkov, Мир танков)</span>
                  <span className="guide-badge">{`Шанс: ${Math.round(RARE_TRAIT_CHANCE_DEFAULT * 100)}%`}</span>
                </div>
                <p className="guide-item__text">
                  Аренда 10× / 25× суммы кубиков. Редкая особенность «Голова-Глаза» – изъятие наличных сверх $500 в «Кубышку».
                </p>
              </div>

              <div className="guide-item">
                <div className="guide-item__head">
                  <span className="guide-item__title">Букмекеры (fonbet, 1xbet)</span>
                  <span className="guide-badge">{`Шанс: ${Math.round(RARE_TRAIT_CHANCE_DEFAULT * 100)}%`}</span>
                </div>
                <p className="guide-item__text">
                  Обязательная ставка по 7 уровням (до $400 за ШК), при угаданной сумме владелец платит 2×. Прямые выплаты работают даже в тюрьме.
                </p>
              </div>
            </div>
          ) : null}

          {tab === 'events' ? (
            <div className="guide-list">
              <p className="guide-note">
                {`Каждые ${GLOBAL_EVENT_INTERVAL_ROUNDS} полных раундов запускается случайное глобальное событие (текущий раунд: ${gameStarted ? currentRound : '–'}, до следующего: ${roundsUntilEvent} р.).`}
              </p>

              {GLOBAL_EVENTS_CATALOG.map((ev) => {
                const isActive = activeEvent?.type === ev.type && (activeEvent.remainingRounds ?? 0) > 0;
                const collected = activeEvent?.cyberattackCollected ?? 0;
                const target = activeEvent?.cyberattackTarget ?? 300;
                const pct = Math.min(100, Math.round((collected / Math.max(1, target)) * 100));
                return (
                  <div key={ev.type} className={`guide-item${isActive ? ' guide-item--active' : ''}`}>
                    <div className="guide-item__head">
                      <span className="guide-item__title">{ev.title}</span>
                      <div className="guide-badges" style={{ marginTop: 0 }}>
                        <span className="guide-badge">{ev.durationLabel}</span>
                        {isActive ? (
                          <span className="guide-badge guide-badge--purple">
                            {`Активно (ост. ${activeEvent.remainingRounds} р.)`}
                          </span>
                        ) : null}
                      </div>
                    </div>
                    <p className="guide-item__text">{ev.description}</p>
                    {isActive && ev.type === 'cyberattack' ? (
                      <>
                        <div className="guide-badges">
                          <span className="guide-badge guide-badge--purple">
                            {`Собрано: ${formatMoney(collected)} / ${formatMoney(target)} (${pct}%)`}
                          </span>
                        </div>
                        <div className="guide-progress">
                          <div className="guide-progress__fill" style={{ width: `${pct}%` }} />
                        </div>
                      </>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
