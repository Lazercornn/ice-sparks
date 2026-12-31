import { create } from 'zustand';

/**
 * Persistent / Economy store. Обновляется строго по дискретным событиям (никогда не в кадре).
 */
interface GameStore {
  sparks: number;
  bestCombo: number;
  audioUnlocked: boolean;
  learnedJump: number;
  learnedBrake: number;
  learnedSpin: number;
  addSparks: (amount: number, comboTotal?: number) => void;
  setAudioUnlocked: (v: boolean) => void;
  markJump: () => void;
  markBrake: () => void;
  markSpin: () => void;
}

export const useGameStore = create<GameStore>((set) => ({
  sparks: 0,
  bestCombo: 0,
  audioUnlocked: false,
  learnedJump: 0,
  learnedBrake: 0,
  learnedSpin: 0,
  addSparks: (amount, comboTotal = 0) =>
    set((s) => {
      if (!Number.isFinite(amount) || amount <= 0) return s;
      const gain = Math.round(amount);
      const nextBest = Number.isFinite(comboTotal) ? Math.max(s.bestCombo, Math.round(comboTotal)) : s.bestCombo;
      return {
        sparks: s.sparks + gain,
        bestCombo: nextBest,
      };
    }),
  setAudioUnlocked: (v) => set({ audioUnlocked: v }),
  markJump: () => set((s) => (s.learnedJump >= 2 ? s : { learnedJump: s.learnedJump + 1 })),
  markBrake: () => set((s) => (s.learnedBrake >= 2 ? s : { learnedBrake: s.learnedBrake + 1 })),
  markSpin: () => set((s) => (s.learnedSpin >= 2 ? s : { learnedSpin: s.learnedSpin + 1 })),
}));
