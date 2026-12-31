import type {
  ArchSpec,
  LanternSpot,
  OnboardingOrbSpec,
  RailSpec,
  RampSpec,
  RinkSlotKind,
  RinkSlotSpec,
  RinkSpec,
  RinksConfig,
  SkateSpec,
  SkatesConfig,
  SkaterTuning,
  TricksConfig,
  UpgradeId,
  UpgradeSpec,
  UpgradesConfig,
  Vec3,
} from '../shared/types';
import { isFiniteNumber } from '../shared/math';
import physicsJson from './physics.json';
import tricksJson from './tricks.json';
import upgradesJson from './upgrades.json';
import skatesJson from './skates.json';
import rinksJson from './rinks.json';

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

const UPGRADE_IDS: readonly UpgradeId[] = ['speed', 'jump', 'spin', 'comboTimer'];
const SLOT_KINDS: readonly RinkSlotKind[] = [
  'lantern',
  'ramp',
  'trees',
  'rail',
  'garlands',
  'audience',
  'arch',
  'kiosk',
  'lantern_alley',
  'snowman_tribune',
  'grand_tree',
];
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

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

function expectHexColor(obj: Record<string, unknown>, key: string, ctx: string): string {
  const s = expectString(obj, key, ctx);
  if (!HEX_COLOR_RE.test(s)) {
    throw new DataValidationError(`${ctx}: "${key}" = "${s}" должен быть HEX-цветом #RRGGBB`);
  }
  return s;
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
    grindPerMeter: expectNumber(bsRaw, 'grindPerMeter', 0.5, 10000, 'tricks.json.baseScores'),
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

/** Runtime-валидатор upgrades.json. */
export function parseUpgradesConfig(raw: unknown): UpgradesConfig {
  if (!isRecord(raw)) throw new DataValidationError('upgrades.json: ожидается объект');
  expectExactKeys(raw, ['upgrades'], 'upgrades.json');
  if (!Array.isArray(raw.upgrades) || raw.upgrades.length !== UPGRADE_IDS.length) {
    throw new DataValidationError(`upgrades.json: ожидается ровно ${UPGRADE_IDS.length} характеристики`);
  }
  const seen = new Set<string>();
  const upgrades: UpgradeSpec[] = raw.upgrades.map((item, idx) => {
    const ctx = `upgrades.json.upgrades[${idx}]`;
    if (!isRecord(item)) throw new DataValidationError(`${ctx}: ожидается объект`);
    expectExactKeys(
      item,
      ['id', 'name', 'description', 'baseCost', 'growth', 'maxLevel', 'maxBonus', 'baseValue', 'unit'],
      ctx,
    );
    const id = expectString(item, 'id', ctx) as UpgradeId;
    if (!UPGRADE_IDS.includes(id)) throw new DataValidationError(`${ctx}: неизвестный id "${id}"`);
    if (seen.has(id)) throw new DataValidationError(`${ctx}: дублирующийся id "${id}"`);
    seen.add(id);
    const unit = expectString(item, 'unit', ctx);
    if (unit !== 'percent' && unit !== 'seconds') {
      throw new DataValidationError(`${ctx}: unit должен быть "percent" или "seconds"`);
    }
    return {
      id,
      name: expectString(item, 'name', ctx),
      description: expectString(item, 'description', ctx),
      baseCost: expectNumber(item, 'baseCost', 5, 100000, ctx),
      growth: expectNumber(item, 'growth', 1.1, 3.0, ctx),
      maxLevel: Math.round(expectNumber(item, 'maxLevel', 1, 20, ctx)),
      maxBonus: expectNumber(item, 'maxBonus', 0.05, 10, ctx),
      baseValue: expectNumber(item, 'baseValue', 0.1, 20, ctx),
      unit,
    };
  });
  return { upgrades };
}

/** Runtime-валидатор skates.json. */
export function parseSkatesConfig(raw: unknown): SkatesConfig {
  if (!isRecord(raw)) throw new DataValidationError('skates.json: ожидается объект');
  expectExactKeys(raw, ['skates'], 'skates.json');
  if (!Array.isArray(raw.skates) || raw.skates.length < 2) {
    throw new DataValidationError('skates.json: ожидается минимум 2 тира коньков');
  }
  const seen = new Set<string>();
  let prevCost = -1;
  let prevMult = 0;
  const skates: SkateSpec[] = raw.skates.map((item, idx) => {
    const ctx = `skates.json.skates[${idx}]`;
    if (!isRecord(item)) throw new DataValidationError(`${ctx}: ожидается объект`);
    expectExactKeys(
      item,
      ['id', 'tier', 'name', 'description', 'cost', 'multiplier', 'trailColor', 'bladeColor', 'trailOpacity'],
      ctx,
    );
    const id = expectString(item, 'id', ctx);
    if (seen.has(id)) throw new DataValidationError(`${ctx}: дублирующийся id "${id}"`);
    seen.add(id);
    const cost = expectNumber(item, 'cost', idx === 0 ? 0 : 1, 1e9, ctx);
    const multiplier = expectNumber(item, 'multiplier', 1, 1000, ctx);
    if (idx === 0 && cost !== 0) throw new DataValidationError(`${ctx}: стартовые коньки должны стоить 0`);
    if (cost <= prevCost) throw new DataValidationError(`${ctx}: цена тиров должна строго возрастать`);
    if (multiplier <= prevMult) throw new DataValidationError(`${ctx}: множитель тиров должен строго возрастать`);
    prevCost = cost;
    prevMult = multiplier;
    return {
      id,
      tier: Math.round(expectNumber(item, 'tier', idx + 1, idx + 1, ctx)),
      name: expectString(item, 'name', ctx),
      description: expectString(item, 'description', ctx),
      cost,
      multiplier,
      trailColor: expectHexColor(item, 'trailColor', ctx),
      bladeColor: expectHexColor(item, 'bladeColor', ctx),
      trailOpacity: expectNumber(item, 'trailOpacity', 0.2, 2.0, ctx),
    };
  });
  return { skates };
}

function parseRampSpec(rm: unknown, ctx: string, boundX: number, boundZ: number, objectIds: Set<string>): RampSpec {
  if (!isRecord(rm)) throw new DataValidationError(`${ctx}: ожидается объект`);
  expectExactKeys(rm, ['id', 'x', 'z', 'angle', 'length', 'width', 'height', 'kickVy'], ctx);
  const rid = expectString(rm, 'id', ctx);
  if (objectIds.has(rid)) throw new DataValidationError(`${ctx}: дублирующийся id объекта "${rid}"`);
  objectIds.add(rid);
  const x = expectNumber(rm, 'x', -boundX, boundX, ctx);
  const z = expectNumber(rm, 'z', -boundZ, boundZ, ctx);
  if ((x / boundX) ** 2 + (z / boundZ) ** 2 > 0.92) {
    throw new DataValidationError(`${ctx}: трамплин "${rid}" слишком близко к границе арены`);
  }
  return {
    id: rid,
    x,
    z,
    angle: expectNumber(rm, 'angle', -Math.PI * 2, Math.PI * 2, ctx),
    length: expectNumber(rm, 'length', 1, 15, ctx),
    width: expectNumber(rm, 'width', 0.8, 10, ctx),
    height: expectNumber(rm, 'height', 0.2, 4, ctx),
    kickVy: expectNumber(rm, 'kickVy', 2, 20, ctx),
  };
}

function parseRailSpec(rl: unknown, ctx: string, boundX: number, boundZ: number, objectIds: Set<string>): RailSpec {
  if (!isRecord(rl)) throw new DataValidationError(`${ctx}: ожидается объект`);
  expectExactKeys(rl, ['id', 'points'], ctx);
  const lid = expectString(rl, 'id', ctx);
  if (objectIds.has(lid)) throw new DataValidationError(`${ctx}: дублирующийся id объекта "${lid}"`);
  objectIds.add(lid);
  if (!Array.isArray(rl.points) || rl.points.length < 2) {
    throw new DataValidationError(`${ctx}.points: требуется минимум 2 контрольные точки`);
  }
  const points: Vec3[] = rl.points.map((pt, pi) => {
    const pCtx = `${ctx}.points[${pi}]`;
    if (!isRecord(pt)) throw new DataValidationError(`${pCtx}: ожидается {x,y,z}`);
    expectExactKeys(pt, ['x', 'y', 'z'], pCtx);
    const px = expectNumber(pt, 'x', -boundX, boundX, pCtx);
    const py = expectNumber(pt, 'y', 0.2, 4, pCtx);
    const pz = expectNumber(pt, 'z', -boundZ, boundZ, pCtx);
    if ((px / boundX) ** 2 + (pz / boundZ) ** 2 > 0.96) {
      throw new DataValidationError(`${pCtx}: точка перил "${lid}" выходит за пределы арены`);
    }
    return { x: px, y: py, z: pz };
  });
  return { id: lid, points };
}

function parseArchSpec(ar: unknown, ctx: string, boundX: number, boundZ: number, objectIds: Set<string>): ArchSpec {
  if (!isRecord(ar)) throw new DataValidationError(`${ctx}: ожидается объект`);
  expectExactKeys(ar, ['id', 'x', 'z', 'angle', 'halfWidth', 'height'], ctx);
  const aid = expectString(ar, 'id', ctx);
  if (objectIds.has(aid)) throw new DataValidationError(`${ctx}: дублирующийся id объекта "${aid}"`);
  objectIds.add(aid);
  const x = expectNumber(ar, 'x', -boundX, boundX, ctx);
  const z = expectNumber(ar, 'z', -boundZ, boundZ, ctx);
  if ((x / boundX) ** 2 + (z / boundZ) ** 2 > 0.92) {
    throw new DataValidationError(`${ctx}: световая арка "${aid}" выходит за пределы арены`);
  }
  return {
    id: aid,
    x,
    z,
    angle: expectNumber(ar, 'angle', -Math.PI * 2, Math.PI * 2, ctx),
    halfWidth: expectNumber(ar, 'halfWidth', 1.0, 6.0, ctx),
    height: expectNumber(ar, 'height', 1.5, 8.0, ctx),
  };
}

/** Runtime-валидатор rinks.json (проверяет слоты, уникальность ID и границы арены). */
export function parseRinksConfig(raw: unknown, arenaX = 27.6, arenaZ = 18.5): RinksConfig {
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
    expectExactKeys(r, ['id', 'name', 'pondRadiusX', 'pondRadiusZ', 'onboardingOrbs', 'slots'], ctx);
    const id = expectString(r, 'id', ctx);
    if (rinkIds.has(id)) throw new DataValidationError(`${ctx}: дублирующийся id "${id}"`);
    rinkIds.add(id);
    const name = expectString(r, 'name', ctx);
    const pondRadiusX = expectNumber(r, 'pondRadiusX', 6, 200, ctx);
    const pondRadiusZ = expectNumber(r, 'pondRadiusZ', 6, 200, ctx);
    const boundX = Math.min(pondRadiusX, arenaX);
    const boundZ = Math.min(pondRadiusZ, arenaZ);

    if (!Array.isArray(r.onboardingOrbs)) throw new DataValidationError(`${ctx}.onboardingOrbs: ожидается массив`);
    const orbIds = new Set<string>();
    const onboardingOrbs: OnboardingOrbSpec[] = r.onboardingOrbs.map((o, oi) => {
      const oCtx = `${ctx}.onboardingOrbs[${oi}]`;
      if (!isRecord(o)) throw new DataValidationError(`${oCtx}: ожидается объект`);
      expectExactKeys(o, ['id', 'x', 'z', 'sparks'], oCtx);
      const oid = expectString(o, 'id', oCtx);
      if (orbIds.has(oid)) throw new DataValidationError(`${oCtx}: дублирующийся id "${oid}"`);
      orbIds.add(oid);
      const x = expectNumber(o, 'x', -boundX, boundX, oCtx);
      const z = expectNumber(o, 'z', -boundZ, boundZ, oCtx);
      if ((x / boundX) ** 2 + (z / boundZ) ** 2 > 0.92) {
        throw new DataValidationError(`${oCtx}: стартовая Искра "${oid}" вне льда`);
      }
      return { id: oid, x, z, sparks: expectNumber(o, 'sparks', 1, 1000, oCtx) };
    });

    if (!Array.isArray(r.slots) || r.slots.length === 0) {
      throw new DataValidationError(`${ctx}.slots: ожидается непустой массив слотов`);
    }
    const slotIds = new Set<string>();
    const objectIds = new Set<string>();
    let prevCost = 0;

    const slots: RinkSlotSpec[] = r.slots.map((sl, si) => {
      const sCtx = `${ctx}.slots[${si}]`;
      if (!isRecord(sl)) throw new DataValidationError(`${sCtx}: ожидается объект`);
      expectExactKeys(
        sl,
        [
          'id',
          'order',
          'name',
          'description',
          'synergyTag',
          'cost',
          'kind',
          'focus',
          'globalTrickBonus',
          'passivePerSec',
          'audienceComboBonus',
          'lanternZoneMult',
          'lanterns',
          'ramp',
          'rail',
          'arch',
        ],
        sCtx,
      );
      const sid = expectString(sl, 'id', sCtx);
      if (slotIds.has(sid)) throw new DataValidationError(`${sCtx}: дублирующийся id слота "${sid}"`);
      slotIds.add(sid);

      const kind = expectString(sl, 'kind', sCtx) as RinkSlotKind;
      if (!SLOT_KINDS.includes(kind)) throw new DataValidationError(`${sCtx}: неизвестный kind "${kind}"`);

      const cost = expectNumber(sl, 'cost', 1, 1e9, sCtx);
      if (cost <= prevCost) throw new DataValidationError(`${sCtx}: цены слотов должны строго возрастать`);
      prevCost = cost;

      if (!isRecord(sl.focus)) throw new DataValidationError(`${sCtx}.focus: ожидается {x,y,z}`);
      expectExactKeys(sl.focus, ['x', 'y', 'z'], `${sCtx}.focus`);
      const focus: Vec3 = {
        x: expectNumber(sl.focus, 'x', -pondRadiusX * 1.3, pondRadiusX * 1.3, `${sCtx}.focus`),
        y: expectNumber(sl.focus, 'y', 0, 12, `${sCtx}.focus`),
        z: expectNumber(sl.focus, 'z', -pondRadiusZ * 1.4, pondRadiusZ * 1.3, `${sCtx}.focus`),
      };

      const spec: RinkSlotSpec = {
        id: sid,
        order: Math.round(expectNumber(sl, 'order', si + 1, si + 1, sCtx)),
        name: expectString(sl, 'name', sCtx),
        description: expectString(sl, 'description', sCtx),
        synergyTag: expectString(sl, 'synergyTag', sCtx),
        cost,
        kind,
        focus,
        globalTrickBonus: expectNumber(sl, 'globalTrickBonus', 0, 5, sCtx),
        passivePerSec: expectNumber(sl, 'passivePerSec', 0, 10000, sCtx),
      };

      if (sl.audienceComboBonus !== undefined) {
        spec.audienceComboBonus = expectNumber(sl, 'audienceComboBonus', 0.01, 2, sCtx);
      }
      if (sl.lanternZoneMult !== undefined) {
        spec.lanternZoneMult = expectNumber(sl, 'lanternZoneMult', 1.01, 3, sCtx);
      }
      if (sl.lanterns !== undefined) {
        if (!Array.isArray(sl.lanterns) || sl.lanterns.length === 0) {
          throw new DataValidationError(`${sCtx}.lanterns: ожидается непустой массив`);
        }
        const lanterns: LanternSpot[] = sl.lanterns.map((ln, li) => {
          const lCtx = `${sCtx}.lanterns[${li}]`;
          if (!isRecord(ln)) throw new DataValidationError(`${lCtx}: ожидается объект`);
          expectExactKeys(ln, ['x', 'z', 'radius'], lCtx);
          return {
            x: expectNumber(ln, 'x', -boundX, boundX, lCtx),
            z: expectNumber(ln, 'z', -boundZ, boundZ, lCtx),
            radius: expectNumber(ln, 'radius', 1.5, 15, lCtx),
          };
        });
        spec.lanterns = lanterns;
      }
      if (sl.ramp !== undefined) spec.ramp = parseRampSpec(sl.ramp, `${sCtx}.ramp`, boundX, boundZ, objectIds);
      if (sl.rail !== undefined) spec.rail = parseRailSpec(sl.rail, `${sCtx}.rail`, boundX, boundZ, objectIds);
      if (sl.arch !== undefined) spec.arch = parseArchSpec(sl.arch, `${sCtx}.arch`, boundX, boundZ, objectIds);

      return spec;
    });

    rinks.push({ id, name, pondRadiusX, pondRadiusZ, onboardingOrbs, slots });
  }

  return { rinks };
}

export const DEFAULT_TUNING: Readonly<SkaterTuning> = Object.freeze(parseSkaterTuning(physicsJson));
export const DEFAULT_TRICKS: Readonly<TricksConfig> = Object.freeze(parseTricksConfig(tricksJson));
export const DEFAULT_UPGRADES: Readonly<UpgradesConfig> = Object.freeze(parseUpgradesConfig(upgradesJson));
export const DEFAULT_SKATES: Readonly<SkatesConfig> = Object.freeze(parseSkatesConfig(skatesJson));
export const DEFAULT_RINKS: Readonly<RinksConfig> = Object.freeze(
  parseRinksConfig(rinksJson, DEFAULT_TUNING.arenaRadiusX, DEFAULT_TUNING.arenaRadiusZ),
);
