import type { RinkSpec, SkateSpec, UpgradeId, UpgradeSpec } from '../shared/types';
import { clamp } from '../shared/math';
import { DEFAULT_RINKS, DEFAULT_SKATES, DEFAULT_UPGRADES } from '../data/schema';

/**
 * Чистые функции расчёта экономики и физических модификаторов (без состояния, Three.js и React).
 */

export function getUpgradeSpec(id: UpgradeId): UpgradeSpec {
  const found = DEFAULT_UPGRADES.upgrades.find((u) => u.id === id);
  if (!found) throw new Error(`Неизвестная характеристика: ${id}`);
  return found;
}

/** Стоимость покупки следующего уровня характеристики (или Infinity, если достигнут maxLevel). */
export function getUpgradeCost(spec: UpgradeSpec, currentLevel: number): number {
  const lv = Math.round(clamp(currentLevel, 0, spec.maxLevel));
  if (lv >= spec.maxLevel) return Number.POSITIVE_INFINITY;
  return Math.round(spec.baseCost * Math.pow(spec.growth, lv));
}

/** Множитель физической характеристики (1.0 .. 1 + maxBonus) для speed, jump, spin. */
export function getUpgradeMultiplier(spec: UpgradeSpec, level: number): number {
  const lv = clamp(level, 0, spec.maxLevel);
  return 1 + spec.maxBonus * (lv / spec.maxLevel);
}

/** Длительность таймера комбо в секундах (2.5 с → 4.5 с). */
export function getComboTimeoutSec(level: number): number {
  const spec = getUpgradeSpec('comboTimer');
  const lv = clamp(level, 0, spec.maxLevel);
  return spec.baseValue + spec.maxBonus * (lv / spec.maxLevel);
}

export function getSkateSpec(skateId: string): SkateSpec {
  return DEFAULT_SKATES.skates.find((s) => s.id === skateId) ?? DEFAULT_SKATES.skates[0]!;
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

/** Суммарный глобальный множитель очков трюков: МножительКоньков × (1 + Σ бонусов декора). */
export function calcGlobalIncomeMultiplier(
  equippedSkateId: string,
  unlockedSlotIds: readonly string[],
  rink: RinkSpec = DEFAULT_RINKS.rinks[0]!,
): number {
  const skate = getSkateSpec(equippedSkateId);
  const unlocked = new Set(unlockedSlotIds);
  let decorBonus = 0;
  for (const slot of rink.slots) {
    if (unlocked.has(slot.id)) decorBonus += slot.globalTrickBonus;
  }
  return skate.multiplier * (1 + decorBonus);
}

/** Суммарная прибавка зрителей к закрытию комбо ×4+ (например 0.20 + 0.25 = +45%). */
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

/** Символический фоновый доход Искр/с от живого катка (строго ≤ 15% от активного катания). */
export function calcPassiveIncomePerSec(
  equippedSkateId: string,
  unlockedSlotIds: readonly string[],
  rink: RinkSpec = DEFAULT_RINKS.rinks[0]!,
): number {
  const unlocked = new Set(unlockedSlotIds);
  let basePassive = 0;
  for (const slot of rink.slots) {
    if (unlocked.has(slot.id)) basePassive += slot.passivePerSec;
  }
  if (basePassive <= 0) return 0;
  const skate = getSkateSpec(equippedSkateId);
  // Мягкое масштабирование от тира коньков (не экспоненциальное, чтобы AFK не обгонял трюки).
  const tierSoftScale = 1 + (skate.tier - 1) * 0.25;
  return Math.max(1, Math.round(basePassive * tierSoftScale));
}
