import type { RailSpec, RampSpec, RinkSpec, RinksConfig, SkaterTuning, TricksConfig, Vec3 } from '../shared/types';
import { isFiniteNumber } from '../shared/math';
import physicsJson from './physics.json';
import tricksJson from './tricks.json';
import rinksJson from './rinks.json';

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

function expectNumber(obj: Record<string, unknown>, key: string, min: number, max: number, ctx: string): number {
  const v = obj[key];
  if (!isFiniteNumber(v)) throw new DataValidationError(`${ctx}: "${key}" должно быть конечным числом`);
  if (v < min || v > max) {
    throw new DataValidationError(`${ctx}: "${key}" = ${v} вне диапазона [${min}, ${max}]`);
  }
  return v;
}

function expectString(obj: Record<string, unknown>, key: string, ctx: string): string {
  const v = obj[key];
  if (typeof v !== 'string' || v.trim().length === 0) {
    throw new DataValidationError(`${ctx}: "${key}" должно быть непустой строкой`);
  }
  return v;
}

function expectExactKeys(obj: Record<string, unknown>, allowed: readonly string[], ctx: string): void {
  for (const k of Object.keys(obj)) {
    if (!allowed.includes(k)) throw new DataValidationError(`${ctx}: неизвестный ключ "${k}"`);
  }
}

/** Runtime-валидатор physics.json. */
export function parseSkaterTuning(raw: unknown): SkaterTuning {
  if (!isRecord(raw)) throw new DataValidationError('physics.json: ожидается объект');
  const keys = Object.keys(TUNING_BOUNDS) as (keyof SkaterTuning)[];
  expectExactKeys(raw, keys, 'physics.json');
  const out = {} as SkaterTuning;
  for (const k of keys) {
    const [min, max] = TUNING_BOUNDS[k];
    out[k] = expectNumber(raw, k, min, max, 'physics.json');
  }
  return out;
}

/** Runtime-валидатор tricks.json. */
export function parseTricksConfig(raw: unknown): TricksConfig {
  if (!isRecord(raw)) throw new DataValidationError('tricks.json: ожидается объект');
  expectExactKeys(
    raw,
    [
      'baseScores',
      'spinRateDegPerSec',
      'minSpinConfirmDeg',
      'landingAssistDeg',
      'landingAssistRateDegPerSec',
      'landingWindows',
      'landingModifiers',
      'staleDecay',
      'combo',
      'grind',
    ],
    'tricks.json',
  );

  const bsRaw = raw.baseScores;
  if (!isRecord(bsRaw)) throw new DataValidationError('tricks.json.baseScores: ожидается объект');
  const bsKeys = [
    'spin180',
    'spin360',
    'spin540',
    'spin720',
    'spinExtra180',
    'rampLaunch',
    'grindEntry',
    'grindPerMeter',
    'railTransfer',
    'carveArc',
    'hockeyStop',
  ] as const;
  expectExactKeys(bsRaw, bsKeys, 'tricks.json.baseScores');
  const baseScores = {
    spin180: expectNumber(bsRaw, 'spin180', 1, 100000, 'tricks.json.baseScores'),
    spin360: expectNumber(bsRaw, 'spin360', 1, 100000, 'tricks.json.baseScores'),
    spin540: expectNumber(bsRaw, 'spin540', 1, 100000, 'tricks.json.baseScores'),
    spin720: expectNumber(bsRaw, 'spin720', 1, 100000, 'tricks.json.baseScores'),
    spinExtra180: expectNumber(bsRaw, 'spinExtra180', 1, 100000, 'tricks.json.baseScores'),
    rampLaunch: expectNumber(bsRaw, 'rampLaunch', 1, 100000, 'tricks.json.baseScores'),
    grindEntry: expectNumber(bsRaw, 'grindEntry', 1, 100000, 'tricks.json.baseScores'),
    grindPerMeter: expectNumber(bsRaw, 'grindPerMeter', 1, 10000, 'tricks.json.baseScores'),
    railTransfer: expectNumber(bsRaw, 'railTransfer', 1, 100000, 'tricks.json.baseScores'),
    carveArc: expectNumber(bsRaw, 'carveArc', 1, 100000, 'tricks.json.baseScores'),
    hockeyStop: expectNumber(bsRaw, 'hockeyStop', 1, 100000, 'tricks.json.baseScores'),
  };
  if (
    !(baseScores.spin180 < baseScores.spin360 && baseScores.spin360 < baseScores.spin540 && baseScores.spin540 < baseScores.spin720)
  ) {
    throw new DataValidationError('tricks.json.baseScores: очки вращений 180→360→540→720 должны строго возрастать');
  }

  const lwRaw = raw.landingWindows;
  if (!isRecord(lwRaw)) throw new DataValidationError('tricks.json.landingWindows: ожидается объект');
  expectExactKeys(lwRaw, ['perfectMaxDeg', 'cleanMaxDeg'], 'tricks.json.landingWindows');
  const perfectMaxDeg = expectNumber(lwRaw, 'perfectMaxDeg', 2, 45, 'tricks.json.landingWindows');
  const cleanMaxDeg = expectNumber(lwRaw, 'cleanMaxDeg', 10, 85, 'tricks.json.landingWindows');
  if (perfectMaxDeg >= cleanMaxDeg) {
    throw new DataValidationError('tricks.json.landingWindows: perfectMaxDeg должен быть меньше cleanMaxDeg');
  }

  const lmRaw = raw.landingModifiers;
  if (!isRecord(lmRaw)) throw new DataValidationError('tricks.json.landingModifiers: ожидается объект');
  expectExactKeys(
    lmRaw,
    ['perfectScoreMult', 'perfectSpeedBoost', 'cleanScoreMult', 'sloppyBankMult', 'sloppySpeedMult', 'sloppyWobbleSec'],
    'tricks.json.landingModifiers',
  );
  const landingModifiers = {
    perfectScoreMult: expectNumber(lmRaw, 'perfectScoreMult', 1, 3, 'tricks.json.landingModifiers'),
    perfectSpeedBoost: expectNumber(lmRaw, 'perfectSpeedBoost', 1, 2, 'tricks.json.landingModifiers'),
    cleanScoreMult: expectNumber(lmRaw, 'cleanScoreMult', 0.5, 2, 'tricks.json.landingModifiers'),
    sloppyBankMult: expectNumber(lmRaw, 'sloppyBankMult', 0.1, 1, 'tricks.json.landingModifiers'),
    sloppySpeedMult: expectNumber(lmRaw, 'sloppySpeedMult', 0.1, 1, 'tricks.json.landingModifiers'),
    sloppyWobbleSec: expectNumber(lmRaw, 'sloppyWobbleSec', 0.05, 2, 'tricks.json.landingModifiers'),
  };

  const decayRaw = raw.staleDecay;
  if (!Array.isArray(decayRaw) || decayRaw.length < 2) {
    throw new DataValidationError('tricks.json.staleDecay: ожидается массив минимум из 2 чисел');
  }
  const staleDecay: number[] = [];
  for (let i = 0; i < decayRaw.length; i++) {
    const v = decayRaw[i];
    if (!isFiniteNumber(v) || v <= 0 || v > 1) {
      throw new DataValidationError(`tricks.json.staleDecay[${i}]: значение должно быть в (0, 1]`);
    }
    const prev = staleDecay[i - 1];
    if (prev !== undefined && v > prev) {
      throw new DataValidationError('tricks.json.staleDecay: значения должны не возрастать');
    }
    staleDecay.push(v);
  }

  const cbRaw = raw.combo;
  if (!isRecord(cbRaw)) throw new DataValidationError('tricks.json.combo: ожидается объект');
  expectExactKeys(
    cbRaw,
    ['timeoutSec', 'carveHoldThreshold', 'carveTimerDrainRate', 'brakeTimerDrainRate', 'carveTrickHoldSec', 'hockeyStopMinSpeed'],
    'tricks.json.combo',
  );
  const combo = {
    timeoutSec: expectNumber(cbRaw, 'timeoutSec', 0.5, 15, 'tricks.json.combo'),
    carveHoldThreshold: expectNumber(cbRaw, 'carveHoldThreshold', 0.05, 1, 'tricks.json.combo'),
    carveTimerDrainRate: expectNumber(cbRaw, 'carveTimerDrainRate', 0, 1, 'tricks.json.combo'),
    brakeTimerDrainRate: expectNumber(cbRaw, 'brakeTimerDrainRate', 0, 1, 'tricks.json.combo'),
    carveTrickHoldSec: expectNumber(cbRaw, 'carveTrickHoldSec', 0.1, 5, 'tricks.json.combo'),
    hockeyStopMinSpeed: expectNumber(cbRaw, 'hockeyStopMinSpeed', 1, 25, 'tricks.json.combo'),
  };

  const grRaw = raw.grind;
  if (!isRecord(grRaw)) throw new DataValidationError('tricks.json.grind: ожидается объект');
  expectExactKeys(
    grRaw,
    [
      'magnetRadius',
      'magnetMinY',
      'magnetMaxY',
      'maxCaptureVy',
      'snapDurationSec',
      'regrabCooldownSec',
      'minGrindSpeed',
      'cornerBoostPerRad',
    ],
    'tricks.json.grind',
  );
  const grind = {
    magnetRadius: expectNumber(grRaw, 'magnetRadius', 0.2, 4, 'tricks.json.grind'),
    magnetMinY: expectNumber(grRaw, 'magnetMinY', -2, 0.5, 'tricks.json.grind'),
    magnetMaxY: expectNumber(grRaw, 'magnetMaxY', 0.1, 4, 'tricks.json.grind'),
    maxCaptureVy: expectNumber(grRaw, 'maxCaptureVy', -5, 15, 'tricks.json.grind'),
    snapDurationSec: expectNumber(grRaw, 'snapDurationSec', 0.01, 0.5, 'tricks.json.grind'),
    regrabCooldownSec: expectNumber(grRaw, 'regrabCooldownSec', 0.05, 2, 'tricks.json.grind'),
    minGrindSpeed: expectNumber(grRaw, 'minGrindSpeed', 1, 20, 'tricks.json.grind'),
    cornerBoostPerRad: expectNumber(grRaw, 'cornerBoostPerRad', 0, 5, 'tricks.json.grind'),
  };
  if (grind.magnetMinY >= grind.magnetMaxY) {
    throw new DataValidationError('tricks.json.grind: magnetMinY должен быть меньше magnetMaxY');
  }

  return {
    baseScores,
    spinRateDegPerSec: expectNumber(raw, 'spinRateDegPerSec', 90, 1800, 'tricks.json'),
    minSpinConfirmDeg: expectNumber(raw, 'minSpinConfirmDeg', 45, 180, 'tricks.json'),
    landingAssistDeg: expectNumber(raw, 'landingAssistDeg', 0, 80, 'tricks.json'),
    landingAssistRateDegPerSec: expectNumber(raw, 'landingAssistRateDegPerSec', 30, 3000, 'tricks.json'),
    landingWindows: { perfectMaxDeg, cleanMaxDeg },
    landingModifiers,
    staleDecay,
    combo,
    grind,
  };
}

/** Runtime-валидатор rinks.json (проверяет уникальность ID и границы объектов внутри пруда). */
export function parseRinksConfig(raw: unknown, arenaX = 21.1, arenaZ = 14.1): RinksConfig {
  if (!isRecord(raw)) throw new DataValidationError('rinks.json: ожидается объект');
  expectExactKeys(raw, ['rinks'], 'rinks.json');
  if (!Array.isArray(raw.rinks) || raw.rinks.length === 0) {
    throw new DataValidationError('rinks.json: ожидается непустой массив rinks');
  }
  const rinkIds = new Set<string>();
  const rinks: RinkSpec[] = [];

  for (let ri = 0; ri < raw.rinks.length; ri++) {
    const r = raw.rinks[ri];
    const ctx = `rinks.json.rinks[${ri}]`;
    if (!isRecord(r)) throw new DataValidationError(`${ctx}: ожидается объект`);
    expectExactKeys(r, ['id', 'name', 'pondRadiusX', 'pondRadiusZ', 'ramps', 'rails'], ctx);
    const id = expectString(r, 'id', ctx);
    if (rinkIds.has(id)) throw new DataValidationError(`${ctx}: дублирующийся id "${id}"`);
    rinkIds.add(id);
    const name = expectString(r, 'name', ctx);
    const pondRadiusX = expectNumber(r, 'pondRadiusX', 6, 200, ctx);
    const pondRadiusZ = expectNumber(r, 'pondRadiusZ', 6, 200, ctx);
    const boundX = Math.min(pondRadiusX, arenaX);
    const boundZ = Math.min(pondRadiusZ, arenaZ);

    if (!Array.isArray(r.ramps)) throw new DataValidationError(`${ctx}.ramps: ожидается массив`);
    if (!Array.isArray(r.rails)) throw new DataValidationError(`${ctx}.rails: ожидается массив`);
    const objectIds = new Set<string>();

    const ramps: RampSpec[] = r.ramps.map((rm, idx) => {
      const rCtx = `${ctx}.ramps[${idx}]`;
      if (!isRecord(rm)) throw new DataValidationError(`${rCtx}: ожидается объект`);
      expectExactKeys(rm, ['id', 'x', 'z', 'angle', 'length', 'width', 'height', 'kickVy'], rCtx);
      const rid = expectString(rm, 'id', rCtx);
      if (objectIds.has(rid)) throw new DataValidationError(`${rCtx}: дублирующийся id объекта "${rid}"`);
      objectIds.add(rid);
      const x = expectNumber(rm, 'x', -boundX, boundX, rCtx);
      const z = expectNumber(rm, 'z', -boundZ, boundZ, rCtx);
      if ((x / boundX) ** 2 + (z / boundZ) ** 2 > 0.92) {
        throw new DataValidationError(`${rCtx}: трамплин "${rid}" расположен слишком близко к границе арены`);
      }
      return {
        id: rid,
        x,
        z,
        angle: expectNumber(rm, 'angle', -Math.PI * 2, Math.PI * 2, rCtx),
        length: expectNumber(rm, 'length', 1, 15, rCtx),
        width: expectNumber(rm, 'width', 0.8, 10, rCtx),
        height: expectNumber(rm, 'height', 0.2, 4, rCtx),
        kickVy: expectNumber(rm, 'kickVy', 2, 20, rCtx),
      };
    });

    const rails: RailSpec[] = r.rails.map((rl, idx) => {
      const lCtx = `${ctx}.rails[${idx}]`;
      if (!isRecord(rl)) throw new DataValidationError(`${lCtx}: ожидается объект`);
      expectExactKeys(rl, ['id', 'points'], lCtx);
      const lid = expectString(rl, 'id', lCtx);
      if (objectIds.has(lid)) throw new DataValidationError(`${lCtx}: дублирующийся id объекта "${lid}"`);
      objectIds.add(lid);
      if (!Array.isArray(rl.points) || rl.points.length < 2) {
        throw new DataValidationError(`${lCtx}.points: требуется минимум 2 контрольные точки`);
      }
      const points: Vec3[] = rl.points.map((pt, pi) => {
        const pCtx = `${lCtx}.points[${pi}]`;
        if (!isRecord(pt)) throw new DataValidationError(`${pCtx}: ожидается точка {x,y,z}`);
        expectExactKeys(pt, ['x', 'y', 'z'], pCtx);
        const px = expectNumber(pt, 'x', -boundX, boundX, pCtx);
        const py = expectNumber(pt, 'y', 0.2, 4, pCtx);
        const pz = expectNumber(pt, 'z', -boundZ, boundZ, pCtx);
        if ((px / boundX) ** 2 + (pz / boundZ) ** 2 > 0.95) {
          throw new DataValidationError(`${pCtx}: точка перил "${lid}" выходит за пределы арены`);
        }
        return { x: px, y: py, z: pz };
      });
      return { id: lid, points };
    });

    rinks.push({ id, name, pondRadiusX, pondRadiusZ, ramps, rails });
  }

  return { rinks };
}

export const DEFAULT_TUNING: Readonly<SkaterTuning> = Object.freeze(parseSkaterTuning(physicsJson));
export const DEFAULT_TRICKS: Readonly<TricksConfig> = Object.freeze(parseTricksConfig(tricksJson));
export const DEFAULT_RINKS: Readonly<RinksConfig> = Object.freeze(
  parseRinksConfig(rinksJson, DEFAULT_TUNING.arenaRadiusX, DEFAULT_TUNING.arenaRadiusZ),
);
