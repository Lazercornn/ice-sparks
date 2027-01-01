import { useEffect, useState } from 'react';
import { gameBus } from '../core/gameBus';
import { useGameStore } from '../economy/useGameStore';
import type { DebugStats } from '../shared/types';
import { getDevForceTouch, setDevForceTouch } from './TouchControls';

const STATE_LABEL: Record<DebugStats['state'], string> = {
  grounded: 'на льду',
  airborne: 'в воздухе',
  braking: 'торможение',
  grinding: 'гринд',
};

/**
 * Dev-оверлей (F9): FPS, draw calls, треугольники, состояние физики, Престиж,
 * кнопки быстрого теста баланса (+1 000, +100 000 Искр), вызов Ледяной кометы, хитбоксы и сброс сохранения.
 */
export function DebugOverlay() {
  const [open, setOpen] = useState(false);
  const [stats, setStats] = useState<DebugStats | null>(null);
  const [forceTouch, setForceTouch] = useState(() => getDevForceTouch());
  const sparks = useGameStore((s) => s.sparks);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'F9') {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!open) return;
    return gameBus.on('debug:stats', (s) => setStats({ ...s }));
  }, [open]);

  if (!open) return null;

  const rows: [string, string][] = stats
    ? [
        ['FPS', `${stats.fps.toFixed(0)} (${stats.frameMs.toFixed(1)} мс)`],
        ['Draw calls', String(stats.drawCalls)],
        ['Треугольники', stats.triangles.toLocaleString('ru-RU')],
        ['Скорость', `${stats.speed.toFixed(2)} м/с`],
        ['Состояние', STATE_LABEL[stats.state]],
        ['Позиция', `${stats.posX.toFixed(1)}, ${stats.posY.toFixed(2)}, ${stats.posZ.toFixed(1)}`],
        ['Карвинг', stats.carve.toFixed(2)],
        ['Участок', `${stats.rinkProgress}%`],
        ['Престиж', `Ур. ${stats.prestigeLevel} (×${1 + stats.prestigeLevel})`],
        ['Комбо', `x${stats.comboMult}`],
        ['Искры', sparks.toLocaleString('ru-RU')],
        ['Хитбоксы', stats.hitboxes ? 'вкл' : 'выкл'],
        ['Звук', stats.audio],
      ]
    : [];

  return (
    <div className="pointer-events-auto absolute bottom-18 left-5 z-50 w-72 rounded-2xl border border-white/15 bg-slate-950/85 p-3 font-mono text-xs text-slate-100 shadow-2xl backdrop-blur">
      <div className="mb-2 flex items-center justify-between">
        <span className="font-bold text-cyan-300">Отладка (F9)</span>
        <button
          type="button"
          className="rounded bg-white/10 px-2 py-0.5 text-[11px] hover:bg-white/20"
          onClick={() => gameBus.emit('debug:resetSkater', {})}
        >
          В центр
        </button>
      </div>
      {rows.length === 0 ? (
        <div className="text-slate-400">Сбор данных…</div>
      ) : (
        <table className="w-full">
          <tbody>
            {rows.map(([k, v]) => (
              <tr key={k}>
                <td className="pr-2 text-slate-400">{k}</td>
                <td className="text-right">{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-white/10 pt-2">
        <button
          type="button"
          className="rounded bg-amber-500/25 px-2 py-1 text-[11px] text-amber-200 hover:bg-amber-500/35"
          onClick={() => useGameStore.getState().addSparks(1000)}
        >
          +1 000 Искр
        </button>
        <button
          type="button"
          className="rounded bg-amber-500/30 px-2 py-1 text-[11px] font-bold text-amber-100 hover:bg-amber-500/45"
          onClick={() => useGameStore.getState().addSparks(100000)}
        >
          +100 000 Искр
        </button>
        <button
          type="button"
          className="rounded bg-sky-500/25 px-2 py-1 text-[11px] text-sky-200 hover:bg-sky-500/40"
          onClick={() => gameBus.emit('debug:spawnComet', {})}
        >
          Вызвать комету
        </button>
        <button
          type="button"
          className="rounded bg-cyan-500/25 px-2 py-1 text-[11px] text-cyan-200 hover:bg-cyan-500/35"
          onClick={() => gameBus.emit('debug:toggleHitboxes', {})}
        >
          Хитбоксы и сплайны
        </button>
        <button
          type="button"
          className="rounded bg-emerald-500/25 px-2 py-1 text-[11px] text-emerald-200 hover:bg-emerald-500/35"
          onClick={() => {
            const next = !getDevForceTouch();
            setDevForceTouch(next);
            setForceTouch(next);
          }}
        >
          Тач-кнопки: {forceTouch ? 'вкл' : 'авто'}
        </button>
        <button
          type="button"
          className="rounded bg-violet-500/25 px-2 py-1 text-[11px] text-violet-200 hover:bg-violet-500/40"
          onClick={() => {
            const demoTricks = [
              { seq: 901, trickId: 'ramp', label: 'Трамплин', points: 14, isStale: false, staleFactor: 1, quality: 'none' as const },
              { seq: 902, trickId: 'spin360', label: 'Вращение 360°', points: 60, isStale: false, staleFactor: 1, quality: 'perfect' as const },
              { seq: 903, trickId: 'grind', label: 'Изогнутые перила', points: 32, isStale: false, staleFactor: 1, quality: 'clean' as const },
              { seq: 904, trickId: 'carve', label: 'Глубокая дуга', points: 18, isStale: true, staleFactor: 0.7, quality: 'none' as const },
            ];
            gameBus.emit('combo:trick', {
              entry: demoTricks[3]!,
              baseScore: 124,
              multiplier: 4,
              history: demoTricks,
              totalTricks: 4,
            });
            gameBus.emit('combo:tick', {
              active: true,
              baseScore: 124,
              multiplier: 4,
              timerNorm: 0.74,
              onHold: false,
              inLightZone: true,
              cometBoostSec: 0,
              incomeMultiplier: 1.4,
            });
            gameBus.emit('combo:grade', {
              seq: Date.now(),
              quality: 'sloppy',
              label: 'Криво!',
              sublabel: 'Авто-банк ×0.7',
              durationMs: 12000,
            });
          }}
        >
          Тест HUD: комбо + Криво!
        </button>
        <button
          type="button"
          className="rounded bg-rose-500/25 px-2 py-1 text-[11px] text-rose-200 hover:bg-rose-500/40"
          onClick={() => useGameStore.getState().resetProgress()}
        >
          Сбросить сохранение
        </button>
      </div>
    </div>
  );
}
