import type { SaveDataV1, UpgradeId } from '../shared/types';
import { clamp, isFiniteNumber } from '../shared/math';
import { DEFAULT_RINKS, DEFAULT_SKATES, DEFAULT_UPGRADES } from '../data/schema';

/**
 * Безопасная система сохранений в localStorage со схемой version: 1.
 * Хранит прогресс, prestigeLevel и настройки звука; устойчива к битому JSON и NaN.
 */

export const SAVE_STORAGE_KEY = 'ice-sparks.save.v1';
export const CURRENT_SAVE_VERSION = 1 as const;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch {
    /* приватный режим браузера */
  }
  return null;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function createDefaultSave(): SaveDataV1 {
  const starterSkate = DEFAULT_SKATES.skates[0]?.id ?? 'yard';
  return {
    version: CURRENT_SAVE_VERSION,
    sparks: 0,
    bestCombo: 0,
    prestigeLevel: 0,
    upgradeLevels: {
      speed: 0,
      jump: 0,
      spin: 0,
      comboTimer: 0,
    },
    ownedSkates: [starterSkate],
    equippedSkateId: starterSkate,
    unlockedSlots: [],
    collectedOrbs: [],
    learnedJump: 0,
    learnedBrake: 0,
    learnedSpin: 0,
    soundVolume: 0.8,
    soundMuted: false,
    musicVolume: 0.55,
    musicMuted: false,
  };
}

/** Валидирует и санитизирует произвольный объект в гарантированно корректный SaveDataV1. */
export function sanitizeSaveData(raw: unknown): SaveDataV1 {
  const fallback = createDefaultSave();
  if (!isRecord(raw)) return fallback;
  if (raw.version !== CURRENT_SAVE_VERSION) return fallback;

  const sparks = isFiniteNumber(raw.sparks) && raw.sparks >= 0 ? Math.floor(raw.sparks) : 0;
  const bestCombo = isFiniteNumber(raw.bestCombo) && raw.bestCombo >= 0 ? Math.floor(raw.bestCombo) : 0;
  const prestigeLevel =
    isFiniteNumber(raw.prestigeLevel) && raw.prestigeLevel >= 0 ? Math.min(999, Math.floor(raw.prestigeLevel)) : 0;

  const upgradeLevels: Record<UpgradeId, number> = { ...fallback.upgradeLevels };
  if (isRecord(raw.upgradeLevels)) {
    for (const spec of DEFAULT_UPGRADES.upgrades) {
      const lv = raw.upgradeLevels[spec.id];
      if (isFiniteNumber(lv)) {
        upgradeLevels[spec.id] = Math.round(clamp(lv, 0, spec.maxLevel));
      }
    }
  }

  const validSkateIds = new Set(DEFAULT_SKATES.skates.map((s) => s.id));
  const starterSkate = DEFAULT_SKATES.skates[0]?.id ?? 'yard';
  const ownedSet = new Set<string>([starterSkate]);
  if (Array.isArray(raw.ownedSkates)) {
    for (const id of raw.ownedSkates) {
      if (typeof id === 'string' && validSkateIds.has(id)) ownedSet.add(id);
    }
  }
  const ownedSkates = Array.from(ownedSet);
  const equippedSkateId =
    typeof raw.equippedSkateId === 'string' && ownedSet.has(raw.equippedSkateId)
      ? raw.equippedSkateId
      : starterSkate;

  const rink = DEFAULT_RINKS.rinks[0];
  const validSlotIds = new Set(rink ? rink.slots.map((s) => s.id) : []);
  const unlockedSet = new Set<string>();
  if (Array.isArray(raw.unlockedSlots)) {
    for (const id of raw.unlockedSlots) {
      if (typeof id === 'string' && validSlotIds.has(id)) unlockedSet.add(id);
    }
  }

  const validOrbIds = new Set(rink ? rink.onboardingOrbs.map((o) => o.id) : []);
  const orbSet = new Set<string>();
  if (Array.isArray(raw.collectedOrbs)) {
    for (const id of raw.collectedOrbs) {
      if (typeof id === 'string' && validOrbIds.has(id)) orbSet.add(id);
    }
  }

  const sanitizeHint = (v: unknown): number => (isFiniteNumber(v) ? Math.round(clamp(v, 0, 2)) : 0);
  const soundVolume = isFiniteNumber(raw.soundVolume) ? clamp(raw.soundVolume, 0, 1) : 0.8;
  const soundMuted = typeof raw.soundMuted === 'boolean' ? raw.soundMuted : false;
  const musicVolume = isFiniteNumber(raw.musicVolume) ? clamp(raw.musicVolume, 0, 1) : 0.55;
  const musicMuted = typeof raw.musicMuted === 'boolean' ? raw.musicMuted : false;

  return {
    version: CURRENT_SAVE_VERSION,
    sparks,
    bestCombo,
    prestigeLevel,
    upgradeLevels,
    ownedSkates,
    equippedSkateId,
    unlockedSlots: Array.from(unlockedSet),
    collectedOrbs: Array.from(orbSet),
    learnedJump: sanitizeHint(raw.learnedJump),
    learnedBrake: sanitizeHint(raw.learnedBrake),
    learnedSpin: sanitizeHint(raw.learnedSpin),
    soundVolume,
    soundMuted,
    musicVolume,
    musicMuted,
  };
}

export class SaveSystem {
  private readonly storage: StorageLike | null;
  private readonly key: string;

  constructor(storage?: StorageLike | null, key = SAVE_STORAGE_KEY) {
    this.storage = storage === undefined ? getDefaultStorage() : storage;
    this.key = key;
  }

  load(): SaveDataV1 {
    if (!this.storage) return createDefaultSave();
    try {
      const rawText = this.storage.getItem(this.key);
      if (!rawText) return createDefaultSave();
      const parsed: unknown = JSON.parse(rawText);
      return sanitizeSaveData(parsed);
    } catch {
      return createDefaultSave();
    }
  }

  save(data: SaveDataV1): boolean {
    if (!this.storage) return false;
    try {
      const clean = sanitizeSaveData(data);
      this.storage.setItem(this.key, JSON.stringify(clean));
      return true;
    } catch {
      return false;
    }
  }

  clear(): void {
    if (!this.storage) return;
    try {
      this.storage.removeItem(this.key);
    } catch {
      /* игнорируем ошибки доступа */
    }
  }
}

export const defaultSaveSystem = new SaveSystem();
