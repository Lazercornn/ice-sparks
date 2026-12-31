import type { RailSpec, Vec3 } from '../../shared/types';
import { angleDelta, clamp, clamp01, lerp } from '../../shared/math';

/**
 * Чистый математический сплайн перил (Catmull-Rom + LUT по длине дуги + AABB).
 * Не зависит от Three.js — работает в headless Vitest и даёт 0 аллокаций в fixedUpdate.
 */

export interface SplineSample {
  x: number;
  y: number;
  z: number;
  tx: number;
  ty: number;
  tz: number;
  s: number;
  /** Угловая кривизна в плоскости XZ (рад/м) для Corner Boost. */
  curvature: number;
}

export interface SplineHit extends SplineSample {
  distXz: number;
}

interface Aabb {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

/** Стандартный Catmull-Rom (tension = 0.5) для t ∈ [0, 1]. */
function catmullRom1D(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const v0 = (p2 - p0) * 0.5;
  const v1 = (p3 - p1) * 0.5;
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * p1 - 2 * p2 + v0 + v1) * t3 + (-3 * p1 + 3 * p2 - 2 * v0 - v1) * t2 + v0 * t + p1;
}

export function evaluateCatmullRom(points: readonly Vec3[], uGlobal: number, out: Vec3): Vec3 {
  const n = points.length;
  if (n === 0) {
    out.x = out.y = out.z = 0;
    return out;
  }
  if (n === 1) {
    const only = points[0]!;
    out.x = only.x;
    out.y = only.y;
    out.z = only.z;
    return out;
  }
  const segCount = n - 1;
  const scaled = clamp01(uGlobal) * segCount;
  const seg = Math.min(segCount - 1, Math.floor(scaled));
  const localT = scaled - seg;

  const p1 = points[seg]!;
  const p2 = points[seg + 1]!;
  const p0 = seg > 0 ? points[seg - 1]! : { x: 2 * p1.x - p2.x, y: 2 * p1.y - p2.y, z: 2 * p1.z - p2.z };
  const p3 =
    seg + 2 < n ? points[seg + 2]! : { x: 2 * p2.x - p1.x, y: 2 * p2.y - p1.y, z: 2 * p2.z - p1.z };

  out.x = catmullRom1D(p0.x, p1.x, p2.x, p3.x, localT);
  out.y = catmullRom1D(p0.y, p1.y, p2.y, p3.y, localT);
  out.z = catmullRom1D(p0.z, p1.z, p2.z, p3.z, localT);
  return out;
}

export class GrindSpline {
  readonly id: string;
  readonly controlPoints: readonly Vec3[];
  readonly samples: readonly SplineSample[];
  readonly totalLength: number;
  readonly aabb: Readonly<Aabb>;

  constructor(spec: RailSpec, segments = 48) {
    this.id = spec.id;
    this.controlPoints = spec.points;
    const count = Math.max(8, segments);
    const rawPts: Vec3[] = [];
    for (let i = 0; i <= count; i++) {
      const pt = { x: 0, y: 0, z: 0 };
      evaluateCatmullRom(spec.points, i / count, pt);
      rawPts.push(pt);
    }

    let accLen = 0;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    const built: SplineSample[] = [];
    for (let i = 0; i <= count; i++) {
      const cur = rawPts[i]!;
      if (i > 0) {
        const prev = rawPts[i - 1]!;
        accLen += Math.hypot(cur.x - prev.x, cur.y - prev.y, cur.z - prev.z);
      }
      if (cur.x < minX) minX = cur.x;
      if (cur.x > maxX) maxX = cur.x;
      if (cur.y < minY) minY = cur.y;
      if (cur.y > maxY) maxY = cur.y;
      if (cur.z < minZ) minZ = cur.z;
      if (cur.z > maxZ) maxZ = cur.z;

      const prevT = rawPts[Math.max(0, i - 1)]!;
      const nextT = rawPts[Math.min(count, i + 1)]!;
      let tx = nextT.x - prevT.x;
      let ty = nextT.y - prevT.y;
      let tz = nextT.z - prevT.z;
      const tl = Math.hypot(tx, ty, tz) || 1;
      tx /= tl;
      ty /= tl;
      tz /= tl;

      built.push({ x: cur.x, y: cur.y, z: cur.z, tx, ty, tz, s: accLen, curvature: 0 });
    }

    for (let i = 1; i < count; i++) {
      const a = built[i - 1]!;
      const b = built[i + 1]!;
      const ds = Math.max(1e-3, b.s - a.s);
      const angA = Math.atan2(a.tx, a.tz);
      const angB = Math.atan2(b.tx, b.tz);
      built[i]!.curvature = Math.abs(angleDelta(angA, angB)) / ds;
    }
    if (built.length >= 2) {
      built[0]!.curvature = built[1]!.curvature;
      built[count]!.curvature = built[count - 1]!.curvature;
    }

    this.samples = built;
    this.totalLength = accLen;
    this.aabb = { minX, maxX, minY, maxY, minZ, maxZ };
  }

  /** O(1) AABB-отсечение + поиск ближайшей точки на LUT внутри цилиндра захвата. */
  findClosest(
    px: number,
    py: number,
    pz: number,
    radiusXz: number,
    minDy: number,
    maxDy: number,
    out: SplineHit,
  ): boolean {
    const b = this.aabb;
    if (
      px < b.minX - radiusXz ||
      px > b.maxX + radiusXz ||
      pz < b.minZ - radiusXz ||
      pz > b.maxZ + radiusXz ||
      py < b.minY + minDy ||
      py > b.maxY + maxDy
    ) {
      return false;
    }

    let bestDistSq = radiusXz * radiusXz;
    let found = false;
    const pts = this.samples;

    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]!;
      const c = pts[i + 1]!;
      const abx = c.x - a.x;
      const abz = c.z - a.z;
      const lenSq = abx * abx + abz * abz;
      const t = lenSq > 1e-8 ? clamp01(((px - a.x) * abx + (pz - a.z) * abz) / lenSq) : 0;

      const qx = a.x + abx * t;
      const qy = lerp(a.y, c.y, t);
      const qz = a.z + abz * t;
      const dy = py - qy;
      if (dy < minDy || dy > maxDy) continue;

      const dx = px - qx;
      const dz = pz - qz;
      const dSq = dx * dx + dz * dz;
      if (dSq <= bestDistSq) {
        bestDistSq = dSq;
        found = true;
        out.x = qx;
        out.y = qy;
        out.z = qz;
        let tx = lerp(a.tx, c.tx, t);
        let ty = lerp(a.ty, c.ty, t);
        let tz = lerp(a.tz, c.tz, t);
        const tl = Math.hypot(tx, ty, tz) || 1;
        out.tx = tx / tl;
        out.ty = ty / tl;
        out.tz = tz / tl;
        out.s = lerp(a.s, c.s, t);
        out.curvature = lerp(a.curvature, c.curvature, t);
        out.distXz = Math.sqrt(dSq);
      }
    }
    return found;
  }

  /** Сэмплирует позицию и касательную по пройденному расстоянию s ∈ [0, totalLength]. */
  sampleAtDistance(s: number, out: SplineSample): SplineSample {
    const pts = this.samples;
    const clamped = clamp(s, 0, this.totalLength);
    let lo = 0;
    let hi = pts.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if ((pts[mid]?.s ?? 0) <= clamped) lo = mid;
      else hi = mid;
    }
    const a = pts[lo]!;
    const b = pts[hi]!;
    const span = b.s - a.s;
    const t = span > 1e-6 ? clamp01((clamped - a.s) / span) : 0;

    out.x = lerp(a.x, b.x, t);
    out.y = lerp(a.y, b.y, t);
    out.z = lerp(a.z, b.z, t);
    let tx = lerp(a.tx, b.tx, t);
    let ty = lerp(a.ty, b.ty, t);
    let tz = lerp(a.tz, b.tz, t);
    const tl = Math.hypot(tx, ty, tz) || 1;
    out.tx = tx / tl;
    out.ty = ty / tl;
    out.tz = tz / tl;
    out.s = clamped;
    out.curvature = lerp(a.curvature, b.curvature, t);
    return out;
  }
}
