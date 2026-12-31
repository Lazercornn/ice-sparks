import type { SaveDataV1, UpgradeId } from '../shared/types';
import { DEFAULT_RINKS, DEFAULT_SKATES, DEFAULT_UPGRADES } from '../data/schema';
import { getUpgradeCost } from './EconomyFormulas';

/**
 * Чистый сервис покупок и поиска лучшей «Быстрой покупки» (B / E).
 * Не мутирует входной стейт — возвращает новый снимок или null при отказе.
 */

export type QuickBuyCandidate =
  | { kind: 'upgrade'; id: UpgradeId; name: string; cost: number; affordable: boolean }
  | { kind: 'skate'; id: string; name: string; cost: number; affordable: boolean }
  | { kind: 'slot'; id: string; name: string; cost: number; affordable: boolean };

export function tryBuyUpgrade(state: SaveDataV1, id: UpgradeId): SaveDataV1 | null {
  const spec = DEFAULT_UPGRADES.upgrades.find((u) => u.id === id);
  if (!spec) return null;
  const level = state.upgradeLevels[id] ?? 0;
  if (level >= spec.maxLevel) return null;
  const cost = getUpgradeCost(spec, level);
  if (!Number.isFinite(cost) || state.sparks < cost) return null;

  return {
    ...state,
    sparks: state.sparks - cost,
    upgradeLevels: {
      ...state.upgradeLevels,
      [id]: level + 1,
    },
  };
}

export function tryBuyOrEquipSkate(state: SaveDataV1, skateId: string): { next: SaveDataV1; purchased: boolean } | null {
  const spec = DEFAULT_SKATES.skates.find((s) => s.id === skateId);
  if (!spec) return null;

  if (state.ownedSkates.includes(skateId)) {
    if (state.equippedSkateId === skateId) return null;
    return {
      next: { ...state, equippedSkateId: skateId },
      purchased: false,
    };
  }

  if (state.sparks < spec.cost) return null;
  return {
    next: {
      ...state,
      sparks: state.sparks - spec.cost,
      ownedSkates: [...state.ownedSkates, skateId],
      equippedSkateId: skateId,
    },
    purchased: true,
  };
}

export function tryBuyRinkSlot(state: SaveDataV1, slotId: string): SaveDataV1 | null {
  const rink = DEFAULT_RINKS.rinks[0];
  if (!rink) return null;
  const slot = rink.slots.find((s) => s.id === slotId);
  if (!slot || state.unlockedSlots.includes(slotId)) return null;
  if (state.sparks < slot.cost) return null;

  return {
    ...state,
    sparks: state.sparks - slot.cost,
    unlockedSlots: [...state.unlockedSlots, slotId],
  };
}

/** Находит самую доступную (минимальную по цене) ещё не купленную цель из всех 3 веток. */
export function findNextQuickBuy(state: SaveDataV1): QuickBuyCandidate | null {
  const candidates: QuickBuyCandidate[] = [];

  for (const up of DEFAULT_UPGRADES.upgrades) {
    const lv = state.upgradeLevels[up.id] ?? 0;
    if (lv < up.maxLevel) {
      const cost = getUpgradeCost(up, lv);
      candidates.push({
        kind: 'upgrade',
        id: up.id,
        name: `${up.name} (${lv + 1}/${up.maxLevel})`,
        cost,
        affordable: state.sparks >= cost,
      });
    }
  }

  for (const sk of DEFAULT_SKATES.skates) {
    if (!state.ownedSkates.includes(sk.id)) {
      candidates.push({
        kind: 'skate',
        id: sk.id,
        name: `Коньки «${sk.name}»`,
        cost: sk.cost,
        affordable: state.sparks >= sk.cost,
      });
      break; // Показываем ближайший некупленный тир коньков
    }
  }

  const rink = DEFAULT_RINKS.rinks[0];
  if (rink) {
    for (const sl of rink.slots) {
      if (!state.unlockedSlots.includes(sl.id)) {
        candidates.push({
          kind: 'slot',
          id: sl.id,
          name: sl.name,
          cost: sl.cost,
          affordable: state.sparks >= sl.cost,
        });
        break; // Показываем следующий по очереди слот участка
      }
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => a.cost - b.cost);
  return candidates[0] ?? null;
}
