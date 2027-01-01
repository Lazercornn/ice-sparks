import { useState } from 'react';
import { DEFAULT_RINKS, DEFAULT_SKATES, DEFAULT_UPGRADES } from '../data/schema';
import {
  calcGlobalIncomeMultiplier,
  calcPassiveIncomePerSec,
  calcPrestigeMultiplier,
  calcRinkProgress,
  getComboTimeoutSec,
  getUpgradeCost,
  getUpgradeMultiplier,
} from '../economy/EconomyFormulas';
import { canActivatePrestige, findNextQuickBuy } from '../economy/ProgressionService';
import { useGameStore } from '../economy/useGameStore';
import type { SaveDataV1, UpgradeSpec } from '../shared/types';
import { useIsTouchDevice } from './TouchControls';

type ShopTab = 'upgrades' | 'skates' | 'rink';

function formatUpgradeEffect(spec: UpgradeSpec, level: number): string {
  if (spec.id === 'comboTimer') {
    return `${getComboTimeoutSec(level).toFixed(2)} с`;
  }
  const pct = Math.round((getUpgradeMultiplier(spec, level) - 1) * 100);
  return `+${pct}%`;
}

/**
 * Полупрозрачная панель «Живого магазина» (glassmorphism) поверх живого 3D-катка:
 * - На узких портретных смартфонах (< 640px) открывается как аккуратная нижняя шторка (56% высоты),
 *   оставляя верхнюю половину пруда и pop-in объектов полностью открытыми.
 * - На горизонтальных смартфонах и ПК открывается как компактная правая боковая панель с крупной кнопкой «✕ Закрыть».
 */
export function ShopDrawer() {
  const [tab, setTab] = useState<ShopTab>('rink');
  const isTouch = useIsTouchDevice();

  const gameStarted = useGameStore((s) => s.gameStarted);
  const paused = useGameStore((s) => s.paused);
  const shopOpen = useGameStore((s) => s.shopOpen);
  const setShopOpen = useGameStore((s) => s.setShopOpen);
  const setPrestigeModalOpen = useGameStore((s) => s.setPrestigeModalOpen);

  const sparks = useGameStore((s) => s.sparks);
  const prestigeLevel = useGameStore((s) => s.prestigeLevel);
  const upgradeLevels = useGameStore((s) => s.upgradeLevels);
  const ownedSkates = useGameStore((s) => s.ownedSkates);
  const equippedSkateId = useGameStore((s) => s.equippedSkateId);
  const unlockedSlots = useGameStore((s) => s.unlockedSlots);
  const collectedOrbs = useGameStore((s) => s.collectedOrbs);
  const bestCombo = useGameStore((s) => s.bestCombo);
  const learnedJump = useGameStore((s) => s.learnedJump);
  const learnedBrake = useGameStore((s) => s.learnedBrake);
  const learnedSpin = useGameStore((s) => s.learnedSpin);
  const soundVolume = useGameStore((s) => s.soundVolume);
  const soundMuted = useGameStore((s) => s.soundMuted);
  const musicVolume = useGameStore((s) => s.musicVolume);
  const musicMuted = useGameStore((s) => s.musicMuted);

  const buyUpgrade = useGameStore((s) => s.buyUpgrade);
  const buyOrEquipSkate = useGameStore((s) => s.buyOrEquipSkate);
  const buySlot = useGameStore((s) => s.buySlot);
  const quickBuyNext = useGameStore((s) => s.quickBuyNext);

  if (!gameStarted || paused || !shopOpen) return null;

  const rink = DEFAULT_RINKS.rinks[0]!;
  const progressPct = Math.round(calcRinkProgress(unlockedSlots, rink) * 100);
  const incomeMult = calcGlobalIncomeMultiplier(equippedSkateId, unlockedSlots, rink, prestigeLevel);
  const passive = calcPassiveIncomePerSec(equippedSkateId, unlockedSlots, rink, prestigeLevel);

  const snap: SaveDataV1 = {
    version: 1,
    sparks,
    bestCombo,
    prestigeLevel,
    upgradeLevels,
    ownedSkates,
    equippedSkateId,
    unlockedSlots,
    collectedOrbs,
    learnedJump,
    learnedBrake,
    learnedSpin,
    soundVolume,
    soundMuted,
    musicVolume,
    musicMuted,
  };
  const quickBuy = findNextQuickBuy(snap);
  const prestigeReady = canActivatePrestige(snap);

  return (
    <aside className="pointer-events-auto absolute inset-x-2.5 bottom-2.5 z-30 flex h-[56dvh] flex-col overflow-hidden rounded-3xl border border-white/20 bg-slate-950/72 text-white shadow-2xl backdrop-blur-xl sm:inset-x-auto sm:bottom-2.5 sm:right-2.5 sm:top-2.5 sm:h-auto sm:w-80 md:bottom-4 md:right-4 md:top-4 md:w-92">
      {/* Шапка магазина */}
      <div className="border-b border-white/15 px-3.5 pb-2.5 pt-3 sm:px-4 sm:pb-3 sm:pt-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-sm font-extrabold tracking-wide text-white sm:text-base">
                Мастерская праздника
              </h2>
              {prestigeLevel > 0 && (
                <span className="shrink-0 rounded-full border border-emerald-300/40 bg-emerald-400/15 px-2 py-0.5 text-[10px] font-extrabold text-emerald-200">
                  ★ Ур. {prestigeLevel}
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-300">
              Доход <span className="font-bold text-amber-300">×{incomeMult.toFixed(2)}</span>
              {passive > 0 ? ` · уют +${passive}/с` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShopOpen(false)}
            aria-label="Закрыть магазин"
            className="shrink-0 rounded-xl border border-white/25 bg-white/15 px-3.5 py-2 text-xs font-extrabold text-white shadow hover:bg-white/25 active:scale-95"
          >
            ✕ Закрыть
          </button>
        </div>

        {/* Кнопка Престижа «Звёздный лёд» при 100% застройки */}
        {prestigeReady && (
          <button
            type="button"
            onClick={() => setPrestigeModalOpen(true)}
            className="mt-2 flex w-full items-center justify-between rounded-xl border border-emerald-300/75 bg-gradient-to-r from-emerald-500/30 via-teal-400/25 to-cyan-400/30 px-3 py-1.5 text-left text-xs text-emerald-100 shadow-lg transition hover:brightness-110"
          >
            <div className="min-w-0 pr-2">
              <div className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-200">
                ★ Престиж открыт (100%)
              </div>
              <div className="truncate font-bold text-white">Звёздный лёд (+100% к доходу)</div>
            </div>
            <span className="shrink-0 rounded-lg bg-emerald-300 px-2.5 py-1 font-black text-slate-950">
              ×{calcPrestigeMultiplier(prestigeLevel + 1)}
            </span>
          </button>
        )}

        {/* Быстрая покупка */}
        {quickBuy && (
          <button
            type="button"
            disabled={!quickBuy.affordable}
            onClick={() => quickBuyNext()}
            className={`mt-2 flex w-full items-center justify-between rounded-xl border px-3 py-1.5 text-left text-xs transition ${
              quickBuy.affordable
                ? 'border-amber-300/65 bg-amber-400/20 text-amber-100 hover:bg-amber-400/30'
                : 'cursor-not-allowed border-white/10 bg-white/5 text-slate-400'
            }`}
          >
            <div className="min-w-0 pr-2">
              <div className="text-[10px] font-bold uppercase tracking-wider opacity-80">
                {isTouch ? 'Быстрая покупка' : 'Быстрая покупка [B / E]'}
              </div>
              <div className="truncate font-semibold">{quickBuy.name}</div>
            </div>
            <span className="shrink-0 rounded-lg bg-slate-950/45 px-2 py-1 font-extrabold tabular-nums">
              ✦ {quickBuy.cost.toLocaleString('ru-RU')}
            </span>
          </button>
        )}

        {/* 3 вкладки */}
        <div className="mt-2.5 grid grid-cols-3 gap-1.5 rounded-xl bg-slate-900/60 p-1 text-xs font-bold">
          {(
            [
              ['upgrades', 'Навыки'],
              ['skates', 'Коньки'],
              ['rink', `Участок ${progressPct}%`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`rounded-lg py-1.5 transition ${
                tab === id ? 'bg-white/20 text-white shadow' : 'text-slate-300 hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Список элементов выбранной вкладки (плавный вертикальный скролл на тач-экранах) */}
      <div className="touch-scroll-y flex-1 space-y-2 overflow-y-auto px-3 py-2.5 sm:px-3.5 sm:py-3">
        {tab === 'upgrades' &&
          DEFAULT_UPGRADES.upgrades.map((up) => {
            const level = upgradeLevels[up.id] ?? 0;
            const maxed = level >= up.maxLevel;
            const cost = getUpgradeCost(up, level);
            const canBuy = !maxed && sparks >= cost;

            return (
              <div
                key={up.id}
                className="rounded-2xl border border-white/15 bg-white/8 p-2.5 transition hover:border-white/25 sm:p-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-white">{up.name}</div>
                    <div className="text-[11px] text-slate-300">{up.description}</div>
                  </div>
                  <span className="shrink-0 rounded-md bg-cyan-400/15 px-2 py-0.5 text-[11px] font-bold text-cyan-200">
                    Ур. {level}/{up.maxLevel}
                  </span>
                </div>

                <div className="mt-2 flex gap-1">
                  {Array.from({ length: up.maxLevel }, (_, idx) => (
                    <span
                      key={idx}
                      className={`h-1.5 flex-1 rounded-full ${idx < level ? 'bg-cyan-300' : 'bg-white/15'}`}
                    />
                  ))}
                </div>

                <div className="mt-2 flex items-center justify-between text-xs">
                  <span className="text-slate-300">
                    Эффект: <b className="text-white">{formatUpgradeEffect(up, level)}</b>
                    {!maxed && (
                      <span className="text-emerald-300"> → {formatUpgradeEffect(up, level + 1)}</span>
                    )}
                  </span>
                  <button
                    type="button"
                    disabled={!canBuy}
                    onClick={() => buyUpgrade(up.id)}
                    className={`rounded-xl px-3 py-1.5 font-bold tabular-nums transition ${
                      maxed
                        ? 'bg-emerald-500/20 text-emerald-200'
                        : canBuy
                          ? 'bg-amber-400 text-slate-950 hover:bg-amber-300'
                          : 'cursor-not-allowed bg-white/10 text-slate-400'
                    }`}
                  >
                    {maxed ? 'Макс.' : `✦ ${cost.toLocaleString('ru-RU')}`}
                  </button>
                </div>
              </div>
            );
          })}

        {tab === 'skates' &&
          DEFAULT_SKATES.skates.map((sk) => {
            const owned = ownedSkates.includes(sk.id);
            const equipped = equippedSkateId === sk.id;
            const canBuy = !owned && sparks >= sk.cost;

            return (
              <div
                key={sk.id}
                className={`rounded-2xl border p-2.5 transition sm:p-3 ${
                  equipped
                    ? 'border-amber-300/60 bg-amber-400/12'
                    : 'border-white/15 bg-white/8 hover:border-white/25'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span
                      className="h-5 w-5 shrink-0 rounded-full border border-white/40 shadow"
                      style={{ backgroundColor: sk.trailColor, boxShadow: `0 0 10px ${sk.trailColor}` }}
                    />
                    <div>
                      <div className="text-sm font-bold text-white">
                        {sk.tier}. {sk.name}
                      </div>
                      <div className="text-[11px] text-slate-300">{sk.description}</div>
                    </div>
                  </div>
                  <span className="shrink-0 rounded-lg bg-amber-400/20 px-2 py-0.5 text-xs font-extrabold text-amber-200">
                    ×{sk.multiplier}
                  </span>
                </div>

                <div className="mt-2 flex items-center justify-end">
                  <button
                    type="button"
                    disabled={equipped || (!owned && !canBuy)}
                    onClick={() => buyOrEquipSkate(sk.id)}
                    className={`rounded-xl px-3.5 py-1.5 text-xs font-bold tabular-nums transition ${
                      equipped
                        ? 'bg-emerald-500/25 text-emerald-200'
                        : owned
                          ? 'bg-white/20 text-white hover:bg-white/30'
                          : canBuy
                            ? 'bg-amber-400 text-slate-950 hover:bg-amber-300'
                            : 'cursor-not-allowed bg-white/10 text-slate-400'
                    }`}
                  >
                    {equipped ? 'Надето ✓' : owned ? 'Надеть' : `✦ ${sk.cost.toLocaleString('ru-RU')}`}
                  </button>
                </div>
              </div>
            );
          })}

        {tab === 'rink' && (
          <>
            <div className="mb-2 rounded-2xl border border-white/15 bg-slate-900/55 p-2.5 sm:p-3">
              <div className="flex items-center justify-between text-xs font-bold">
                <span>{rink.name}</span>
                <span className="text-amber-300">
                  {unlockedSlots.length} / {rink.slots.length} ({progressPct}%)
                </span>
              </div>
              <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-white/15">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-sky-400 via-amber-300 to-emerald-300 transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              {progressPct === 100 && (
                <div className="mt-2.5 space-y-2">
                  <div className="text-center text-xs font-extrabold text-emerald-300">
                    ✦ Фестиваль зажжён на 100%! Салют и северное сияние над прудом! ✦
                  </div>
                  <button
                    type="button"
                    onClick={() => setPrestigeModalOpen(true)}
                    className="w-full rounded-xl bg-gradient-to-r from-emerald-300 via-teal-300 to-cyan-300 py-2 text-xs font-black text-slate-950 shadow transition hover:brightness-105"
                  >
                    ★ Престиж: «Звёздный лёд» (+100% к доходу)
                  </button>
                </div>
              )}
            </div>

            {rink.slots.map((slot) => {
              const unlocked = unlockedSlots.includes(slot.id);
              const canBuy = !unlocked && sparks >= slot.cost;

              return (
                <div
                  key={slot.id}
                  className={`rounded-2xl border p-2.5 transition sm:p-3 ${
                    unlocked
                      ? 'border-emerald-300/35 bg-emerald-500/10'
                      : 'border-white/15 bg-white/8 hover:border-white/25'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-bold text-white">
                        {slot.order}. {slot.name}
                      </div>
                      <div className="text-[11px] text-slate-300">{slot.description}</div>
                    </div>
                    {unlocked && (
                      <span className="shrink-0 rounded-md bg-emerald-400/20 px-2 py-0.5 text-[11px] font-bold text-emerald-200">
                        Готово ✓
                      </span>
                    )}
                  </div>

                  <div className="mt-2 flex items-center justify-between gap-2">
                    <span className="rounded-lg border border-sky-300/30 bg-sky-400/10 px-2 py-0.5 text-[11px] font-semibold text-sky-200">
                      {slot.synergyTag}
                    </span>

                    {!unlocked && (
                      <button
                        type="button"
                        disabled={!canBuy}
                        onClick={() => buySlot(slot.id)}
                        className={`shrink-0 rounded-xl px-3 py-1.5 text-xs font-bold tabular-nums transition ${
                          canBuy
                            ? 'bg-amber-400 text-slate-950 hover:bg-amber-300'
                            : 'cursor-not-allowed bg-white/10 text-slate-400'
                        }`}
                      >
                        ✦ {slot.cost.toLocaleString('ru-RU')}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </>
        )}
      </div>
    </aside>
  );
}
