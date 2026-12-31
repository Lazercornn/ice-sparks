import type { RampSpec } from '../../shared/types';
import { clamp01 } from '../../shared/math';

/**
 * Чистая геометрия и коллизия трамплина-кикера (без Three.js).
 * Локальная ось u ∈ [-length/2, +length/2] идёт вдоль направления заезда/вылета,
 * ось v ∈ [-width/2, +width/2] — поперёк деки.
 */

/** Профиль высоты трамплина для нормализованной координаты t ∈ [0, 1] (идентичен 3D-мешу). */
export function rampProfileHeight(tNorm: number, maxHeight: number): number {
  const t = clamp01(tNorm);
  return maxHeight * (0.35 * t + 0.65 * t * t);
}

export class RampCollider {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  readonly angle: number;
  readonly length: number;
  readonly width: number;
  readonly height: number;
  readonly kickVy: number;
  readonly fx: number;
  readonly fz: number;
  readonly rx: number;
  readonly rz: number;
  readonly halfL: number;
  readonly halfW: number;

  constructor(spec: RampSpec) {
    this.id = spec.id;
    this.x = spec.x;
    this.z = spec.z;
    this.angle = spec.angle;
    this.length = spec.length;
    this.width = spec.width;
    this.height = spec.height;
    this.kickVy = spec.kickVy;
    this.fx = Math.sin(spec.angle);
    this.fz = Math.cos(spec.angle);
    this.rx = this.fz;
    this.rz = -this.fx;
    this.halfL = spec.length * 0.5;
    this.halfW = spec.width * 0.5;
  }

  /** Продольная локальная координата (-halfL — вход со льда, +halfL — верхняя кромка). */
  localU(wx: number, wz: number): number {
    return (wx - this.x) * this.fx + (wz - this.z) * this.fz;
  }

  /** Поперечная локальная координата. */
  localV(wx: number, wz: number): number {
    return (wx - this.x) * this.rx + (wz - this.z) * this.rz;
  }

  /** Высота деки в мировой точке (или -1, если точка вне прямоугольника трамплина). */
  deckHeightAt(wx: number, wz: number): number {
    const u = this.localU(wx, wz);
    const v = this.localV(wx, wz);
    if (Math.abs(u) > this.halfL || Math.abs(v) > this.halfW) return -1;
    const t = (u + this.halfL) / this.length;
    return rampProfileHeight(t, this.height);
  }
}
