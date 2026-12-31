/**
 * Fixed Timestep (60 Hz) + интерполяция + clamp кадра.
 * Физика всегда шагает с FIXED_DT, рендер получает alpha = accumulator / FIXED_DT.
 */

export const FIXED_DT = 1 / 60;
export const MAX_FRAME_DT = 0.05;

export interface GameLoopCallbacks {
  fixedUpdate(dt: number): void;
  render(alpha: number, frameDt: number): void;
}

type RafFn = (cb: (timeMs: number) => void) => number;
type CancelRafFn = (id: number) => void;

export class GameLoop {
  private accumulator = 0;
  private lastTimeMs = -1;
  private rafId = 0;
  private running = false;
  private readonly callbacks: GameLoopCallbacks;
  private readonly raf: RafFn;
  private readonly cancelRaf: CancelRafFn;

  constructor(callbacks: GameLoopCallbacks, raf?: RafFn, cancelRaf?: CancelRafFn) {
    this.callbacks = callbacks;
    this.raf = raf ?? ((cb) => requestAnimationFrame(cb));
    this.cancelRaf = cancelRaf ?? ((id) => cancelAnimationFrame(id));
  }

  get isRunning(): boolean {
    return this.running;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTimeMs = -1;
    this.accumulator = 0;
    this.rafId = this.raf(this.onFrame);
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    this.cancelRaf(this.rafId);
    this.rafId = 0;
  }

  /**
   * Продвигает симуляцию на реальный кадр frameDt (секунды).
   * Возвращает количество выполненных фиксированных тиков. Публичный для тестов.
   */
  advance(frameDt: number): number {
    const dt = frameDt > MAX_FRAME_DT ? MAX_FRAME_DT : frameDt < 0 ? 0 : frameDt;
    this.accumulator += dt;
    let ticks = 0;
    // Небольшой эпсилон защищает от потери тика из-за погрешности float.
    while (this.accumulator >= FIXED_DT - 1e-9) {
      this.callbacks.fixedUpdate(FIXED_DT);
      this.accumulator -= FIXED_DT;
      ticks++;
    }
    if (this.accumulator < 0) this.accumulator = 0;
    this.callbacks.render(this.accumulator / FIXED_DT, dt);
    return ticks;
  }

  private readonly onFrame = (timeMs: number): void => {
    if (!this.running) return;
    const frameDt = this.lastTimeMs < 0 ? FIXED_DT : (timeMs - this.lastTimeMs) / 1000;
    this.lastTimeMs = timeMs;
    this.advance(frameDt);
    if (this.running) this.rafId = this.raf(this.onFrame);
  };
}
