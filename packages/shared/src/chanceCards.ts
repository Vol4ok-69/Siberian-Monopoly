import type { GameCard } from './types';

// Canonical 24-card unified "Шанс" deck (spec v2.6, section 8.15).
const chanceCards: GameCard[] = [
  {
    title: 'Кэшбэк от маркетплейсов',
    message: 'Кэшбэк от маркетплейсов: Wildberries и Ozon начислили бонусы за активность (+$150).',
    reward: 150,
  },
  {
    title: 'Грант на импортозамещение',
    message: 'Грант на импортозамещение: государство поддержало ваш проект (+$200).',
    reward: 200,
  },
  {
    title: 'Удачный экспресс',
    message: 'Удачный экспресс: ставка сыграла в последний момент (+$100).',
    reward: 100,
  },
  {
    title: 'Налоговый вычет',
    message: 'Налоговый вычет: возврат части уплаченных сборов (+$75).',
    reward: 75,
  },
  {
    title: 'Премия за закрытый спринт',
    message: 'Премия за закрытый спринт: релиз вышел без единого бага (+$125).',
    reward: 125,
  },
  {
    title: 'Юбилей компании',
    message: 'Юбилей компании: каждый соперник скидывается вам на подарок ($50).',
    collectFromEachPlayer: 50,
  },
  {
    title: 'Забрать должок',
    message: 'Забрать должок: старые знакомые наконец вернули деньги ($25 с каждого).',
    collectFromEachPlayer: 25,
  },
  {
    title: 'Сибирские морозы',
    message: 'Сибирские морозы: внеплановый счёт за отопление офисов ($100 в фонд «Отдых»).',
    penaltyToRestFund: 100,
  },
  {
    title: 'Проверка Роспотребнадзора',
    message: 'Проверка Роспотребнадзора: найдены мелкие нарушения ($150 в фонд «Отдых»).',
    penaltyToRestFund: 150,
  },
  {
    title: 'Штраф за неправильную парковку',
    message: 'Штраф за неправильную парковку: эвакуатор сработал быстрее вас ($50 в фонд «Отдых»).',
    penaltyToRestFund: 50,
  },
  {
    title: 'Запчасти на «Жигули» подорожали',
    message: 'Запчасти на «Жигули» подорожали: пришлось чинить служебный автопарк ($75 в фонд «Отдых»).',
    penaltyToRestFund: 75,
  },
  {
    title: 'Скинулись в общий котёл',
    message: 'Скинулись в общий котёл: добровольно-принудительный взнос на корпоративный отдых ($100 в фонд «Отдых»).',
    penaltyToRestFund: 100,
  },
  {
    title: 'Корпоратив в «ШашлыкоFF»',
    message: 'Корпоратив в «ШашлыкоFF»: вы угощаете всех участников партии (по $50).',
    payEachPlayer: 50,
  },
  {
    title: 'Капремонт филиалов',
    message: 'Капремонт филиалов: пора обновить вывески и оборудование ($25/филиал, $75/ШК в фонд «Отдых»).',
    repairPerHouse: 25,
    repairPerHotel: 75,
  },
  {
    title: 'Зелёная волна на «Старт»',
    message: 'Зелёная волна на «Старт»: быстрый рывок к началу круга.',
    moveToTile: 0,
    passStartIfWrapped: true,
  },
  {
    title: 'Командировка в «Яндекс»',
    message: 'Командировка в «Яндекс»: срочная встреча в главном офисе.',
    moveToTile: 39,
    passStartIfWrapped: true,
    resolveLandingTile: true,
  },
  {
    title: 'Забежать за шаурмой',
    message: 'Забежать за шаурмой: внезапный перекус в «Дядя денер».',
    moveToTile: 27,
    passStartIfWrapped: true,
    resolveLandingTile: true,
  },
  {
    title: 'Распродажа в «DNS»',
    message: 'Распродажа в «DNS»: срочно понадобились комплектующие.',
    moveToTile: 6,
    passStartIfWrapped: true,
    resolveLandingTile: true,
  },
  {
    title: 'Ревизия в «Пятёрочке»',
    message: 'Ревизия в «Пятёрочке»: заглянули проверить цены на продукты.',
    moveToTile: 32,
    passStartIfWrapped: true,
    resolveLandingTile: true,
  },
  {
    title: 'Внеплановый отпуск',
    message: 'Внеплановый отпуск: пора перевести дух на клетке «Отдых».',
    moveToTile: 20,
    resolveLandingTile: true,
  },
  {
    title: 'Попутный ветер',
    message: 'Попутный ветер: проскочили все светофоры без задержек (+3 клетки).',
    moveBy: 3,
    passStartIfWrapped: true,
    resolveLandingTile: true,
  },
  {
    title: 'Пробка на выезде',
    message: 'Пробка на выезде: пришлось объезжать ремонт дороги (-3 клетки).',
    moveBy: -3,
    resolveLandingTile: true,
  },
  {
    title: 'Внезапная проверка',
    message: 'Внезапная проверка: вас задерживают до выяснения обстоятельств (в тюрьму).',
    goToJail: true,
  },
  {
    title: 'Хороший адвокат',
    message: 'Хороший адвокат: нужные связи всегда пригодятся (карта выхода из тюрьмы).',
    getOutOfJailFree: true,
  },
];

export default chanceCards;
