import type { SkaterTuning } from '../shared/types';
import { isFiniteNumber } from '../shared/math';
import physicsJson from './physics.json';

/** Допустимые диапазоны параметров ощущения (защита от опечаток в JSON). */
const TUNING_BOUNDS: { readonly [K in keyof SkaterTuning]: readonly [number, number] } = {
  maxSpeed: [2, 30],
  accel: [1, 60],
  turnRateLow: [0.5, 30],
  turnRateHigh: [0.5, 30],
  forwardDrag: [0, 5],
  idleFriction: [0, 10],
  lateralGrip: [0.5, 40],
  carveMinSpeed: [0, 20],
  carveEfficiency: [0, 1],
  carveSpeedCap: [1, 1.5],
  brakeDecel: [1, 80],
  brakeMinSpeed: [0, 10],
  brakeTurnRate: [1, 60],
  reverseBrakeDot: [-1, 0],
  springPushSpeed: [0, 20],
  springPushChargeTime: [0.01, 2],
  jumpVelocity: [1, 20],
  gravity: [1, 80],
  fallGravityMul: [1, 4],
  jumpCutGravityMul: [1, 6],
  coyoteTime: [0, 0.5],
  jumpBufferTime: [0, 0.5],
  airControl: [0, 1],
  airTurnRate: [0, 20],
  arenaRadiusX: [4, 200],
  arenaRadiusZ: [4, 200],
  wallMomentumKeep: [0, 1],
  wallBounce: [0, 1],
  maxLean: [0, 1.2],
};

export class DataValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DataValidationError';
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Runtime-валидатор physics.json. Бросает DataValidationError с понятным текстом. */
export function parseSkaterTuning(raw: unknown): SkaterTuning {
  if (!isRecord(raw)) throw new DataValidationError('physics.json: ожидается объект');
  const keys = Object.keys(TUNING_BOUNDS) as (keyof SkaterTuning)[];
  for (const k of Object.keys(raw)) {
    if (!(k in TUNING_BOUNDS)) throw new DataValidationError(`physics.json: неизвестный ключ "${k}"`);
  }
  const out = {} as SkaterTuning;
  for (const k of keys) {
    const v = raw[k];
    const [min, max] = TUNING_BOUNDS[k];
    if (!isFiniteNumber(v)) throw new DataValidationError(`physics.json: "${k}" должно быть конечным числом`);
    if (v < min || v > max) {
      throw new DataValidationError(`physics.json: "${k}" = ${v} вне диапазона [${min}, ${max}]`);
    }
    out[k] = v;
  }
  return out;
}

/** Провалидированный конфиг катания по умолчанию. */
export const DEFAULT_TUNING: Readonly<SkaterTuning> = Object.freeze(parseSkaterTuning(physicsJson));
