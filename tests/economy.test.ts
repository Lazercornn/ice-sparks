import { describe, expect, it } from 'vitest';
import { createDefaultSave } from '../src/core/SaveSystem';
import { DEFAULT_RINKS, DEFAULT_SKATES, DEFAULT_UPGRADES } from '../src/data/schema';
import {
  calcAudienceComboBonus,
  calcCometRewardSparks,
  calcGlobalIncomeMultiplier,
  calcPassiveIncomePerSec,
  calcPrestigeMultiplier,
  calcRinkProgress,
  getComboTimeoutSec,
  getUpgradeCost,
  getUpgradeMultiplier,
  getUpgradeSpec,
} from '../src/economy/EconomyFormulas';
import {
  canActivatePrestige,
  findNextQuickBuy,
  tryActivatePrestige,
  tryBuyOrEquipSkate,
  tryBuyRinkSlot,
  tryBuyUpgrade,
} from '../src/economy/ProgressionService';

describe('EconomyFormulas: кривые стоимости, капы статов и баланс дохода', () => {
  it('цены характеристик растут экспоненциально и блокируются на maxLevel = 8', () => {
    const speed = getUpgradeSpec('speed');
    expect(getUpgradeCost(speed, 0)).toBe(60);
    expect(getUpgradeCost(speed, 1)).toBe(90);
    expect(getUpgradeCost(speed, 7)).toBe(Math.round(60 * Math.pow(1.5, 7)));
    expect(getUpgradeCost(speed, 8)).toBe(Number.POSITIVE_INFINITY);

    expect(getUpgradeMultiplier(speed, 0)).toBeCloseTo(1.0, 6);
    expect(getUpgradeMultiplier(speed, 8)).toBeCloseTo(1.65, 6);
    expect(getUpgradeMultiplier(speed, 99)).toBeCloseTo(1.65, 6); // жёсткий кап!

    const jump = getUpgradeSpec('jump');
    expect(getUpgradeMultiplier(jump, 8)).toBeCloseTo(1.55, 6);

    const spin = getUpgradeSpec('spin');
    expect(getUpgradeMultiplier(spin, 8)).toBeCloseTo(1.8, 6);

    expect(getComboTimeoutSec(0)).toBeCloseTo(2.5, 6);
    expect(getComboTimeoutSec(8)).toBeCloseTo(4.5, 6);
  });

  it('множитель коньков × декора масштабирует активный доход, а пассивный доход остаётся символическим (≤15%)', () => {
    const rink = DEFAULT_RINKS.rinks[0]!;
    expect(calcGlobalIncomeMultiplier('yard', [], rink)).toBeCloseTo(1.0, 6);

    const allSlots = rink.slots.map((s) => s.id);
    expect(calcRinkProgress(allSlots, rink)).toBeCloseTo(1.0, 6);

    const topActiveMult = calcGlobalIncomeMultiplier('crystal', allSlots, rink);
    expect(topActiveMult).toBeGreaterThan(28 * 2); // ×28 коньки × (>100% сумма декора)

    const topPassive = calcPassiveIncomePerSec('crystal', allSlots, rink);
    // Одна хорошая 4-секундная связка на Кристальных коньках приносит > 8 000 Искр (> 2 000 Искр/с),
    // а пассивный доход остаётся ~520 Искр/с (< 15% от активной игры).
    const activeComboPerSec = (130 * topActiveMult * 4) / 4;
    expect(topPassive).toBeGreaterThan(0);
    expect(topPassive).toBeLessThan(activeComboPerSec * 0.15);

    expect(calcAudienceComboBonus(allSlots, rink)).toBeCloseTo(0.45, 5);
  });
});

describe('ProgressionService: покупки без отрицательного баланса и Быстрая покупка', () => {
  it('покупка характеристик списывает Искры, не уводит баланс в минус и уважает maxLevel', () => {
    let state = { ...createDefaultSave(), sparks: 60 };
    expect(tryBuyUpgrade(state, 'jump')).toBeNull(); // стоит 75 > 60

    const bought = tryBuyUpgrade(state, 'speed');
    expect(bought).not.toBeNull();
    expect(bought!.sparks).toBe(0);
    expect(bought!.upgradeLevels.speed).toBe(1);

    // Доводим до капа 8/8 и убеждаемся, что 9-й уровень купить невозможно даже с миллионом Искр.
    state = { ...bought!, sparks: 1_000_000 };
    for (let lv = 1; lv < DEFAULT_UPGRADES.upgrades[0]!.maxLevel; lv++) {
      state = tryBuyUpgrade(state, 'speed')!;
    }
    expect(state.upgradeLevels.speed).toBe(8);
    expect(tryBuyUpgrade(state, 'speed')).toBeNull();
    expect(state.sparks).toBeGreaterThan(0);
  });

  it('покупка и бесплатное переодевание коньков работают корректно', () => {
    let state = { ...createDefaultSave(), sparks: 300 };
    const hockey = DEFAULT_SKATES.skates[1]!; // 250
    const res = tryBuyOrEquipSkate(state, hockey.id)!;
    expect(res.purchased).toBe(true);
    state = res.next;
    expect(state.sparks).toBe(50);
    expect(state.equippedSkateId).toBe(hockey.id);

    // Возврат на стартовые «Дворовые» бесплатен.
    const swapBack = tryBuyOrEquipSkate(state, 'yard')!;
    expect(swapBack.purchased).toBe(false);
    expect(swapBack.next.sparks).toBe(50);
    expect(swapBack.next.equippedSkateId).toBe('yard');
  });

  it('покупка 14 слотов участка доводит прогресс до 100%, а findNextQuickBuy находит самую дешёвую цель', () => {
    let state = { ...createDefaultSave(), sparks: 70 };
    const qb = findNextQuickBuy(state)!;
    // На старте самая дешёвая цель — Скорость скольжения за 60 Искр (доступна при балансе 70).
    expect(qb.cost).toBe(60);
    expect(qb.affordable).toBe(true);

    const rink = DEFAULT_RINKS.rinks[0]!;
    state = { ...state, sparks: 2_000_000 };
    for (const slot of rink.slots) {
      const next = tryBuyRinkSlot(state, slot.id);
      expect(next).not.toBeNull();
      state = next!;
      // Повторная покупка того же слота запрещена.
      expect(tryBuyRinkSlot(state, slot.id)).toBeNull();
    }
    expect(calcRinkProgress(state.unlockedSlots, rink)).toBe(1);
  });

  it('Престиж «Звёздный лёд» доступен только на 100%, даёт +100% к доходу, сохраняет коньки и сбрасывает пруд/навыки', () => {
    const rink = DEFAULT_RINKS.rinks[0]!;
    let state = {
      ...createDefaultSave(),
      sparks: 12_500,
      bestCombo: 9400,
      ownedSkates: ['yard', 'hockey', 'neon'],
      equippedSkateId: 'neon',
      upgradeLevels: { speed: 6, jump: 5, spin: 7, comboTimer: 4 },
      unlockedSlots: rink.slots.slice(0, 13).map((s) => s.id),
      collectedOrbs: ['orb_1', 'orb_2'],
    };

    // На 13/14 слотах Престиж закрыт
    expect(canActivatePrestige(state)).toBe(false);
    expect(tryActivatePrestige(state)).toBeNull();

    // Открываем 14-й слот (100%)
    state = { ...state, unlockedSlots: rink.slots.map((s) => s.id) };
    expect(canActivatePrestige(state)).toBe(true);

    const baseIncome = calcGlobalIncomeMultiplier(state.equippedSkateId, [], rink, 0);
    const prestiged = tryActivatePrestige(state)!;
    expect(prestiged).not.toBeNull();
    expect(prestiged.prestigeLevel).toBe(1);
    expect(calcPrestigeMultiplier(prestiged.prestigeLevel)).toBe(2);
    expect(prestiged.sparks).toBe(0);
    expect(prestiged.unlockedSlots).toEqual([]);
    expect(prestiged.collectedOrbs).toEqual([]);
    expect(prestiged.upgradeLevels).toEqual({ speed: 0, jump: 0, spin: 0, comboTimer: 0 });
    // Коньки и рекорд комбо сохранены!
    expect(prestiged.ownedSkates).toEqual(['yard', 'hockey', 'neon']);
    expect(prestiged.equippedSkateId).toBe('neon');
    expect(prestiged.bestCombo).toBe(9400);

    const nextIncome = calcGlobalIncomeMultiplier(prestiged.equippedSkateId, [], rink, prestiged.prestigeLevel);
    expect(nextIncome).toBeCloseTo(baseIncome * 2, 6);

    // Награда «Ледяной кометы» тоже масштабируется от Престижа и коньков
    expect(calcCometRewardSparks('neon', [], rink, 1)).toBe(calcCometRewardSparks('neon', [], rink, 0) * 2);
  });
});
