import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  tileState,
  colorGroups,
  carTiles,
  gamedevTiles,
  chanceTiles,
  taxTiles,
  cornerTiles,
  type Tile,
} from '@monopoly/shared';

type TileExpectation = {
  id: number;
  cellNumber: number;
  streetName: string;
  tileType: Tile['tileType'];
  color?: string;
  colorHex?: string;
  industry?: string;
  price?: number;
  mortgage?: number;
  houseCost?: number;
  rent?: number;
  monopolyRent?: number;
  rentTiers?: number[];
  bookmakerBets?: number[];
  carRentTiers?: number[];
  gamedevMultipliers?: number[];
  taxAmount?: number;
  taxPercent?: number;
  logo?: string;
};

const canonical40Tiles: TileExpectation[] = [
  { id: 0, cellNumber: 1, streetName: 'Старт', tileType: 'start', colorHex: '#F8CECC' },
  { id: 1, cellNumber: 2, streetName: 'fonbet', tileType: 'bookmaker', color: 'brown', colorHex: '#8B4513', industry: 'Букмекеры', price: 60, mortgage: 30, houseCost: 50, bookmakerBets: [20, 50, 100, 180, 250, 400], logo: 'FONBET.png' },
  { id: 2, cellNumber: 3, streetName: 'Шанс', tileType: 'chance', colorHex: '#D5E8D4' },
  { id: 3, cellNumber: 4, streetName: '1xbet', tileType: 'bookmaker', color: 'brown', colorHex: '#8B4513', industry: 'Букмекеры', price: 60, mortgage: 30, houseCost: 50, bookmakerBets: [20, 50, 100, 180, 250, 400], logo: '1xbet.png' },
  { id: 4, cellNumber: 5, streetName: 'Подоходный налог', tileType: 'tax', colorHex: '#F5F5F5', taxAmount: 200 },
  { id: 5, cellNumber: 6, streetName: 'Lada', tileType: 'car', color: 'railroad', colorHex: '#FFF2CC', industry: 'Автомобильные компании', price: 200, mortgage: 100, carRentTiers: [25, 50, 100, 200], logo: 'lada.png' },
  { id: 6, cellNumber: 7, streetName: 'DNS', tileType: 'normal', color: 'lightblue', colorHex: '#A8D8EC', industry: 'Электроника', price: 100, mortgage: 50, rent: 6, monopolyRent: 12, rentTiers: [30, 90, 270, 400, 550], houseCost: 50, logo: 'DNS.png' },
  { id: 7, cellNumber: 8, streetName: 'Шанс', tileType: 'chance', colorHex: '#D5E8D4' },
  { id: 8, cellNumber: 9, streetName: 'М.Видео', tileType: 'normal', color: 'lightblue', colorHex: '#A8D8EC', industry: 'Электроника', price: 100, mortgage: 50, rent: 6, monopolyRent: 12, rentTiers: [30, 90, 270, 400, 550], houseCost: 50, logo: 'М.Видео.png' },
  { id: 9, cellNumber: 10, streetName: 're:store', tileType: 'normal', color: 'lightblue', colorHex: '#A8D8EC', industry: 'Электроника', price: 120, mortgage: 60, rent: 8, monopolyRent: 16, rentTiers: [40, 100, 300, 450, 600], houseCost: 50, logo: 'reStore.png' },
  { id: 10, cellNumber: 11, streetName: 'Тюрьма / Экскурсия', tileType: 'jail', colorHex: '#F8CECC' },
  { id: 11, cellNumber: 12, streetName: 'Макс', tileType: 'normal', color: 'pink', colorHex: '#F48FB1', industry: 'Социальные сети', price: 140, mortgage: 70, rent: 10, monopolyRent: 20, rentTiers: [50, 150, 450, 625, 750], houseCost: 100, logo: 'Макс.png' },
  { id: 12, cellNumber: 13, streetName: 'Escape from Tarkov', tileType: 'gamedev', color: 'company', colorHex: '#4D4D4D', industry: 'Игровая индустрия', price: 150, mortgage: 75, gamedevMultipliers: [10, 25], logo: 'Escape_from_Tarkov.png' },
  { id: 13, cellNumber: 14, streetName: 'Вконтакте', tileType: 'normal', color: 'pink', colorHex: '#F48FB1', industry: 'Социальные сети', price: 140, mortgage: 70, rent: 10, monopolyRent: 20, rentTiers: [50, 150, 450, 625, 750], houseCost: 100, logo: 'ВКонтакте.png' },
  { id: 14, cellNumber: 15, streetName: 'Telegram', tileType: 'normal', color: 'pink', colorHex: '#F48FB1', industry: 'Социальные сети', price: 160, mortgage: 80, rent: 12, monopolyRent: 24, rentTiers: [60, 180, 500, 700, 900], houseCost: 100, logo: 'telegram.png' },
  { id: 15, cellNumber: 16, streetName: 'Камаз', tileType: 'car', color: 'railroad', colorHex: '#FFF2CC', industry: 'Автомобильные компании', price: 200, mortgage: 100, carRentTiers: [25, 50, 100, 200], logo: 'Kamaz.png' },
  { id: 16, cellNumber: 17, streetName: 'Старый мельник', tileType: 'normal', color: 'orange', colorHex: '#FF9933', industry: 'Пивоварни', price: 180, mortgage: 90, rent: 14, monopolyRent: 28, rentTiers: [70, 200, 550, 750, 950], houseCost: 100, logo: 'Старый_мельник.png' },
  { id: 17, cellNumber: 18, streetName: 'Шанс', tileType: 'chance', colorHex: '#D5E8D4' },
  { id: 18, cellNumber: 19, streetName: 'Балтика', tileType: 'normal', color: 'orange', colorHex: '#FF9933', industry: 'Пивоварни', price: 180, mortgage: 90, rent: 14, monopolyRent: 28, rentTiers: [70, 200, 550, 750, 950], houseCost: 100, logo: 'Балтика.png' },
  { id: 19, cellNumber: 20, streetName: 'Essa', tileType: 'normal', color: 'orange', colorHex: '#FF9933', industry: 'Пивоварни', price: 200, mortgage: 100, rent: 16, monopolyRent: 32, rentTiers: [80, 220, 600, 800, 1000], houseCost: 100, logo: 'ESSA.png' },
  { id: 20, cellNumber: 21, streetName: 'Отдых', tileType: 'rest', colorHex: '#F8CECC', logo: 'rest.png' },
  { id: 21, cellNumber: 22, streetName: 'Яндекс маркет', tileType: 'normal', color: 'red', colorHex: '#FF6666', industry: 'Маркетплейсы', price: 220, mortgage: 110, rent: 18, monopolyRent: 36, rentTiers: [90, 250, 700, 875, 1050], houseCost: 150, logo: 'Я_Маркет.png' },
  { id: 22, cellNumber: 23, streetName: 'Шанс', tileType: 'chance', colorHex: '#D5E8D4' },
  { id: 23, cellNumber: 24, streetName: 'Wildberries', tileType: 'normal', color: 'red', colorHex: '#FF6666', industry: 'Маркетплейсы', price: 220, mortgage: 110, rent: 18, monopolyRent: 36, rentTiers: [90, 250, 700, 875, 1050], houseCost: 150, logo: 'Wildberries.png' },
  { id: 24, cellNumber: 25, streetName: 'Ozon', tileType: 'normal', color: 'red', colorHex: '#FF6666', industry: 'Маркетплейсы', price: 240, mortgage: 120, rent: 20, monopolyRent: 40, rentTiers: [100, 300, 750, 925, 1100], houseCost: 150, logo: 'ozon.png' },
  { id: 25, cellNumber: 26, streetName: 'Жигули', tileType: 'car', color: 'railroad', colorHex: '#FFF2CC', industry: 'Автомобильные компании', price: 200, mortgage: 100, carRentTiers: [25, 50, 100, 200], logo: 'Жигули.png' },
  { id: 26, cellNumber: 27, streetName: 'Хот-дог мастер', tileType: 'normal', color: 'yellow', colorHex: '#FFF266', industry: 'Рестораны', price: 260, mortgage: 130, rent: 22, monopolyRent: 44, rentTiers: [110, 330, 800, 975, 1150], houseCost: 150, logo: 'Хот-дог_мастер.png' },
  { id: 27, cellNumber: 28, streetName: 'Дядя денер', tileType: 'normal', color: 'yellow', colorHex: '#FFF266', industry: 'Рестораны', price: 260, mortgage: 130, rent: 22, monopolyRent: 44, rentTiers: [110, 330, 800, 975, 1150], houseCost: 150, logo: 'Дядя_Денер.png' },
  { id: 28, cellNumber: 29, streetName: 'Мир танков', tileType: 'gamedev', color: 'company', colorHex: '#4D4D4D', industry: 'Игровая индустрия', price: 150, mortgage: 75, gamedevMultipliers: [10, 25], logo: 'world_of_tanks.png' },
  { id: 29, cellNumber: 30, streetName: 'ШашлыкоFF', tileType: 'normal', color: 'yellow', colorHex: '#FFF266', industry: 'Рестораны', price: 280, mortgage: 140, rent: 24, monopolyRent: 48, rentTiers: [120, 360, 850, 1025, 1200], houseCost: 150, logo: 'ШашлыкоFF.png' },
  { id: 30, cellNumber: 31, streetName: 'Отправка в тюрьму', tileType: 'gojail', colorHex: '#F8CECC' },
  { id: 31, cellNumber: 32, streetName: 'Ярче', tileType: 'normal', color: 'green', colorHex: '#82B366', industry: 'Продукты', price: 300, mortgage: 150, rent: 26, monopolyRent: 52, rentTiers: [130, 390, 900, 1100, 1275], houseCost: 200, logo: 'Ярче.png' },
  { id: 32, cellNumber: 33, streetName: 'Пятерочка', tileType: 'normal', color: 'green', colorHex: '#82B366', industry: 'Продукты', price: 300, mortgage: 150, rent: 26, monopolyRent: 52, rentTiers: [130, 390, 900, 1100, 1275], houseCost: 200, logo: 'Пятерочка.png' },
  { id: 33, cellNumber: 34, streetName: 'Шанс', tileType: 'chance', colorHex: '#D5E8D4' },
  { id: 34, cellNumber: 35, streetName: 'Магнит', tileType: 'normal', color: 'green', colorHex: '#82B366', industry: 'Продукты', price: 320, mortgage: 160, rent: 28, monopolyRent: 56, rentTiers: [150, 450, 1000, 1200, 1400], houseCost: 200, logo: 'Магнит.png' },
  { id: 35, cellNumber: 36, streetName: 'Aurus', tileType: 'car', color: 'railroad', colorHex: '#FFF2CC', industry: 'Автомобильные компании', price: 200, mortgage: 100, carRentTiers: [25, 50, 100, 200], logo: 'Aurus.png' },
  { id: 36, cellNumber: 37, streetName: 'Налог на роскошь', tileType: 'tax', colorHex: '#F5F5F5', taxPercent: 10 },
  { id: 37, cellNumber: 38, streetName: 'Сто кодов', tileType: 'normal', color: 'blue', colorHex: '#227AF7', industry: 'IT и разработка', price: 350, mortgage: 175, rent: 35, monopolyRent: 70, rentTiers: [175, 500, 1100, 1300, 1500], houseCost: 200, logo: 'Сто_кодов.png' },
  { id: 38, cellNumber: 39, streetName: 'Шанс', tileType: 'chance', colorHex: '#D5E8D4' },
  { id: 39, cellNumber: 40, streetName: 'Яндекс', tileType: 'normal', color: 'blue', colorHex: '#227AF7', industry: 'IT и разработка', price: 400, mortgage: 200, rent: 50, monopolyRent: 100, rentTiers: [200, 600, 1400, 1700, 2000], houseCost: 200, logo: 'Яндекс.png' },
];

describe('Board Configuration Integrity (40 Cells)', () => {
  it('contains exactly 40 cells', () => {
    expect(tileState).toHaveLength(40);
  });

  it('guarantees sequential 0-based indices and 1-based cell numbers', () => {
    tileState.forEach((tile, index) => {
      expect(tile.id).toBe(index);
      expect(tile.cellNumber).toBe(index + 1);
      expect(tile.streetName).toBeTruthy();
    });
  });

  it('verifies every single cell matches the canonical specification', () => {
    canonical40Tiles.forEach((expected, i) => {
      const tile = tileState[i];
      expect(tile.id, `Cell #${expected.cellNumber} id mismatch`).toBe(expected.id);
      expect(tile.cellNumber, `Cell #${expected.cellNumber} number mismatch`).toBe(expected.cellNumber);
      expect(tile.streetName, `Cell #${expected.cellNumber} name mismatch`).toBe(expected.streetName);
      expect(tile.tileType, `Cell #${expected.cellNumber} type mismatch`).toBe(expected.tileType);

      if (expected.color !== undefined) expect(tile.color).toBe(expected.color);
      if (expected.colorHex !== undefined) expect(tile.colorHex).toBe(expected.colorHex);
      if (expected.industry !== undefined) expect(tile.industry).toBe(expected.industry);
      if (expected.price !== undefined) expect(tile.price).toBe(expected.price);
      if (expected.mortgage !== undefined) expect(tile.mortgage).toBe(expected.mortgage);
      if (expected.houseCost !== undefined) expect(tile.houseCost).toBe(expected.houseCost);
      if (expected.rent !== undefined) expect(tile.rent).toBe(expected.rent);
      if (expected.monopolyRent !== undefined) expect(tile.monopolyRent).toBe(expected.monopolyRent);
      if (expected.rentTiers !== undefined) expect(tile.rentTiers).toEqual(expected.rentTiers);
      if (expected.bookmakerBets !== undefined) expect(tile.bookmakerBets).toEqual(expected.bookmakerBets);
      if (expected.carRentTiers !== undefined) expect(tile.carRentTiers).toEqual(expected.carRentTiers);
      if (expected.gamedevMultipliers !== undefined) expect(tile.gamedevMultipliers).toEqual(expected.gamedevMultipliers);
      if (expected.taxAmount !== undefined) expect(tile.taxAmount).toBe(expected.taxAmount);
      if (expected.taxPercent !== undefined) expect(tile.taxPercent).toBe(expected.taxPercent);
      if (expected.logo !== undefined) expect(tile.logo).toBe(expected.logo);

      // Verify bookmaker cells do not have standard street rents
      if (expected.tileType === 'bookmaker') {
        expect(tile.rent).toBeUndefined();
        expect(tile.rentTiers).toBeUndefined();
        expect(tile.monopolyRent).toBeUndefined();
      }

      // Verify percentage tax cell does not have fixed tax rent
      if (expected.id === 36) {
        expect(tile.taxPercent).toBe(10);
        expect(tile.rent).toBeUndefined();
        expect(tile.taxAmount).toBeUndefined();
      }
    });
  });

  it('verifies 4 corner cells at indices [0, 10, 20, 30]', () => {
    expect(cornerTiles).toEqual([0, 10, 20, 30]);
    expect(tileState[0].tileType).toBe('start');
    expect(tileState[10].tileType).toBe('jail');
    expect(tileState[10].streetName).toBe('Тюрьма / Экскурсия');
    expect(tileState[20].tileType).toBe('rest');
    expect(tileState[20].streetName).toBe('Отдых');
    expect(tileState[30].tileType).toBe('gojail');
    expect(tileState[30].streetName).toBe('Отправка в тюрьму');
  });

  it('verifies 6 Chance cells at indices [2, 7, 17, 22, 33, 38]', () => {
    expect(chanceTiles).toEqual([2, 7, 17, 22, 33, 38]);
    chanceTiles.forEach((id) => {
      expect(tileState[id].tileType).toBe('chance');
      expect(tileState[id].streetName).toBe('Шанс');
    });
  });

  it('verifies 2 Tax cells at indices [4, 36]', () => {
    expect(taxTiles).toEqual([4, 36]);
    expect(tileState[4].tileType).toBe('tax');
    expect(tileState[4].taxAmount).toBe(200);
    expect(tileState[36].tileType).toBe('tax');
    expect(tileState[36].taxPercent).toBe(10);
    expect(tileState[36].rent).toBeUndefined();
  });

  it('verifies 4 Car companies at indices [5, 15, 25, 35] with price $200 and rent scale', () => {
    expect(carTiles).toEqual([5, 15, 25, 35]);
    const expectedCars = ['Lada', 'Камаз', 'Жигули', 'Aurus'];
    carTiles.forEach((id, i) => {
      const tile = tileState[id];
      expect(tile.tileType).toBe('car');
      expect(tile.streetName).toBe(expectedCars[i]);
      expect(tile.price).toBe(200);
      expect(tile.mortgage).toBe(100);
      expect(tile.carRentTiers).toEqual([25, 50, 100, 200]);
    });
  });

  it('verifies 2 Gamedev companies at indices [12, 28] with price $150 and dice multipliers', () => {
    expect(gamedevTiles).toEqual([12, 28]);
    expect(tileState[12].streetName).toBe('Escape from Tarkov');
    expect(tileState[12].price).toBe(150);
    expect(tileState[12].mortgage).toBe(75);
    expect(tileState[12].gamedevMultipliers).toEqual([10, 25]);

    expect(tileState[28].streetName).toBe('Мир танков');
    expect(tileState[28].price).toBe(150);
    expect(tileState[28].mortgage).toBe(75);
    expect(tileState[28].gamedevMultipliers).toEqual([10, 25]);
  });

  it('verifies 22 color industry companies and colorGroups mapping', () => {
    const expectedGroups: Record<string, number[]> = {
      brown: [1, 3],
      lightblue: [6, 8, 9],
      pink: [11, 13, 14],
      orange: [16, 18, 19],
      red: [21, 23, 24],
      yellow: [26, 27, 29],
      green: [31, 32, 34],
      blue: [37, 39],
    };
    expect(colorGroups).toEqual(expectedGroups);

    const totalGroupTiles = Object.values(colorGroups).reduce((acc, g) => acc + g.length, 0);
    expect(totalGroupTiles).toBe(22);

    Object.entries(colorGroups).forEach(([color, indices]) => {
      indices.forEach((id) => {
        const tile = tileState[id];
        expect(tile.color).toBe(color);
        expect(tile.colorHex).toMatch(/^#[0-9A-Fa-f]{6}$/);
        expect(tile.price).toBeGreaterThan(0);
        expect(tile.mortgage).toBe((tile.price ?? 0) / 2);
      });
    });
  });

  it('verifies 20 regular companies have exact monopolyRent and rentTiers', () => {
    const regularTiles = tileState.filter((t) => t.tileType === 'normal');
    expect(regularTiles).toHaveLength(20);
    regularTiles.forEach((tile) => {
      expect(tile.rent, `${tile.streetName} missing rent`).toBeGreaterThan(0);
      expect(tile.monopolyRent, `${tile.streetName} missing monopolyRent`).toBe((tile.rent ?? 0) * 2);
      expect(tile.rentTiers, `${tile.streetName} missing rentTiers`).toHaveLength(5);
      expect(tile.houseCost, `${tile.streetName} missing houseCost`).toBeGreaterThan(0);
    });
  });

  it('verifies bookmakers (fonbet, 1xbet) mandatory bet scale and no street rent', () => {
    const bookmakers = [tileState[1], tileState[3]];
    bookmakers.forEach((bm) => {
      expect(bm.tileType).toBe('bookmaker');
      expect(bm.price).toBe(60);
      expect(bm.mortgage).toBe(30);
      expect(bm.houseCost).toBe(50);
      expect(bm.bookmakerBets).toEqual([20, 50, 100, 180, 250, 400]);
      expect(bm.rent).toBeUndefined();
      expect(bm.rentTiers).toBeUndefined();
      expect(bm.monopolyRent).toBeUndefined();
    });
  });

  it('verifies that all 29 logos exist in apps/client/public/logos/', () => {
    const tilesWithLogo = tileState.filter((t) => t.logo);
    expect(tilesWithLogo).toHaveLength(29);

    const clientLogosDir = path.resolve(__dirname, '../../client/public/logos');
    expect(fs.existsSync(clientLogosDir)).toBe(true);

    tilesWithLogo.forEach((tile) => {
      const logoPath = path.join(clientLogosDir, tile.logo!);
      expect(fs.existsSync(logoPath), `Logo file missing: ${tile.logo} for ${tile.streetName}`).toBe(true);
      const stat = fs.statSync(logoPath);
      expect(stat.size).toBeGreaterThan(0);
    });
  });
});
