/**
 * Чистые типы, общие для всех слоёв (без Three.js и React).
 */

export interface Vec2 {
  x: number;
  y: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/**
 * Абстрактная команда управления, которую InputManager отдаёт в физику.
 * Никаких кодов клавиш: клавиатура, геймпад и тач приводятся к одному формату.
 *
 * moveX: -1 (влево по экрану) .. +1 (вправо)
 * moveY: -1 (вниз по экрану / к камере) .. +1 (вверх по экрану / от камеры)
 * spin:  -1 (вращение влево: A / ← / Q) .. +1 (вращение вправо: D / → / E), не ослабляется зажатым W!
 */
export interface MoveCommand {
  moveX: number;
  moveY: number;
  spin: number;
  /** Есть ли ещё не использованное (буферизованное) нажатие прыжка. */
  jump: boolean;
  /** Удерживается ли кнопка прыжка (для прыжка переменной высоты). */
  jumpHeld: boolean;
  /** Удерживается ли кнопка торможения (Hockey Stop). */
  brake: boolean;
}

export type SkaterState = 'grounded' | 'airborne' | 'braking' | 'grinding';

export type LandingQuality = 'none' | 'perfect' | 'clean' | 'sloppy';

/** Настройки ощущения катания (src/data/physics.json). */
export interface SkaterTuning {
  maxSpeed: number;
  accel: number;
  turnRateLow: number;
  turnRateHigh: number;
  forwardDrag: number;
  idleFriction: number;
  lateralGrip: number;
  carveMinSpeed: number;
  carveEfficiency: number;
  carveSpeedCap: number;
  brakeDecel: number;
  brakeMinSpeed: number;
  brakeTurnRate: number;
  reverseBrakeDot: number;
  springPushSpeed: number;
  springPushChargeTime: number;
  jumpVelocity: number;
  gravity: number;
  fallGravityMul: number;
  jumpCutGravityMul: number;
  coyoteTime: number;
  jumpBufferTime: number;
  airControl: number;
  airTurnRate: number;
  arenaRadiusX: number;
  arenaRadiusZ: number;
  wallMomentumKeep: number;
  wallBounce: number;
  maxLean: number;
}

/** Конфигурация трюков, приземлений, гринда и комбо (src/data/tricks.json). */
export interface TricksConfig {
  baseScores: {
    spin180: number;
    spin360: number;
    spin540: number;
    spin720: number;
    spinExtra180: number;
    rampLaunch: number;
    grindEntry: number;
    grindPerMeter: number;
    railTransfer: number;
    carveArc: number;
    hockeyStop: number;
  };
  spinRateDegPerSec: number;
  minSpinConfirmDeg: number;
  landingAssistDeg: number;
  landingAssistRateDegPerSec: number;
  landingWindows: {
    perfectMaxDeg: number;
    cleanMaxDeg: number;
  };
  landingModifiers: {
    perfectScoreMult: number;
    perfectSpeedBoost: number;
    cleanScoreMult: number;
    sloppyBankMult: number;
    sloppySpeedMult: number;
    sloppyWobbleSec: number;
  };
  staleDecay: readonly number[];
  combo: {
    timeoutSec: number;
    carveHoldThreshold: number;
    carveTimerDrainRate: number;
    brakeTimerDrainRate: number;
    carveTrickHoldSec: number;
    hockeyStopMinSpeed: number;
  };
  grind: {
    magnetRadius: number;
    magnetMinY: number;
    magnetMaxY: number;
    maxCaptureVy: number;
    snapDurationSec: number;
    regrabCooldownSec: number;
    minGrindSpeed: number;
    cornerBoostPerRad: number;
  };
}

// ---------------------------------------------------------------------------
// Data-Driven Экономика: Статы, Коньки и Слоты участка
// ---------------------------------------------------------------------------

export type UpgradeId = 'speed' | 'jump' | 'spin' | 'comboTimer';

export interface UpgradeSpec {
  id: UpgradeId;
  name: string;
  description: string;
  baseCost: number;
  growth: number;
  maxLevel: number;
  /** Итоговая прибавка на maxLevel (например 0.65 = +65%, или 2.0 с для таймера). */
  maxBonus: number;
  /** Базовое значение для отображения (например 2.5 с для таймера, 1.0 для множителей). */
  baseValue: number;
  unit: 'percent' | 'seconds';
}

export interface UpgradesConfig {
  upgrades: readonly UpgradeSpec[];
}

export interface SkateSpec {
  id: string;
  tier: number;
  name: string;
  description: string;
  cost: number;
  multiplier: number;
  trailColor: string;
  bladeColor: string;
  trailOpacity: number;
}

export interface SkatesConfig {
  skates: readonly SkateSpec[];
}

export interface RampSpec {
  id: string;
  x: number;
  z: number;
  /** Направление заезда/вылета: forward = (sin angle, cos angle). */
  angle: number;
  length: number;
  width: number;
  height: number;
  kickVy: number;
}

export interface RailSpec {
  id: string;
  points: readonly Vec3[];
}

export interface LanternSpot {
  x: number;
  z: number;
  radius: number;
}

export interface ArchSpec {
  id: string;
  x: number;
  z: number;
  /** Ориентация плоскости створа арки (нормаль проезда = (sin angle, cos angle)). */
  angle: number;
  halfWidth: number;
  height: number;
}

export type RinkSlotKind =
  | 'lantern'
  | 'ramp'
  | 'trees'
  | 'rail'
  | 'garlands'
  | 'audience'
  | 'arch'
  | 'kiosk'
  | 'lantern_alley'
  | 'snowman_tribune'
  | 'grand_tree';

export interface RinkSlotSpec {
  id: string;
  order: number;
  name: string;
  description: string;
  synergyTag: string;
  cost: number;
  kind: RinkSlotKind;
  /** Точка фокуса для pop-in частиц и Build Showcase камеры. */
  focus: Vec3;
  /** Глобальная прибавка к множителю трюков (например 0.10 = +10%). */
  globalTrickBonus: number;
  /** Фоновый уютный доход Искр/с (символический, ≤ 15% от активной игры). */
  passivePerSec: number;
  /** Бонус зрителей к закрытию комбо ×4+ (например 0.18 = +18%). */
  audienceComboBonus?: number;
  /** Множитель очков внутри круга света фонаря (например 1.3 = +30%). */
  lanternZoneMult?: number;
  lanterns?: readonly LanternSpot[];
  ramp?: RampSpec;
  rail?: RailSpec;
  arch?: ArchSpec;
}

export interface OnboardingOrbSpec {
  id: string;
  x: number;
  z: number;
  sparks: number;
}

export interface RinkSpec {
  id: string;
  name: string;
  pondRadiusX: number;
  pondRadiusZ: number;
  onboardingOrbs: readonly OnboardingOrbSpec[];
  slots: readonly RinkSlotSpec[];
}

export interface RinksConfig {
  rinks: readonly RinkSpec[];
}

/** Схема сохранения в localStorage (SaveSystem). */
export interface SaveDataV1 {
  version: 1;
  sparks: number;
  bestCombo: number;
  upgradeLevels: Record<UpgradeId, number>;
  ownedSkates: string[];
  equippedSkateId: string;
  unlockedSlots: string[];
  collectedOrbs: string[];
  learnedJump: number;
  learnedBrake: number;
  learnedSpin: number;
}

// ---------------------------------------------------------------------------
// События комбо и шины Game ↔ UI
// ---------------------------------------------------------------------------

export interface ComboTrickEntry {
  seq: number;
  trickId: string;
  label: string;
  points: number;
  isStale: boolean;
  staleFactor: number;
  quality: LandingQuality;
  inLightZone?: boolean;
}

export interface ComboTrickPayload {
  entry: ComboTrickEntry;
  baseScore: number;
  multiplier: number;
  history: readonly ComboTrickEntry[];
}

export interface ComboTickPayload {
  active: boolean;
  baseScore: number;
  multiplier: number;
  /** 0..1 — оставшаяся доля таймера комбо. */
  timerNorm: number;
  onHold: boolean;
  inLightZone: boolean;
  incomeMultiplier: number;
}

export interface ComboBankedPayload {
  sparks: number;
  baseScore: number;
  multiplier: number;
  incomeMultiplier: number;
  audienceBonus: number;
  reason: 'clean' | 'sloppy';
}

export interface ComboGradePayload {
  seq: number;
  quality: Exclude<LandingQuality, 'none'>;
  label: string;
  sublabel: string;
}

/** Быстрые события кадра/физики/трюков/прогрессии (Game ↔ UI / Audio). */
export interface GameEvents {
  'skater:jump': { speed: number };
  'skater:land': { impact: number; quality: LandingQuality };
  'skater:brakeStart': { speed: number };
  'skater:brakeEnd': { springPush: boolean };
  'skater:grindStart': { railId: string; speed: number };
  'skater:spin': { degrees: number };
  'skater:wall': { impact: number };
  'orb:collected': { orbId: string; sparks: number };
  'arch:passed': { archId: string; multiplier: number };
  'combo:trick': ComboTrickPayload;
  'combo:tick': ComboTickPayload;
  'combo:grade': ComboGradePayload;
  'combo:banked': ComboBankedPayload;
  'progression:slotPurchased': { slotId: string; animate: boolean };
  'progression:skateChanged': { skateId: string };
  'progression:statsChanged': Record<string, never>;
  'progression:reset': Record<string, never>;
  'audio:unlocked': { ok: boolean };
  'debug:stats': DebugStats;
  'debug:resetSkater': Record<string, never>;
  'debug:toggleHitboxes': Record<string, never>;
}

export interface DebugStats {
  fps: number;
  frameMs: number;
  drawCalls: number;
  triangles: number;
  speed: number;
  state: SkaterState;
  posX: number;
  posY: number;
  posZ: number;
  coyoteMs: number;
  jumpBufferMs: number;
  carve: number;
  comboMult: number;
  rinkProgress: number;
  hitboxes: boolean;
  audio: string;
}
