import type { RinkSpec, SkateSpec, UpgradeId, UpgradeSpec } from '../shared/types';
import { clamp } from '../shared/math';
import { DEFAULT_RINKS, DEFAULT_SKATES, DEFAULT_UPGRADES } from '../data/schema';

/**
 * Чистые функции расчёта экономики, Престижа («Звёздный лёд») и физических модификаторов.
 */

export const PRESTIGE_BONUS_PER_LEVEL = 1.0; // +100% к доходу за каждый цикл Престижа

export function getUpgradeSpec(id: UpgradeId): UpgradeSpec {
  const found = DEFAULT_UPGRADES.upgrades.find((u) => u.id === id);
  if (!found) throw new Error(`Неизвестная характеристика: ${id}`);
  return found;
}

export function getUpgradeCost(spec: UpgradeSpec, currentLevel: number): number {
  const lv = Math.round(clamp(currentLevel, 0, spec.maxLevel));
  if (lv >= spec.maxLevel) return Number.POSITIVE_INFINITY;
  return Math.round(spec.baseCost * Math.pow(spec.growth, lv));
}

export function getUpgradeMultiplier(spec: UpgradeSpec, level: number): number {
  const lv = clamp(level, 0, spec.maxLevel);
  return 1 + spec.maxBonus * (lv / spec.maxLevel);
}

export function getComboTimeoutSec(level: number): number {
  const spec = getUpgradeSpec('comboTimer');
  const lv = clamp(level, 0, spec.maxLevel);
  return spec.baseValue + spec.maxBonus * (lv / spec.maxLevel);
}

export function getSkateSpec(skateId: string): SkateSpec {
  return DEFAULT_SKATES.skates.find((s) => s.id === skateId) ?? DEFAULT_SKATES.skates[0]!;
}

/** Постоянный множитель Престижа «Звёздный лёд»: +100% за каждый цикл (×1 → ×2 → ×3 ...). */
export function calcPrestigeMultiplier(prestigeLevel: number): number {
  const lv = Math.max(0, Math.floor(Number.isFinite(prestigeLevel) ? prestigeLevel : 0));
  return 1 + lv * PRESTIGE_BONUS_PER_LEVEL;
}

/** Прогресс застройки участка [0 .. 1]. */
export function calcRinkProgress(unlockedSlotIds: readonly string[], rink: RinkSpec = DEFAULT_RINKS.rinks[0]!): number {
  if (rink.slots.length === 0) return 0;
  const validIds = new Set(rink.slots.map((s) => s.id));
  let count = 0;
  for (const id of unlockedSlotIds) {
    if (validIds.has(id)) count++;
  }
  return clamp(count / rink.slots.length, 0, 1);
}

/** Суммарный глобальный множитель очков трюков: Коньки × (1 + Σ декора) × Престиж. */
export function calcGlobalIncomeMultiplier(
  equippedSkateId: string,
  unlockedSlotIds: readonly string[],
  rink: RinkSpec = DEFAULT_RINKS.rinks[0]!,
  prestigeLevel = 0,
): number {
  const skate = getSkateSpec(equippedSkateId);
  const unlocked = new Set(unlockedSlotIds);
  let decorBonus = 0;
  for (const slot of rink.slots) {
    if (unlocked.has(slot.id)) decorBonus += slot.globalTrickBonus;
  }
  return skate.multiplier * (1 + decorBonus) * calcPrestigeMultiplier(prestigeLevel);
}

/** Суммарная прибавка зрителей к закрытию комбо ×4+. */
export function calcAudienceComboBonus(
  unlockedSlotIds: readonly string[],
  rink: RinkSpec = DEFAULT_RINKS.rinks[0]!,
): number {
  const unlocked = new Set(unlockedSlotIds);
  let bonus = 0;
  for (const slot of rink.slots) {
    if (unlocked.has(slot.id) && slot.audienceComboBonus) bonus += slot.audienceComboBonus;
  }
  return bonus;
}

/** Мгновенная награда Искр за активацию зоны «Ледяной кометы». */
export function calcCometRewardSparks(
  equippedSkateId: string,
  unlockedSlotIds: readonly string[],
  rink: RinkSpec = DEFAULT_RINKS.rinks[0]!,
  prestigeLevel = 0,
): number {
  const mult = calcGlobalIncomeMultiplier(equippedSkateId, unlockedSlotIds, rink, prestigeLevel);
  return Math.max(50, Math.round(140 * mult));
}

/** Символический фоновый доход Искр/с от живого катка (строго ≤ 15% от активного катания). */
export function calcPassiveIncomePerSec(
  equippedSkateId: string,
  unlockedSlotIds: readonly string[],
  rink: RinkSpec = DEFAULT_RINKS.rinks[0]!,
  prestigeLevel = 0,
): number {
  const unlocked = new Set(unlockedSlotIds);
  let basePassive = 0;
  for (const slot of rink.slots) {
    if (unlocked.has(slot.id)) basePassive += slot.passivePerSec;
  }
  if (basePassive <= 0) return 0;
  const skate = getSkateSpec(equippedSkateId);
  const tierSoftScale = 1 + (skate.tier - 1) * 0.25;
  return Math.max(1, Math.round(basePassive * tierSoftScale * calcPrestigeMultiplier(prestigeLevel)));
}
