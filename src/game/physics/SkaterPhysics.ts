import type { MoveCommand, SkaterState, SkaterTuning, TricksConfig } from '../../shared/types';
import { angleDelta, clamp, clamp01, damp, lerp, lerpAngle, rotateTowards, smoothstep } from '../../shared/math';
import { DEFAULT_TRICKS, DEFAULT_TUNING } from '../../data/schema';
import { GrindSpline, type SplineHit, type SplineSample } from './GrindSpline';
import { RampCollider } from './RampCollider';

/**
 * Чистая 2.5D-физика фигуриста (без Three.js) — шагает строго с фиксированным dt.
 * Включает: анизотропное трение, Carving Boost, Hockey Stop, трамплины с мягким боковым соскальзыванием,
 * гринд-магнит по сплайнам и быстрое воздушное вращение вокруг оси Y с мягким Landing Angle Assist.
 */

const DEG2RAD = Math.PI / 180;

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
  rampLaunched: boolean;
  rampId: string;
  grindStarted: boolean;
  grindRailId: string;
  grindEnded: boolean;
  railJumped: boolean;
  grindDistance: number;
}

export interface SkaterTransform {
  x: number;
  y: number;
  z: number;
  heading: number;
  spinOffset: number;
}

export class SkaterPhysics {
  readonly tuning: SkaterTuning;
  readonly grindConfig: TricksConfig['grind'];

  // Масштабы характеристик от прокачки (Навыки).
  private speedScale = 1.0;
  private jumpHeightScale = 1.0;
  private spinRateScale = 1.0;

  private readonly baseSpinRateRad: number;
  private readonly assistWindowRad: number;
  private readonly assistRateRad: number;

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

  /** Текущий угол воздушного вращения корпуса вокруг оси Y относительно heading (рад). */
  spinOffset = 0;
  prevSpinOffset = 0;
  /** Полный накрученный за текущий прыжок угол (рад, со знаком). */
  totalSpinRad = 0;
  /** Текущая угловая скорость вращения в воздухе (рад/с). */
  spinVel = 0;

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
  /** Таймер пошатывания после Sloppy-приземления (с). */
  wobbleTimer = 0;

  private ramps: readonly RampCollider[] = [];
  private rails: readonly GrindSpline[] = [];
  private railCooldowns: Float64Array = new Float64Array(0);

  private activeRailIndex = -1;
  private grindS = 0;
  private grindDir: 1 | -1 = 1;
  private grindSpeed = 0;
  private snapTimer = 0;
  private snapOffsetX = 0;
  private snapOffsetY = 0;
  private snapOffsetZ = 0;
  private onRampDeck = false;

  private brakeSide = 1;
  private jumpCutEnabled = false;
  private readonly scratchHit: SplineHit = {
    x: 0,
    y: 0,
    z: 0,
    tx: 0,
    ty: 0,
    tz: 1,
    s: 0,
    curvature: 0,
    distXz: 0,
  };
  private readonly scratchSample: SplineSample = {
    x: 0,
    y: 0,
    z: 0,
    tx: 0,
    ty: 0,
    tz: 1,
    s: 0,
    curvature: 0,
  };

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
    rampLaunched: false,
    rampId: '',
    grindStarted: false,
    grindRailId: '',
    grindEnded: false,
    railJumped: false,
    grindDistance: 0,
  };

  private inDirX = 0;
  private inDirZ = 0;
  private inMag = 0;

  constructor(tuning: SkaterTuning = DEFAULT_TUNING, tricksConfig: TricksConfig = DEFAULT_TRICKS) {
    this.tuning = tuning;
    this.grindConfig = tricksConfig.grind;
    this.baseSpinRateRad = tricksConfig.spinRateDegPerSec * DEG2RAD;
    this.assistWindowRad = tricksConfig.landingAssistDeg * DEG2RAD;
    this.assistRateRad = tricksConfig.landingAssistRateDegPerSec * DEG2RAD;
  }

  /** Применяет множители прокачки навыков (Скорость, Высота прыжка, Скорость вращения). */
  setStatScales(speedScale: number, jumpHeightScale: number, spinRateScale: number): void {
    this.speedScale = clamp(speedScale, 0.5, 2.5);
    this.jumpHeightScale = clamp(jumpHeightScale, 0.5, 2.5);
    this.spinRateScale = clamp(spinRateScale, 0.5, 3.0);
  }

  get effectiveMaxSpeed(): number {
    return this.tuning.maxSpeed * this.speedScale;
  }

  setWorldObjects(ramps: readonly RampCollider[], rails: readonly GrindSpline[]): void {
    this.ramps = ramps;
    this.rails = rails;
    this.railCooldowns = new Float64Array(rails.length);
    this.activeRailIndex = -1;
  }

  get speed(): number {
    return this.state === 'grinding' ? this.grindSpeed : Math.hypot(this.vx, this.vz);
  }

  get onGround(): boolean {
    return this.state === 'grounded' || this.state === 'braking';
  }

  get activeRail(): GrindSpline | null {
    return this.activeRailIndex >= 0 ? (this.rails[this.activeRailIndex] ?? null) : null;
  }

  /** Суммарный визуальный угол поворота фигуриста вокруг оси Y (курс + вращение в воздухе). */
  get visualYaw(): number {
    return this.heading + this.spinOffset;
  }

  reset(x = 0, z = 0, heading = Math.PI): void {
    this.x = this.prevX = x;
    this.y = this.prevY = 0;
    this.z = this.prevZ = z;
    this.heading = this.prevHeading = heading;
    this.spinOffset = this.prevSpinOffset = 0;
    this.totalSpinRad = 0;
    this.spinVel = 0;
    this.vx = this.vy = this.vz = 0;
    this.state = 'grounded';
    this.coyoteTimer = 0;
    this.brakeTime = 0;
    this.airTime = 0;
    this.timeSinceLand = 10;
    this.carve = 0;
    this.lean = 0;
    this.turnRate = 0;
    this.wobbleTimer = 0;
    this.jumpCutEnabled = false;
    this.activeRailIndex = -1;
    this.snapTimer = 0;
    this.onRampDeck = false;
    this.railCooldowns.fill(0);
  }

  /** Отрыв ото льда без прыжка (трамплин, край перил). Coyote Time сохраняется. */
  launch(vy: number): void {
    if (this.state === 'braking') this.state = 'grounded';
    this.state = 'airborne';
    this.activeRailIndex = -1;
    this.onRampDeck = false;
    this.vy = vy;
    this.y = Math.max(this.y, 0.001);
    this.airTime = 0;
    this.jumpCutEnabled = false;
    this.beginAirSpin();
  }

  /** Сбрасывает счётчик воздушного вращения в начале нового прыжка/вылета. */
  beginAirSpin(): void {
    this.spinOffset = 0;
    this.prevSpinOffset = 0;
    this.totalSpinRad = 0;
    this.spinVel = 0;
  }

  /** После оценки приземления оставляет только малый остаток угла для мягкой доводки на льду. */
  settleAirSpinAfterContact(): void {
    const nearestMultiple = Math.round(this.spinOffset / Math.PI);
    const residual = this.spinOffset - nearestMultiple * Math.PI;
    this.spinOffset = residual;
    this.prevSpinOffset = residual;
    this.totalSpinRad = 0;
    this.spinVel = 0;
  }

  /** Буст скорости (+15%) при идеальном приземлении после вращения. */
  applyPerfectLanding(boostMult: number): void {
    const sp = Math.hypot(this.vx, this.vz);
    const cap = this.effectiveMaxSpeed * 1.24;
    if (sp > 0.4) {
      const target = Math.min(cap, Math.max(sp * boostMult, sp + 1.1));
      const k = target / sp;
      this.vx *= k;
      this.vz *= k;
    } else {
      const push = Math.min(cap, 4.5);
      this.vx = Math.sin(this.heading) * push;
      this.vz = Math.cos(this.heading) * push;
    }
  }

  /** Штраф при кривом приземлении (Sloppy): потеря 30% скорости + пошатывание 0.35 с. */
  applySloppyLanding(speedMult: number, wobbleSec: number): void {
    this.vx *= speedMult;
    this.vz *= speedMult;
    this.wobbleTimer = wobbleSec;
  }

  step(cmd: MoveCommand, dt: number): StepResult {
    const t = this.tuning;
    const r = this.result;
    r.jumped =
      r.landed =
      r.brakeStarted =
      r.brakeEnded =
      r.springPushed =
      r.wallHit =
      r.rampLaunched =
      r.grindStarted =
      r.grindEnded =
      r.railJumped =
        false;
    r.landImpact = r.brakeStartSpeed = r.wallImpact = r.grindDistance = 0;
    r.rampId = '';
    r.grindRailId = '';

    this.prevX = this.x;
    this.prevY = this.y;
    this.prevZ = this.z;
    this.prevHeading = this.heading;
    this.prevSpinOffset = this.spinOffset;

    for (let i = 0; i < this.railCooldowns.length; i++) {
      const cd = this.railCooldowns[i] ?? 0;
      if (cd > 0) this.railCooldowns[i] = Math.max(0, cd - dt);
    }
    if (this.wobbleTimer > 0) this.wobbleTimer = Math.max(0, this.wobbleTimer - dt);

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

    if (this.state === 'grinding') {
      this.stepGrind(cmd, dt);
      this.relaxSpinOnSurface(dt);
    } else if (this.state === 'airborne') {
      this.x += this.vx * dt;
      this.z += this.vz * dt;
      this.stepAir(cmd, dt);
      if (this.state === 'airborne') this.tryCaptureRail();
      if (r.landed) this.tryJump(cmd);
    } else {
      this.updateBrakeState(cmd);
      if (this.state === 'braking') this.stepBrake(dt);
      else this.stepGround(dt);
      this.coyoteTimer = t.coyoteTime;
      this.timeSinceLand += dt;
      this.relaxSpinOnSurface(dt);

      this.x += this.vx * dt;
      this.z += this.vz * dt;
      this.resolveRampsOnGround();
    }

    this.constrainToArena();

    this.turnRate = angleDelta(this.prevHeading, this.heading) / dt;
    const speed = this.speed;
    let leanTarget = 0;
    if (this.state === 'grounded') {
      leanTarget = clamp((speed * this.turnRate) / 14, -1, 1) * t.maxLean;
    } else if (this.state === 'braking') {
      leanTarget = -this.brakeSide * t.maxLean * 0.7 * clamp01(speed / 6);
    } else if (this.state === 'grinding') {
      leanTarget = -cmd.moveX * t.maxLean * 0.55;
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
    out.spinOffset = lerp(this.prevSpinOffset, this.spinOffset, alpha);
    return out;
  }

  // ---------------------------------------------------------------------------

  private relaxSpinOnSurface(dt: number): void {
    this.spinVel = 0;
    if (Math.abs(this.spinOffset) > 1e-4) {
      this.spinOffset = damp(this.spinOffset, 0, 16, dt);
    } else {
      this.spinOffset = 0;
    }
  }

  private tryJump(cmd: MoveCommand): void {
    if (!cmd.jump || this.result.jumped) return;
    const jumpVelScale = Math.sqrt(this.jumpHeightScale);
    const baseJumpVy = this.tuning.jumpVelocity * jumpVelScale;

    if (this.state === 'grinding') {
      const idx = this.activeRailIndex;
      if (idx >= 0 && idx < this.railCooldowns.length) {
        this.railCooldowns[idx] = this.grindConfig.regrabCooldownSec;
      }
      this.activeRailIndex = -1;
      this.snapTimer = 0;
      this.state = 'airborne';
      this.vy = baseJumpVy * 1.04;
      this.coyoteTimer = 0;
      this.airTime = 0;
      this.jumpCutEnabled = true;
      this.beginAirSpin();
      this.result.jumped = true;
      this.result.grindEnded = true;
      this.result.railJumped = true;
      return;
    }

    const canJump = this.state !== 'airborne' || this.coyoteTimer > 0;
    if (!canJump) return;
    if (this.state === 'braking') this.endBrake(false);

    let bonusVy = 0;
    if (this.onRampDeck) {
      for (let i = 0; i < this.ramps.length; i++) {
        const ramp = this.ramps[i]!;
        const h = ramp.deckHeightAt(this.x, this.z);
        if (h >= 0) {
          const vAlong = this.vx * ramp.fx + this.vz * ramp.fz;
          if (vAlong > 1.5) {
            bonusVy = Math.max(bonusVy, ramp.kickVy * jumpVelScale * 0.35 * clamp01(h / ramp.height));
          }
        }
      }
    }

    this.state = 'airborne';
    this.onRampDeck = false;
    this.vy = baseJumpVy + bonusVy;
    this.y = Math.max(this.y, 0);
    this.coyoteTimer = 0;
    this.airTime = 0;
    this.jumpCutEnabled = true;
    this.beginAirSpin();
    this.result.jumped = true;
  }

  private tryCaptureRail(): boolean {
    const gc = this.grindConfig;
    if (this.vy > gc.maxCaptureVy || this.rails.length === 0) return false;

    let bestIdx = -1;
    let bestDist = Infinity;
    let bestS = 0;
    let bestX = 0;
    let bestY = 0;
    let bestZ = 0;
    let bestTx = 0;
    let bestTz = 1;

    for (let i = 0; i < this.rails.length; i++) {
      if ((this.railCooldowns[i] ?? 0) > 0) continue;
      const rail = this.rails[i]!;
      if (rail.findClosest(this.x, this.y, this.z, gc.magnetRadius, gc.magnetMinY, gc.magnetMaxY, this.scratchHit)) {
        if (this.scratchHit.distXz < bestDist) {
          bestDist = this.scratchHit.distXz;
          bestIdx = i;
          bestS = this.scratchHit.s;
          bestX = this.scratchHit.x;
          bestY = this.scratchHit.y;
          bestZ = this.scratchHit.z;
          bestTx = this.scratchHit.tx;
          bestTz = this.scratchHit.tz;
        }
      }
    }

    if (bestIdx < 0) return false;
    const rail = this.rails[bestIdx]!;

    const horizSpeed = Math.hypot(this.vx, this.vz);
    const refX = horizSpeed > 0.4 ? this.vx : Math.sin(this.heading);
    const refZ = horizSpeed > 0.4 ? this.vz : Math.cos(this.heading);
    const dot = refX * bestTx + refZ * bestTz;
    this.grindDir = dot >= 0 ? 1 : -1;

    if ((this.grindDir === 1 && bestS >= rail.totalLength - 0.12) || (this.grindDir === -1 && bestS <= 0.12)) {
      return false;
    }

    this.activeRailIndex = bestIdx;
    this.state = 'grinding';
    this.onRampDeck = false;
    this.grindS = bestS;
    this.grindSpeed = Math.max(gc.minGrindSpeed, horizSpeed);
    this.snapOffsetX = this.x - bestX;
    this.snapOffsetY = this.y - bestY;
    this.snapOffsetZ = this.z - bestZ;
    this.snapTimer = gc.snapDurationSec;
    this.vy = 0;
    this.coyoteTimer = this.tuning.coyoteTime;
    this.wobbleTimer = 0;

    const dx = bestTx * this.grindDir;
    const dz = bestTz * this.grindDir;
    this.vx = dx * this.grindSpeed;
    this.vz = dz * this.grindSpeed;
    if (Math.hypot(dx, dz) > 1e-4) this.heading = Math.atan2(dx, dz);

    this.result.grindStarted = true;
    this.result.grindRailId = rail.id;
    return true;
  }

  private stepGrind(cmd: MoveCommand, dt: number): void {
    const rail = this.rails[this.activeRailIndex];
    const gc = this.grindConfig;
    const maxSp = this.effectiveMaxSpeed;
    if (!rail) {
      this.state = 'airborne';
      return;
    }

    const sample = rail.sampleAtDistance(this.grindS, this.scratchSample);
    if (sample.curvature > 0.03) {
      const cap = maxSp * 1.2;
      this.grindSpeed = Math.min(cap, this.grindSpeed + sample.curvature * gc.cornerBoostPerRad * this.grindSpeed * dt);
    }
    if (this.inMag > 0.2) {
      const dirX = sample.tx * this.grindDir;
      const dirZ = sample.tz * this.grindDir;
      const align = this.inDirX * dirX + this.inDirZ * dirZ;
      if (align > 0.25 && this.grindSpeed < maxSp) {
        this.grindSpeed = Math.min(maxSp, this.grindSpeed + 3.5 * align * dt);
      }
    }
    this.grindSpeed = Math.max(gc.minGrindSpeed, this.grindSpeed);

    const ds = this.grindSpeed * dt;
    this.grindS += this.grindDir * ds;
    this.result.grindDistance = ds;

    if (this.grindS > rail.totalLength || this.grindS < 0) {
      const endSample = rail.sampleAtDistance(clamp(this.grindS, 0, rail.totalLength), this.scratchSample);
      const idx = this.activeRailIndex;
      if (idx >= 0 && idx < this.railCooldowns.length) {
        this.railCooldowns[idx] = gc.regrabCooldownSec;
      }
      const dx = endSample.tx * this.grindDir;
      const dy = endSample.ty * this.grindDir;
      const dz = endSample.tz * this.grindDir;
      this.x = endSample.x;
      this.y = Math.max(0.02, endSample.y);
      this.z = endSample.z;
      this.vx = dx * this.grindSpeed;
      this.vy = Math.max(0, dy * this.grindSpeed);
      this.vz = dz * this.grindSpeed;
      if (Math.hypot(dx, dz) > 1e-4) this.heading = Math.atan2(dx, dz);
      this.activeRailIndex = -1;
      this.snapTimer = 0;
      this.state = 'airborne';
      this.airTime = 0;
      this.jumpCutEnabled = false;
      this.beginAirSpin();
      this.coyoteTimer = this.tuning.coyoteTime;
      this.result.grindEnded = true;
      return;
    }

    const next = rail.sampleAtDistance(this.grindS, this.scratchSample);
    let snapK = 0;
    if (this.snapTimer > 0) {
      this.snapTimer = Math.max(0, this.snapTimer - dt);
      snapK = gc.snapDurationSec > 1e-5 ? this.snapTimer / gc.snapDurationSec : 0;
    }
    this.x = next.x + this.snapOffsetX * snapK;
    this.y = next.y + this.snapOffsetY * snapK;
    this.z = next.z + this.snapOffsetZ * snapK;

    const dx = next.tx * this.grindDir;
    const dz = next.tz * this.grindDir;
    this.vx = dx * this.grindSpeed;
    this.vz = dz * this.grindSpeed;
    this.vy = next.ty * this.grindDir * this.grindSpeed;
    if (Math.hypot(dx, dz) > 1e-4) {
      this.heading = rotateTowards(this.heading, Math.atan2(dx, dz), 18 * dt);
    }
    this.carve = damp(this.carve, 0, 12, dt);
    this.coyoteTimer = this.tuning.coyoteTime;
    void cmd;
  }

  /**
   * Обработка трамплинов на земле: подъём по деке, вылет с верхней кромки
   * и мягкое касательное соскальзывание с боковых/задних стенок без застревания и потери скорости.
   */
  private resolveRampsOnGround(): void {
    if (this.ramps.length === 0) {
      this.y = 0;
      this.onRampDeck = false;
      return;
    }

    const jumpVelScale = Math.sqrt(this.jumpHeightScale);
    const pad = 0.24;
    let bestDeckY = -1;

    for (let i = 0; i < this.ramps.length; i++) {
      const ramp = this.ramps[i]!;
      const prevU = ramp.localU(this.prevX, this.prevZ);
      const prevV = ramp.localV(this.prevX, this.prevZ);
      const curU = ramp.localU(this.x, this.z);
      const curV = ramp.localV(this.x, this.z);
      const vForward = this.vx * ramp.fx + this.vz * ramp.fz;

      // 1. Вылет с верхней кромки трамплина!
      if (
        prevU <= ramp.halfL &&
        curU > ramp.halfL &&
        Math.abs(prevV) <= ramp.halfW + 0.18 &&
        vForward > 2.2 &&
        this.prevY >= ramp.height * 0.35
      ) {
        this.y = ramp.height;
        const speedScale = clamp(vForward / (this.tuning.maxSpeed * 0.78), 0.62, 1.25);
        this.launch(ramp.kickVy * jumpVelScale * speedScale);
        this.coyoteTimer = this.tuning.coyoteTime;
        this.result.rampLaunched = true;
        this.result.rampId = ramp.id;
        return;
      }

      // 2. Мягкое соскальзывание вдоль высокой боковой или задней стенки трамплина.
      if (curU >= -ramp.halfL && curU <= ramp.halfL + pad && Math.abs(curV) <= ramp.halfW + pad) {
        const t = clamp01((curU + ramp.halfL) / ramp.length);
        const deckY = ramp.height * (0.35 * t + 0.65 * t * t);
        const isHighWall = this.prevY + 0.2 < deckY;

        if (isHighWall) {
          const sp = Math.hypot(this.vx, this.vz);
          const fromBack = prevU > ramp.halfL;
          if (fromBack) {
            // Задняя стенка: мягко скользим вдоль поперечной оси (rx, rz) в ближайшую сторону.
            const outU = ramp.halfL + pad;
            const du = outU - curU;
            this.x += ramp.fx * du;
            this.z += ramp.fz * du;
            if (vForward < 0 && sp > 0.2) {
              const vLat = this.vx * ramp.rx + this.vz * ramp.rz;
              const sideSign = Math.abs(vLat) > 0.2 ? Math.sign(vLat) : curV >= 0 ? 1 : -1;
              const keep = Math.max(Math.abs(vLat), sp * 0.9);
              this.vx = ramp.rx * sideSign * keep;
              this.vz = ramp.rz * sideSign * keep;
              this.heading = rotateTowards(this.heading, Math.atan2(this.vx, this.vz), 0.6);
            }
            continue;
          }

          if (Math.abs(prevV) > ramp.halfW - 0.05) {
            // Боковая стенка: выталкиваем наружу и сохраняем ~94% импульса вдоль продольной оси трамплина!
            const sideSign = prevV >= 0 ? 1 : -1;
            const outV = sideSign * (ramp.halfW + pad);
            const dv = outV - curV;
            this.x += ramp.rx * dv;
            this.z += ramp.rz * dv;
            const vLat = this.vx * ramp.rx + this.vz * ramp.rz;
            if (vLat * sideSign < 0 && sp > 0.2) {
              const dirSign = Math.abs(vForward) > 0.15 ? Math.sign(vForward) : 1;
              const keep = Math.max(Math.abs(vForward), sp * 0.94);
              this.vx = ramp.fx * dirSign * keep;
              this.vz = ramp.fz * dirSign * keep;
              this.heading = rotateTowards(this.heading, Math.atan2(this.vx, this.vz), 0.6);
            }
            continue;
          }
        }

        if (Math.abs(curU) <= ramp.halfL && Math.abs(curV) <= ramp.halfW && deckY > bestDeckY) {
          bestDeckY = deckY;
        }
      }
    }

    if (bestDeckY >= 0) {
      this.y = bestDeckY;
      this.onRampDeck = true;
    } else {
      if (this.onRampDeck && this.prevY > 0.22) {
        this.y = this.prevY;
        this.launch(0);
        this.coyoteTimer = this.tuning.coyoteTime;
        return;
      }
      this.y = 0;
      this.onRampDeck = false;
    }
  }

  private updateBrakeState(cmd: MoveCommand): void {
    const t = this.tuning;
    const speed = Math.hypot(this.vx, this.vz);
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
      const current = Math.hypot(this.vx, this.vz);
      const push = Math.max(t.springPushSpeed * this.speedScale * charge, current * 0.5);
      this.vx = this.inDirX * push;
      this.vz = this.inDirZ * push;
      this.heading = Math.atan2(this.inDirX, this.inDirZ);
      this.result.springPushed = true;
    } else if (Math.hypot(this.vx, this.vz) > 0.5) {
      this.heading = Math.atan2(this.vx, this.vz);
    }
  }

  private stepBrake(dt: number): void {
    const t = this.tuning;
    this.brakeTime += dt;
    const speed = Math.hypot(this.vx, this.vz);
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
    const maxSp = this.effectiveMaxSpeed;
    const effAccel = t.accel * (1 + (this.speedScale - 1) * 0.75);
    const im = this.inMag;
    const speed = Math.hypot(this.vx, this.vz);
    const hasInput = im > 0.05;

    if (hasInput) {
      const target = Math.atan2(this.inDirX, this.inDirZ);
      const rate = lerp(t.turnRateLow, t.turnRateHigh, clamp01(speed / maxSp));
      this.heading = rotateTowards(this.heading, target, rate * im * dt);
    }

    const fx = Math.sin(this.heading);
    const fz = Math.cos(this.heading);
    const rx = fz;
    const rz = -fx;
    let vF = this.vx * fx + this.vz * fz;
    let vL = this.vx * rx + this.vz * rz;

    const align = hasInput ? Math.max(0, this.inDirX * fx + this.inDirZ * fz) : 0;
    const limit = maxSp * im;
    if (hasInput && align > 0 && vF > limit) {
      vF = damp(vF, limit, t.forwardDrag, dt);
    } else {
      if (hasInput && vF < limit) {
        vF = Math.min(limit, vF + effAccel * im * align * dt);
      }
      vF *= Math.exp(-t.forwardDrag * dt);
    }
    if (!hasInput) {
      const f = t.idleFriction * dt;
      vF = Math.abs(vF) <= f ? 0 : vF - Math.sign(vF) * f;
    }
    const lostLateral = vL * (1 - Math.exp(-t.lateralGrip * dt));
    vL -= lostLateral;

    let carveTarget = 0;
    if (hasInput && vF > 0 && speed > t.carveMinSpeed) {
      const k = smoothstep(t.carveMinSpeed, t.carveMinSpeed + 2, speed);
      const cap = maxSp * t.carveSpeedCap;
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
    const maxSp = this.effectiveMaxSpeed;
    const afterTakeoffTick = this.airTime > 1e-6;
    this.airTime += dt;
    this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);

    let g = t.gravity;
    if (this.vy < 0) g *= t.fallGravityMul;
    else if (afterTakeoffTick && this.jumpCutEnabled && !cmd.jumpHeld) g *= t.jumpCutGravityMul;
    this.vy -= g * dt;

    // Воздушное вращение корпуса вокруг оси Y (от Q/E, A/D или ←/→).
    const spinInput = Math.abs(cmd.spin) > 0.05 ? cmd.spin : cmd.moveX;
    const maxSpinRate = this.baseSpinRateRad * this.spinRateScale;
    if (Math.abs(spinInput) > 0.12) {
      const targetVel = -clamp(spinInput, -1, 1) * maxSpinRate;
      this.spinVel = damp(this.spinVel, targetVel, 28, dt);
      const delta = this.spinVel * dt;
      this.spinOffset += delta;
      this.totalSpinRad += delta;
    } else {
      this.spinVel = damp(this.spinVel, 0, 16, dt);
      const inertia = this.spinVel * dt;
      this.spinOffset += inertia;
      this.totalSpinRad += inertia;

      // Мягкий Landing Angle Assist: плавно доводит угол к ближайшему кратному 180°.
      const nearestPi = Math.round(this.spinOffset / Math.PI) * Math.PI;
      const diff = nearestPi - this.spinOffset;
      if (Math.abs(diff) <= this.assistWindowRad) {
        const smooth = damp(0, diff, 11, dt);
        const maxStep = this.assistRateRad * dt;
        const corr = clamp(smooth, -maxStep, maxStep);
        this.spinOffset += corr;
        this.totalSpinRad += corr;
      }
    }

    if (Math.abs(cmd.moveY) > 0.05) {
      const before = Math.hypot(this.vx, this.vz);
      this.vz += -cmd.moveY * t.accel * t.airControl * dt;
      const after = Math.hypot(this.vx, this.vz);
      const cap = Math.max(before, maxSp);
      if (after > cap) {
        const k = cap / after;
        this.vx *= k;
        this.vz *= k;
      }
    }
    if (Math.hypot(this.vx, this.vz) > 0.4) {
      this.heading = rotateTowards(this.heading, Math.atan2(this.vx, this.vz), t.airTurnRate * dt);
    }
    this.carve = damp(this.carve, 0, 12, dt);

    this.y += this.vy * dt;

    let floorY = 0;
    for (let i = 0; i < this.ramps.length; i++) {
      const h = this.ramps[i]!.deckHeightAt(this.x, this.z);
      if (h > floorY && this.prevY >= h - 0.15) floorY = h;
    }

    if (this.y <= floorY && this.vy <= 0) {
      this.result.landed = true;
      this.result.landImpact = -this.vy;
      this.y = floorY;
      this.vy = 0;
      this.state = 'grounded';
      this.onRampDeck = floorY > 0;
      this.timeSinceLand = 0;
      this.jumpCutEnabled = false;
      this.coyoteTimer = t.coyoteTime;
    }
  }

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
        this.heading = Math.atan2(this.vx, this.vz);
      }
    } else {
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
      Number.isFinite(this.heading) &&
      Number.isFinite(this.spinOffset)
    );
  }
}
