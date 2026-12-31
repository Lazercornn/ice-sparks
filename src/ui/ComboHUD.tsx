import { useEffect, useRef, useState } from 'react';
import { gameBus } from '../core/gameBus';
import { useGameStore } from '../economy/useGameStore';
import type { ComboBankedPayload, ComboGradePayload, ComboTrickEntry } from '../shared/types';

/**
 * Компактный дисплей комбо:
 * - Полоска таймера, очки, буст кометы +2× и круг света фонаря обновляются через DOM-refs (0 ре-рендеров на 60 FPS).
 * - Лента показывает не более 4 последних трюков строго в одну компактную строку, не закрывая центр катка.
 */
export function ComboHUD() {
  const gameStarted = useGameStore((s) => s.gameStarted);

  const panelRef = useRef<HTMLDivElement>(null);
  const scoreRef = useRef<HTMLSpanElement>(null);
  const multRef = useRef<HTMLSpanElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const statusRef = useRef<HTMLSpanElement>(null);

  const [tricks, setTricks] = useState<readonly ComboTrickEntry[]>([]);
  const [grade, setGrade] = useState<ComboGradePayload | null>(null);
  const [banked, setBanked] = useState<(ComboBankedPayload & { id: number }) | null>(null);

  useEffect(() => {
    let gradeTimer: ReturnType<typeof setTimeout> | null = null;
    let bankTimer: ReturnType<typeof setTimeout> | null = null;
    let bankSeq = 0;

    const clearTransient = () => {
      setTricks([]);
      setGrade(null);
      setBanked(null);
    };

    const offs = [
      gameBus.on('combo:tick', (t) => {
        const panel = panelRef.current;
        if (panel) {
          panel.style.opacity = t.active ? '1' : '0';
          panel.style.transform = t.active ? 'translate(-50%, 0) scale(1)' : 'translate(-50%, -6px) scale(0.96)';
        }
        if (scoreRef.current) scoreRef.current.textContent = t.baseScore.toLocaleString('ru-RU');
        if (multRef.current) multRef.current.textContent = `×${t.multiplier}`;
        if (barRef.current) {
          barRef.current.style.transform = `scaleX(${t.timerNorm.toFixed(4)})`;
          barRef.current.style.backgroundColor =
            t.cometBoostSec > 0
              ? '#22d3ee'
              : t.inLightZone
                ? '#fde047'
                : t.onHold
                  ? '#38bdf8'
                  : t.timerNorm < 0.3
                    ? '#fb7185'
                    : '#fbbf24';
        }
        if (statusRef.current) {
          if (t.cometBoostSec > 0 && t.inLightZone) {
            statusRef.current.textContent = '☄ Комета +2× · ☀ Свет +30%';
            statusRef.current.style.opacity = '1';
          } else if (t.cometBoostSec > 0) {
            statusRef.current.textContent = '☄ Комета +2×';
            statusRef.current.style.opacity = '1';
          } else if (t.inLightZone) {
            statusRef.current.textContent = '☀ Круг света +30%';
            statusRef.current.style.opacity = '1';
          } else if (t.onHold) {
            statusRef.current.textContent = 'Связка удерживается';
            statusRef.current.style.opacity = '0.9';
          } else {
            statusRef.current.style.opacity = '0';
          }
        }
      }),

      gameBus.on('combo:trick', (payload) => {
        setTricks(payload.history.slice(-4));
      }),

      gameBus.on('combo:grade', (g) => {
        setGrade(g);
        if (gradeTimer) clearTimeout(gradeTimer);
        gradeTimer = setTimeout(() => setGrade(null), 950);
      }),

      gameBus.on('combo:banked', (b) => {
        setTricks([]);
        setBanked({ ...b, id: ++bankSeq });
        if (bankTimer) clearTimeout(bankTimer);
        bankTimer = setTimeout(() => setBanked(null), 1350);
      }),

      gameBus.on('debug:resetSkater', clearTransient),
      gameBus.on('progression:prestige', clearTransient),
      gameBus.on('progression:reset', clearTransient),
    ];

    return () => {
      offs.forEach((off) => off());
      if (gradeTimer) clearTimeout(gradeTimer);
      if (bankTimer) clearTimeout(bankTimer);
    };
  }, []);

  if (!gameStarted) return null;

  const gradeColor =
    grade?.quality === 'perfect'
      ? 'border-amber-300/70 bg-amber-500/25 text-amber-100'
      : grade?.quality === 'sloppy'
        ? 'border-rose-400/70 bg-rose-500/25 text-rose-100'
        : 'border-cyan-300/60 bg-cyan-500/20 text-cyan-100';

  return (
    <div className="pointer-events-none absolute inset-0 select-none">
      {/* Компактная верхняя плашка комбо (1 строка трюков, не перекрывает центр пруда) */}
      <div
        ref={panelRef}
        style={{ opacity: 0, transform: 'translate(-50%, -6px) scale(0.96)' }}
        className="absolute left-1/2 top-3.5 flex max-w-xl flex-col items-center rounded-2xl border border-white/20 bg-slate-950/55 px-4 py-2 text-white shadow-xl backdrop-blur-md transition-[opacity,transform] duration-150"
      >
        <div className="flex items-baseline gap-2">
          <span ref={scoreRef} className="text-2xl font-extrabold leading-none tracking-tight text-white tabular-nums">
            0
          </span>
          <span
            ref={multRef}
            className="text-xl font-black leading-none text-amber-300 drop-shadow-[0_0_8px_rgba(251,191,36,0.45)]"
          >
            ×1
          </span>
          <span
            ref={statusRef}
            style={{ opacity: 0 }}
            className="ml-1.5 text-[10px] font-bold uppercase tracking-wider text-amber-200 transition-opacity duration-150"
          >
            Связка
          </span>
        </div>

        <div className="mt-1.5 h-1 w-56 overflow-hidden rounded-full bg-white/15">
          <div
            ref={barRef}
            style={{ transform: 'scaleX(0)', transformOrigin: 'left center', backgroundColor: '#fbbf24' }}
            className="h-full w-full rounded-full transition-colors duration-150"
          />
        </div>

        {tricks.length > 0 && (
          <div className="mt-1.5 flex max-w-lg flex-nowrap items-center justify-center gap-1 overflow-hidden whitespace-nowrap">
            {tricks.map((tr) => (
              <span
                key={tr.seq}
                className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-semibold ${
                  tr.isStale
                    ? 'border-white/15 bg-white/5 text-slate-300/75'
                    : tr.quality === 'perfect'
                      ? 'border-amber-300/60 bg-amber-400/20 text-amber-100'
                      : 'border-cyan-200/35 bg-white/15 text-white'
                }`}
              >
                <span>{tr.label}</span>
                <span className="opacity-85">+{tr.points}</span>
                {tr.isStale && <span className="text-[10px] text-slate-400">{Math.round(tr.staleFactor * 100)}%</span>}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Всплывающая оценка приземления */}
      {grade && (
        <div
          key={grade.seq}
          className={`absolute left-1/2 top-28 -translate-x-1/2 rounded-full border px-3.5 py-1 text-center shadow-lg backdrop-blur-sm ${gradeColor}`}
        >
          <div className="text-xs font-extrabold tracking-wide">{grade.label}</div>
          {grade.sublabel && <div className="text-[10px] opacity-90">{grade.sublabel}</div>}
        </div>
      )}

      {/* Вспышка зачисления комбо в банк Искр */}
      {banked && (
        <div
          key={banked.id}
          className={`absolute left-1/2 top-16 -translate-x-1/2 rounded-2xl border px-4 py-2 text-center shadow-2xl backdrop-blur-md ${
            banked.reason === 'sloppy'
              ? 'border-rose-300/50 bg-slate-900/80 text-rose-100'
              : 'border-amber-300/70 bg-slate-900/80 text-amber-200'
          }`}
        >
          <div className="text-[11px] font-semibold uppercase tracking-wider opacity-85">
            {banked.reason === 'sloppy'
              ? `Спасено ×0.7 (${banked.baseScore} × ${banked.multiplier})`
              : `Комбо ${banked.baseScore} × ${banked.multiplier}${banked.audienceBonus > 0 ? ` · зрители +${banked.audienceBonus}` : ''}`}
          </div>
          <div className="text-xl font-black tracking-tight">+{banked.sparks.toLocaleString('ru-RU')} Искр</div>
        </div>
      )}
    </div>
  );
}
