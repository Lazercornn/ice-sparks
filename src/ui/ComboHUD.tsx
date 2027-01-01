import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { gameBus } from '../core/gameBus';
import { useGameStore } from '../economy/useGameStore';
import type { ComboBankedPayload, ComboGradePayload, ComboTickPayload, ComboTrickEntry } from '../shared/types';
import { useViewportMode } from './useViewportMode';

/**
 * Компактный дисплей комбо и оценки приземления в едином вертикальном flex-потоке:
 * - Desktop: вверху по центру (top: 14px), до 4 трюков в ленте.
 * - Mobile Portrait (< 640px): строго ниже шапки HUD (top: calc(env(safe-area-inset-top) + 114px)),
 *   максимум 2 последних трюка + счётчик +N с truncate без выхода за края карточки.
 * - Mobile Landscape (max-height: 500px): под однострочной шапкой (top: calc(env(safe-area-inset-top) + 38px)),
 *   компактная карточка + однострочный бейдж оценки приземления с зазором 8px (строго выше фигуристки).
 */
export function ComboHUD() {
  const gameStarted = useGameStore((s) => s.gameStarted);
  const mode = useViewportMode();

  const lastTickRef = useRef<ComboTickPayload>({
    active: false,
    baseScore: 0,
    multiplier: 1,
    timerNorm: 0,
    onHold: false,
    inLightZone: false,
    cometBoostSec: 0,
    incomeMultiplier: 1,
  });

  const panelRef = useRef<HTMLDivElement>(null);
  const scoreRef = useRef<HTMLSpanElement>(null);
  const multRef = useRef<HTMLSpanElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const statusRef = useRef<HTMLSpanElement>(null);

  const [tricks, setTricks] = useState<readonly ComboTrickEntry[]>([]);
  const [totalTricks, setTotalTricks] = useState(0);
  const [grade, setGrade] = useState<ComboGradePayload | null>(null);
  const [banked, setBanked] = useState<(ComboBankedPayload & { id: number }) | null>(null);

  const applyTickToDom = (t: ComboTickPayload) => {
    const panel = panelRef.current;
    if (panel) {
      panel.style.display = t.active ? 'flex' : 'none';
      panel.style.opacity = t.active ? '1' : '0';
    }
    if (scoreRef.current) scoreRef.current.textContent = t.baseScore.toLocaleString('ru-RU');
    if (multRef.current) {
      const mText = Number.isInteger(t.multiplier) ? String(t.multiplier) : t.multiplier.toFixed(1);
      multRef.current.textContent = `×${mText}`;
    }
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
        statusRef.current.textContent = '☄ +2× · ☀ +30%';
        statusRef.current.style.display = 'inline';
        statusRef.current.style.opacity = '1';
      } else if (t.cometBoostSec > 0) {
        statusRef.current.textContent = '☄ Комета +2×';
        statusRef.current.style.display = 'inline';
        statusRef.current.style.opacity = '1';
      } else if (t.inLightZone) {
        statusRef.current.textContent = '☀ Свет +30%';
        statusRef.current.style.display = 'inline';
        statusRef.current.style.opacity = '1';
      } else if (t.onHold) {
        statusRef.current.textContent = 'Удержание';
        statusRef.current.style.display = 'inline';
        statusRef.current.style.opacity = '0.9';
      } else {
        statusRef.current.style.opacity = '0';
        statusRef.current.style.display = 'none';
      }
    }
  };

  useLayoutEffect(() => {
    applyTickToDom(lastTickRef.current);
  });

  useEffect(() => {
    let gradeTimer: ReturnType<typeof setTimeout> | null = null;
    let bankTimer: ReturnType<typeof setTimeout> | null = null;
    let bankSeq = 0;

    const clearTransient = () => {
      lastTickRef.current = { ...lastTickRef.current, active: false, baseScore: 0, multiplier: 1, timerNorm: 0 };
      applyTickToDom(lastTickRef.current);
      setTricks([]);
      setTotalTricks(0);
      setGrade(null);
      setBanked(null);
    };

    const offs = [
      gameBus.on('combo:tick', (t) => {
        lastTickRef.current = { ...t };
        applyTickToDom(t);
      }),

      gameBus.on('combo:trick', (payload) => {
        setTricks(payload.history.slice(-4));
        setTotalTricks((prev) => payload.totalTricks ?? Math.max(prev + 1, payload.history.length));
      }),

      gameBus.on('combo:grade', (g) => {
        setGrade(g);
        if (gradeTimer) clearTimeout(gradeTimer);
        gradeTimer = setTimeout(() => setGrade(null), g.durationMs ?? 950);
      }),

      gameBus.on('combo:banked', (b) => {
        setTricks([]);
        setTotalTricks(0);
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

  const isMobile = mode !== 'desktop';
  const isLandscape = mode === 'landscape';

  const visibleTricks = isMobile ? tricks.slice(-2) : tricks.slice(-4);
  const hiddenTrickCount = isMobile ? Math.max(0, totalTricks - visibleTricks.length) : 0;

  const stackTopStyle =
    mode === 'portrait'
      ? { top: 'calc(env(safe-area-inset-top, 0px) + 114px)' }
      : mode === 'landscape'
        ? { top: 'calc(env(safe-area-inset-top, 0px) + 38px)' }
        : { top: '14px' };

  const gradeColor =
    grade?.quality === 'perfect'
      ? 'border-amber-300/70 bg-amber-500/25 text-amber-100'
      : grade?.quality === 'sloppy'
        ? 'border-rose-400/70 bg-rose-500/25 text-rose-100'
        : 'border-cyan-300/60 bg-cyan-500/20 text-cyan-100';

  return (
    <div className="pointer-events-none absolute inset-0 select-none">
      {/* Единый вертикальный flex-поток (зазор 8px = gap-2): карточка комбо → тост банка → бейдж оценки приземления */}
      <div
        data-testid="combo-hud-stack"
        style={stackTopStyle}
        className="absolute left-1/2 flex w-full max-w-[calc(100vw-20px)] -translate-x-1/2 flex-col items-center gap-2 sm:max-w-xl"
      >
        {/* Карточка активного комбо */}
        <div
          ref={panelRef}
          data-testid="combo-hud-panel"
          style={{ display: 'none', opacity: 0 }}
          className={`max-w-full flex-col items-center overflow-hidden rounded-2xl border border-white/20 bg-slate-950/60 text-white shadow-xl backdrop-blur-md transition-opacity duration-150 ${
            isLandscape ? 'px-2.5 py-1' : isMobile ? 'px-3 py-1.5' : 'px-4 py-2'
          }`}
        >
          <div className="flex max-w-full items-baseline gap-1.5">
            <span
              ref={scoreRef}
              className={`font-extrabold leading-none tracking-tight text-white tabular-nums ${
                isLandscape ? 'text-base' : isMobile ? 'text-lg' : 'text-2xl'
              }`}
            >
              0
            </span>
            <span
              ref={multRef}
              className={`font-black leading-none text-amber-300 drop-shadow-[0_0_8px_rgba(251,191,36,0.45)] ${
                isLandscape ? 'text-sm' : isMobile ? 'text-base' : 'text-xl'
              }`}
            >
              ×1
            </span>
            <span
              ref={statusRef}
              style={{ opacity: 0, display: 'none' }}
              className="ml-1 max-w-32 truncate text-[10px] font-bold uppercase tracking-wider text-amber-200"
            >
              Связка
            </span>
          </div>

          <div
            className={`overflow-hidden rounded-full bg-white/15 ${
              isLandscape ? 'mt-0.5 h-1 w-32' : isMobile ? 'mt-1 h-1 w-38' : 'mt-1.5 h-1 w-56'
            }`}
          >
            <div
              ref={barRef}
              style={{ transform: 'scaleX(0)', transformOrigin: 'left center', backgroundColor: '#fbbf24' }}
              className="h-full w-full rounded-full transition-colors duration-150"
            />
          </div>

          {visibleTricks.length > 0 && (
            <div
              className={`flex max-w-full flex-nowrap items-center justify-center gap-1 overflow-hidden whitespace-nowrap ${
                isLandscape ? 'mt-0.5' : isMobile ? 'mt-1' : 'mt-1.5'
              }`}
            >
              {hiddenTrickCount > 0 && (
                <span
                  data-testid="combo-extra-count"
                  className="inline-flex shrink-0 items-center rounded-md border border-amber-300/45 bg-amber-400/15 px-1.5 py-0.5 text-[10px] font-extrabold text-amber-200"
                >
                  +{hiddenTrickCount}
                </span>
              )}
              {visibleTricks.map((tr) => (
                <span
                  key={tr.seq}
                  className={`inline-flex min-w-0 items-center gap-1 overflow-hidden rounded-md border px-1.5 py-0.5 font-semibold ${
                    isLandscape
                      ? 'max-w-28 text-[9px]'
                      : isMobile
                        ? 'max-w-33 text-[10px]'
                        : 'shrink-0 text-[11px]'
                  } ${
                    tr.isStale
                      ? 'border-white/15 bg-white/5 text-slate-300/75'
                      : tr.quality === 'perfect'
                        ? 'border-amber-300/60 bg-amber-400/20 text-amber-100'
                        : 'border-cyan-200/35 bg-white/15 text-white'
                  }`}
                >
                  <span className="truncate">{tr.label}</span>
                  <span className="shrink-0 opacity-85">+{tr.points}</span>
                  {!isMobile && tr.isStale && (
                    <span className="shrink-0 text-[10px] text-slate-400">{Math.round(tr.staleFactor * 100)}%</span>
                  )}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Вспышка зачисления комбо в банк Искр (в том же flex-потоке) */}
        {banked && (
          <div
            key={banked.id}
            data-testid="combo-banked-toast"
            className={`rounded-2xl border text-center shadow-2xl backdrop-blur-md ${
              isLandscape ? 'px-3 py-1' : 'px-3.5 py-1.5 sm:px-4 sm:py-2'
            } ${
              banked.reason === 'sloppy'
                ? 'border-rose-300/50 bg-slate-900/80 text-rose-100'
                : 'border-amber-300/70 bg-slate-900/80 text-amber-200'
            }`}
          >
            <div className="text-[10px] font-semibold uppercase tracking-wider opacity-85 sm:text-[11px]">
              {banked.reason === 'sloppy'
                ? `Спасено ×0.7 (${banked.baseScore} × ${banked.multiplier})`
                : `Комбо ${banked.baseScore} × ${banked.multiplier}${banked.audienceBonus > 0 ? ` · зрители +${banked.audienceBonus}` : ''}`}
            </div>
            <div className={`font-black tracking-tight ${isLandscape ? 'text-sm' : 'text-lg sm:text-xl'}`}>
              +{banked.sparks.toLocaleString('ru-RU')} Искр
            </div>
          </div>
        )}

        {/* Бейдж оценки приземления: строго на 8px ниже ComboHUD (в ландшафте — компактная 1 строка) */}
        {grade && (
          <div
            key={grade.seq}
            data-testid="combo-grade-badge"
            className={`rounded-full border shadow-lg backdrop-blur-sm ${gradeColor} ${
              isLandscape
                ? 'inline-flex items-center gap-1.5 px-2.5 py-0.5 text-left'
                : 'px-3.5 py-1 text-center'
            }`}
          >
            <span className={`font-extrabold tracking-wide ${isLandscape ? 'text-[11px]' : 'block text-xs'}`}>
              {grade.label}
            </span>
            {grade.sublabel && (
              <span className={`opacity-90 ${isLandscape ? 'text-[10px]' : 'block text-[10px]'}`}>
                {isLandscape ? `· ${grade.sublabel}` : grade.sublabel}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
