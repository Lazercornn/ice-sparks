import { create } from 'zustand';
import type { SaveDataV1, UpgradeId } from '../shared/types';
import { createDefaultSave, defaultSaveSystem } from '../core/SaveSystem';
import { gameBus } from '../core/gameBus';
import { findNextQuickBuy, tryBuyOrEquipSkate, tryBuyRinkSlot, tryBuyUpgrade } from './ProgressionService';

/**
 * Persistent / Economy store (Zustand).
 * Обновляется СТРОГО по дискретным событиям (покупки, банкинг комбо, сбор орба, пассив раз в 1.0 с).
 */

export interface GameStore extends SaveDataV1 {
  audioUnlocked: boolean;
  shopOpen: boolean;
  setAudioUnlocked: (v: boolean) => void;
  setShopOpen: (open: boolean) => void;
  toggleShop: () => void;
  addSparks: (amount: number, comboTotal?: number) => void;
  collectOrb: (orbId: string, sparks: number) => boolean;
  buyUpgrade: (id: UpgradeId) => boolean;
  buyOrEquipSkate: (skateId: string) => boolean;
  buySlot: (slotId: string) => boolean;
  quickBuyNext: () => boolean;
  resetProgress: () => void;
  markJump: () => void;
  markBrake: () => void;
  markSpin: () => void;
}

function extractSaveSnapshot(s: GameStore): SaveDataV1 {
  return {
    version: 1,
    sparks: s.sparks,
    bestCombo: s.bestCombo,
    upgradeLevels: s.upgradeLevels,
    ownedSkates: s.ownedSkates,
    equippedSkateId: s.equippedSkateId,
    unlockedSlots: s.unlockedSlots,
    collectedOrbs: s.collectedOrbs,
    learnedJump: s.learnedJump,
    learnedBrake: s.learnedBrake,
    learnedSpin: s.learnedSpin,
  };
}

const initialSave = defaultSaveSystem.load();

export const useGameStore = create<GameStore>((set, get) => ({
  ...initialSave,
  audioUnlocked: false,
  shopOpen: false,

  setAudioUnlocked: (v) => set({ audioUnlocked: v }),
  setShopOpen: (open) => set({ shopOpen: open }),
  toggleShop: () => set((s) => ({ shopOpen: !s.shopOpen })),

  addSparks: (amount, comboTotal = 0) => {
    if (!Number.isFinite(amount) || amount <= 0) return;
    const gain = Math.round(amount);
    set((s) => {
      const nextBest = Number.isFinite(comboTotal) ? Math.max(s.bestCombo, Math.round(comboTotal)) : s.bestCombo;
      const next = { ...s, sparks: s.sparks + gain, bestCombo: nextBest };
      defaultSaveSystem.save(extractSaveSnapshot(next));
      return { sparks: next.sparks, bestCombo: next.bestCombo };
    });
  },

  collectOrb: (orbId, sparks) => {
    const cur = get();
    if (cur.collectedOrbs.includes(orbId)) return false;
    const gain = Number.isFinite(sparks) && sparks > 0 ? Math.round(sparks) : 0;
    const nextOrbs = [...cur.collectedOrbs, orbId];
    set((s) => {
      const next = { ...s, sparks: s.sparks + gain, collectedOrbs: nextOrbs };
      defaultSaveSystem.save(extractSaveSnapshot(next));
      return { sparks: next.sparks, collectedOrbs: nextOrbs };
    });
    return true;
  },

  buyUpgrade: (id) => {
    const snap = extractSaveSnapshot(get());
    const next = tryBuyUpgrade(snap, id);
    if (!next) return false;
    defaultSaveSystem.save(next);
    set(next);
    gameBus.emit('progression:statsChanged', {});
    return true;
  },

  buyOrEquipSkate: (skateId) => {
    const snap = extractSaveSnapshot(get());
    const res = tryBuyOrEquipSkate(snap, skateId);
    if (!res) return false;
    defaultSaveSystem.save(res.next);
    set(res.next);
    gameBus.emit('progression:skateChanged', { skateId: res.next.equippedSkateId });
    return true;
  },

  buySlot: (slotId) => {
    const snap = extractSaveSnapshot(get());
    const next = tryBuyRinkSlot(snap, slotId);
    if (!next) return false;
    defaultSaveSystem.save(next);
    set(next);
    gameBus.emit('progression:slotPurchased', { slotId, animate: true });
    return true;
  },

  quickBuyNext: () => {
    const snap = extractSaveSnapshot(get());
    const candidate = findNextQuickBuy(snap);
    if (!candidate || !candidate.affordable) return false;
    if (candidate.kind === 'upgrade') return get().buyUpgrade(candidate.id);
    if (candidate.kind === 'skate') return get().buyOrEquipSkate(candidate.id);
    return get().buySlot(candidate.id);
  },

  resetProgress: () => {
    defaultSaveSystem.clear();
    const fresh = createDefaultSave();
    defaultSaveSystem.save(fresh);
    set({ ...fresh, shopOpen: false });
    gameBus.emit('progression:reset', {});
  },

  markJump: () =>
    set((s) => {
      if (s.learnedJump >= 2) return s;
      const next = { ...s, learnedJump: s.learnedJump + 1 };
      defaultSaveSystem.save(extractSaveSnapshot(next));
      return { learnedJump: next.learnedJump };
    }),

  markBrake: () =>
    set((s) => {
      if (s.learnedBrake >= 2) return s;
      const next = { ...s, learnedBrake: s.learnedBrake + 1 };
      defaultSaveSystem.save(extractSaveSnapshot(next));
      return { learnedBrake: next.learnedBrake };
    }),

  markSpin: () =>
    set((s) => {
      if (s.learnedSpin >= 2) return s;
      const next = { ...s, learnedSpin: s.learnedSpin + 1 };
      defaultSaveSystem.save(extractSaveSnapshot(next));
      return { learnedSpin: next.learnedSpin };
    }),
}));
