import { useEffect, useRef } from 'react';
import { gameBus } from '../core/gameBus';
import { DEFAULT_RINKS } from '../data/schema';
import {
  calcGlobalIncomeMultiplier,
  calcPassiveIncomePerSec,
  calcPrestigeMultiplier,
  calcRinkProgress,
} from '../economy/EconomyFormulas';
import { findNextQuickBuy } from '../economy/ProgressionService';
import { useGameStore } from '../economy/useGameStore';
import { clamp } from '../shared/math';
import type { SaveDataV1 } from '../shared/types';
import { useIsTouchDevice } from './TouchControls';
import { useViewportMode } from './useViewportMode';

function Keycap({ children }: { children: string }) {
  return (
    <span className="inline-flex min-w-6 items-center justify-center rounded-md border border-white/40 bg-white/15 px-1.5 py-0.5 text-[11px] font-semibold text-white shadow-sm">
      {children}
    </span>
  );
}

/** Укорачивает длинные названия апгрейдов для компактной мобильной кнопки быстрой покупки. */
function shortenQuickBuyTitle(raw: string): string {
  return raw
    .replace(/^Коньки\s+/u, '')
    .replace(/\s*\(\d+\/\d+\)$/u, '')
    .trim();
}

/**
 * Основной HUD:
 * - Desktop (≥ 640px и > 500px): классическая раскладка по углам с подсказками и микро-целью.
 * - Portrait (< 640px): непересекающаяся flex-шапка с safe-area отступами и компактной 2-строчной кнопкой быстрой покупки.
 * - Landscape (max-height: 500px): однострочный компактный режим (-15..20% шрифт и паддинги) для максимального обзора катка.
 */
export function HUD() {
  const isTouch = useIsTouchDevice();
  const mode = useViewportMode();

  const gameStarted = useGameStore((s) => s.gameStarted);
  const sparks = useGameStore((s) => s.sparks);
  const bestCombo = useGameStore((s) => s.bestCombo);
  const prestigeLevel = useGameStore((s) => s.prestigeLevel);
  const upgradeLevels = useGameStore((s) => s.upgradeLevels);
  const ownedSkates = useGameStore((s) => s.ownedSkates);
  const equippedSkateId = useGameStore((s) => s.equippedSkateId);
  const unlockedSlots = useGameStore((s) => s.unlockedSlots);
  const collectedOrbs = useGameStore((s) => s.collectedOrbs);
  const soundVolume = useGameStore((s) => s.soundVolume);
  const soundMuted = useGameStore((s) => s.soundMuted);
  const musicVolume = useGameStore((s) => s.musicVolume);
  const musicMuted = useGameStore((s) => s.musicMuted);

  const shopOpen = useGameStore((s) => s.shopOpen);
  const toggleShop = useGameStore((s) => s.toggleShop);
  const togglePaused = useGameStore((s) => s.togglePaused);
  const quickBuyNext = useGameStore((s) => s.quickBuyNext);

  const audioUnlocked = useGameStore((s) => s.audioUnlocked);
  const learnedJump = useGameStore((s) => s.learnedJump);
  const learnedBrake = useGameStore((s) => s.learnedBrake);
  const learnedSpin = useGameStore((s) => s.learnedSpin);

  const airborneRef = useRef(false);
  const modeRef = useRef(mode);
  modeRef.current = mode;

  const cometPillRef = useRef<HTMLDivElement>(null);
  const cometArrowRef = useRef<HTMLSpanElement>(null);
  const cometTextRef = useRef<HTMLSpanElement>(null);
  const cometBoostRef = useRef<HTMLDivElement>(null);
  const cometBoostTextRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const offs = [
      gameBus.on('audio:unlocked', ({ ok }) => useGameStore.getState().setAudioUnlocked(ok)),
      gameBus.on('skater:jump', () => {
        airborneRef.current = true;
        useGameStore.getState().markJump();
      }),
      gameBus.on('skater:land', () => {
        airborneRef.current = false;
      }),
      gameBus.on('skater:grindStart', () => {
        airborneRef.current = false;
      }),
      gameBus.on('skater:brakeStart', () => useGameStore.getState().markBrake()),
      gameBus.on('skater:spin', () => useGameStore.getState().markSpin()),
      gameBus.on('combo:banked', ({ sparks: earned }) => useGameStore.getState().addSparks(earned, earned)),
      gameBus.on('orb:collected', ({ orbId, sparks: orbSparks }) => {
        useGameStore.getState().collectOrb(orbId, orbSparks);
      }),
      gameBus.on('comet:claimed', ({ sparks: cometSparks }) => {
        useGameStore.getState().addSparks(cometSparks);
      }),
      gameBus.on('comet:hud', (ch) => {
        const pill = cometPillRef.current;
        const curMode = modeRef.current;
        if (pill) {
          if (ch.active) {
            pill.style.opacity = '1';
            if (ch.offscreen) {
              const cx = clamp(ch.ndcX, -1, 1);
              const cy = clamp(ch.ndcY, -1, 1);
              let leftPct = 50 + cx * 38;
              const topPct = clamp(50 - cy * 32, curMode === 'landscape' ? 16 : 18, 84);
              // Не заходим в верхний центральный коридор, где живёт стек ComboHUD + оценка приземления.
              if (topPct < 38 && Math.abs(leftPct - 50) < 28) {
                leftPct = cx >= 0 ? 78 : 22;
              }
              const angleDeg = (Math.atan2(-ch.ndcY, ch.ndcX) * 180) / Math.PI;
              pill.style.left = `${leftPct.toFixed(1)}%`;
              pill.style.top = `${topPct.toFixed(1)}%`;
              if (cometArrowRef.current) {
                cometArrowRef.current.style.display = 'inline-block';
                cometArrowRef.current.style.transform = `rotate(${angleDeg.toFixed(1)}deg)`;
              }
              if (cometTextRef.current) {
                cometTextRef.current.textContent = `☄ Комета · ${Math.ceil(ch.timeLeft)}с`;
              }
            } else {
              pill.style.left = '50%';
              pill.style.top = curMode === 'landscape' ? '85%' : '82%';
              if (cometArrowRef.current) {
                cometArrowRef.current.style.display = 'none';
              }
              if (cometTextRef.current) {
                cometTextRef.current.textContent =
                  curMode === 'desktop'
                    ? `☄ Зона кометы (${Math.ceil(ch.timeLeft)}с) — прыгни в круге!`
                    : `☄ Зона кометы · ${Math.ceil(ch.timeLeft)}с`;
              }
            }
          } else {
            pill.style.opacity = '0';
          }
        }

        const boostEl = cometBoostRef.current;
        if (boostEl) {
          if (ch.boostRemainingSec > 0.05) {
            boostEl.style.display = 'inline-flex';
            boostEl.style.opacity = '1';
            if (cometBoostTextRef.current) {
              cometBoostTextRef.current.textContent =
                curMode === 'desktop'
                  ? `☄ Буст кометы +2× · ${ch.boostRemainingSec.toFixed(1)}с`
                  : `☄ +2× · ${Math.ceil(ch.boostRemainingSec)}с`;
            }
          } else {
            boostEl.style.opacity = '0';
            boostEl.style.display = 'none';
          }
        }
      }),
    ];

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      const s = useGameStore.getState();
      if (!s.gameStarted) return;

      if (e.code === 'Escape') {
        e.preventDefault();
        if (s.prestigeModalOpen) {
          s.setPrestigeModalOpen(false);
        } else if (s.shopOpen) {
          s.setShopOpen(false);
        } else {
          s.togglePaused();
        }
        return;
      }

      if (s.paused || s.prestigeModalOpen) return;

      if (e.code === 'KeyB') {
        e.preventDefault();
        s.quickBuyNext();
      } else if (e.code === 'KeyE') {
        if (!airborneRef.current || s.shopOpen) {
          s.quickBuyNext();
        }
      } else if (e.code === 'Tab') {
        e.preventDefault();
        s.toggleShop();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      offs.forEach((off) => off());
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  if (!gameStarted) return null;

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
  const shortQuickBuy = quickBuy ? shortenQuickBuyTitle(quickBuy.name) : '';

  const shopBtnHighlight =
    progressPct === 100
      ? 'animate-pulse border-emerald-300/85 bg-emerald-500/35 hover:bg-emerald-500/45'
      : quickBuy?.affordable
        ? 'animate-pulse border-amber-300/80 bg-amber-500/35 hover:bg-amber-500/45'
        : 'border-white/25 bg-slate-950/60 hover:bg-slate-950/75';

  let microGoal = 'Прокатись по дуге впереди и собери стартовые Искры';
  if (collectedOrbs.length >= 3 && unlockedSlots.length === 0) {
    microGoal = isTouch
      ? 'Открой Магазин, чтобы зажечь Первый фонарь или улучшить коньки'
      : 'Нажми [B] или открой Магазин, чтобы зажечь Первый фонарь или улучшить коньки';
  } else if (unlockedSlots.length > 0 && unlockedSlots.length < 2) {
    microGoal = 'Накопи 180 Искр на Деревянный трамплин для прыжков 360°';
  } else if (unlockedSlots.length >= 2 && progressPct < 100) {
    microGoal = `Укрась «${rink.name}» до 100%, чтобы запустить салют и северное сияние`;
  } else if (progressPct === 100) {
    microGoal = 'Фестиваль сияет на 100%! Открой Магазин для перехода на «Звёздный лёд» (+100%)!';
  }

  return (
    <div className="pointer-events-none absolute inset-0 select-none">
      {/* ---------------- РЕЖИМ 1: МОБИЛЬНЫЙ ЛАНДШАФТ (max-height: 500px, строго 1 компактная строка) ---------------- */}
      {mode === 'landscape' && (
        <header
          data-testid="hud-top-landscape"
          style={{
            paddingTop: 'calc(env(safe-area-inset-top, 0px) + 6px)',
            paddingLeft: 'calc(env(safe-area-inset-left, 0px) + 10px)',
            paddingRight: 'calc(env(safe-area-inset-right, 0px) + 10px)',
          }}
          className="flex w-full items-center justify-between gap-2"
        >
          {/* Слева в одну линию: Пруд · % и Искры */}
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="shrink-0 rounded-full border border-white/25 bg-slate-950/60 px-2 py-0.5 text-[10px] font-bold text-amber-200 backdrop-blur-sm">
              Пруд · {progressPct}%
            </span>
            {prestigeLevel > 0 && (
              <span className="shrink-0 rounded-full border border-emerald-300/50 bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-extrabold text-emerald-200 backdrop-blur-sm">
                ★×{calcPrestigeMultiplier(prestigeLevel)}
              </span>
            )}
            <div className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-white/20 bg-slate-950/65 px-2.5 py-1 text-white shadow backdrop-blur-md">
              <span className="text-xs leading-none text-amber-300">✦</span>
              <span className="text-xs font-black leading-none tabular-nums">
                {sparks.toLocaleString('ru-RU')}
              </span>
              <span className="text-[10px] font-bold leading-none text-amber-300">×{incomeMult.toFixed(1)}</span>
              {passive > 0 && (
                <span className="text-[9px] font-semibold leading-none text-emerald-300">+{passive}/с</span>
              )}
            </div>

            <div
              ref={cometBoostRef}
              style={{ opacity: 0, display: 'none' }}
              className="shrink-0 items-center rounded-full border border-cyan-300/70 bg-cyan-500/25 px-2 py-0.5 text-[10px] font-extrabold text-cyan-100 backdrop-blur-md"
            >
              <span ref={cometBoostTextRef}>☄ +2×</span>
            </div>
          </div>

          {/* Справа в одну линию: Быстрая покупка, Пауза, Магазин */}
          {!shopOpen && (
            <div className="pointer-events-auto flex shrink-0 items-center gap-1.5">
              {quickBuy && (
                <button
                  type="button"
                  data-testid="hud-quick-buy"
                  disabled={!quickBuy.affordable}
                  onClick={() => quickBuyNext()}
                  className={`flex items-center gap-1.5 rounded-xl border px-2 py-1 text-[10px] font-bold shadow backdrop-blur-md transition ${
                    quickBuy.affordable
                      ? 'border-amber-300/75 bg-slate-950/75 text-amber-200 hover:bg-slate-900/90'
                      : 'cursor-not-allowed border-white/15 bg-slate-950/50 text-slate-400'
                  }`}
                >
                  <span className="max-w-22 truncate">{shortQuickBuy}</span>
                  <span className="shrink-0 font-extrabold tabular-nums">
                    ✦ {quickBuy.cost.toLocaleString('ru-RU')}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => togglePaused()}
                aria-label="Пауза"
                className="rounded-xl border border-white/25 bg-slate-950/65 px-2.5 py-1 text-[11px] font-bold text-slate-100 shadow backdrop-blur-md transition hover:bg-slate-950/85"
              >
                Пауза
              </button>

              <button
                type="button"
                onClick={() => toggleShop()}
                className={`rounded-xl border px-2.5 py-1 text-[11px] font-extrabold text-white shadow backdrop-blur-md transition ${shopBtnHighlight}`}
              >
                Магазин
              </button>
            </div>
          )}
        </header>
      )}

      {/* ---------------- РЕЖИМ 2: МОБИЛЬНЫЙ ПОРТРЕТ (< 640px, компактные колонки без пересечения) ---------------- */}
      {mode === 'portrait' && (
        <header
          data-testid="hud-top-portrait"
          style={{
            paddingTop: 'calc(env(safe-area-inset-top, 0px) + 10px)',
            paddingLeft: 'calc(env(safe-area-inset-left, 0px) + 10px)',
            paddingRight: 'calc(env(safe-area-inset-right, 0px) + 10px)',
          }}
          className="flex w-full items-start justify-between gap-2"
        >
          {/* Левая колонка: Пруд · % и счётчик Искр */}
          <div className="flex min-w-0 max-w-[47%] flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-1">
              <span className="truncate rounded-full border border-white/25 bg-slate-950/55 px-2 py-0.5 text-[11px] font-bold text-amber-200 backdrop-blur-sm">
                Пруд · {progressPct}%
              </span>
              {prestigeLevel > 0 && (
                <span className="shrink-0 rounded-full border border-emerald-300/50 bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-extrabold text-emerald-200 backdrop-blur-sm">
                  ★×{calcPrestigeMultiplier(prestigeLevel)}
                </span>
              )}
            </div>

            <div
              data-testid="hud-sparks-pill"
              className="inline-flex w-fit max-w-full items-center gap-1.5 rounded-2xl border border-white/20 bg-slate-950/60 px-2.5 py-1.5 text-white shadow-lg backdrop-blur-md"
            >
              <span className="text-sm leading-none text-amber-300">✦</span>
              <div className="flex min-w-0 items-baseline gap-1.5">
                <span className="truncate text-base font-black leading-tight tabular-nums">
                  {sparks.toLocaleString('ru-RU')}
                </span>
                <span className="shrink-0 text-[11px] font-bold text-amber-300">×{incomeMult.toFixed(1)}</span>
                {passive > 0 && <span className="shrink-0 text-[10px] text-emerald-300">+{passive}/с</span>}
              </div>
            </div>

            <div
              ref={cometBoostRef}
              style={{ opacity: 0, display: 'none' }}
              className="w-fit items-center rounded-full border border-cyan-300/70 bg-cyan-500/25 px-2 py-0.5 text-[10px] font-extrabold text-cyan-100 shadow backdrop-blur-md"
            >
              <span ref={cometBoostTextRef}>☄ +2×</span>
            </div>
          </div>

          {/* Правая колонка: Пауза + Магазин и компактная 2-строчная Быстрая покупка */}
          {!shopOpen && (
            <div className="pointer-events-auto flex min-w-0 max-w-[51%] flex-col items-end gap-1.5">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => togglePaused()}
                  aria-label="Пауза"
                  className="rounded-xl border border-white/25 bg-slate-950/60 px-2.5 py-1.5 text-xs font-bold text-slate-100 shadow-lg backdrop-blur-md transition hover:bg-slate-950/80"
                >
                  Пауза
                </button>
                <button
                  type="button"
                  onClick={() => toggleShop()}
                  className={`rounded-xl border px-3 py-1.5 text-xs font-extrabold text-white shadow-lg backdrop-blur-md transition ${shopBtnHighlight}`}
                >
                  Магазин
                </button>
              </div>

              {quickBuy && (
                <button
                  type="button"
                  data-testid="hud-quick-buy"
                  disabled={!quickBuy.affordable}
                  onClick={() => quickBuyNext()}
                  className={`flex max-w-40 flex-col items-end rounded-xl border px-2.5 py-1 text-right leading-tight shadow-lg backdrop-blur-md transition ${
                    quickBuy.affordable
                      ? 'border-amber-300/75 bg-slate-950/75 text-amber-200 hover:bg-slate-900/90'
                      : 'cursor-not-allowed border-white/15 bg-slate-950/45 text-slate-400'
                  }`}
                >
                  <span className="max-w-35 truncate text-[10px] font-semibold opacity-90">{shortQuickBuy}</span>
                  <span className="text-[11px] font-extrabold tabular-nums">
                    ✦ {quickBuy.cost.toLocaleString('ru-RU')}
                  </span>
                </button>
              )}
            </div>
          )}
        </header>
      )}

      {/* ---------------- РЕЖИМ 3: ДЕСКТОП (≥ 640px и > 500px — раскладка ПК без изменений) ---------------- */}
      {mode === 'desktop' && (
        <>
          <div className="absolute left-5 top-4 flex max-w-xs flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="hidden text-lg font-extrabold tracking-wide text-white drop-shadow-[0_2px_6px_rgba(20,30,60,0.6)] lg:inline">
                Ледяные Искры
              </span>
              <span className="rounded-full border border-white/25 bg-slate-950/50 px-2.5 py-0.5 text-xs font-bold text-amber-200 backdrop-blur-sm">
                {rink.name} · {progressPct}%
              </span>
              {prestigeLevel > 0 && (
                <span className="rounded-full border border-emerald-300/50 bg-emerald-500/20 px-2.5 py-0.5 text-xs font-extrabold text-emerald-200 backdrop-blur-sm">
                  ★ Звёздный лёд ×{calcPrestigeMultiplier(prestigeLevel)}
                </span>
              )}
            </div>

            <div
              data-testid="hud-sparks-pill"
              className="inline-flex w-fit items-center gap-3 rounded-2xl border border-white/20 bg-slate-950/55 px-4 py-2 text-white shadow-lg backdrop-blur-md"
            >
              <span className="text-xl leading-none text-amber-300">✦</span>
              <div className="flex flex-col">
                <div className="flex items-baseline gap-2">
                  <span className="text-xl font-black leading-tight tabular-nums">
                    {sparks.toLocaleString('ru-RU')}
                  </span>
                  <span className="text-xs font-bold text-amber-300">×{incomeMult.toFixed(1)}</span>
                  {passive > 0 && <span className="text-[11px] text-emerald-300">+{passive}/с</span>}
                </div>
                <span className="text-[11px] font-medium text-slate-300">
                  Искр{bestCombo > 0 ? ` · рекорд ${bestCombo.toLocaleString('ru-RU')}` : ''}
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-white/15 bg-slate-950/40 px-3 py-1.5 text-xs text-slate-100 backdrop-blur-sm">
              {microGoal}
            </div>

            <div
              ref={cometBoostRef}
              style={{ opacity: 0, display: 'none' }}
              className="w-fit items-center gap-1.5 rounded-full border border-cyan-300/70 bg-cyan-500/25 px-3 py-1 text-xs font-extrabold text-cyan-100 shadow-lg backdrop-blur-md transition-opacity duration-150"
            >
              <span ref={cometBoostTextRef}>☄ Буст кометы +2×</span>
            </div>
          </div>

          {!shopOpen && (
            <div className="pointer-events-auto absolute right-5 top-4 flex flex-col items-end gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => togglePaused()}
                  aria-label="Пауза"
                  className="flex items-center gap-1.5 rounded-2xl border border-white/25 bg-slate-950/60 px-3 py-2.5 text-xs font-bold text-slate-100 shadow-xl backdrop-blur-md transition hover:bg-slate-950/80"
                >
                  <span>Пауза</span>
                  {!isTouch && <Keycap>Esc</Keycap>}
                </button>

                <button
                  type="button"
                  onClick={() => toggleShop()}
                  className={`flex items-center gap-2 rounded-2xl border px-4 py-2.5 text-sm font-extrabold text-white shadow-xl backdrop-blur-md transition ${shopBtnHighlight}`}
                >
                  <span>Магазин</span>
                  {!isTouch && <Keycap>Tab</Keycap>}
                </button>
              </div>

              {quickBuy && (
                <button
                  type="button"
                  data-testid="hud-quick-buy"
                  disabled={!quickBuy.affordable}
                  onClick={() => quickBuyNext()}
                  className={`flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-bold shadow-lg backdrop-blur-md transition ${
                    quickBuy.affordable
                      ? 'border-amber-300/70 bg-slate-950/70 text-amber-200 hover:bg-slate-900/85'
                      : 'cursor-not-allowed border-white/15 bg-slate-950/45 text-slate-400'
                  }`}
                >
                  {!isTouch && <Keycap>B</Keycap>}
                  <span className="max-w-44 truncate">{quickBuy.name}</span>
                  <span className="tabular-nums">✦ {quickBuy.cost.toLocaleString('ru-RU')}</span>
                </button>
              )}
            </div>
          )}
        </>
      )}

      {/* Краевой/экранный индикатор «Ледяной кометы» (обновляется через ref без ре-рендеров) */}
      <div
        ref={cometPillRef}
        style={{ opacity: 0, left: '50%', top: '82%' }}
        className="absolute z-20 flex max-w-[56vw] -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 rounded-full border border-cyan-300/80 bg-slate-950/75 px-3 py-1 text-[11px] font-extrabold text-cyan-100 shadow-[0_0_20px_rgba(34,211,238,0.45)] backdrop-blur-md transition-opacity duration-150 sm:max-w-none sm:gap-2 sm:px-3.5 sm:py-1.5 sm:text-xs"
      >
        <span ref={cometTextRef} className="truncate">
          ☄ Комета
        </span>
        <span ref={cometArrowRef} className="shrink-0 text-sm leading-none text-amber-300">
          ➤
        </span>
      </div>

      {!isTouch && !audioUnlocked && (
        <div className="absolute bottom-18 left-1/2 -translate-x-1/2 rounded-full bg-slate-900/45 px-4 py-1 text-xs text-white/90 backdrop-blur-sm">
          Нажмите любую клавишу, чтобы включить звук
        </div>
      )}

      {/* Нижняя строка самоисчезающих клавиатурных подсказок (скрыта на сенсорных экранах) */}
      {!isTouch && (
        <div className="absolute bottom-4 left-1/2 flex -translate-x-1/2 flex-wrap items-center justify-center gap-x-4 gap-y-1.5 rounded-2xl bg-slate-950/40 px-4 py-2 text-xs text-white/90 backdrop-blur-sm">
          <span className="flex items-center gap-1">
            <Keycap>W</Keycap>
            <Keycap>A</Keycap>
            <Keycap>S</Keycap>
            <Keycap>D</Keycap>
            <span className="ml-1">катиться</span>
          </span>
          {learnedJump < 2 && (
            <span className="flex items-center gap-1">
              <Keycap>Пробел</Keycap>
              <span>прыжок / гринд</span>
            </span>
          )}
          {learnedSpin < 2 && (
            <span className="flex items-center gap-1">
              <Keycap>Q</Keycap>
              <Keycap>E</Keycap>
              <span>или A/D — вращение</span>
            </span>
          )}
          {learnedBrake < 2 && (
            <span className="flex items-center gap-1">
              <Keycap>Shift</Keycap>
              <span>торможение</span>
            </span>
          )}
          <span className="flex items-center gap-1 text-white/65">
            <Keycap>B</Keycap>
            <span>покупка</span>
          </span>
          <span className="flex items-center gap-1 text-white/65">
            <Keycap>Esc</Keycap>
            <span>пауза</span>
          </span>
        </div>
      )}
    </div>
  );
}
