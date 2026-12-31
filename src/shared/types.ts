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
 * Длина вектора (moveX, moveY) не превышает 1.
 */
export interface MoveCommand {
  moveX: number;
  moveY: number;
  /** Есть ли ещё не использованное (буферизованное) нажатие прыжка. */
  jump: boolean;
  /** Удерживается ли кнопка прыжка (для прыжка переменной высоты). */
  jumpHeld: boolean;
  /** Удерживается ли кнопка торможения (Hockey Stop). */
  brake: boolean;
}

export type SkaterState = 'grounded' | 'airborne' | 'braking';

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

/** Быстрые события кадра/физики (Game → UI / Audio). */
export interface GameEvents {
  'skater:jump': { speed: number };
  'skater:land': { impact: number };
  'skater:brakeStart': { speed: number };
  'skater:brakeEnd': { springPush: boolean };
  'skater:wall': { impact: number };
  'audio:unlocked': { ok: boolean };
  'debug:stats': DebugStats;
  'debug:resetSkater': Record<string, never>;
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
  audio: string;
}
