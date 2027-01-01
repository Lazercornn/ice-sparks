import { useEffect, useRef, useState } from 'react';
import { touchInput } from '../core/InputManager';
import { useGameStore } from '../economy/useGameStore';

const STICK_MAX_RADIUS = 52;

let devTouchOverride = false;
const devTouchListeners = new Set<() => void>();

/** Dev-only переключатель для проверки мобильного джойстика из панели F9 на ПК. */
export function setDevForceTouch(enabled: boolean): void {
  if (!import.meta.env.DEV) return;
  devTouchOverride = enabled;
  devTouchListeners.forEach((fn) => fn());
}

export function getDevForceTouch(): boolean {
  return import.meta.env.DEV && devTouchOverride;
}

function detectTouchCapability(): boolean {
  if (import.meta.env.DEV && devTouchOverride) return true;
  if (typeof window === 'undefined') return false;
  const coarse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const touchPoints = typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0;
  return coarse || touchPoints;
}

/** Авто-определение сенсорного устройства (скрыто на ПК, динамически реагирует на DevTools/тач). */
export function useIsTouchDevice(): boolean {
  const [isTouch, setIsTouch] = useState<boolean>(() => detectTouchCapability());

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const update = () => setIsTouch(detectTouchCapability());
    const onFirstTouch = () => setIsTouch(true);

    devTouchListeners.add(update);
    const mq = typeof window.matchMedia === 'function' ? window.matchMedia('(pointer: coarse)') : null;
    mq?.addEventListener('change', update);
    window.addEventListener('touchstart', onFirstTouch, { passive: true });
    window.addEventListener('resize', update);

    return () => {
      devTouchListeners.delete(update);
      mq?.removeEventListener('change', update);
      window.removeEventListener('touchstart', onFirstTouch);
      window.removeEventListener('resize', update);
    };
  }, []);

  return isTouch;
}

/**
 * Мобильное управление (показывается только на touch-устройствах):
 * - Слева: плавающий виртуальный джойстик (движение, карвинг, вращение в воздухе; обновляется через DOM-refs без ре-рендеров).
 * - Справа снизу: две крупные полупрозрачные кнопки — «Тормоз» и «Прыжок».
 */
export function TouchControls() {
  const isTouch = useIsTouchDevice();
  const gameStarted = useGameStore((s) => s.gameStarted);
  const paused = useGameStore((s) => s.paused);
  const shopOpen = useGameStore((s) => s.shopOpen);
  const prestigeModalOpen = useGameStore((s) => s.prestigeModalOpen);

  const [jumpActive, setJumpActive] = useState(false);
  const [brakeActive, setBrakeActive] = useState(false);

  const leftZoneRef = useRef<HTMLDivElement>(null);
  const floatingBaseRef = useRef<HTMLDivElement>(null);
  const floatingKnobRef = useRef<HTMLDivElement>(null);
  const idleHintRef = useRef<HTMLDivElement>(null);

  const stickPointerId = useRef<number | null>(null);
  const stickOrigin = useRef({ x: 0, y: 0 });
  const jumpPointerId = useRef<number | null>(null);
  const brakePointerId = useRef<number | null>(null);

  const visible = isTouch && gameStarted && !paused && !shopOpen && !prestigeModalOpen;

  useEffect(() => {
    if (!visible) {
      stickPointerId.current = null;
      jumpPointerId.current = null;
      brakePointerId.current = null;
      setJumpActive(false);
      setBrakeActive(false);
      touchInput.releaseAll();
    }
  }, [visible]);

  useEffect(() => {
    return () => {
      touchInput.releaseAll();
    };
  }, []);

  if (!visible) return null;

  const updateStickFromPointer = (clientX: number, clientY: number) => {
    const dx = clientX - stickOrigin.current.x;
    const dy = clientY - stickOrigin.current.y;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(dist, STICK_MAX_RADIUS);
    const ux = dist > 1e-4 ? dx / dist : 0;
    const uy = dist > 1e-4 ? dy / dist : 0;
    const kx = ux * clamped;
    const ky = uy * clamped;

    if (floatingKnobRef.current) {
      floatingKnobRef.current.style.transform = `translate3d(${kx.toFixed(1)}px, ${ky.toFixed(1)}px, 0)`;
    }
    // На экране ось Y направлена вниз, в игре moveY > 0 — движение вперёд (на север).
    touchInput.setStick(kx / STICK_MAX_RADIUS, -ky / STICK_MAX_RADIUS);
  };

  const resetStickVisual = () => {
    stickPointerId.current = null;
    touchInput.setStick(0, 0);
    if (floatingBaseRef.current) floatingBaseRef.current.style.opacity = '0';
    if (floatingKnobRef.current) floatingKnobRef.current.style.transform = 'translate3d(0px, 0px, 0)';
    if (idleHintRef.current) idleHintRef.current.style.opacity = '1';
  };

  return (
    <div className="pointer-events-none absolute inset-0 z-20 touch-none select-none" data-testid="touch-controls">
      {/* Левая сенсорная зона: плавающий виртуальный джойстик */}
      <div
        ref={leftZoneRef}
        data-testid="touch-joystick-zone"
        className="pointer-events-auto absolute bottom-0 left-0 top-16 w-[52%] touch-none select-none"
        onPointerDown={(e) => {
          if (stickPointerId.current !== null) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          stickPointerId.current = e.pointerId;

          const rect = e.currentTarget.getBoundingClientRect();
          const localX = e.clientX - rect.left;
          const localY = e.clientY - rect.top;
          stickOrigin.current = { x: e.clientX, y: e.clientY };

          if (idleHintRef.current) idleHintRef.current.style.opacity = '0';
          if (floatingBaseRef.current) {
            floatingBaseRef.current.style.left = `${localX.toFixed(1)}px`;
            floatingBaseRef.current.style.top = `${localY.toFixed(1)}px`;
            floatingBaseRef.current.style.opacity = '1';
          }
          if (floatingKnobRef.current) {
            floatingKnobRef.current.style.transform = 'translate3d(0px, 0px, 0)';
          }
          touchInput.setStick(0, 0);
        }}
        onPointerMove={(e) => {
          if (e.pointerId !== stickPointerId.current) return;
          e.preventDefault();
          updateStickFromPointer(e.clientX, e.clientY);
        }}
        onPointerUp={(e) => {
          if (e.pointerId !== stickPointerId.current) return;
          resetStickVisual();
        }}
        onPointerCancel={(e) => {
          if (e.pointerId !== stickPointerId.current) return;
          resetStickVisual();
        }}
        onLostPointerCapture={() => {
          if (stickPointerId.current !== null) resetStickVisual();
        }}
      >
        {/* Ненавязчивый ориентир в покое */}
        <div
          ref={idleHintRef}
          className="pointer-events-none absolute bottom-6 left-6 flex h-26 w-26 items-center justify-center rounded-full border border-white/25 bg-slate-950/25 backdrop-blur-xs transition-opacity duration-150"
        >
          <div className="h-10 w-10 rounded-full border border-white/40 bg-white/20 shadow-inner" />
        </div>

        {/* Активный плавающий джойстик в точке касания пальца */}
        <div
          ref={floatingBaseRef}
          style={{ opacity: 0, left: '72px', top: '72px' }}
          className="pointer-events-none absolute flex h-28 w-28 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-cyan-200/55 bg-slate-950/35 shadow-[0_0_24px_rgba(56,189,248,0.28)] backdrop-blur-sm transition-opacity duration-75"
        >
          <div
            ref={floatingKnobRef}
            className="h-12 w-12 rounded-full border border-white/75 bg-gradient-to-b from-white/75 to-cyan-200/60 shadow-lg"
          />
        </div>
      </div>

      {/* Правый нижний угол: две крупные полупрозрачные кнопки — Тормоз и Прыжок */}
      <div
        className="pointer-events-auto absolute bottom-5 right-4 flex items-end gap-3.5 sm:bottom-6 sm:right-6"
        style={{
          paddingBottom: 'env(safe-area-inset-bottom, 0px)',
          paddingRight: 'env(safe-area-inset-right, 0px)',
        }}
      >
        <button
          type="button"
          data-testid="touch-brake-btn"
          aria-label="Тормоз"
          onPointerDown={(e) => {
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            brakePointerId.current = e.pointerId;
            setBrakeActive(true);
            touchInput.setBrake(true);
          }}
          onPointerUp={(e) => {
            if (brakePointerId.current !== null && e.pointerId !== brakePointerId.current) return;
            brakePointerId.current = null;
            setBrakeActive(false);
            touchInput.setBrake(false);
          }}
          onPointerCancel={() => {
            brakePointerId.current = null;
            setBrakeActive(false);
            touchInput.setBrake(false);
          }}
          onLostPointerCapture={() => {
            brakePointerId.current = null;
            setBrakeActive(false);
            touchInput.setBrake(false);
          }}
          className={`flex h-17 w-17 touch-none flex-col items-center justify-center rounded-full border-2 text-xs font-extrabold text-white shadow-xl backdrop-blur-md transition-transform ${
            brakeActive
              ? 'scale-95 border-cyan-200 bg-cyan-400/45 shadow-[0_0_22px_rgba(34,211,238,0.5)]'
              : 'border-white/35 bg-slate-950/45'
          }`}
        >
          <span className="text-[11px] tracking-wide">Тормоз</span>
        </button>

        <button
          type="button"
          data-testid="touch-jump-btn"
          aria-label="Прыжок"
          onPointerDown={(e) => {
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            jumpPointerId.current = e.pointerId;
            setJumpActive(true);
            touchInput.pressJump();
          }}
          onPointerUp={(e) => {
            if (jumpPointerId.current !== null && e.pointerId !== jumpPointerId.current) return;
            jumpPointerId.current = null;
            setJumpActive(false);
            touchInput.releaseJump();
          }}
          onPointerCancel={() => {
            jumpPointerId.current = null;
            setJumpActive(false);
            touchInput.releaseJump();
          }}
          onLostPointerCapture={() => {
            jumpPointerId.current = null;
            setJumpActive(false);
            touchInput.releaseJump();
          }}
          className={`flex h-22 w-22 touch-none flex-col items-center justify-center rounded-full border-2 text-sm font-black text-white shadow-2xl backdrop-blur-md transition-transform ${
            jumpActive
              ? 'scale-95 border-amber-200 bg-amber-400/55 text-slate-950 shadow-[0_0_28px_rgba(251,191,36,0.65)]'
              : 'border-amber-200/65 bg-amber-400/28'
          }`}
        >
          <span>Прыжок</span>
        </button>
      </div>
    </div>
  );
}
