import { DEFAULT_SKATES } from '../data/schema';
import { calcPrestigeMultiplier } from '../economy/EconomyFormulas';
import { useGameStore } from '../economy/useGameStore';

/**
 * Окно подтверждения Престижа «Звёздный лёд» (открывается при 100% застройки пруда).
 * Чётко объясняет игроку, что сохраняется и какой постоянный бонус он получит.
 */
export function PrestigeModal() {
  const gameStarted = useGameStore((s) => s.gameStarted);
  const prestigeModalOpen = useGameStore((s) => s.prestigeModalOpen);
  const setPrestigeModalOpen = useGameStore((s) => s.setPrestigeModalOpen);
  const activatePrestige = useGameStore((s) => s.activatePrestige);
  const prestigeLevel = useGameStore((s) => s.prestigeLevel);
  const ownedSkates = useGameStore((s) => s.ownedSkates);

  if (!gameStarted || !prestigeModalOpen) return null;

  const curMult = calcPrestigeMultiplier(prestigeLevel);
  const nextMult = calcPrestigeMultiplier(prestigeLevel + 1);

  return (
    <div className="pointer-events-auto absolute inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-md select-none">
      <div className="w-full max-w-md rounded-3xl border border-emerald-300/45 bg-slate-900/90 p-6 text-white shadow-[0_20px_60px_rgba(16,185,129,0.28)]">
        <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300/45 bg-emerald-400/15 px-3 py-1 text-xs font-extrabold text-emerald-200">
          ★ Престиж · Уровень {prestigeLevel + 1}
        </div>

        <h2 className="mt-2.5 text-2xl font-black tracking-tight text-white">Переход на «Звёздный лёд»</h2>
        <p className="mt-1 text-xs text-slate-300">
          Северное сияние наполнит лёд новой силой: начните следующий праздничный сезон с удвоенным темпом!
        </p>

        <div className="mt-4 space-y-2.5 rounded-2xl border border-white/15 bg-slate-950/55 p-4 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-slate-300">Постоянный бонус к доходу (+100% за цикл):</span>
            <span className="font-black text-emerald-300">
              ×{curMult} → ×{nextMult}
            </span>
          </div>
          <div className="border-t border-white/10 pt-2 text-emerald-200">
            <b>Сохраняется навсегда:</b> все купленные коньки ({ownedSkates.length}/{DEFAULT_SKATES.skates.length}),
            текущая экипированная пара и рекорд комбо.
          </div>
          <div className="border-t border-white/10 pt-2 text-amber-200/90">
            <b>Начинается заново:</b> постройки пруда (0/14), баланс Искр и уровни навыков (0/8).
          </div>
        </div>

        <div className="mt-5 flex gap-2.5">
          <button
            type="button"
            onClick={() => activatePrestige()}
            className="flex-1 rounded-2xl bg-gradient-to-r from-emerald-300 via-teal-300 to-cyan-300 py-3 text-xs font-black text-slate-950 shadow-lg transition hover:brightness-105"
          >
            Активировать «Звёздный лёд»
          </button>
          <button
            type="button"
            onClick={() => setPrestigeModalOpen(false)}
            className="rounded-2xl border border-white/20 bg-white/10 px-4 py-3 text-xs font-bold text-slate-200 transition hover:bg-white/20"
          >
            Отмена
          </button>
        </div>
      </div>
    </div>
  );
}
