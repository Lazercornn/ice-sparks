import { useEffect } from 'react';
import { gameBus } from '../core/gameBus';
import { useGameStore } from '../economy/useGameStore';

function Keycap({ children }: { children: string }) {
  return (
    <span className="inline-flex min-w-7 items-center justify-center rounded-md border border-white/40 bg-white/15 px-1.5 py-0.5 text-xs font-semibold text-white shadow-sm">
      {children}
    </span>
  );
}

/** Основной HUD: баланс Искр, рекорд связки и самоисчезающие подсказки управления. */
export function HUD() {
  const sparks = useGameStore((s) => s.sparks);
  const bestCombo = useGameStore((s) => s.bestCombo);
  const audioUnlocked = useGameStore((s) => s.audioUnlocked);
  const learnedJump = useGameStore((s) => s.learnedJump);
  const learnedBrake = useGameStore((s) => s.learnedBrake);
  const learnedSpin = useGameStore((s) => s.learnedSpin);

  useEffect(() => {
    const offs = [
      gameBus.on('audio:unlocked', ({ ok }) => useGameStore.getState().setAudioUnlocked(ok)),
      gameBus.on('skater:jump', () => useGameStore.getState().markJump()),
      gameBus.on('skater:brakeStart', () => useGameStore.getState().markBrake()),
      gameBus.on('skater:spin', () => useGameStore.getState().markSpin()),
      gameBus.on('combo:banked', ({ sparks: earned }) => useGameStore.getState().addSparks(earned, earned)),
    ];
    return () => offs.forEach((off) => off());
  }, []);

  const showJump = learnedJump < 2;
  const showBrake = learnedBrake < 2;
  const showSpin = learnedSpin < 2;

  return (
    <div className="pointer-events-none absolute inset-0 select-none">
      <div className="absolute left-5 top-4 flex flex-col gap-2">
        <div className="text-lg font-bold tracking-wide text-white drop-shadow-[0_2px_6px_rgba(20,30,60,0.6)]">
          Ледяные Искры
        </div>
        <div className="inline-flex items-center gap-2.5 rounded-2xl border border-white/20 bg-slate-950/45 px-4 py-2 text-white shadow-lg backdrop-blur-md">
          <span className="text-lg leading-none text-amber-300">✦</span>
          <div className="flex flex-col">
            <span className="text-xl font-extrabold leading-tight tabular-nums">
              {sparks.toLocaleString('ru-RU')}
            </span>
            <span className="text-[11px] font-medium text-slate-300">
              Искр{bestCombo > 0 ? ` · рекорд ${bestCombo.toLocaleString('ru-RU')}` : ''}
            </span>
          </div>
        </div>
      </div>

      {!audioUnlocked && (
        <div className="absolute left-1/2 top-4 -translate-x-1/2 rounded-full bg-slate-900/40 px-4 py-1.5 text-sm text-white/90 backdrop-blur-sm">
          Нажмите любую клавишу, чтобы включить звук
        </div>
      )}

      <div className="absolute bottom-5 left-1/2 flex -translate-x-1/2 flex-wrap items-center justify-center gap-x-5 gap-y-2 rounded-2xl bg-slate-900/35 px-5 py-2.5 text-sm text-white/90 backdrop-blur-sm">
        <span className="flex items-center gap-1.5">
          <Keycap>W</Keycap>
          <Keycap>A</Keycap>
          <Keycap>S</Keycap>
          <Keycap>D</Keycap>
          <span className="ml-1">катиться</span>
        </span>
        {showJump && (
          <span className="flex items-center gap-1.5">
            <Keycap>Пробел</Keycap>
            <span>прыжок / гринд</span>
          </span>
        )}
        {showSpin && (
          <span className="flex items-center gap-1.5">
            <Keycap>A</Keycap>
            <Keycap>D</Keycap>
            <span>вращение в воздухе</span>
          </span>
        )}
        {showBrake && (
          <span className="flex items-center gap-1.5">
            <Keycap>Shift</Keycap>
            <span>торможение</span>
          </span>
        )}
        <span className="flex items-center gap-1.5 text-white/60">
          <Keycap>M</Keycap>
          <span>звук</span>
        </span>
      </div>
    </div>
  );
}
