import type { MoveCommand } from '../shared/types';
import { ActionBuffer } from './ActionBuffer';

/**
 * Сырой ввод одного источника (клавиатура, геймпад, тач) — без кодов клавиш.
 * Источник заполняет структуру в poll(); InputManager сливает все источники.
 */
export interface RawInput {
  moveX: number;
  moveY: number;
  spin: number;
  jumpHeld: boolean;
  brake: boolean;
}

export interface InputSource {
  /** Дописать своё состояние в out (OR для кнопок, max по модулю для осей). */
  poll(out: RawInput): void;
  /** Нажатия прыжка (передний фронт), накопленные с прошлого вызова. */
  takeJumpPresses(): number;
  attach(): void;
  detach(): void;
}

/** Клавиатура: WASD + стрелки, Q/E (+ A/D и ←/→) — вращение в воздухе, Space — прыжок, Shift — торможение. */
export class KeyboardSource implements InputSource {
  private readonly down = new Set<string>();
  private jumpPresses = 0;
  private readonly target: EventTarget | null;
  private attached = false;

  constructor(target: EventTarget | null) {
    this.target = target;
  }

  attach(): void {
    if (this.attached || !this.target) return;
    this.attached = true;
    this.target.addEventListener('keydown', this.onKeyDown);
    this.target.addEventListener('keyup', this.onKeyUp);
    this.target.addEventListener('blur', this.onBlur);
  }

  detach(): void {
    if (!this.attached || !this.target) return;
    this.attached = false;
    this.target.removeEventListener('keydown', this.onKeyDown);
    this.target.removeEventListener('keyup', this.onKeyUp);
    this.target.removeEventListener('blur', this.onBlur);
    this.down.clear();
  }

  /** Публичный для тестов и для внешних обёрток. */
  handleKeyDown(code: string, repeat: boolean): boolean {
    if (!KeyboardSource.isGameKey(code)) return false;
    if (code === 'Space' && !repeat && !this.down.has('Space')) this.jumpPresses++;
    this.down.add(code);
    return true;
  }

  handleKeyUp(code: string): void {
    this.down.delete(code);
  }

  releaseAll(): void {
    this.down.clear();
  }

  poll(out: RawInput): void {
    const d = this.down;
    let x = 0;
    let y = 0;
    let sp = 0;
    if (d.has('KeyA') || d.has('ArrowLeft')) {
      x -= 1;
      sp -= 1;
    }
    if (d.has('KeyD') || d.has('ArrowRight')) {
      x += 1;
      sp += 1;
    }
    if (d.has('KeyQ')) sp -= 1;
    if (d.has('KeyE')) sp += 1;
    sp = Math.max(-1, Math.min(1, sp));

    if (d.has('KeyW') || d.has('ArrowUp')) y += 1;
    if (d.has('KeyS') || d.has('ArrowDown')) y -= 1;
    if (Math.abs(x) > Math.abs(out.moveX)) out.moveX = x;
    if (Math.abs(y) > Math.abs(out.moveY)) out.moveY = y;
    if (Math.abs(sp) > Math.abs(out.spin)) out.spin = sp;
    out.jumpHeld = out.jumpHeld || d.has('Space');
    out.brake = out.brake || d.has('ShiftLeft') || d.has('ShiftRight');
  }

  takeJumpPresses(): number {
    const n = this.jumpPresses;
    this.jumpPresses = 0;
    return n;
  }

  static isGameKey(code: string): boolean {
    switch (code) {
      case 'KeyW':
      case 'KeyA':
      case 'KeyS':
      case 'KeyD':
      case 'KeyQ':
      case 'KeyE':
      case 'ArrowUp':
      case 'ArrowDown':
      case 'ArrowLeft':
      case 'ArrowRight':
      case 'Space':
      case 'ShiftLeft':
      case 'ShiftRight':
        return true;
      default:
        return false;
    }
  }

  private readonly onKeyDown = (e: Event): void => {
    if (!(e instanceof KeyboardEvent)) return;
    // Не перехватываем клавиши, если фокус на кнопке/поле ввода.
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (this.handleKeyDown(e.code, e.repeat)) {
      e.preventDefault();
    }
  };

  private readonly onKeyUp = (e: Event): void => {
    if (!(e instanceof KeyboardEvent)) return;
    this.handleKeyUp(e.code);
  };

  private readonly onBlur = (): void => {
    this.releaseAll();
  };
}

/**
 * InputManager: сливает источники и выдаёт абстрактную MoveCommand.
 * Jump Buffer (по умолчанию 140 мс) живёт здесь; Coyote Time — в физике (зависит от опоры).
 */
export class InputManager {
  private readonly sources: InputSource[] = [];
  private readonly raw: RawInput = { moveX: 0, moveY: 0, spin: 0, jumpHeld: false, brake: false };
  private readonly command: MoveCommand = {
    moveX: 0,
    moveY: 0,
    spin: 0,
    jump: false,
    jumpHeld: false,
    brake: false,
  };
  readonly jumpBuffer: ActionBuffer;
  private actionCount = 0;

  constructor(jumpBufferSec: number) {
    this.jumpBuffer = new ActionBuffer(jumpBufferSec);
  }

  addSource(source: InputSource): void {
    this.sources.push(source);
  }

  attach(): void {
    for (const s of this.sources) s.attach();
  }

  detach(): void {
    for (const s of this.sources) s.detach();
  }

  /** Есть ли активное управление (для мгновенного прерывания Build Showcase камеры). */
  get hasActivity(): boolean {
    return this.actionCount > 0;
  }

  /** Вызывается в начале фиксированного тика. Возвращает переиспользуемый объект. */
  sample(): MoveCommand {
    const raw = this.raw;
    raw.moveX = 0;
    raw.moveY = 0;
    raw.spin = 0;
    raw.jumpHeld = false;
    raw.brake = false;
    let presses = 0;
    for (const s of this.sources) {
      s.poll(raw);
      presses += s.takeJumpPresses();
    }
    if (presses > 0) this.jumpBuffer.press();

    let mx = raw.moveX;
    let my = raw.moveY;
    const len = Math.hypot(mx, my);
    if (len > 1) {
      mx /= len;
      my /= len;
    }
    const cmd = this.command;
    cmd.moveX = mx;
    cmd.moveY = my;
    // Вращение НЕ делится на √2 при зажатом W — полный отклик 360° с трамплина!
    cmd.spin = Math.max(-1, Math.min(1, raw.spin));
    cmd.jump = this.jumpBuffer.pending;
    cmd.jumpHeld = raw.jumpHeld;
    cmd.brake = raw.brake;
    const active = len > 0.01 || Math.abs(cmd.spin) > 0.01 || raw.jumpHeld || raw.brake || presses > 0;
    this.actionCount = active ? this.actionCount + 1 : 0;
    return cmd;
  }

  /** Физика сообщает, что прыжок исполнен — буфер очищается. */
  consumeJump(): void {
    this.jumpBuffer.consume();
    this.command.jump = false;
  }

  /** Вызывается в конце фиксированного тика. */
  tick(dt: number): void {
    this.jumpBuffer.tick(dt);
  }
}
