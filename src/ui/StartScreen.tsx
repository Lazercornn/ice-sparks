import { useEffect } from 'react';
import { DEFAULT_RINKS } from '../data/schema';
import { calcPrestigeMultiplier, calcRinkProgress } from '../economy/EconomyFormulas';
import { useGameStore } from '../economy/useGameStore';
import { useIsTouchDevice } from './TouchControls';

/**
 * Стартовый экран релиза поверх живой 3D-сцены с плавным орбитальным облётом камеры.
 */
export function StartScreen() {
  const isTouch = useIsTouchDevice();
  const gameStarted = useGameStore((s) => s.gameStarted);
  const startGame = useGameStore((s) => s.startGame);
  const unlockedSlots = useGameStore((s) => s.unlockedSlots);
  const sparks = useGameStore((s) => s.sparks);
  const prestigeLevel = useGameStore((s) => s.prestigeLevel);

  useEffect(() => {
    if (gameStarted) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        useGameStore.getState().startGame();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [gameStarted]);

  if (gameStarted) return null;

  const rink = DEFAULT_RINKS.rinks[0]!;
  const progressPct = Math.round(calcRinkProgress(unlockedSlots, rink) * 100);
  const hasProgress = unlockedSlots.length > 0 || sparks > 0 || prestigeLevel > 0;

  return (
    <div className="pointer-events-auto absolute inset-0 z-50 flex flex-col items-center justify-between bg-gradient-to-b from-slate-950/35 via-transparent to-slate-950/60 px-5 py-7 select-none sm:px-6 sm:py-10">
      <div className="mt-2 flex flex-col items-center text-center sm:mt-4">
        {prestigeLevel > 0 && (
          <div className="mb-2.5 inline-flex items-center gap-1.5 rounded-full border border-emerald-300/50 bg-slate-950/60 px-3.5 py-1 text-xs font-extrabold text-emerald-200 shadow-lg backdrop-blur-md">
            <span>★ Звёздный лёд · Ур. {prestigeLevel}</span>
            <span className="text-amber-300">(×{calcPrestigeMultiplier(prestigeLevel)} к доходу)</span>
          </div>
        )}

        <h1 className="text-4xl font-black tracking-tight text-white drop-shadow-[0_4px_24px_rgba(15,23,42,0.75)] sm:text-6xl">
          Ледяные Искры
        </h1>
        <p className="mt-2 max-w-md rounded-2xl border border-white/15 bg-slate-950/40 px-3.5 py-1.5 text-xs font-medium text-slate-100 backdrop-blur-md sm:mt-2.5 sm:px-4 sm:text-sm">
          Уютная зимняя аркада на коньках · Трюки, комбо и живой фестиваль на лесном пруду
        </p>
      </div>

      <div className="mb-2 flex flex-col items-center gap-2.5 sm:mb-4 sm:gap-3">
        {hasProgress && (
          <div className="rounded-full border border-white/20 bg-slate-950/55 px-4 py-1 text-xs font-semibold text-slate-200 backdrop-blur-md">
            {rink.name}: <span className="font-bold text-amber-300">{progressPct}%</span> · Искры:{' '}
            <span className="font-bold text-amber-300">✦ {sparks.toLocaleString('ru-RU')}</span>
          </div>
        )}

        <button
          type="button"
          onClick={() => startGame()}
          className="group relative flex items-center gap-3 rounded-3xl border border-amber-200/80 bg-gradient-to-r from-amber-300 via-amber-400 to-orange-300 px-9 py-3.5 text-base font-black tracking-wide text-slate-950 shadow-[0_12px_36px_rgba(251,191,36,0.45)] transition hover:scale-105 hover:brightness-105 active:scale-95 sm:px-10 sm:py-4 sm:text-lg"
        >
          <span>Играть</span>
          <span className="text-xl transition-transform group-hover:translate-x-0.5">→</span>
        </button>

        <div className="text-center text-[11px] font-medium text-white/80 drop-shadow sm:text-xs">
          {isTouch
            ? 'Левый стик — катание и вращение · Кнопки справа — прыжок и тормоз'
            : 'WASD / Стрелки — катание · Пробел — прыжок и гринд · Esc — пауза'}
        </div>
      </div>
    </div>
  );
}
