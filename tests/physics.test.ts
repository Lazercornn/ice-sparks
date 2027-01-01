import { describe, expect, it } from 'vitest';
import { SkaterPhysics } from '../src/game/physics/SkaterPhysics';
import { GrindSpline } from '../src/game/physics/GrindSpline';
import { RampCollider } from '../src/game/physics/RampCollider';
import { TrickDetector } from '../src/game/tricks/TrickDetector';
import { DEFAULT_TUNING } from '../src/data/schema';
import { FIXED_DT, GameLoop, MAX_FRAME_DT } from '../src/core/GameLoop';
import { InputManager, KeyboardSource, TouchSource } from '../src/core/InputManager';
import { ActionBuffer } from '../src/core/ActionBuffer';
import { EventBus } from '../src/core/EventBus';
import {
  JUMP_EASTER_EGG_CHANCE,
  JUMP_EASTER_EGG_COOLDOWN_SEC,
  shouldTriggerJumpEasterEgg,
} from '../src/game/audio/ProceduralAudio';
import type { MoveCommand, SkaterTuning } from '../src/shared/types';

const DT = FIXED_DT;

function cmd(partial: Partial<MoveCommand> = {}): MoveCommand {
  return { moveX: 0, moveY: 0, spin: 0, jump: false, jumpHeld: false, brake: false, ...partial };
}

function ticksFor(seconds: number): number {
  return Math.round(seconds / DT);
}

class Harness {
  readonly physics: SkaterPhysics;
  readonly buffer: ActionBuffer;
  jumps = 0;

  constructor(tuning: SkaterTuning = DEFAULT_TUNING) {
    this.physics = new SkaterPhysics(tuning);
    this.buffer = new ActionBuffer(tuning.jumpBufferTime);
  }

  step(partial: Partial<MoveCommand> = {}): void {
    const c = cmd({ ...partial, jump: this.buffer.pending });
    const r = this.physics.step(c, DT);
    if (r.jumped) {
      this.buffer.consume();
      this.jumps++;
    }
    this.buffer.tick(DT);
  }

  run(seconds: number, partial: Partial<MoveCommand> = {}): void {
    const n = ticksFor(seconds);
    for (let i = 0; i < n; i++) this.step(partial);
  }

  setVelocity(vx: number, vz: number): void {
    this.physics.vx = vx;
    this.physics.vz = vz;
    this.physics.heading = Math.atan2(vx, vz);
  }
}

function insideEllipse(p: SkaterPhysics): number {
  const t = p.tuning;
  return (p.x / t.arenaRadiusX) ** 2 + (p.z / t.arenaRadiusZ) ** 2;
}

describe('GameLoop (fixed timestep)', () => {
  it('выполняет ровно столько тиков, сколько накопилось времени, и даёт alpha в [0,1)', () => {
    let ticks = 0;
    let lastAlpha = -1;
    const loop = new GameLoop(
      { fixedUpdate: () => ticks++, render: (a) => (lastAlpha = a) },
      () => 0,
      () => undefined,
    );
    loop.advance(1 / 120);
    expect(ticks).toBe(0);
    expect(lastAlpha).toBeCloseTo(0.5, 5);
    loop.advance(1 / 120);
    expect(ticks).toBe(1);
    for (let i = 0; i < 144; i++) loop.advance(1 / 144);
    expect(ticks).toBe(61);
    expect(lastAlpha).toBeGreaterThanOrEqual(0);
    expect(lastAlpha).toBeLessThan(1);
  });

  it('ограничивает огромный кадр (свёрнутая вкладка) до MAX_FRAME_DT', () => {
    let ticks = 0;
    const loop = new GameLoop({ fixedUpdate: () => ticks++, render: () => undefined }, () => 0, () => undefined);
    const n = loop.advance(5);
    expect(n).toBe(Math.round(MAX_FRAME_DT / FIXED_DT));
    expect(ticks).toBe(3);
  });
});

describe('EventBus', () => {
  it('доставляет типизированные события и корректно отписывает', () => {
    const bus = new EventBus<{ ping: { n: number } }>();
    const got: number[] = [];
    const off = bus.on('ping', ({ n }) => got.push(n));
    bus.emit('ping', { n: 1 });
    off();
    bus.emit('ping', { n: 2 });
    expect(got).toEqual([1]);
  });
});

describe('InputManager (абстрактный ввод и ось вращения)', () => {
  it('отдаёт нормализованный вектор движения, а ось spin = ±1 не ослабляется зажатым W (A/D, стрелки, Q/E)', () => {
    const kb = new KeyboardSource(null);
    const input = new InputManager(0.14);
    input.addSource(kb);
    kb.handleKeyDown('KeyW', false);
    kb.handleKeyDown('ArrowRight', false);
    kb.handleKeyDown('ShiftLeft', false);
    const c = input.sample();
    expect(Math.hypot(c.moveX, c.moveY)).toBeCloseTo(1, 6);
    expect(c.spin).toBe(1); // полный импульс вращения даже при зажатом W!
    expect(c.brake).toBe(true);

    kb.releaseAll();
    kb.handleKeyDown('KeyW', false);
    kb.handleKeyDown('KeyQ', false);
    const cQ = input.sample();
    expect(cQ.moveX).toBe(0);
    expect(cQ.spin).toBe(-1);
  });

  it('буферизует нажатие пробела на 140 мс и игнорирует автоповтор', () => {
    const kb = new KeyboardSource(null);
    const input = new InputManager(0.14);
    input.addSource(kb);
    kb.handleKeyDown('Space', false);
    kb.handleKeyDown('Space', true);
    let pendingTicks = 0;
    for (let i = 0; i < 20; i++) {
      if (input.sample().jump) pendingTicks++;
      input.tick(DT);
    }
    expect(pendingTicks).toBe(Math.ceil(0.14 / DT));
    kb.handleKeyUp('Space');
    kb.handleKeyDown('Space', false);
    expect(input.sample().jump).toBe(true);
    input.consumeJump();
    expect(input.sample().jump).toBe(false);
  });

  it('TouchSource: виртуальный джойстик фильтрует мёртвую зону, даёт полный spin в воздухе и буферизует Прыжок/Тормоз', () => {
    const touch = new TouchSource();
    const input = new InputManager(0.14);
    input.addSource(touch);

    // Внутри мёртвой зоны (r < 0.12) движения нет
    touch.setStick(0.05, 0.06);
    expect(input.sample().moveX).toBe(0);
    expect(input.sample().moveY).toBe(0);

    // Диагональный наклон стика вперёд-вправо даёт аналоговый вектор движения и полный импульс вращения +1
    touch.setStick(0.75, 0.65);
    touch.pressJump();
    touch.setBrake(true);
    const c = input.sample();
    expect(c.moveX).toBeGreaterThan(0.5);
    expect(c.moveY).toBeGreaterThan(0.45);
    expect(c.spin).toBeCloseTo(1, 5);
    expect(c.jump).toBe(true);
    expect(c.jumpHeld).toBe(true);
    expect(c.brake).toBe(true);

    touch.releaseAll();
    input.consumeJump();
    const resetCmd = input.sample();
    expect(resetCmd.moveX).toBe(0);
    expect(resetCmd.jumpHeld).toBe(false);
    expect(resetCmd.brake).toBe(false);
  });
});

describe('ProceduralAudio: правило пасхалки на прыжок (5% и кулдаун ≥ 18 с)', () => {
  it('срабатывает строго при roll < 0.05 и блокируется на 18 секунд после срабатывания', () => {
    expect(JUMP_EASTER_EGG_CHANCE).toBe(0.05);
    expect(JUMP_EASTER_EGG_COOLDOWN_SEC).toBe(18);

    // Первый прыжок с удачным броском < 0.05 срабатывает
    expect(shouldTriggerJumpEasterEgg(10.0, -999, 0.049)).toBe(true);
    expect(shouldTriggerJumpEasterEgg(10.0, -999, 0.05)).toBe(false);

    // В течение 18 секунд даже roll = 0.0 обязан быть заблокирован кулдауном
    expect(shouldTriggerJumpEasterEgg(27.9, 10.0, 0.0)).toBe(false);

    // Ровно через 18 секунд кулдаун снят
    expect(shouldTriggerJumpEasterEgg(28.0, 10.0, 0.02)).toBe(true);
  });
});

describe('SkaterPhysics: прыжок, вращение 360° в воздухе, Coyote Time и Jump Buffer', () => {
  it('прыгает со льда, приземляется и сообщает силу удара', () => {
    const h = new Harness();
    h.buffer.press();
    h.step();
    expect(h.physics.state).toBe('airborne');
    expect(h.jumps).toBe(1);
    let landed = false;
    for (let i = 0; i < 200 && !landed; i++) {
      h.step({ jumpHeld: true });
      landed = h.physics.result.landed;
    }
    expect(landed).toBe(true);
    expect(h.physics.result.landImpact).toBeGreaterThan(0);
    expect(h.physics.y).toBe(0);
  });

  it('вылет с трамплина с зажатым W + D/E явно вращает фигуриста вокруг оси Y на полные 360° за один прыжок', () => {
    const ramp = new RampCollider({
      id: 'ramp_spin_test',
      x: 0,
      z: 0,
      angle: Math.PI,
      length: 3.4,
      width: 2.6,
      height: 0.68,
      kickVy: 7.5,
    });
    const h = new Harness();
    const td = new TrickDetector();
    const p = h.physics;
    p.setWorldObjects([ramp], []);
    p.reset(0, 3.2, Math.PI);
    h.setVelocity(0, -10.0);

    // Заезжаем на трамплин
    while (!p.result.rampLaunched) {
      h.step({ moveY: 1 });
    }
    expect(p.state).toBe('airborne');

    // Крутимся в воздухе вправо (spin: 1, как при W + D или W + E), пока не наберём ~340°, затем отпускаем для Assist!
    let maxAbsYawDelta = 0;
    let released = false;
    while (p.state === 'airborne') {
      const deg = (Math.abs(p.totalSpinRad) * 180) / Math.PI;
      if (deg >= 340) released = true;
      h.step({ moveY: 1, spin: released ? 0 : 1 });
      maxAbsYawDelta = Math.max(maxAbsYawDelta, Math.abs(p.spinOffset));
      if (p.result.landed) break;
    }

    expect((maxAbsYawDelta * 180) / Math.PI).toBeGreaterThan(335);
    const report = td.finishAirFromPhysics(p);
    expect(report.hasSpin).toBe(true);
    expect(report.degrees).toBeGreaterThanOrEqual(360);
    expect(['perfect', 'clean']).toContain(report.quality);
  });

  it('Coyote Time: прыжок разрешён в течение ~120 мс после схода с уступа/перил без прыжка', () => {
    const h = new Harness();
    h.run(0.1);
    h.physics.y = 1.0;
    h.physics.launch(0);
    h.run(0.1);
    expect(h.physics.state).toBe('airborne');
    h.buffer.press();
    h.step();
    expect(h.jumps).toBe(1);
    expect(h.physics.vy).toBeGreaterThan(DEFAULT_TUNING.jumpVelocity * 0.9);
  });

  it('Coyote Time: после 130 мс в воздухе прыжок уже невозможен', () => {
    const h = new Harness();
    h.run(0.1);
    h.physics.y = 1.0;
    h.physics.launch(0);
    h.run(0.135);
    expect(h.physics.state).toBe('airborne');
    h.buffer.press();
    h.step();
    expect(h.jumps).toBe(0);
  });

  it('нет двойного прыжка: coyote обнуляется после прыжка', () => {
    const h = new Harness();
    h.buffer.press();
    h.step();
    h.run(0.03, { jumpHeld: true });
    h.buffer.press();
    h.step({ jumpHeld: true });
    expect(h.jumps).toBe(1);
  });

  it('Jump Buffer: нажатие за 100 мс до касания льда исполняется в тик приземления', () => {
    const h = new Harness();
    h.buffer.press();
    h.step();
    const p = h.physics;
    let guard = 0;
    while (guard++ < 300) {
      const g = p.tuning.gravity * p.tuning.fallGravityMul;
      if (p.vy < 0) {
        const tLand = (p.vy + Math.sqrt(p.vy * p.vy + 2 * g * p.y)) / g;
        if (tLand <= 0.1) break;
      }
      h.step({ jumpHeld: true });
    }
    h.buffer.press();
    let landTickJumped = false;
    for (let i = 0; i < 20; i++) {
      h.step();
      if (p.result.landed) {
        landTickJumped = p.result.jumped;
        break;
      }
    }
    expect(landTickJumped).toBe(true);
    expect(h.jumps).toBe(2);
    expect(p.state).toBe('airborne');
  });

  it('Jump Buffer: нажатие за 250 мс до касания льда сгорает', () => {
    const h = new Harness();
    h.buffer.press();
    h.step();
    const p = h.physics;
    let guard = 0;
    while (guard++ < 300) {
      const g = p.tuning.gravity * p.tuning.fallGravityMul;
      if (p.vy < 0) {
        const tLand = (p.vy + Math.sqrt(p.vy * p.vy + 2 * g * p.y)) / g;
        if (tLand <= 0.25) break;
      }
      h.step({ jumpHeld: true });
    }
    h.buffer.press();
    for (let i = 0; i < 40 && p.state === 'airborne'; i++) h.step();
    h.run(0.1);
    expect(h.jumps).toBe(1);
    expect(p.state).toBe('grounded');
  });

  it('отпущенный пробел режет высоту прыжка (прыжок переменной высоты)', () => {
    const peak = (held: boolean): number => {
      const h = new Harness();
      h.buffer.press();
      h.step({ jumpHeld: true });
      let max = 0;
      for (let i = 0; i < 120; i++) {
        h.step({ jumpHeld: held });
        max = Math.max(max, h.physics.y);
      }
      return max;
    };
    expect(peak(false)).toBeLessThan(peak(true) * 0.8);
  });
});

describe('SkaterPhysics: движение, прокачка характеристик и Carving', () => {
  it('разгоняется вперёд (W = на север, -Z) и масштабирует скорость/прыжок от setStatScales', () => {
    const hBase = new Harness();
    hBase.physics.reset(0, 11.5, Math.PI);
    hBase.run(2.0, { moveY: 1 });

    const hUp = new Harness();
    hUp.physics.setStatScales(1.65, 1.55, 1.8);
    hUp.physics.reset(0, 12.5, Math.PI);
    hUp.run(1.4, { moveY: 1 });

    expect(hUp.physics.speed).toBeGreaterThan(hBase.physics.speed * 1.4);
  });

  it('анизотропное трение: боковое скольжение гасится быстрее продольного', () => {
    const p = new SkaterPhysics();
    p.reset(0, 0, Math.PI);
    p.vx = 6;
    p.vz = -6;
    for (let i = 0; i < ticksFor(0.5); i++) p.step(cmd(), DT);
    expect(Math.abs(p.vx)).toBeLessThan(1);
    expect(Math.abs(p.vz)).toBeGreaterThan(4);
  });

  it('Carving Boost: на дуге сохраняется и набирается больше скорости (+5–10%), чем без карвинга, с потолком', () => {
    const run = (efficiency: number) => {
      const h = new Harness({ ...DEFAULT_TUNING, carveEfficiency: efficiency });
      h.setVelocity(0, -11);
      h.run(0.5, { moveX: 1 });
      return h.physics;
    };
    const withCarve = run(DEFAULT_TUNING.carveEfficiency);
    const noCarve = run(0);
    expect(withCarve.speed).toBeGreaterThan(noCarve.speed + 0.5);
    expect(withCarve.speed).toBeGreaterThan(DEFAULT_TUNING.maxSpeed);
    expect(withCarve.speed).toBeLessThanOrEqual(DEFAULT_TUNING.maxSpeed * DEFAULT_TUNING.carveSpeedCap + 1e-6);
    expect(withCarve.carve).toBeGreaterThan(0.05);
    expect(Math.abs(withCarve.lean)).toBeGreaterThan(0.05);
  });

  it('медленный поворот ниже carveMinSpeed не даёт карвинг-буста', () => {
    const runLow = (efficiency: number) => {
      const h = new Harness({ ...DEFAULT_TUNING, carveEfficiency: efficiency });
      h.setVelocity(0, -2);
      h.run(0.4, { moveX: 0.3 });
      return h.physics;
    };
    const a = runLow(DEFAULT_TUNING.carveEfficiency);
    const b = runLow(0);
    expect(a.speed).toBeLessThan(DEFAULT_TUNING.carveMinSpeed);
    expect(a.carve).toBeLessThan(0.05);
    expect(a.speed).toBeCloseTo(b.speed, 6);
  });
});

describe('SkaterPhysics: Hockey Stop', () => {
  it('Shift на скорости: торможение, коньки поперёк движения, быстрая остановка', () => {
    const h = new Harness();
    h.setVelocity(0, -10);
    h.step({ brake: true });
    const p = h.physics;
    expect(p.result.brakeStarted).toBe(true);
    expect(p.state).toBe('braking');
    h.run(0.2, { brake: true });
    const sp = p.speed;
    const dot = (Math.sin(p.heading) * p.vx + Math.cos(p.heading) * p.vz) / sp;
    expect(Math.abs(dot)).toBeLessThan(0.3);
    h.run(0.6, { brake: true });
    expect(p.speed).toBeLessThan(0.05);
  });

  it('торможение обратным направлением (dot < -0.5) и Spring Push в новую сторону', () => {
    const h = new Harness();
    h.setVelocity(0, -9);
    h.step({ moveY: -1 });
    const p = h.physics;
    expect(p.state).toBe('braking');
    let pushed = false;
    for (let i = 0; i < ticksFor(1.5) && !pushed; i++) {
      h.step({ moveY: -1 });
      pushed = p.result.springPushed;
    }
    expect(pushed).toBe(true);
    expect(p.state).toBe('grounded');
    expect(p.vz).toBeGreaterThan(3);
  });

  it('Shift без скорости не включает торможение', () => {
    const h = new Harness();
    h.step({ brake: true });
    expect(h.physics.state).toBe('grounded');
  });
});

describe('SkaterPhysics: трамплины (вкл. боковое соскальзывание) и захват перил', () => {
  it('касание высокой боковой стенки трамплина мягко соскальзывает вдоль трамплина без застревания и потери скорости', () => {
    const ramp = new RampCollider({
      id: 'ramp_side_glide',
      x: 0,
      z: 0,
      angle: Math.PI, // трамплин смотрит на -Z, высокая часть у z = -1.7, боковина на x = +1.3
      length: 3.4,
      width: 2.6,
      height: 0.72,
      kickVy: 7.5,
    });
    const h = new Harness();
    const p = h.physics;
    p.setWorldObjects([ramp], []);
    // Едем под углом в высокую правую боковину (x = 1.65 -> 1.3, z = -1.0 -> -1.4).
    p.reset(1.75, -0.6, Math.atan2(-3, -8));
    h.setVelocity(-3.5, -8.5);
    const before = p.speed;

    for (let i = 0; i < 12; i++) h.step();
    expect(p.speed).toBeGreaterThan(before * 0.85);
    expect(p.z).toBeLessThan(-1.8); // спокойно проскользил мимо трамплина вперёд!
  });

  it('гринд-магнит притягивает фигуриста на перила, держит minGrindSpeed, соблюдает cooldown 250 мс и сохраняет Coyote на сходе', () => {
    const rail = new GrindSpline({
      id: 'rail_main',
      points: [
        { x: 0, y: 0.55, z: 3 },
        { x: 0, y: 0.55, z: 0 },
        { x: 0, y: 0.55, z: -3 },
      ],
    });
    const h = new Harness();
    const p = h.physics;
    p.setWorldObjects([], [rail]);

    p.reset(0.85, 2.2, Math.PI);
    p.y = 0.8;
    p.launch(0.5);
    h.setVelocity(0, -3.0);

    h.step();
    expect(p.state).toBe('grinding');
    expect(p.result.grindStarted).toBe(true);
    expect(p.speed).toBeGreaterThanOrEqual(p.grindConfig.minGrindSpeed);

    h.run(0.1);
    expect(Math.abs(p.x)).toBeLessThan(0.02);

    h.buffer.press();
    h.step({ jumpHeld: true });
    expect(p.result.railJumped).toBe(true);
    expect(p.state).toBe('airborne');

    h.run(0.1);
    p.y = 0.65;
    p.vy = -0.5;
    h.step();
    expect(p.state).toBe('airborne');

    h.run(0.18);
    p.z = -0.5;
    p.y = 0.65;
    p.vy = -0.5;
    h.step();
    expect(p.state).toBe('grinding');

    for (let i = 0; i < 60 && p.state === 'grinding'; i++) h.step();
    expect(p.state).toBe('airborne');
    expect(p.coyoteTimer).toBeGreaterThan(0.08);
  });
});

describe('SkaterPhysics: мягкие снежные борта', () => {
  it('скользящий удар: остаётся внутри пруда, импульс сохраняется ≥ 85%, скорость вдоль борта', () => {
    const h = new Harness();
    const p = h.physics;
    p.reset(0, -p.tuning.arenaRadiusZ + 0.3, 0);
    h.setVelocity(8, -6);
    const before = p.speed;
    const ticks = 6;
    for (let i = 0; i < ticks; i++) h.step();
    expect(insideEllipse(p)).toBeLessThanOrEqual(1 + 1e-9);
    expect(p.speed).toBeGreaterThanOrEqual(before * 0.85 * Math.exp(-p.tuning.forwardDrag * DT * ticks) - 0.15);
    expect(p.vz).toBeGreaterThanOrEqual(-0.3);
  });

  it('длительное хаотичное управление никогда не выводит за пределы арены и не даёт NaN', () => {
    const h = new Harness();
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    for (let i = 0; i < 4000; i++) {
      if (i % 20 === 0 && rnd() < 0.3) h.buffer.press();
      h.step({
        moveX: Math.round(rnd() * 2 - 1),
        moveY: Math.round(rnd() * 2 - 1) || 1,
        spin: Math.round(rnd() * 2 - 1),
        brake: rnd() < 0.05,
        jumpHeld: rnd() < 0.5,
      });
      const p = h.physics;
      expect(Number.isFinite(p.x + p.z + p.vx + p.vz + p.y + p.spinOffset)).toBe(true);
      expect(insideEllipse(p)).toBeLessThanOrEqual(1 + 1e-6);
      expect(p.y).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('Детерминизм fixed timestep и интерполяция', () => {
  it('одинаковая последовательность команд даёт идентичный результат на 60/120 Гц рендера', () => {
    const simulate = (frameDt: number) => {
      const p = new SkaterPhysics();
      const loop = new GameLoop(
        { fixedUpdate: (dt) => p.step(cmd({ moveY: 1, moveX: 0.4 }), dt), render: () => undefined },
        () => 0,
        () => undefined,
      );
      let t = 0;
      while (t < 2 - 1e-9) {
        loop.advance(frameDt);
        t += frameDt;
      }
      return p;
    };
    const a = simulate(1 / 60);
    const b = simulate(1 / 120);
    expect(a.x).toBeCloseTo(b.x, 6);
    expect(a.z).toBeCloseTo(b.z, 6);
  });

  it('интерполяция корректно сшивает углы через границу ±PI и интерполирует spinOffset', () => {
    const p = new SkaterPhysics();
    p.prevHeading = Math.PI - 0.05;
    p.heading = -Math.PI + 0.05;
    p.prevSpinOffset = 1.0;
    p.spinOffset = 3.0;
    const out = p.interpolate(0.5, { x: 0, y: 0, z: 0, heading: 0, spinOffset: 0 });
    expect(Math.abs(Math.abs(out.heading) - Math.PI)).toBeLessThan(1e-6);
    expect(out.spinOffset).toBeCloseTo(2.0, 6);
  });
});
