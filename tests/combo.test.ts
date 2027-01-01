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

  it('мягкий Landing Angle Assist докручивает отпущенное вращение к идеальным 180° (Perfect)', () => {
    const td = new TrickDetector();
    td.beginAir();
    while ((Math.abs(td.totalSpinRad) * 180) / Math.PI < 152) {
      td.stepAir(1, DT);
    }
    for (let i = 0; i < 16; i++) td.stepAir(0, DT);

    const rep = td.finishAir();
    expect(rep.hasSpin).toBe(true);
    expect(rep.degrees).toBe(180);
    expect(rep.misalignmentDeg).toBeLessThanOrEqual(DEFAULT_TRICKS.landingWindows.perfectMaxDeg);
    expect(rep.quality).toBe('perfect');
    expect(rep.basePoints).toBe(DEFAULT_TRICKS.baseScores.spin180);
  });

  it('различает Perfect (≤22°), расширенный Clean (22°–50°) и Sloppy (>50°)', () => {
    const checkAtDegrees = (targetDeg: number) => {
      const td = new TrickDetector();
      td.beginAir();
      const rad = (targetDeg * Math.PI) / 180;
      td.spinOffset = rad;
      td.totalSpinRad = rad;
      return td.finishAir();
    };

    const perfect = checkAtDegrees(360 - 15);
    expect(perfect.quality).toBe('perfect');
    expect(perfect.degrees).toBe(360);
    expect(perfect.basePoints).toBe(DEFAULT_TRICKS.baseScores.spin360);

    const clean = checkAtDegrees(360 - 44);
    expect(clean.quality).toBe('clean');
    expect(clean.degrees).toBe(360);
    expect(clean.basePoints).toBe(DEFAULT_TRICKS.baseScores.spin360);

    const sloppy = checkAtDegrees(180 + 72);
    expect(sloppy.quality).toBe('sloppy');
  });

  it('засчитывает наземные связующие трюки: Глубокая дуга и Снежный веер', () => {
    const td = new TrickDetector();
    let awarded = false;
    for (let i = 0; i < 60; i++) {
      if (td.stepCarveGlue(0.65, 8.5, 4.0, true, DT)) awarded = true;
    }
    expect(awarded).toBe(true);
    expect(td.stepCarveGlue(0.65, 8.5, 4.0, true, DT)).toBe(false);

    expect(td.checkHockeyStopTrick(2.0)).toBe(false);
    expect(td.checkHockeyStopTrick(7.5)).toBe(true);
    expect(td.checkHockeyStopTrick(7.5)).toBe(false);
  });
});

describe('ComboSystem: Stale Trick Decay, синергии (фонари, арки, зрители) и банкинг', () => {
  it('применяет Stale Trick Decay (1.0 → 0.7 → 0.45 → 0.25), держит ≤4 трюка в ленте и сбрасывает после банкинга', () => {
    const combo = new ComboSystem();
    const p1 = combo.registerTrick('spin_180', 'Вращение 180°', 100, 'clean');
    const p2 = combo.registerTrick('spin_180', 'Вращение 180°', 100, 'clean');
    const p3 = combo.registerTrick('spin_180', 'Вращение 180°', 100, 'clean');
    const p4 = combo.registerTrick('spin_180', 'Вращение 180°', 100, 'clean');
    const p5 = combo.registerTrick('spin_180', 'Вращение 180°', 100, 'clean');

    expect(p1.entry.points).toBe(100);
    expect(p2.entry.points).toBe(70);
    expect(p3.entry.points).toBe(45);
    expect(p4.entry.points).toBe(25);
    expect(p5.entry.points).toBe(25);
    expect(p5.history.length).toBeLessThanOrEqual(4);
    expect(combo.multiplier).toBe(5);

    const banked = combo.bankClean();
    expect(banked!.sparks).toBe((100 + 70 + 45 + 25 + 25) * 5);

    const fresh = combo.registerTrick('spin_180', 'Вращение 180°', 100, 'clean');
    expect(fresh.entry.points).toBe(100);
    expect(fresh.entry.isStale).toBe(false);
  });

  it('учитывает круг света фонаря (+30%), световую арку (+1× и рефреш таймера) и бонус зрителей на ×4+', () => {
    const combo = new ComboSystem();
    combo.setEconomyModifiers(3.0, 2.0, 0.25); // доход ×2.0, зрители +25% на ×4+

    // В круге света фонаря (zoneMult = 1.3): 20 * 2.0 * 1.3 = 52
    const t1 = combo.registerTrick('spin_180', 'Вращение 180°', 20, 'clean', 1.3);
    expect(t1.entry.points).toBe(52);
    expect(t1.entry.inLightZone).toBe(true);

    combo.registerTrick('grind_1', 'Гринд', 20, 'none');
    combo.registerTrick('ramp_1', 'Трамплин', 10, 'none');

    // Сливаем часть таймера на льду и проезжаем сквозь световую арку!
    combo.step(1.2, { airborne: false, grinding: false, braking: false, carve: 0, speed: 6, carveMinSpeed: 4 });
    expect(combo.timerNorm).toBeLessThan(0.7);

    const arch = combo.passLightArch('arch_east', 15, 1.0);
    expect(arch.multiplier).toBe(4);
    expect(combo.timerNorm).toBeCloseTo(1.0, 5);

    const banked = combo.bankClean()!;
    expect(banked.audienceBonus).toBeGreaterThan(0);
    expect(banked.sparks).toBe(banked.baseScore * 4 + banked.audienceBonus);

    // Временный буст «Ледяной кометы» прибавляет +2× к активному множителю связки
    combo.setCometMultiplierBonus(2);
    const boosted = combo.registerTrick('spin_360', 'Вращение 360°', 48, 'clean');
    expect(boosted.multiplier).toBe(3); // 1 трюк + 2× от кометы
  });

  it('после ×8 растёт по +0.5× за трюк до капа ×16, а кометный буст +2× поднимает поверх капа до ×18', () => {
    const combo = new ComboSystem();
    for (let i = 1; i <= 8; i++) {
      const p = combo.registerTrick(`t_${i}`, `Трюк ${i}`, 10, 'clean');
      expect(p.multiplier).toBe(i);
    }

    const p9 = combo.registerTrick('t_9', 'Трюк 9', 10, 'clean');
    expect(p9.multiplier).toBeCloseTo(8.5, 5);

    const p10 = combo.registerTrick('t_10', 'Трюк 10', 10, 'clean');
    expect(p10.multiplier).toBeCloseTo(9.0, 5);

    // Доводим до 24 трюков (= 8 + 16 * 0.5 = ×16.0) и проверяем жёсткий потолок на 25-м и 28-м трюках
    for (let i = 11; i <= 28; i++) {
      combo.registerTrick(`t_${i}`, `Трюк ${i}`, 10, 'clean');
    }
    expect(combo.multiplier).toBe(16);

    // Кометный буст +2× временно поднимает множитель поверх базового капа до ×18
    combo.setCometMultiplierBonus(2);
    expect(combo.multiplier).toBe(18);
    combo.setCometMultiplierBonus(0);
    expect(combo.multiplier).toBe(16);
  });

  it('Perfect даёт +25% к очкам, а Sloppy авто-банкит связку с ×0.7 без сгорания', () => {
    const combo = new ComboSystem();
    const perf = combo.registerTrick('spin_360', 'Вращение 360°', 48, 'perfect');
    expect(perf.entry.points).toBe(60); // 48 * 1.25
    combo.registerTrick('grind_a', 'Гринд', 20, 'none');
    const sloppyBank = combo.bankSloppy()!;
    expect(sloppyBank.reason).toBe('sloppy');
    expect(sloppyBank.sparks).toBe(Math.round(80 * 2 * 0.7));
    expect(combo.active).toBe(false);
  });

  it('карвинг и гринд удерживают таймер комбо дольше обычного проката', () => {
    const flat = new ComboSystem();
    const carving = new ComboSystem();
    flat.registerTrick('ramp_launch', 'Трамплин', 12);
    carving.registerTrick('ramp_launch', 'Трамплин', 12);

    let flatBanked = false;
    for (let i = 0; i < 170; i++) {
      if (flat.step(DT, { airborne: false, grinding: false, braking: false, carve: 0, speed: 7, carveMinSpeed: 4 })) {
        flatBanked = true;
      }
      carving.step(DT, { airborne: false, grinding: false, braking: false, carve: 0.7, speed: 7, carveMinSpeed: 4 });
    }

    expect(flatBanked).toBe(true);
    expect(carving.active).toBe(true);
    expect(carving.onHold).toBe(true);
  });
});

describe('useGameStore: зачисление Искр', () => {
  beforeEach(() => {
    useGameStore.getState().resetProgress();
  });

  it('корректно начисляет Искры от банкинга и стартовых орбов и защищён от NaN/отрицательных значений', () => {
    useGameStore.getState().addSparks(450, 450);
    useGameStore.getState().collectOrb('orb_1', 8);
    useGameStore.getState().collectOrb('orb_1', 8); // повторный сбор игнорируется
    useGameStore.getState().addSparks(Number.NaN, Number.NaN);
    useGameStore.getState().addSparks(-500, -500);

    const s = useGameStore.getState();
    expect(s.sparks).toBe(458);
    expect(s.bestCombo).toBe(450);
  });
});
