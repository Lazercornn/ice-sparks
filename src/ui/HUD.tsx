import { useEffect, useRef } from 'react';
import { gameBus } from '../core/gameBus';
import { DEFAULT_RINKS } from '../data/schema';
import {
  calcGlobalIncomeMultiplier,
  calcPassiveIncomePerSec,
  calcRinkProgress,
} from '../economy/EconomyFormulas';
import { findNextQuickBuy } from '../economy/ProgressionService';
import { useGameStore } from '../economy/useGameStore';
import type { SaveDataV1 } from '../shared/types';

function Keycap({ children }: { children: string }) {
  return (
    <span className="inline-flex min-w-6 items-center justify-center rounded-md border border-white/40 bg-white/15 px-1.5 py-0.5 text-[11px] font-semibold text-white shadow-sm">
      {children}
    </span>
  );
}

/** Основной HUD: баланс Искр, прогресс участка, кнопки Магазина и Быстрой покупки [B/E], подсказки. */
export function HUD() {
  const sparks = useGameStore((s) => s.sparks);
  const bestCombo = useGameStore((s) => s.bestCombo);
  const upgradeLevels = useGameStore((s) => s.upgradeLevels);
  const ownedSkates = useGameStore((s) => s.ownedSkates);
  const equippedSkateId = useGameStore((s) => s.equippedSkateId);
  const unlockedSlots = useGameStore((s) => s.unlockedSlots);
  const collectedOrbs = useGameStore((s) => s.collectedOrbs);
  const shopOpen = useGameStore((s) => s.shopOpen);
  const toggleShop = useGameStore((s) => s.toggleShop);
  const quickBuyNext = useGameStore((s) => s.quickBuyNext);

  const audioUnlocked = useGameStore((s) => s.audioUnlocked);
  const learnedJump = useGameStore((s) => s.learnedJump);
  const learnedBrake = useGameStore((s) => s.learnedBrake);
  const learnedSpin = useGameStore((s) => s.learnedSpin);

  const airborneRef = useRef(false);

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
    ];

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (e.code === 'KeyB') {
        e.preventDefault();
        useGameStore.getState().quickBuyNext();
      } else if (e.code === 'KeyE') {
        // В воздухе Q/E вращает фигуриста; на льду или при открытом магазине E делает Быструю покупку!
        if (!airborneRef.current || useGameStore.getState().shopOpen) {
          useGameStore.getState().quickBuyNext();
        }
      } else if (e.code === 'Tab') {
        e.preventDefault();
        useGameStore.getState().toggleShop();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      offs.forEach((off) => off());
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const rink = DEFAULT_RINKS.rinks[0]!;
  const progressPct = Math.round(calcRinkProgress(unlockedSlots, rink) * 100);
  const incomeMult = calcGlobalIncomeMultiplier(equippedSkateId, unlockedSlots, rink);
  const passive = calcPassiveIncomePerSec(equippedSkateId, unlockedSlots, rink);

  const snap: SaveDataV1 = {
    version: 1,
    sparks,
    bestCombo,
    upgradeLevels,
    ownedSkates,
    equippedSkateId,
    unlockedSlots,
    collectedOrbs,
    learnedJump,
    learnedBrake,
    learnedSpin,
  };
  const quickBuy = findNextQuickBuy(snap);

  let microGoal = 'Прокатись по дуге впереди и собери стартовые Искры';
  if (collectedOrbs.length >= 3 && unlockedSlots.length === 0) {
    microGoal = 'Нажми [B] или открой Магазин, чтобы зажечь Первый фонарь или улучшить коньки';
  } else if (unlockedSlots.length > 0 && unlockedSlots.length < 2) {
    microGoal = 'Накопи 180 Искр на Деревянный трамплин для прыжков 360°';
  } else if (unlockedSlots.length >= 2 && progressPct < 100) {
    microGoal = `Укрась «${rink.name}» до 100%, чтобы зажечь северное сияние`;
  } else if (progressPct === 100) {
    microGoal = 'Фестиваль сияет на 100%! Ставь рекорды комбо под северным сиянием!';
  }

  return (
    <div className="pointer-events-none absolute inset-0 select-none">
      {/* Левый верхний блок: название, баланс Искр, прогресс участка и микро-цель */}
      <div className="absolute left-5 top-4 flex max-w-xs flex-col gap-2">
        <div className="flex items-center gap-2.5">
          <span className="text-lg font-extrabold tracking-wide text-white drop-shadow-[0_2px_6px_rgba(20,30,60,0.6)]">
            Ледяные Искры
          </span>
          <span className="rounded-full border border-white/25 bg-slate-950/45 px-2.5 py-0.5 text-xs font-bold text-amber-200 backdrop-blur-sm">
            {rink.name} · {progressPct}%
          </span>
        </div>

        <div className="inline-flex items-center gap-3 rounded-2xl border border-white/20 bg-slate-950/50 px-4 py-2 text-white shadow-lg backdrop-blur-md">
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
      </div>

      {/* Правый верхний блок (когда магазин закрыт): кнопка Магазина и Быстрой покупки [B] */}
      {!shopOpen && (
        <div className="pointer-events-auto absolute right-5 top-4 flex flex-col items-end gap-2">
          <button
            type="button"
            onClick={() => toggleShop()}
            className={`flex items-center gap-2 rounded-2xl border px-4 py-2.5 text-sm font-extrabold text-white shadow-xl backdrop-blur-md transition ${
              quickBuy?.affordable
                ? 'animate-pulse border-amber-300/80 bg-amber-500/35 hover:bg-amber-500/45'
                : 'border-white/25 bg-slate-950/55 hover:bg-slate-950/70'
            }`}
          >
            <span>Магазин</span>
            <Keycap>Tab</Keycap>
          </button>

          {quickBuy && (
            <button
              type="button"
              disabled={!quickBuy.affordable}
              onClick={() => quickBuyNext()}
              className={`flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-bold shadow-lg backdrop-blur-md transition ${
                quickBuy.affordable
                  ? 'border-amber-300/70 bg-slate-950/65 text-amber-200 hover:bg-slate-900/80'
                  : 'cursor-not-allowed border-white/15 bg-slate-950/40 text-slate-400'
              }`}
            >
              <Keycap>B</Keycap>
              <span className="max-w-44 truncate">{quickBuy.name}</span>
              <span className="tabular-nums">✦ {quickBuy.cost.toLocaleString('ru-RU')}</span>
            </button>
          )}
        </div>
      )}

      {!audioUnlocked && (
        <div className="absolute bottom-18 left-1/2 -translate-x-1/2 rounded-full bg-slate-900/45 px-4 py-1 text-xs text-white/90 backdrop-blur-sm">
          Нажмите любую клавишу, чтобы включить звук
        </div>
      )}

      {/* Нижняя строка самоисчезающих подсказок */}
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
          <Keycap>M</Keycap>
          <span>звук</span>
        </span>
      </div>
    </div>
  );
}
