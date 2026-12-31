import type { LandingQuality, TricksConfig } from '../../shared/types';
import { clamp, damp } from '../../shared/math';
import { DEFAULT_TRICKS } from '../../data/schema';
import type { SkaterPhysics } from '../physics/SkaterPhysics';

/**
 * Чистый детектор воздушных вращений, Landing Angle Assist,
 * градации приземлений (Perfect ≤ 22°, Clean 22°–50°, Sloppy > 50°) и наземных связующих трюков.
 * Не зависит от Three.js — полностью тестируется в Vitest.
 */

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export interface SpinLandingReport {
  hasSpin: boolean;
  halfTurns: number;
  degrees: number;
  trickId: string;
  label: string;
  basePoints: number;
  misalignmentDeg: number;
  quality: LandingQuality;
}

export class TrickDetector {
  readonly config: TricksConfig;

  spinOffset = 0;
  prevSpinOffset = 0;
  totalSpinRad = 0;

  private spinVel = 0;
  private spinRateScale = 1.0;
  private airborne = false;
  private carveHoldSec = 0;
  private carveCooldown = 0;
  private stopCooldown = 0;

  private readonly report: SpinLandingReport = {
    hasSpin: false,
    halfTurns: 0,
    degrees: 0,
    trickId: '',
    label: '',
    basePoints: 0,
    misalignmentDeg: 0,
    quality: 'none',
  };

  constructor(config: TricksConfig = DEFAULT_TRICKS) {
    this.config = config;
  }

  setSpinRateScale(scale: number): void {
    this.spinRateScale = clamp(scale, 0.5, 3.0);
  }

  reset(): void {
    this.spinOffset = 0;
    this.prevSpinOffset = 0;
    this.totalSpinRad = 0;
    this.spinVel = 0;
    this.airborne = false;
    this.carveHoldSec = 0;
    this.carveCooldown = 0;
    this.stopCooldown = 0;
  }

  beginAir(): void {
    this.airborne = true;
    this.spinOffset = 0;
    this.prevSpinOffset = 0;
    this.totalSpinRad = 0;
    this.spinVel = 0;
  }

  /** Автономный тик вращения (для изолированных тестов TrickDetector). */
  stepAir(spinInput: number, dt: number): void {
    if (!this.airborne) this.beginAir();
    this.prevSpinOffset = this.spinOffset;

    const maxRate = this.config.spinRateDegPerSec * this.spinRateScale * DEG2RAD;
    const activeSpin = Math.abs(spinInput) > 0.12;

    if (activeSpin) {
      const targetVel = -clamp(spinInput, -1, 1) * maxRate;
      this.spinVel = damp(this.spinVel, targetVel, 28, dt);
      const delta = this.spinVel * dt;
      this.spinOffset += delta;
      this.totalSpinRad += delta;
    } else {
      this.spinVel = damp(this.spinVel, 0, 16, dt);
      const inertia = this.spinVel * dt;
      this.spinOffset += inertia;
      this.totalSpinRad += inertia;

      const nearestPi = Math.round(this.spinOffset / Math.PI) * Math.PI;
      const diff = nearestPi - this.spinOffset;
      const assistWindow = this.config.landingAssistDeg * DEG2RAD;
      if (Math.abs(diff) <= assistWindow) {
        const smooth = damp(0, diff, 11, dt);
        const maxStep = this.config.landingAssistRateDegPerSec * DEG2RAD * dt;
        const corr = clamp(smooth, -maxStep, maxStep);
        this.spinOffset += corr;
        this.totalSpinRad += corr;
      }
    }
  }

  /** Оценивает вращение напрямую по углам SkaterPhysics и аккуратно сбрасывает счётчик полёта. */
  finishAirFromPhysics(physics: SkaterPhysics): SpinLandingReport {
    this.spinOffset = physics.spinOffset;
    this.totalSpinRad = physics.totalSpinRad;
    const rep = this.finishAir();
    physics.settleAirSpinAfterContact();
    return rep;
  }

  /** Завершает полёт и оценивает вращение (Perfect / Clean / Sloppy). */
  finishAir(): SpinLandingReport {
    const r = this.report;
    const absDeg = Math.abs(this.totalSpinRad) * RAD2DEG;
    const nearestMultiple = Math.round(this.spinOffset / Math.PI);
    const errDeg = Math.abs(this.spinOffset - nearestMultiple * Math.PI) * RAD2DEG;

    this.airborne = false;
    this.spinVel = 0;

    if (absDeg < this.config.minSpinConfirmDeg && errDeg <= this.config.landingWindows.cleanMaxDeg) {
      r.hasSpin = false;
      r.halfTurns = 0;
      r.degrees = 0;
      r.trickId = '';
      r.label = '';
      r.basePoints = 0;
      r.misalignmentDeg = errDeg;
      r.quality = 'none';
      this.spinOffset = 0;
      this.prevSpinOffset = 0;
      this.totalSpinRad = 0;
      return r;
    }

    const w = this.config.landingWindows;
    let quality: LandingQuality;
    if (errDeg <= w.perfectMaxDeg) quality = 'perfect';
    else if (errDeg <= w.cleanMaxDeg) quality = 'clean';
    else quality = 'sloppy';

    const halfTurns = Math.max(1, Math.round(absDeg / 180));
    const degrees = halfTurns * 180;

    r.hasSpin = true;
    r.halfTurns = halfTurns;
    r.degrees = degrees;
    r.misalignmentDeg = errDeg;
    r.quality = quality;
    r.trickId = `spin_${degrees}`;
    r.label = `Вращение ${degrees}°`;
    r.basePoints = quality === 'sloppy' ? 0 : this.scoreForHalfTurns(halfTurns);

    const residual = this.spinOffset - nearestMultiple * Math.PI;
    this.spinOffset = residual;
    this.prevSpinOffset = residual;
    this.totalSpinRad = 0;
    return r;
  }

  tickCooldowns(dt: number): void {
    if (this.carveCooldown > 0) this.carveCooldown = Math.max(0, this.carveCooldown - dt);
    if (this.stopCooldown > 0) this.stopCooldown = Math.max(0, this.stopCooldown - dt);
  }

  stepCarveGlue(carve: number, speed: number, minSpeed: number, onPureIce: boolean, dt: number): boolean {
    if (!onPureIce || carve < this.config.combo.carveHoldThreshold || speed < minSpeed) {
      this.carveHoldSec = Math.max(0, this.carveHoldSec - dt * 2);
      return false;
    }
    this.carveHoldSec += dt;
    if (this.carveHoldSec >= this.config.combo.carveTrickHoldSec && this.carveCooldown <= 0) {
      this.carveHoldSec = 0;
      this.carveCooldown = 1.35;
      return true;
    }
    return false;
  }

  checkHockeyStopTrick(brakeStartSpeed: number): boolean {
    if (brakeStartSpeed >= this.config.combo.hockeyStopMinSpeed && this.stopCooldown <= 0) {
      this.stopCooldown = 1.0;
      return true;
    }
    return false;
  }

  private scoreForHalfTurns(halfTurns: number): number {
    const bs = this.config.baseScores;
    if (halfTurns <= 1) return bs.spin180;
    if (halfTurns === 2) return bs.spin360;
    if (halfTurns === 3) return bs.spin540;
    if (halfTurns === 4) return bs.spin720;
    return bs.spin720 + (halfTurns - 4) * bs.spinExtra180;
  }
}
