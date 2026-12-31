import type { MoveCommand, SkaterState, SkaterTuning } from '../../shared/types';
import { angleDelta, clamp, clamp01, damp, lerp, lerpAngle, rotateTowards, smoothstep } from '../../shared/math';
import { DEFAULT_TUNING } from '../../data/schema';

/**
 * Чистая 2.5D-физика фигуриста (без Three.js) — шагает строго с фиксированным dt.
 *
 * Система координат: плоскость льда XZ, Y — вверх.
 * heading — угол коньков: forward = (sin h, cos h), right = (cos h, -sin h).
 * Рост heading = поворот в сторону right.
 * Ввод: moveX → +X, moveY (вверх по экрану) → -Z (камера смотрит на север, -Z).
 */

export interface StepResult {
  jumped: boolean;
  landed: boolean;
  landImpact: number;
  brakeStarted: boolean;
  brakeStartSpeed: number;
  brakeEnded: boolean;
  springPushed: boolean;
  wallHit: boolean;
  wallImpact: number;
}

export interface SkaterTransform {
  x: number;
  y: number;
  z: number;
  heading: number;
}

export class SkaterPhysics {
  readonly tuning: SkaterTuning;

  x = 0;
  y = 0;
  z = 0;
  vx = 0;
  vy = 0;
  vz = 0;
  heading = Math.PI;

  prevX = 0;
  prevY = 0;
  prevZ = 0;
  prevHeading = Math.PI;

  state: SkaterState = 'grounded';
  /** Оставшееся окно Coyote Time (с). */
  coyoteTimer = 0;
  brakeTime = 0;
  airTime = 0;
  timeSinceLand = 10;
  /** 0..1 — интенсивность карвинга (для звука/визуала). */
  carve = 0;
  /** Крен корпуса (рад), положительный — в сторону вектора right. */
  lean = 0;
  /** Измеренная угловая скорость коньков (рад/с). */
  turnRate = 0;

  private brakeSide = 1;
  private jumpCutEnabled = false;
  readonly result: StepResult = {
    jumped: false,
    landed: false,
    landImpact: 0,
    brakeStarted: false,
    brakeStartSpeed: 0,
    brakeEnded: false,
    springPushed: false,
    wallHit: false,
    wallImpact: 0,
  };

  // Нормализованное направление ввода текущего тика (без аллокаций).
  private inDirX = 0;
  private inDirZ = 0;
  private inMag = 0;

  constructor(tuning: SkaterTuning = DEFAULT_TUNING) {
    this.tuning = tuning;
  }

  get speed(): number {
    return Math.hypot(this.vx, this.vz);
  }

  get onGround(): boolean {
    return this.state !== 'airborne';
  }

  reset(x = 0, z = 0, heading = Math.PI): void {
    this.x = this.prevX = x;
    this.y = this.prevY = 0;
    this.z = this.prevZ = z;
    this.heading = this.prevHeading = heading;
    this.vx = this.vy = this.vz = 0;
    this.state = 'grounded';
    this.coyoteTimer = 0;
    this.brakeTime = 0;
    this.airTime = 0;
    this.timeSinceLand = 10;
    this.carve = 0;
    this.lean = 0;
    this.turnRate = 0;
    this.jumpCutEnabled = false;
  }

  /** Отрыв от льда без прыжка (трамплин, край перил). Coyote Time сохраняется. */
  launch(vy: number): void {
    if (this.state === 'braking') this.state = 'grounded';
    this.state = 'airborne';
    this.vy = vy;
    this.y = Math.max(this.y, 0.001);
    this.airTime = 0;
    this.jumpCutEnabled = false;
  }

  step(cmd: MoveCommand, dt: number): StepResult {
    const t = this.tuning;
    const r = this.result;
    r.jumped = r.landed = r.brakeStarted = r.brakeEnded = r.springPushed = r.wallHit = false;
    r.landImpact = r.brakeStartSpeed = r.wallImpact = 0;

    this.prevX = this.x;
    this.prevY = this.y;
    this.prevZ = this.z;
    this.prevHeading = this.heading;

    // Ввод → мировая плоскость.
    const ix = cmd.moveX;
    const iz = -cmd.moveY;
    const im = Math.min(1, Math.hypot(ix, iz));
    this.inMag = im;
    if (im > 1e-4) {
      const inv = 1 / Math.hypot(ix, iz);
      this.inDirX = ix * inv;
      this.inDirZ = iz * inv;
    } else {
      this.inDirX = 0;
      this.inDirZ = 0;
    }

    this.tryJump(cmd);

    if (this.state === 'airborne') {
      this.stepAir(cmd, dt);
      // Jump Buffer: прыжок исполняется в тот же тик, когда коньки коснулись льда.
      if (r.landed) this.tryJump(cmd);
    } else {
      this.updateBrakeState(cmd);
      if (this.state === 'braking') this.stepBrake(dt);
      else this.stepGround(dt);
      this.coyoteTimer = t.coyoteTime;
      this.timeSinceLand += dt;
    }

    this.x += this.vx * dt;
    this.z += this.vz * dt;
    this.constrainToArena();

    // Наклон корпуса от бокового (центростремительного) ускорения.
    this.turnRate = angleDelta(this.prevHeading, this.heading) / dt;
    const speed = this.speed;
    let leanTarget = 0;
    if (this.state === 'grounded') {
      leanTarget = clamp((speed * this.turnRate) / 14, -1, 1) * t.maxLean;
    } else if (this.state === 'braking') {
      // Откидываемся назад от направления движения («упираемся» в лёд).
      leanTarget = -this.brakeSide * t.maxLean * 0.7 * clamp01(speed / 6);
    }
    this.lean = damp(this.lean, leanTarget, 10, dt);

    if (!this.isFiniteState()) this.reset(0, 0, Math.PI);
    return r;
  }

  /** Интерполированный трансформ для рендера между предыдущим и текущим тиком. */
  interpolate(alpha: number, out: SkaterTransform): SkaterTransform {
    out.x = lerp(this.prevX, this.x, alpha);
    out.y = lerp(this.prevY, this.y, alpha);
    out.z = lerp(this.prevZ, this.z, alpha);
    out.heading = lerpAngle(this.prevHeading, this.heading, alpha);
    return out;
  }

  // ---------------------------------------------------------------------------

  private tryJump(cmd: MoveCommand): void {
    if (!cmd.jump || this.result.jumped) return;
    const canJump = this.state !== 'airborne' || this.coyoteTimer > 0;
    if (!canJump) return;
    if (this.state === 'braking') this.endBrake(false);
    this.state = 'airborne';
    this.vy = this.tuning.jumpVelocity;
    this.y = Math.max(this.y, 0);
    this.coyoteTimer = 0;
    this.airTime = 0;
    this.jumpCutEnabled = true;
    this.result.jumped = true;
  }

  private updateBrakeState(cmd: MoveCommand): void {
    const t = this.tuning;
    const speed = this.speed;
    const im = this.inMag;
    let velDot = 1;
    if (speed > 1e-3 && im > 0.3) {
      velDot = (this.inDirX * this.vx + this.inDirZ * this.vz) / speed;
    }
    const reverse = im > 0.3 && speed > t.brakeMinSpeed && velDot < t.reverseBrakeDot;

    if (this.state === 'grounded') {
      if ((cmd.brake && speed > t.brakeMinSpeed) || reverse) this.startBrake(speed);
    } else if (this.state === 'braking') {
      const keepByReverse = im > 0.3 && velDot < 0 && speed > 0.5;
      if (!cmd.brake && !keepByReverse) this.endBrake(im > 0.3);
    }
  }

  private startBrake(speed: number): void {
    this.state = 'braking';
    this.brakeTime = 0;
    const velAngle = Math.atan2(this.vx, this.vz);
    // Разворачиваем коньки на ту сторону, что ближе к текущему heading.
    this.brakeSide = angleDelta(velAngle, this.heading) >= 0 ? 1 : -1;
    this.result.brakeStarted = true;
    this.result.brakeStartSpeed = speed;
  }

  private endBrake(withDirection: boolean): void {
    const t = this.tuning;
    this.state = 'grounded';
    this.result.brakeEnded = true;
    const charge = clamp01(this.brakeTime / t.springPushChargeTime);
    if (withDirection && this.inMag > 0.3 && this.brakeTime > 0.05) {
      // Spring Push: резкий старт в новом направлении.
      const current = this.speed;
      const push = Math.max(t.springPushSpeed * charge, current * 0.5);
      this.vx = this.inDirX * push;
      this.vz = this.inDirZ * push;
      this.heading = Math.atan2(this.inDirX, this.inDirZ);
      this.result.springPushed = true;
    } else if (this.speed > 0.5) {
      this.heading = Math.atan2(this.vx, this.vz);
    }
  }

  private stepBrake(dt: number): void {
    const t = this.tuning;
    this.brakeTime += dt;
    const speed = this.speed;
    if (speed > 1e-4) {
      const ns = Math.max(0, speed - t.brakeDecel * dt);
      const k = ns / speed;
      this.vx *= k;
      this.vz *= k;
    }
    if (speed > 0.3) {
      const velAngle = Math.atan2(this.vx, this.vz);
      const target = velAngle + this.brakeSide * Math.PI * 0.5;
      this.heading = rotateTowards(this.heading, target, t.brakeTurnRate * dt);
    }
    this.carve = damp(this.carve, 0, 12, dt);
  }

  private stepGround(dt: number): void {
    const t = this.tuning;
    const im = this.inMag;
    const speed = this.speed;
    const hasInput = im > 0.05;

    if (hasInput) {
      const target = Math.atan2(this.inDirX, this.inDirZ);
      const rate = lerp(t.turnRateLow, t.turnRateHigh, clamp01(speed / t.maxSpeed));
      this.heading = rotateTowards(this.heading, target, rate * im * dt);
    }

    const fx = Math.sin(this.heading);
    const fz = Math.cos(this.heading);
    const rx = fz; // cos h
    const rz = -fx; // -sin h
    let vF = this.vx * fx + this.vz * fz;
    let vL = this.vx * rx + this.vz * rz;

    // Толчок вдоль лезвий и анизотропное трение: вдоль лезвий почти нет, поперёк — управляемое сцепление.
    const align = hasInput ? Math.max(0, this.inDirX * fx + this.inDirZ * fz) : 0;
    const limit = t.maxSpeed * im;
    if (hasInput && align > 0 && vF > limit) {
      // Надбавка скорости от Carving Boost плавно затухает к крейсерской скорости, а не обрывается за 0.2 с.
      vF = damp(vF, limit, t.forwardDrag, dt);
    } else {
      if (hasInput && vF < limit) {
        vF = Math.min(limit, vF + t.accel * im * align * dt);
      }
      vF *= Math.exp(-t.forwardDrag * dt);
    }
    if (!hasInput) {
      const f = t.idleFriction * dt;
      vF = Math.abs(vF) <= f ? 0 : vF - Math.sign(vF) * f;
    }
    const lostLateral = vL * (1 - Math.exp(-t.lateralGrip * dt));
    vL -= lostLateral;

    // Carving Boost: часть погашенного бокового импульса уходит в продольную тягу.
    let carveTarget = 0;
    if (hasInput && vF > 0 && speed > t.carveMinSpeed) {
      const k = smoothstep(t.carveMinSpeed, t.carveMinSpeed + 2, speed);
      const cap = t.maxSpeed * t.carveSpeedCap;
      const maxVf = Math.sqrt(Math.max(0, cap * cap - vL * vL));
      if (vF < maxVf) vF = Math.min(maxVf, vF + Math.abs(lostLateral) * t.carveEfficiency * k);
      carveTarget = clamp01((Math.abs(vL) / Math.max(speed, 1)) * 4) * k;
    }
    this.carve = damp(this.carve, carveTarget, 8, dt);

    this.vx = fx * vF + rx * vL;
    this.vz = fz * vF + rz * vL;
  }

  private stepAir(cmd: MoveCommand, dt: number): void {
    const t = this.tuning;
    const afterTakeoffTick = this.airTime > 1e-6;
    this.airTime += dt;
    this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);

    let g = t.gravity;
    if (this.vy < 0) g *= t.fallGravityMul;
    else if (afterTakeoffTick && this.jumpCutEnabled && !cmd.jumpHeld) g *= t.jumpCutGravityMul;
    this.vy -= g * dt;

    if (this.inMag > 0.05) {
      const target = Math.atan2(this.inDirX, this.inDirZ);
      this.heading = rotateTowards(this.heading, target, t.airTurnRate * this.inMag * dt);
      const before = this.speed;
      this.vx += this.inDirX * t.accel * t.airControl * this.inMag * dt;
      this.vz += this.inDirZ * t.accel * t.airControl * this.inMag * dt;
      const after = this.speed;
      const cap = Math.max(before, t.maxSpeed);
      if (after > cap) {
        const k = cap / after;
        this.vx *= k;
        this.vz *= k;
      }
    }
    this.carve = damp(this.carve, 0, 12, dt);

    this.y += this.vy * dt;
    if (this.y <= 0 && this.vy <= 0) {
      this.result.landed = true;
      this.result.landImpact = -this.vy;
      this.y = 0;
      this.vy = 0;
      this.state = 'grounded';
      this.timeSinceLand = 0;
      this.jumpCutEnabled = false;
      this.coyoteTimer = t.coyoteTime;
    }
  }

  /** Мягкие снежные борта: эллипс, скольжение по касательной с сохранением импульса. */
  private constrainToArena(): void {
    const t = this.tuning;
    const a = t.arenaRadiusX;
    const b = t.arenaRadiusZ;
    const u = this.x / a;
    const w = this.z / b;
    const rr = u * u + w * w;
    if (rr <= 1) return;

    const rad = Math.sqrt(rr);
    this.x /= rad;
    this.z /= rad;

    let nx = this.x / (a * a);
    let nz = this.z / (b * b);
    const nl = Math.hypot(nx, nz);
    if (nl < 1e-9) return;
    nx /= nl;
    nz /= nl;

    const vn = this.vx * nx + this.vz * nz;
    if (vn <= 0) return;

    const tx = -nz;
    const tz = nx;
    const vt = this.vx * tx + this.vz * tz;
    const sp = Math.hypot(this.vx, this.vz);

    if (Math.abs(vt) > 0.25 * sp) {
      const newT = Math.sign(vt) * Math.max(Math.abs(vt), t.wallMomentumKeep * sp);
      this.vx = tx * newT;
      this.vz = tz * newT;
      if (this.state === 'grounded' && this.speed > 0.5) {
        // Лезвия направляются вдоль касательной снежного борта, чтобы скользить без потери 85% импульса.
        this.heading = Math.atan2(this.vx, this.vz);
      }
    } else {
      // Почти лобовой удар: мягкий отскок от сугроба (ниже порога ложного автоторможения).
      const rebound = Math.min(vn * t.wallBounce, t.brakeMinSpeed * 0.85);
      this.vx = tx * vt - nx * rebound;
      this.vz = tz * vt - nz * rebound;
    }

    if (vn > 2.5) {
      this.result.wallHit = true;
      this.result.wallImpact = vn;
    }
  }

  private isFiniteState(): boolean {
    return (
      Number.isFinite(this.x) &&
      Number.isFinite(this.y) &&
      Number.isFinite(this.z) &&
      Number.isFinite(this.vx) &&
      Number.isFinite(this.vy) &&
      Number.isFinite(this.vz) &&
      Number.isFinite(this.heading)
    );
  }
}
