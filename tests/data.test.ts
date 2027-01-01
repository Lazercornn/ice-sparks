import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RINKS,
  DEFAULT_SKATES,
  DEFAULT_TRICKS,
  DEFAULT_TUNING,
  DEFAULT_UPGRADES,
  DataValidationError,
  parseRinksConfig,
  parseSkaterTuning,
  parseSkatesConfig,
  parseTricksConfig,
  parseUpgradesConfig,
} from '../src/data/schema';

describe('Валидация всех JSON-конфигов (src/data/)', () => {
  it('physics.json, tricks.json, upgrades.json, skates.json и rinks.json валидны и согласованы (+30% пруд)', () => {
    expect(DEFAULT_TUNING.arenaRadiusX).toBeCloseTo(27.6, 5);
    expect(DEFAULT_TUNING.arenaRadiusZ).toBeCloseTo(18.5, 5);

    const rink = DEFAULT_RINKS.rinks[0]!;
    expect(rink.name).toBe('Замёрзший пруд');
    expect(rink.pondRadiusX).toBeCloseTo(28.6, 5);
    expect(rink.pondRadiusZ).toBeCloseTo(19.5, 5);
    expect(rink.pondRadiusX - DEFAULT_TUNING.arenaRadiusX).toBeGreaterThanOrEqual(0.8);
    expect(rink.pondRadiusZ - DEFAULT_TUNING.arenaRadiusZ).toBeGreaterThanOrEqual(0.8);

    // Калибровка базовых очков (~в 5 раз ниже Спринта 2) и расширенное окно Clean (±50°).
    expect(DEFAULT_TRICKS.baseScores.spin180).toBe(20);
    expect(DEFAULT_TRICKS.baseScores.spin360).toBe(48);
    expect(DEFAULT_TRICKS.landingWindows.cleanMaxDeg).toBe(50);
    expect(DEFAULT_TRICKS.staleDecay).toEqual([1.0, 0.7, 0.45, 0.25]);

    // 4 характеристики (maxLevel = 8), 6 тиров коньков, 6 стартовых Искр и 14 слотов участка.
    expect(DEFAULT_UPGRADES.upgrades).toHaveLength(4);
    for (const up of DEFAULT_UPGRADES.upgrades) {
      expect(up.maxLevel).toBe(8);
    }

    expect(DEFAULT_SKATES.skates).toHaveLength(6);
    expect(DEFAULT_SKATES.skates[0]!.cost).toBe(0);
    expect(DEFAULT_SKATES.skates[5]!.cost).toBe(95000);
    expect(DEFAULT_SKATES.skates.map((s) => s.multiplier)).toEqual([1.0, 1.4, 2.2, 3.5, 5.5, 9.0]);

    expect(rink.onboardingOrbs).toHaveLength(6);
    expect(rink.slots).toHaveLength(14);
    expect(rink.slots.slice(0, 4).map((s) => s.cost)).toEqual([80, 180, 360, 750]);
    expect(rink.slots[4]!.cost).toBe(3500);
    expect(rink.slots[13]!.cost).toBe(650000);
    // Главная фестивальная ёлка (слот 14) отодвинута вглубь северного снега за край пруда (-19.5 м).
    expect(rink.slots[13]!.focus.z).toBeLessThanOrEqual(-22.5);
  });

  it('отклоняет неверные окна приземления и немонотонный staleDecay в tricks.json', () => {
    expect(() =>
      parseTricksConfig({
        ...DEFAULT_TRICKS,
        landingWindows: { perfectMaxDeg: 55, cleanMaxDeg: 40 },
      }),
    ).toThrow(DataValidationError);

    expect(() =>
      parseTricksConfig({
        ...DEFAULT_TRICKS,
        staleDecay: [1.0, 0.5, 0.8],
      }),
    ).toThrow(DataValidationError);
  });

  it('отклоняет некорректные upgrades.json и skates.json', () => {
    expect(() =>
      parseUpgradesConfig({
        upgrades: DEFAULT_UPGRADES.upgrades.slice(0, 2),
      }),
    ).toThrow(DataValidationError);

    expect(() =>
      parseSkatesConfig({
        skates: [
          { ...DEFAULT_SKATES.skates[0]!, cost: 50 }, // стартовый тир обязан стоить 0
          DEFAULT_SKATES.skates[1]!,
        ],
      }),
    ).toThrow(DataValidationError);

    expect(() =>
      parseSkatesConfig({
        skates: [
          DEFAULT_SKATES.skates[0]!,
          { ...DEFAULT_SKATES.skates[1]!, trailColor: 'not-a-hex' },
        ],
      }),
    ).toThrow(DataValidationError);
  });

  it('отклоняет дублирующиеся ID слотов, невозрастающие цены и объекты за пределами арены в rinks.json', () => {
    const rink = DEFAULT_RINKS.rinks[0]!;
    expect(() =>
      parseRinksConfig({
        rinks: [
          {
            ...rink,
            slots: [rink.slots[0]!, { ...rink.slots[0]!, cost: 150 }],
          },
        ],
      }),
    ).toThrow(DataValidationError);

    expect(() =>
      parseRinksConfig({
        rinks: [
          {
            ...rink,
            slots: [
              {
                ...rink.slots[3]!,
                rail: {
                  id: 'out_rail',
                  points: [
                    { x: 27.4, y: 0.6, z: 18.4 },
                    { x: 0, y: 0.6, z: 0 },
                  ],
                },
              },
            ],
          },
        ],
      }),
    ).toThrow(DataValidationError);
  });

  it('отклоняет NaN и неизвестные поля в physics.json', () => {
    expect(() => parseSkaterTuning({ ...DEFAULT_TUNING, gravity: Number.POSITIVE_INFINITY })).toThrow(
      DataValidationError,
    );
    expect(() => parseSkaterTuning({ ...DEFAULT_TUNING, extra: 1 })).toThrow(DataValidationError);
  });
});
