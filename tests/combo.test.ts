import { beforeEach, describe, expect, it } from 'vitest';
import { FIXED_DT } from '../src/core/GameLoop';
import { DEFAULT_TRICKS } from '../src/data/schema';
import { useGameStore } from '../src/economy/useGameStore';
import { ComboSystem } from '../src/game/tricks/ComboSystem';
import { TrickDetector } from '../src/game/tricks/TrickDetector';

const DT = FIXED_DT;

describe('TrickDetector: воздушные вращения, Landing Angle Assist и окна приземления', () => {
  it('обычный прямой прыжок без вращения возвращает quality = none', () => {
    const td = new TrickDetector();
    td.beginAir();
    for (let i = 0; i < 25; i++) td.stepAir(0, DT);
    const rep = td.finishAir();
    expect(rep.hasSpin).toBe(false);
    expect(rep.quality).toBe('none');
  });

  it('Landing Angle Assist (±35°) мягко докручивает отпущенное вращение к идеальным 180°/360° (Perfect)', () => {
    const td = new TrickDetector();
    td.beginAir();
    // Крутим до ~155° (отклонение 25° <= 35°), затем отпускаем кнопку в воздухе.
    while ((Math.abs(td.totalSpinRad) * 180) / Math.PI < 155) {
      td.stepAir(1, DT);
    }
    for (let i = 0; i < 12; i++) td.stepAir(0, DT);

    const rep = td.finishAir();
    expect(rep.hasSpin).toBe(true);
    expect(rep.degrees).toBe(180);
    expect(rep.misalignmentDeg).toBeLessThanOrEqual(DEFAULT_TRICKS.landingWindows.perfectMaxDeg);
    expect(rep.quality).toBe('perfect');
    expect(rep.basePoints).toBe(DEFAULT_TRICKS.baseScores.spin180);
  });

  it('различает Perfect (≤20°), Clean (20°–45°) и Sloppy (>45°)', () => {
    const checkAtDegrees = (targetDeg: number) => {
      const td = new TrickDetector();
      td.beginAir();
      const rad = (targetDeg * Math.PI) / 180;
      td.spinOffset = rad;
      td.totalSpinRad = rad;
      return td.finishAir();
    };

    const perfect = checkAtDegrees(360 - 14);
    expect(perfect.quality).toBe('perfect');
    expect(perfect.degrees).toBe(360);
    expect(perfect.basePoints).toBe(DEFAULT_TRICKS.baseScores.spin360);

    const clean = checkAtDegrees(360 - 32);
    expect(clean.quality).toBe('clean');
    expect(clean.degrees).toBe(360);
    expect(clean.basePoints).toBe(DEFAULT_TRICKS.baseScores.spin360);

    const sloppy = checkAtDegrees(180 + 68);
    expect(sloppy.quality).toBe('sloppy');
  });

  it('засчитывает наземные связующие трюки: Глубокая дуга и Снежный веер', () => {
    const td = new TrickDetector();
    let awarded = false;
    for (let i = 0; i < 60; i++) {
      if (td.stepCarveGlue(0.65, 8.5, 4.0, true, DT)) awarded = true;
    }
    expect(awarded).toBe(true);
    // Сразу повторно без истечения cooldown не спамит.
    expect(td.stepCarveGlue(0.65, 8.5, 4.0, true, DT)).toBe(false);

    expect(td.checkHockeyStopTrick(2.0)).toBe(false);
    expect(td.checkHockeyStopTrick(7.5)).toBe(true);
    expect(td.checkHockeyStopTrick(7.5)).toBe(false);
  });
});

describe('ComboSystem: Stale Trick Decay, удержание таймера и банкинг', () => {
  it('применяет Stale Trick Decay (1.0 → 0.7 → 0.45 → 0.25) при повторе трюка и сбрасывает после банкинга', () => {
    const combo = new ComboSystem();
    const p1 = combo.registerTrick('spin_180', 'Вращение 180°', 100, 'clean');
    const p2 = combo.registerTrick('spin_180', 'Вращение 180°', 100, 'clean');
    const p3 = combo.registerTrick('spin_180', 'Вращение 180°', 100, 'clean');
    const p4 = combo.registerTrick('spin_180', 'Вращение 180°', 100, 'clean');
    const p5 = combo.registerTrick('spin_180', 'Вращение 180°', 100, 'clean');

    expect(p1.entry.points).toBe(100);
    expect(p1.entry.isStale).toBe(false);
    expect(p2.entry.points).toBe(70);
    expect(p2.entry.isStale).toBe(true);
    expect(p3.entry.points).toBe(45);
    expect(p4.entry.points).toBe(25);
    expect(p5.entry.points).toBe(25);
    expect(combo.multiplier).toBe(5);

    const banked = combo.bankClean();
    expect(banked).not.toBeNull();
    expect(banked!.sparks).toBe((100 + 70 + 45 + 25 + 25) * 5);

    // В новом комбо трюк снова свежий (100%).
    const fresh = combo.registerTrick('spin_180', 'Вращение 180°', 100, 'clean');
    expect(fresh.entry.points).toBe(100);
    expect(fresh.entry.isStale).toBe(false);
  });

  it('Perfect даёт +25% к базовым очкам трюка, а Sloppy авто-банкит текущее комбо с ×0.7 вместо сгорания', () => {
    const combo = new ComboSystem();
    const perf = combo.registerTrick('spin_360', 'Вращение 360°', 240, 'perfect');
    expect(perf.entry.points).toBe(300); // 240 * 1.25
    combo.registerTrick('grind_a', 'Гринд', 100, 'none');
    // Сейчас 400 × 2 = 800 потенциальных Искр.
    const sloppyBank = combo.bankSloppy();
    expect(sloppyBank).not.toBeNull();
    expect(sloppyBank!.reason).toBe('sloppy');
    expect(sloppyBank!.sparks).toBe(Math.round(400 * 2 * 0.7));
    expect(combo.active).toBe(false);
  });

  it('карвинг, Hockey Stop и гринд удерживают таймер комбо дольше обычного проката', () => {
    const flat = new ComboSystem();
    const carving = new ComboSystem();
    flat.registerTrick('ramp_launch', 'Трамплин', 60);
    carving.registerTrick('ramp_launch', 'Трамплин', 60);

    let flatBanked = false;
    for (let i = 0; i < 180; i++) {
      if (flat.step(DT, { airborne: false, grinding: false, braking: false, carve: 0, speed: 7, carveMinSpeed: 4 })) {
        flatBanked = true;
      }
      carving.step(DT, { airborne: false, grinding: false, braking: false, carve: 0.7, speed: 7, carveMinSpeed: 4 });
    }

    // За 3.0 с на прямой комбо уже закрылось, а в глубокой дуге всё ещё активно!
    expect(flatBanked).toBe(true);
    expect(carving.active).toBe(true);
    expect(carving.onHold).toBe(true);
    expect(carving.timerNorm).toBeGreaterThan(0.5);

    // Гринд пополняет таймер до 100% и начисляет очки за метры.
    const beforeScore = carving.baseScore;
    carving.addGrindDistance(3.0);
    expect(carving.baseScore).toBeGreaterThan(beforeScore);
    expect(carving.timerNorm).toBeCloseTo(1, 5);
  });
});

describe('useGameStore: зачисление Искр', () => {
  beforeEach(() => {
    useGameStore.setState({ sparks: 0, bestCombo: 0 });
  });

  it('корректно начисляет Искры от банкинга и защищён от NaN/отрицательных значений', () => {
    useGameStore.getState().addSparks(450, 450);
    useGameStore.getState().addSparks(180, 180);
    useGameStore.getState().addSparks(Number.NaN, Number.NaN);
    useGameStore.getState().addSparks(-500, -500);

    const s = useGameStore.getState();
    expect(s.sparks).toBe(630);
    expect(s.bestCombo).toBe(450);
  });
});
