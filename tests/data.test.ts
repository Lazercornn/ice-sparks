import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RINKS,
  DEFAULT_TRICKS,
  DEFAULT_TUNING,
  DataValidationError,
  parseRinksConfig,
  parseSkaterTuning,
  parseTricksConfig,
} from '../src/data/schema';

describe('Валидация JSON-конфигов (src/data/)', () => {
  it('physics.json, tricks.json и rinks.json проходят runtime-валидацию', () => {
    expect(DEFAULT_TUNING.arenaRadiusX).toBeCloseTo(21.1, 5);
    expect(DEFAULT_TUNING.arenaRadiusZ).toBeCloseTo(14.1, 5);

    const rink = DEFAULT_RINKS.rinks[0]!;
    // Мягкая граница физики сжата внутрь на ~0.9 м относительно визуальной кромки пруда.
    expect(rink.pondRadiusX - DEFAULT_TUNING.arenaRadiusX).toBeGreaterThanOrEqual(0.8);
    expect(rink.pondRadiusX - DEFAULT_TUNING.arenaRadiusX).toBeLessThanOrEqual(1.0);
    expect(rink.pondRadiusZ - DEFAULT_TUNING.arenaRadiusZ).toBeGreaterThanOrEqual(0.8);
    expect(rink.pondRadiusZ - DEFAULT_TUNING.arenaRadiusZ).toBeLessThanOrEqual(1.0);

    expect(DEFAULT_TRICKS.landingWindows.perfectMaxDeg).toBe(20);
    expect(DEFAULT_TRICKS.landingWindows.cleanMaxDeg).toBe(45);
    expect(DEFAULT_TRICKS.landingAssistDeg).toBe(35);
    expect(DEFAULT_TRICKS.staleDecay).toEqual([1.0, 0.7, 0.45, 0.25]);
    expect(DEFAULT_TRICKS.grind.magnetRadius).toBeCloseTo(1.1, 5);
    expect(DEFAULT_TRICKS.grind.snapDurationSec).toBeCloseTo(0.07, 5);
    expect(DEFAULT_TRICKS.grind.regrabCooldownSec).toBeCloseTo(0.25, 5);

    expect(rink.ramps.length).toBeGreaterThanOrEqual(2);
    expect(rink.rails.length).toBeGreaterThanOrEqual(2);
  });

  it('отклоняет неверные окна приземления и немонотонный staleDecay в tricks.json', () => {
    expect(() =>
      parseTricksConfig({
        ...DEFAULT_TRICKS,
        landingWindows: { perfectMaxDeg: 50, cleanMaxDeg: 40 },
      }),
    ).toThrow(DataValidationError);

    expect(() =>
      parseTricksConfig({
        ...DEFAULT_TRICKS,
        staleDecay: [1.0, 0.5, 0.8],
      }),
    ).toThrow(DataValidationError);

    expect(() =>
      parseTricksConfig({
        ...DEFAULT_TRICKS,
        unknownKey: 123,
      }),
    ).toThrow(DataValidationError);
  });

  it('отклоняет дублирующиеся ID и объекты за пределами арены в rinks.json', () => {
    const rink = DEFAULT_RINKS.rinks[0]!;
    expect(() =>
      parseRinksConfig({
        rinks: [
          {
            ...rink,
            ramps: [rink.ramps[0]!, { ...rink.ramps[0]! }],
          },
        ],
      }),
    ).toThrow(DataValidationError);

    expect(() =>
      parseRinksConfig({
        rinks: [
          {
            ...rink,
            rails: [{ id: 'out_of_bounds_rail', points: [{ x: 20.9, y: 0.6, z: 13.9 }, { x: 0, y: 0.6, z: 0 }] }],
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
