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

/** Минимальный HUD Спринта 1: самоисчезающие подсказки управления. */
export function HUD() {
  const audioUnlocked = useGameStore((s) => s.audioUnlocked);
  const learnedJump = useGameStore((s) => s.learnedJump);
  const learnedBrake = useGameStore((s) => s.learnedBrake);

  useEffect(() => {
    const store = useGameStore.getState();
    const offs = [
      gameBus.on('audio:unlocked', ({ ok }) => store.setAudioUnlocked(ok)),
      gameBus.on('skater:jump', () => useGameStore.getState().markJump()),
      gameBus.on('skater:brakeStart', () => useGameStore.getState().markBrake()),
    ];
    return () => offs.forEach((off) => off());
  }, []);

  const showJump = learnedJump < 2;
  const showBrake = learnedBrake < 2;

  return (
    <div className="pointer-events-none absolute inset-0 select-none">
      <div className="absolute left-5 top-4 text-lg font-bold tracking-wide text-white drop-shadow-[0_2px_6px_rgba(20,30,60,0.6)]">
        Ледяные Искры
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
        <span
          className={`flex items-center gap-1.5 transition-opacity duration-700 ${showJump ? 'opacity-100' : 'opacity-0'}`}
        >
          <Keycap>Пробел</Keycap>
          <span>прыжок</span>
        </span>
        <span
          className={`flex items-center gap-1.5 transition-opacity duration-700 ${showBrake ? 'opacity-100' : 'opacity-0'}`}
        >
          <Keycap>Shift</Keycap>
          <span>торможение</span>
        </span>
        <span className="flex items-center gap-1.5 text-white/60">
          <Keycap>M</Keycap>
          <span>звук</span>
        </span>
      </div>
    </div>
  );
}
