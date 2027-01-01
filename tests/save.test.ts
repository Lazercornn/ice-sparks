import { describe, expect, it } from 'vitest';
import {
  CURRENT_SAVE_VERSION,
  SaveSystem,
  createDefaultSave,
  sanitizeSaveData,
  type StorageLike,
} from '../src/core/SaveSystem';

class MemoryStorage implements StorageLike {
  readonly map = new Map<string, string>();
  throwOnAccess = false;

  getItem(key: string): string | null {
    if (this.throwOnAccess) throw new Error('Storage blocked');
    return this.map.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (this.throwOnAccess) throw new Error('QuotaExceededError');
    this.map.set(key, value);
  }

  removeItem(key: string): void {
    if (this.throwOnAccess) throw new Error('Storage blocked');
    this.map.delete(key);
  }
}

describe('SaveSystem: сохранение, восстановление и защита от битого localStorage', () => {
  it('сохраняет и без потерь восстанавливает валидный прогресс (version: 1)', () => {
    const mem = new MemoryStorage();
    const sys = new SaveSystem(mem, 'test.save');

    const data = createDefaultSave();
    data.sparks = 4320;
    data.bestCombo = 1280;
    data.upgradeLevels.speed = 4;
    data.upgradeLevels.comboTimer = 3;
    data.ownedSkates = ['yard', 'hockey', 'figure'];
    data.equippedSkateId = 'figure';
    data.unlockedSlots = ['slot_01_first_lantern', 'slot_02_wooden_ramp'];
    data.collectedOrbs = ['orb_1', 'orb_2'];
    data.prestigeLevel = 2;
    data.soundVolume = 0.45;
    data.soundMuted = true;
    data.musicVolume = 0.35;
    data.musicMuted = true;

    expect(sys.save(data)).toBe(true);
    const loaded = sys.load();
    expect(loaded.version).toBe(CURRENT_SAVE_VERSION);
    expect(loaded.sparks).toBe(4320);
    expect(loaded.bestCombo).toBe(1280);
    expect(loaded.prestigeLevel).toBe(2);
    expect(loaded.soundVolume).toBeCloseTo(0.45, 5);
    expect(loaded.soundMuted).toBe(true);
    expect(loaded.musicVolume).toBeCloseTo(0.35, 5);
    expect(loaded.musicMuted).toBe(true);
    expect(loaded.upgradeLevels.speed).toBe(4);
    expect(loaded.equippedSkateId).toBe('figure');
    expect(loaded.unlockedSlots).toEqual(['slot_01_first_lantern', 'slot_02_wooden_ramp']);
    expect(loaded.collectedOrbs).toEqual(['orb_1', 'orb_2']);
  });

  it('безопасно откатывается к дефолтному сейву при битом JSON или неизвестной версии', () => {
    const mem = new MemoryStorage();
    const sys = new SaveSystem(mem, 'test.save');

    mem.setItem('test.save', '{broken_json: [1, 2');
    expect(sys.load()).toEqual(createDefaultSave());

    mem.setItem('test.save', JSON.stringify({ version: 999, sparks: 50000 }));
    expect(sys.load()).toEqual(createDefaultSave());
  });

  it('санитизирует NaN, отрицательный баланс, завышенные уровни и несуществующие ID объектов', () => {
    const dirty = sanitizeSaveData({
      version: 1,
      sparks: -9999,
      bestCombo: Number.NaN,
      prestigeLevel: -5,
      soundVolume: 4.5,
      soundMuted: 'invalid',
      musicVolume: -0.9,
      musicMuted: 123,
      upgradeLevels: { speed: 99, jump: -3, spin: 'bad', comboTimer: 5 },
      ownedSkates: ['hockey', 'unknown_rocket_skate'],
      equippedSkateId: 'unowned_crystal',
      unlockedSlots: ['slot_01_first_lantern', 'deleted_slot_id'],
      collectedOrbs: ['orb_1', 'fake_orb'],
    });

    expect(dirty.sparks).toBe(0);
    expect(dirty.bestCombo).toBe(0);
    expect(dirty.prestigeLevel).toBe(0);
    expect(dirty.soundVolume).toBe(1);
    expect(dirty.soundMuted).toBe(false);
    expect(dirty.musicVolume).toBe(0);
    expect(dirty.musicMuted).toBe(false);
    expect(dirty.upgradeLevels.speed).toBe(8);
    expect(dirty.upgradeLevels.jump).toBe(0);
    expect(dirty.upgradeLevels.spin).toBe(0);
    expect(dirty.upgradeLevels.comboTimer).toBe(5);
    expect(dirty.ownedSkates).toContain('yard');
    expect(dirty.ownedSkates).toContain('hockey');
    expect(dirty.ownedSkates).not.toContain('unknown_rocket_skate');
    expect(dirty.equippedSkateId).toBe('yard');
    expect(dirty.unlockedSlots).toEqual(['slot_01_first_lantern']);
    expect(dirty.collectedOrbs).toEqual(['orb_1']);
  });

  it('не падает, если браузер блокирует доступ к localStorage', () => {
    const mem = new MemoryStorage();
    mem.throwOnAccess = true;
    const sys = new SaveSystem(mem, 'test.save');

    expect(sys.save(createDefaultSave())).toBe(false);
    expect(sys.load()).toEqual(createDefaultSave());
    expect(() => sys.clear()).not.toThrow();
  });
});
