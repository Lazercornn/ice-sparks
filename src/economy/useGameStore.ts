import { create } from 'zustand';

/**
 * Persistent / Economy store. Обновляется только по дискретным событиям (никогда не в кадре).
 * В Спринте 1 — только флаги онбординга и звука; экономика появится в Спринте 3.
 */
interface GameStore {
  audioUnlocked: boolean;
  learnedJump: number;
  learnedBrake: number;
  setAudioUnlocked: (v: boolean) => void;
  markJump: () => void;
  markBrake: () => void;
}

export const useGameStore = create<GameStore>((set) => ({
  audioUnlocked: false,
  learnedJump: 0,
  learnedBrake: 0,
  setAudioUnlocked: (v) => set({ audioUnlocked: v }),
  markJump: () => set((s) => (s.learnedJump >= 2 ? s : { learnedJump: s.learnedJump + 1 })),
  markBrake: () => set((s) => (s.learnedBrake >= 2 ? s : { learnedBrake: s.learnedBrake + 1 })),
}));
