import { create } from 'zustand';
import type { SaveDataV1, UpgradeId } from '../shared/types';
import { clamp } from '../shared/math';
import { createDefaultSave, defaultSaveSystem } from '../core/SaveSystem';
import { gameBus } from '../core/gameBus';
import {
  findNextQuickBuy,
  tryActivatePrestige,
  tryBuyOrEquipSkate,
  tryBuyRinkSlot,
  tryBuyUpgrade,
} from './ProgressionService';

/**
 * Persistent / Economy & Shell store (Zustand).
 * Обновляется СТРОГО по дискретным событиям (покупки, престиж, кометы, банкинг, пассив раз в 1.0 с, пауза/звук).
 */

export interface GameStore extends SaveDataV1 {
  audioUnlocked: boolean;
  gameStarted: boolean;
  paused: boolean;
  shopOpen: boolean;
  prestigeModalOpen: boolean;
  setAudioUnlocked: (v: boolean) => void;
  startGame: () => void;
  setPaused: (paused: boolean) => void;
  togglePaused: () => void;
  setShopOpen: (open: boolean) => void;
  toggleShop: () => void;
  setPrestigeModalOpen: (open: boolean) => void;
  setSoundVolume: (volume: number) => void;
  toggleSoundMuted: () => void;
  setMusicVolume: (volume: number) => void;
  toggleMusicMuted: () => void;
  addSparks: (amount: number, comboTotal?: number) => void;
  collectOrb: (orbId: string, sparks: number) => boolean;
  buyUpgrade: (id: UpgradeId) => boolean;
  buyOrEquipSkate: (skateId: string) => boolean;
  buySlot: (slotId: string) => boolean;
  quickBuyNext: () => boolean;
  activatePrestige: () => boolean;
  resetProgress: () => void;
  markJump: () => void;
  markBrake: () => void;
  markSpin: () => void;
}

export function extractSaveSnapshot(s: SaveDataV1): SaveDataV1 {
  return {
    version: 1,
    sparks: s.sparks,
    bestCombo: s.bestCombo,
    prestigeLevel: s.prestigeLevel,
    upgradeLevels: s.upgradeLevels,
    ownedSkates: s.ownedSkates,
    equippedSkateId: s.equippedSkateId,
    unlockedSlots: s.unlockedSlots,
    collectedOrbs: s.collectedOrbs,
    learnedJump: s.learnedJump,
    learnedBrake: s.learnedBrake,
    learnedSpin: s.learnedSpin,
    soundVolume: s.soundVolume,
    soundMuted: s.soundMuted,
    musicVolume: s.musicVolume,
    musicMuted: s.musicMuted,
  };
}

const initialSave = defaultSaveSystem.load();

export const useGameStore = create<GameStore>((set, get) => ({
  ...initialSave,
  audioUnlocked: false,
  gameStarted: false,
  paused: false,
  shopOpen: false,
  prestigeModalOpen: false,

  setAudioUnlocked: (v) => set({ audioUnlocked: v }),

  startGame: () => {
    if (get().gameStarted) return;
    set({ gameStarted: true, paused: false });
    gameBus.emit('shell:startGame', {});
  },

  setPaused: (paused) => {
    if (!get().gameStarted) return;
    set({ paused, ...(paused ? { shopOpen: false } : {}) });
    gameBus.emit('shell:setPaused', { paused });
  },

  togglePaused: () => {
    const s = get();
    if (!s.gameStarted) return;
    const next = !s.paused;
    set({ paused: next, ...(next ? { shopOpen: false } : {}) });
    gameBus.emit('shell:setPaused', { paused: next });
  },

  setShopOpen: (open) => set({ shopOpen: open }),
  toggleShop: () => set((s) => (s.paused || !s.gameStarted ? s : { shopOpen: !s.shopOpen })),
  setPrestigeModalOpen: (open) => set({ prestigeModalOpen: open }),

  setSoundVolume: (volume) => {
    const clean = clamp(Number.isFinite(volume) ? volume : 0.8, 0, 1);
    const muted = clean <= 0.001;
    set((s) => {
      const next = { ...s, soundVolume: clean, soundMuted: muted };
      defaultSaveSystem.save(extractSaveSnapshot(next));
      gameBus.emit('audio:setSettings', {
        volume: clean,
        muted,
        musicVolume: s.musicVolume,
        musicMuted: s.musicMuted,
      });
      return { soundVolume: clean, soundMuted: muted };
    });
  },

  toggleSoundMuted: () => {
    set((s) => {
      const nextMuted = !s.soundMuted;
      const nextVol = !nextMuted && s.soundVolume < 0.05 ? 0.8 : s.soundVolume;
      const next = { ...s, soundMuted: nextMuted, soundVolume: nextVol };
      defaultSaveSystem.save(extractSaveSnapshot(next));
      gameBus.emit('audio:setSettings', {
        volume: nextVol,
        muted: nextMuted,
        musicVolume: s.musicVolume,
        musicMuted: s.musicMuted,
      });
      return { soundMuted: nextMuted, soundVolume: nextVol };
    });
  },

  setMusicVolume: (volume) => {
    const clean = clamp(Number.isFinite(volume) ? volume : 0.55, 0, 1);
    const musicMuted = clean <= 0.001;
    set((s) => {
      const next = { ...s, musicVolume: clean, musicMuted };
      defaultSaveSystem.save(extractSaveSnapshot(next));
      gameBus.emit('audio:setSettings', {
        volume: s.soundVolume,
        muted: s.soundMuted,
        musicVolume: clean,
        musicMuted,
      });
      return { musicVolume: clean, musicMuted };
    });
  },

  toggleMusicMuted: () => {
    set((s) => {
      const nextMuted = !s.musicMuted;
      const nextVol = !nextMuted && s.musicVolume < 0.05 ? 0.55 : s.musicVolume;
      const next = { ...s, musicMuted: nextMuted, musicVolume: nextVol };
      defaultSaveSystem.save(extractSaveSnapshot(next));
      gameBus.emit('audio:setSettings', {
        volume: s.soundVolume,
        muted: s.soundMuted,
        musicVolume: nextVol,
        musicMuted: nextMuted,
      });
      return { musicMuted: nextMuted, musicVolume: nextVol };
    });
  },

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
    const cur = get();
    if (!cur.gameStarted || cur.paused) return false;
    const snap = extractSaveSnapshot(cur);
    const candidate = findNextQuickBuy(snap);
    if (!candidate || !candidate.affordable) return false;
    if (candidate.kind === 'upgrade') return get().buyUpgrade(candidate.id);
    if (candidate.kind === 'skate') return get().buyOrEquipSkate(candidate.id);
    return get().buySlot(candidate.id);
  },

  activatePrestige: () => {
    const snap = extractSaveSnapshot(get());
    const next = tryActivatePrestige(snap);
    if (!next) return false;
    defaultSaveSystem.save(next);
    set({ ...next, prestigeModalOpen: false, shopOpen: false });
    gameBus.emit('progression:prestige', { prestigeLevel: next.prestigeLevel });
    return true;
  },

  resetProgress: () => {
    const { soundVolume, soundMuted, musicVolume, musicMuted } = get();
    defaultSaveSystem.clear();
    const fresh: SaveDataV1 = { ...createDefaultSave(), soundVolume, soundMuted, musicVolume, musicMuted };
    defaultSaveSystem.save(fresh);
    set({ ...fresh, paused: false, shopOpen: false, prestigeModalOpen: false });
    gameBus.emit('shell:setPaused', { paused: false });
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
