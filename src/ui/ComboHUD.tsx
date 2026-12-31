import { useEffect, useRef, useState } from 'react';
import { gameBus } from '../core/gameBus';
import type { ComboBankedPayload, ComboGradePayload, ComboTrickEntry } from '../shared/types';

/**
 * Высокочастотный дисплей комбо:
 * - Полоска таймера и растущие очки гринда мутируют DOM напрямую через refs (0 ре-рендеров React на 60 FPS).
 * - Лента трюков, всплывающие оценки («Идеально!», «Чисто!», «Криво!») и вспышка банкинга обновляются только по дискретным событиям.
 */
export function ComboHUD() {
  const panelRef = useRef<HTMLDivElement>(null);
  const scoreRef = useRef<HTMLSpanElement>(null);
  const multRef = useRef<HTMLSpanElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const holdHintRef = useRef<HTMLSpanElement>(null);

  const [tricks, setTricks] = useState<readonly ComboTrickEntry[]>([]);
  const [grade, setGrade] = useState<ComboGradePayload | null>(null);
  const [banked, setBanked] = useState<(ComboBankedPayload & { id: number }) | null>(null);

  useEffect(() => {
    let gradeTimer: ReturnType<typeof setTimeout> | null = null;
    let bankTimer: ReturnType<typeof setTimeout> | null = null;
    let bankSeq = 0;

    const offs = [
      gameBus.on('combo:tick', (t) => {
        const panel = panelRef.current;
        if (panel) {
          panel.style.opacity = t.active ? '1' : '0';
          panel.style.transform = t.active ? 'translate(-50%, 0) scale(1)' : 'translate(-50%, -8px) scale(0.96)';
        }
        if (scoreRef.current) scoreRef.current.textContent = t.baseScore.toLocaleString('ru-RU');
        if (multRef.current) multRef.current.textContent = `×${t.multiplier}`;
        if (barRef.current) {
          barRef.current.style.transform = `scaleX(${t.timerNorm.toFixed(4)})`;
          barRef.current.style.backgroundColor = t.onHold
            ? '#38bdf8'
            : t.timerNorm < 0.3
              ? '#fb7185'
              : '#fbbf24';
        }
        if (holdHintRef.current) {
          holdHintRef.current.style.opacity = t.onHold ? '1' : '0';
        }
      }),

      gameBus.on('combo:trick', (payload) => {
        setTricks(payload.history);
      }),

      gameBus.on('combo:grade', (g) => {
        setGrade(g);
        if (gradeTimer) clearTimeout(gradeTimer);
        gradeTimer = setTimeout(() => setGrade(null), 1050);
      }),

      gameBus.on('combo:banked', (b) => {
        setTricks([]);
        setBanked({ ...b, id: ++bankSeq });
        if (bankTimer) clearTimeout(bankTimer);
        bankTimer = setTimeout(() => setBanked(null), 1400);
      }),

      gameBus.on('debug:resetSkater', () => {
        setTricks([]);
        setGrade(null);
        setBanked(null);
      }),
    ];

    return () => {
      offs.forEach((off) => off());
      if (gradeTimer) clearTimeout(gradeTimer);
      if (bankTimer) clearTimeout(bankTimer);
    };
  }, []);

  const gradeColor =
    grade?.quality === 'perfect'
      ? 'border-amber-300/70 bg-amber-500/25 text-amber-200'
      : grade?.quality === 'sloppy'
        ? 'border-rose-400/70 bg-rose-500/25 text-rose-200'
        : 'border-cyan-300/60 bg-cyan-500/20 text-cyan-100';

  return (
    <div className="pointer-events-none absolute inset-0 select-none">
      {/* Активная панель комбо (видимость управляется через panelRef без ре-рендеров) */}
      <div
        ref={panelRef}
        style={{ opacity: 0, transform: 'translate(-50%, -8px) scale(0.96)' }}
        className="absolute left-1/2 top-14 flex min-w-72 flex-col items-center rounded-2xl border border-white/20 bg-slate-950/55 px-5 py-3 text-white shadow-2xl backdrop-blur-md transition-[opacity,transform] duration-150"
      >
        <div className="flex items-baseline gap-2.5">
          <span ref={scoreRef} className="text-3xl font-extrabold tracking-tight text-white tabular-nums">
            0
          </span>
          <span ref={multRef} className="text-2xl font-black text-amber-300 drop-shadow-[0_0_10px_rgba(251,191,36,0.5)]">
            ×1
          </span>
        </div>

        {/* Полоска таймера комбо */}
        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/15">
          <div
            ref={barRef}
            style={{ transform: 'scaleX(0)', transformOrigin: 'left center', backgroundColor: '#fbbf24' }}
            className="h-full w-full rounded-full transition-colors duration-150"
          />
        </div>
        <span
          ref={holdHintRef}
          style={{ opacity: 0 }}
          className="mt-1 text-[10px] font-semibold uppercase tracking-wider text-sky-300 transition-opacity duration-150"
        >
          Связка удерживается
        </span>

        {/* Лента последних трюков со Stale Trick Decay индикацией */}
        {tricks.length > 0 && (
          <div className="mt-2 flex max-w-md flex-wrap items-center justify-center gap-1.5">
            {tricks.map((tr) => (
              <span
                key={tr.seq}
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-xs font-semibold ${
                  tr.isStale
                    ? 'border-white/15 bg-white/5 text-slate-300/75'
                    : tr.quality === 'perfect'
                      ? 'border-amber-300/60 bg-amber-400/20 text-amber-100'
                      : 'border-cyan-200/40 bg-white/15 text-white'
                }`}
              >
                <span>{tr.label}</span>
                <span className="text-[11px] opacity-85">+{tr.points}</span>
                {tr.isStale && (
                  <span className="text-[10px] text-slate-400">{Math.round(tr.staleFactor * 100)}%</span>
                )}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Всплывающая оценка приземления */}
      {grade && (
        <div
          key={grade.seq}
          className={`absolute left-1/2 top-48 -translate-x-1/2 rounded-full border px-4 py-1 text-center shadow-lg backdrop-blur-sm ${gradeColor}`}
        >
          <div className="text-sm font-extrabold tracking-wide">{grade.label}</div>
          {grade.sublabel && <div className="text-[11px] opacity-90">{grade.sublabel}</div>}
        </div>
      )}

      {/* Вспышка зачисления комбо в банк Искр */}
      {banked && (
        <div
          key={banked.id}
          className={`absolute left-1/2 top-20 -translate-x-1/2 rounded-2xl border px-5 py-2.5 text-center shadow-2xl backdrop-blur-md ${
            banked.reason === 'sloppy'
              ? 'border-rose-300/50 bg-slate-900/75 text-rose-100'
              : 'border-amber-300/70 bg-slate-900/75 text-amber-200'
          }`}
        >
          <div className="text-xs font-semibold uppercase tracking-wider opacity-85">
            {banked.reason === 'sloppy'
              ? `Спасено ×0.7 (${banked.baseScore} × ${banked.multiplier})`
              : `Комбо зачислено (${banked.baseScore} × ${banked.multiplier})`}
          </div>
          <div className="text-2xl font-black tracking-tight">+{banked.sparks.toLocaleString('ru-RU')} Искр</div>
        </div>
      )}
    </div>
  );
}
