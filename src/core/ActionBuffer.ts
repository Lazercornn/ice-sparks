/**
 * Буфер действия (Jump Buffer / Trick Input Queue).
 * Нажатие «живёт» windowSec секунд симуляционного времени и может быть использовано один раз.
 */
export class ActionBuffer {
  private remaining = 0;
  private readonly windowSec: number;

  constructor(windowSec: number) {
    this.windowSec = windowSec;
  }

  press(): void {
    this.remaining = this.windowSec;
  }

  /** Есть ли неиспользованное нажатие в окне буфера. */
  get pending(): boolean {
    return this.remaining > 0;
  }

  get remainingSec(): number {
    return this.remaining;
  }

  consume(): void {
    this.remaining = 0;
  }

  /** Вызывается раз в фиксированный тик ПОСЛЕ того, как физика прочитала команду. */
  tick(dt: number): void {
    if (this.remaining > 0) {
      this.remaining -= dt;
      if (this.remaining < 1e-9) this.remaining = 0;
    }
  }

  reset(): void {
    this.remaining = 0;
  }
}
