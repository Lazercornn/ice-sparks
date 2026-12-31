import { useState } from 'react';
import { useGameStore } from '../economy/useGameStore';

/**
 * Меню паузы (Esc): «Продолжить», слайдер громкости звуков + кнопка Mute,
 * а также «Сбросить прогресс» с двухшаговым подтверждением.
 */
export function PauseMenu() {
  const gameStarted = useGameStore((s) => s.gameStarted);
  const paused = useGameStore((s) => s.paused);
  const setPaused = useGameStore((s) => s.setPaused);
  const soundVolume = useGameStore((s) => s.soundVolume);
  const soundMuted = useGameStore((s) => s.soundMuted);
  const setSoundVolume = useGameStore((s) => s.setSoundVolume);
  const toggleSoundMuted = useGameStore((s) => s.toggleSoundMuted);
  const resetProgress = useGameStore((s) => s.resetProgress);

  const [confirmReset, setConfirmReset] = useState(false);

  if (!gameStarted || !paused) return null;

  const sliderPct = soundMuted ? 0 : Math.round(soundVolume * 100);

  return (
    <div className="pointer-events-auto absolute inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-md select-none">
      <div className="w-full max-w-sm rounded-3xl border border-white/20 bg-slate-900/85 p-6 text-white shadow-2xl">
        <div className="flex items-center justify-between">
          <h2 className="text-2xl font-black tracking-tight">Пауза</h2>
          <span className="rounded-lg border border-white/20 bg-white/10 px-2 py-0.5 text-xs font-semibold text-slate-300">
            Esc
          </span>
        </div>
        <p className="mt-1 text-xs text-slate-300">Передохните у тёплых фонарей или настройте звук коньков.</p>

        <div className="mt-5 space-y-4">
          <button
            type="button"
            onClick={() => {
              setConfirmReset(false);
              setPaused(false);
            }}
            className="w-full rounded-2xl bg-amber-400 py-3 text-sm font-extrabold text-slate-950 shadow-lg transition hover:bg-amber-300"
          >
            Продолжить
          </button>

          {/* Настройки звука */}
          <div className="rounded-2xl border border-white/15 bg-white/5 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-200">Громкость звуков: {sliderPct}%</span>
              <button
                type="button"
                onClick={() => toggleSoundMuted()}
                className={`rounded-xl border px-3 py-1 text-xs font-bold transition ${
                  soundMuted
                    ? 'border-rose-300/50 bg-rose-500/25 text-rose-100 hover:bg-rose-500/35'
                    : 'border-cyan-300/40 bg-cyan-400/15 text-cyan-100 hover:bg-cyan-400/25'
                }`}
              >
                {soundMuted ? 'Без звука (Mute)' : 'Звук включён'}
              </button>
            </div>

            <input
              type="range"
              min={0}
              max={100}
              step={1}
              aria-label="Громкость звуков"
              value={sliderPct}
              onChange={(e) => setSoundVolume(Number(e.target.value) / 100)}
              className="mt-3 h-2 w-full cursor-pointer accent-amber-400"
            />
          </div>

          {/* Сброс прогресса с подтверждением */}
          {!confirmReset ? (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              className="w-full rounded-2xl border border-rose-400/35 bg-rose-500/15 py-2.5 text-xs font-bold text-rose-200 transition hover:bg-rose-500/25"
            >
              Сбросить прогресс
            </button>
          ) : (
            <div className="rounded-2xl border border-rose-400/60 bg-rose-950/60 p-3.5">
              <div className="text-xs font-bold text-rose-100">Сбросить всё сохранение?</div>
              <p className="mt-1 text-[11px] text-rose-200/90">
                Пруд, Искры, купленные коньки и уровни Престижа «Звёздный лёд» вернутся к началу.
              </p>
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmReset(false);
                    resetProgress();
                  }}
                  className="flex-1 rounded-xl bg-rose-500 py-2 text-xs font-extrabold text-white transition hover:bg-rose-400"
                >
                  Да, сбросить
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmReset(false)}
                  className="flex-1 rounded-xl border border-white/20 bg-white/10 py-2 text-xs font-bold text-slate-200 transition hover:bg-white/20"
                >
                  Отмена
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
