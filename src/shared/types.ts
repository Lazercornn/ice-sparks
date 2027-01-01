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

export interface MoveCommand {
  moveX: number;
  moveY: number;
  spin: number;
  jump: boolean;
  jumpHeld: boolean;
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
// Data-Driven Экономика: Статы, Коньки, Слоты участка и Престиж
// ---------------------------------------------------------------------------

export type UpgradeId = 'speed' | 'jump' | 'spin' | 'comboTimer';

export interface UpgradeSpec {
  id: UpgradeId;
  name: string;
  description: string;
  baseCost: number;
  growth: number;
  maxLevel: number;
  maxBonus: number;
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
  focus: Vec3;
  globalTrickBonus: number;
  passivePerSec: number;
  audienceComboBonus?: number;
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

/** Схема сохранения в localStorage (SaveSystem v1 с поддержкой prestigeLevel и настроек звука). */
export interface SaveDataV1 {
  version: 1;
  sparks: number;
  bestCombo: number;
  prestigeLevel: number;
  upgradeLevels: Record<UpgradeId, number>;
  ownedSkates: string[];
  equippedSkateId: string;
  unlockedSlots: string[];
  collectedOrbs: string[];
  learnedJump: number;
  learnedBrake: number;
  learnedSpin: number;
  soundVolume: number;
  soundMuted: boolean;
  musicVolume: number;
  musicMuted: boolean;
}

// ---------------------------------------------------------------------------
// События комбо, комет, оболочки и шины Game ↔ UI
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
  totalTricks?: number;
}

export interface ComboTickPayload {
  active: boolean;
  baseScore: number;
  multiplier: number;
  timerNorm: number;
  onHold: boolean;
  inLightZone: boolean;
  cometBoostSec: number;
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
  durationMs?: number;
}

export interface CometHudState {
  active: boolean;
  timeLeft: number;
  /** Нормализованные экранные координаты [-1..+1] для краевого индикатора. */
  ndcX: number;
  ndcY: number;
  offscreen: boolean;
  boostRemainingSec: number;
}

/** Быстрые события кадра/физики/трюков/комет/прогрессии (Game → UI / Audio). */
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
  'comet:hud': CometHudState;
  'comet:claimed': { sparks: number; boostSec: number };
  'combo:trick': ComboTrickPayload;
  'combo:tick': ComboTickPayload;
  'combo:grade': ComboGradePayload;
  'combo:banked': ComboBankedPayload;
  'progression:slotPurchased': { slotId: string; animate: boolean };
  'progression:skateChanged': { skateId: string };
  'progression:statsChanged': Record<string, never>;
  'progression:prestige': { prestigeLevel: number };
  'progression:reset': Record<string, never>;
  'shell:startGame': Record<string, never>;
  'shell:setPaused': { paused: boolean };
  'audio:setSettings': { volume: number; muted: boolean; musicVolume: number; musicMuted: boolean };
  'audio:unlocked': { ok: boolean };
  'debug:stats': DebugStats;
  'debug:resetSkater': Record<string, never>;
  'debug:toggleHitboxes': Record<string, never>;
  'debug:spawnComet': Record<string, never>;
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
  prestigeLevel: number;
  hitboxes: boolean;
  audio: string;
}
