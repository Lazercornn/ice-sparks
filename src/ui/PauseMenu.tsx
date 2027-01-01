import { useState } from 'react';
import { useGameStore } from '../economy/useGameStore';
import { useIsTouchDevice } from './TouchControls';

/**
 * Меню паузы (Esc / кнопка Пауза):
 * - «Продолжить»
 * - Независимый слайдер громкости звуковых эффектов + кнопка Mute
 * - Независимый слайдер громкости зимней lo-fi музыки + тумблер Вкл/Выкл
 * - «Сбросить прогресс» с двухшаговым подтверждением.
 */
export function PauseMenu() {
  const isTouch = useIsTouchDevice();
  const gameStarted = useGameStore((s) => s.gameStarted);
  const paused = useGameStore((s) => s.paused);
  const setPaused = useGameStore((s) => s.setPaused);

  const soundVolume = useGameStore((s) => s.soundVolume);
  const soundMuted = useGameStore((s) => s.soundMuted);
  const setSoundVolume = useGameStore((s) => s.setSoundVolume);
  const toggleSoundMuted = useGameStore((s) => s.toggleSoundMuted);

  const musicVolume = useGameStore((s) => s.musicVolume);
  const musicMuted = useGameStore((s) => s.musicMuted);
  const setMusicVolume = useGameStore((s) => s.setMusicVolume);
  const toggleMusicMuted = useGameStore((s) => s.toggleMusicMuted);

  const resetProgress = useGameStore((s) => s.resetProgress);

  const [confirmReset, setConfirmReset] = useState(false);

  if (!gameStarted || !paused) return null;

  const sfxPct = soundMuted ? 0 : Math.round(soundVolume * 100);
  const musicPct = musicMuted ? 0 : Math.round(musicVolume * 100);

  return (
    <div className="pointer-events-auto absolute inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 backdrop-blur-md select-none sm:p-4">
      <div className="touch-scroll-y max-h-[92dvh] w-full max-w-sm overflow-y-auto rounded-3xl border border-white/20 bg-slate-900/90 p-5 text-white shadow-2xl sm:p-6">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-black tracking-tight sm:text-2xl">Пауза</h2>
          {!isTouch && (
            <span className="rounded-lg border border-white/20 bg-white/10 px-2 py-0.5 text-xs font-semibold text-slate-300">
              Esc
            </span>
          )}
        </div>
        <p className="mt-1 text-xs text-slate-300">Передохните у тёплых фонарей или настройте звук и музыку.</p>

        <div className="mt-4 space-y-3.5">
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

          {/* Настройки звуковых эффектов (SFX) */}
          <div className="rounded-2xl border border-white/15 bg-white/5 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-200">Громкость звуков: {sfxPct}%</span>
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
              value={sfxPct}
              onChange={(e) => setSoundVolume(Number(e.target.value) / 100)}
              className="touch-pan-x mt-2.5 h-2 w-full cursor-pointer accent-amber-400"
            />
          </div>

          {/* Независимые настройки фоновой lo-fi музыки */}
          <div className="rounded-2xl border border-white/15 bg-white/5 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-200">Фоновая музыка: {musicPct}%</span>
              <button
                type="button"
                onClick={() => toggleMusicMuted()}
                className={`rounded-xl border px-3 py-1 text-xs font-bold transition ${
                  musicMuted
                    ? 'border-slate-400/40 bg-white/10 text-slate-300 hover:bg-white/15'
                    : 'border-emerald-300/45 bg-emerald-400/15 text-emerald-100 hover:bg-emerald-400/25'
                }`}
              >
                {musicMuted ? 'Музыка выкл' : 'Музыка вкл'}
              </button>
            </div>

            <input
              type="range"
              min={0}
              max={100}
              step={1}
              aria-label="Громкость музыки"
              value={musicPct}
              onChange={(e) => setMusicVolume(Number(e.target.value) / 100)}
              className="touch-pan-x mt-2.5 h-2 w-full cursor-pointer accent-emerald-300"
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
