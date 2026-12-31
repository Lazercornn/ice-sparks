import type {
  ComboBankedPayload,
  ComboTrickEntry,
  ComboTrickPayload,
  LandingQuality,
  TricksConfig,
} from '../../shared/types';
import { clamp01 } from '../../shared/math';
import { DEFAULT_TRICKS } from '../../data/schema';

/**
 * Чистая логика комбо: счётчик Очки × Множитель, Stale Trick Decay (1.0 → 0.7 → 0.45 → 0.25),
 * удержание таймера карвингом и Hockey Stop, авто-банкинг Sloppy (×0.7) без сгорания в ноль.
 * Не зависит от Three.js и React.
 */

const MAX_HISTORY = 5;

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

  private stepCount = 0;
  private seq = 0;
  private grindCarry = 0;
  private readonly trickUses = new Map<string, number>();
  private readonly historyList: ComboTrickEntry[] = [];

  constructor(config: TricksConfig = DEFAULT_TRICKS) {
    this.config = config;
  }

  get timerNorm(): number {
    return this.active ? clamp01(this.timer / this.config.combo.timeoutSec) : 0;
  }

  get potentialSparks(): number {
    return this.active ? Math.round(this.baseScore * this.multiplier) : 0;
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
   * Регистрирует выполненный трюк в текущем комбо с учётом Stale Trick Decay и качества приземления.
   */
  registerTrick(
    trickId: string,
    label: string,
    rawBasePoints: number,
    quality: LandingQuality = 'none',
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

    const points = Math.max(1, Math.round(rawBasePoints * staleFactor * qualityMult));

    this.active = true;
    this.stepCount += 1;
    this.multiplier = this.stepCount;
    this.baseScore += points;
    this.timer = this.config.combo.timeoutSec;

    const entry: ComboTrickEntry = {
      seq: ++this.seq,
      trickId,
      label,
      points,
      isStale: uses > 0,
      staleFactor,
      quality,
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
  addGrindDistance(meters: number): void {
    if (meters <= 0) return;
    if (!this.active) {
      this.active = true;
      this.stepCount = 1;
      this.multiplier = 1;
    }
    this.grindCarry += meters * this.config.baseScores.grindPerMeter;
    const whole = Math.floor(this.grindCarry);
    if (whole > 0) {
      this.baseScore += whole;
      this.grindCarry -= whole;
    }
    this.timer = this.config.combo.timeoutSec;
    this.onHold = true;
  }

  /**
   * Тик таймера комбо. Возвращает результат банкинга, если таймер истёк на льду, иначе null.
   */
  step(dt: number, ctx: ComboStepContext): ComboBankedPayload | null {
    if (!this.active) {
      this.onHold = false;
      return null;
    }

    const cb = this.config.combo;
    if (ctx.grinding) {
      this.timer = cb.timeoutSec;
      this.onHold = true;
      return null;
    }
    if (ctx.airborne) {
      this.onHold = true;
      return null;
    }

    // Связующий «клей» на земле: глубокий карвинг и Hockey Stop замедляют истечение таймера.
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

  /**
   * Авто-банкинг при кривом приземлении (Sloppy): комбо не сгорает в ноль,
   * а фиксируется с коэффициентом sloppyBankMult (0.7).
   */
  bankSloppy(): ComboBankedPayload | null {
    if (!this.active || this.baseScore <= 0) {
      this.reset();
      return null;
    }
    return this.bankNow('sloppy');
  }

  /** Принудительная чистая фиксация текущего комбо. */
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
    const sparks = Math.max(1, Math.round(baseScore * multiplier * mod));
    this.reset();
    return { sparks, baseScore, multiplier, reason };
  }
}
