import type {
  ComboBankedPayload,
  ComboTrickEntry,
  ComboTrickPayload,
  LandingQuality,
  TricksConfig,
} from '../../shared/types';
import { clamp, clamp01 } from '../../shared/math';
import { DEFAULT_TRICKS } from '../../data/schema';

/**
 * Чистая логика комбо: счётчик Очки × Множитель, Stale Trick Decay (1.0 → 0.7 → 0.45 → 0.25),
 * множители коньков/декора/фонарей (+30%), световые арки (+1× и рефреш таймера),
 * бонус зрителей (комбо ×4+), удержание таймера карвингом и авто-банкинг Sloppy (×0.7).
 */

const MAX_HISTORY = 4;

export interface ComboStepContext {
  airborne: boolean;
  grinding: boolean;
  braking: boolean;
  carve: number;
  speed: number;
  carveMinSpeed: number;
}

export class ComboSystem {
  readonly config: TricksConfig;

  active = false;
  baseScore = 0;
  multiplier = 1;
  timer = 0;
  onHold = false;

  private timeoutSec: number;
  private incomeMultiplier = 1.0;
  private audienceBonusRatio = 0;
  private cometBonusMult = 0;
  private stepCount = 0;
  private seq = 0;
  private grindCarry = 0;
  private readonly trickUses = new Map<string, number>();
  private readonly historyList: ComboTrickEntry[] = [];

  constructor(config: TricksConfig = DEFAULT_TRICKS) {
    this.config = config;
    this.timeoutSec = config.combo.timeoutSec;
  }

  /** Применяет прокачанный запас таймера комбо, множитель дохода (коньки × декор × престиж) и бонус зрителей. */
  setEconomyModifiers(timeoutSec: number, incomeMultiplier: number, audienceBonusRatio: number): void {
    this.timeoutSec = clamp(timeoutSec, 1.0, 12.0);
    this.incomeMultiplier = Math.max(0.1, incomeMultiplier);
    this.audienceBonusRatio = clamp(audienceBonusRatio, 0, 2.0);
  }

  /** Включает или выключает временный буст +2× к множителю от «Ледяной кометы». */
  setCometMultiplierBonus(bonusSteps: number): void {
    this.cometBonusMult = Math.max(0, Math.round(bonusSteps));
    if (this.active) {
      this.multiplier = this.stepCount + this.cometBonusMult;
    }
  }

  get currentTimeoutSec(): number {
    return this.timeoutSec;
  }

  get currentIncomeMultiplier(): number {
    return this.incomeMultiplier;
  }

  get timerNorm(): number {
    return this.active ? clamp01(this.timer / this.timeoutSec) : 0;
  }

  get history(): readonly ComboTrickEntry[] {
    return this.historyList;
  }

  reset(): void {
    this.active = false;
    this.baseScore = 0;
    this.multiplier = 1;
    this.timer = 0;
    this.onHold = false;
    this.stepCount = 0;
    this.grindCarry = 0;
    this.trickUses.clear();
    this.historyList.length = 0;
  }

  /**
   * Регистрирует выполненный трюк в текущем комбо с учётом Stale Trick Decay,
   * качества приземления и пространственного бонуса круга света фонаря (zoneMult = 1.3).
   */
  registerTrick(
    trickId: string,
    label: string,
    rawBasePoints: number,
    quality: LandingQuality = 'none',
    zoneMult = 1.0,
  ): ComboTrickPayload {
    const uses = this.trickUses.get(trickId) ?? 0;
    const decayTable = this.config.staleDecay;
    const staleFactor = decayTable[Math.min(uses, decayTable.length - 1)] ?? 0.25;
    this.trickUses.set(trickId, uses + 1);

    const qualityMult =
      quality === 'perfect'
        ? this.config.landingModifiers.perfectScoreMult
        : quality === 'clean'
          ? this.config.landingModifiers.cleanScoreMult
          : 1.0;

    const points = Math.max(1, Math.round(rawBasePoints * staleFactor * qualityMult * this.incomeMultiplier * zoneMult));

    this.active = true;
    this.stepCount += 1;
    this.multiplier = this.stepCount + this.cometBonusMult;
    this.baseScore += points;
    this.timer = this.timeoutSec;

    const entry: ComboTrickEntry = {
      seq: ++this.seq,
      trickId,
      label,
      points,
      isStale: uses > 0,
      staleFactor,
      quality,
      inLightZone: zoneMult > 1.01,
    };
    this.historyList.push(entry);
    if (this.historyList.length > MAX_HISTORY) this.historyList.shift();

    return {
      entry,
      baseScore: this.baseScore,
      multiplier: this.multiplier,
      history: this.historyList.slice(),
    };
  }

  /** Проезд сквозь световую арку: полностью обновляет таймер комбо и даёт +1× к множителю! */
  passLightArch(archId: string, bonusBasePoints = 15, zoneMult = 1.0): ComboTrickPayload {
    const points = Math.max(1, Math.round(bonusBasePoints * this.incomeMultiplier * zoneMult));
    this.active = true;
    this.stepCount += 1;
    this.multiplier = this.stepCount + this.cometBonusMult;
    this.baseScore += points;
    this.timer = this.timeoutSec;

    const entry: ComboTrickEntry = {
      seq: ++this.seq,
      trickId: `arch_${archId}`,
      label: 'Арка +1×',
      points,
      isStale: false,
      staleFactor: 1.0,
      quality: 'perfect',
      inLightZone: true,
    };
    this.historyList.push(entry);
    if (this.historyList.length > MAX_HISTORY) this.historyList.shift();

    return {
      entry,
      baseScore: this.baseScore,
      multiplier: this.multiplier,
      history: this.historyList.slice(),
    };
  }

  /** Непрерывное начисление очков за метры скольжения по перилам + заморозка таймера на 100%. */
  addGrindDistance(meters: number, zoneMult = 1.0): void {
    if (meters <= 0) return;
    if (!this.active) {
      this.active = true;
      this.stepCount = 1;
      this.multiplier = 1 + this.cometBonusMult;
    }
    this.grindCarry += meters * this.config.baseScores.grindPerMeter * this.incomeMultiplier * zoneMult;
    const whole = Math.floor(this.grindCarry);
    if (whole > 0) {
      this.baseScore += whole;
      this.grindCarry -= whole;
    }
    this.timer = this.timeoutSec;
    this.onHold = true;
  }

  step(dt: number, ctx: ComboStepContext): ComboBankedPayload | null {
    if (!this.active) {
      this.onHold = false;
      return null;
    }

    const cb = this.config.combo;
    if (ctx.grinding) {
      this.timer = this.timeoutSec;
      this.onHold = true;
      return null;
    }
    if (ctx.airborne) {
      this.onHold = true;
      return null;
    }

    let drainRate = 1.0;
    this.onHold = false;
    if (ctx.braking && ctx.speed > 1.2) {
      drainRate = cb.brakeTimerDrainRate;
      this.onHold = true;
    } else if (ctx.carve >= cb.carveHoldThreshold && ctx.speed >= ctx.carveMinSpeed) {
      drainRate = cb.carveTimerDrainRate;
      this.onHold = true;
    }

    this.timer -= drainRate * dt;
    if (this.timer <= 0) {
      return this.bankNow('clean');
    }
    return null;
  }

  bankSloppy(): ComboBankedPayload | null {
    if (!this.active || this.baseScore <= 0) {
      this.reset();
      return null;
    }
    return this.bankNow('sloppy');
  }

  bankClean(): ComboBankedPayload | null {
    if (!this.active || this.baseScore <= 0) {
      this.reset();
      return null;
    }
    return this.bankNow('clean');
  }

  private bankNow(reason: 'clean' | 'sloppy'): ComboBankedPayload {
    const mod = reason === 'sloppy' ? this.config.landingModifiers.sloppyBankMult : 1.0;
    const baseScore = this.baseScore;
    const multiplier = this.multiplier;
    const rawSparks = Math.max(1, Math.round(baseScore * multiplier * mod));
    const audienceBonus =
      reason === 'clean' && multiplier >= 4 && this.audienceBonusRatio > 0
        ? Math.round(rawSparks * this.audienceBonusRatio)
        : 0;
    const sparks = rawSparks + audienceBonus;
    const incomeMultiplier = this.incomeMultiplier;
    this.reset();
    return { sparks, baseScore, multiplier, incomeMultiplier, audienceBonus, reason };
  }
}
