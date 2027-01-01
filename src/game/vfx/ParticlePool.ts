import * as THREE from 'three';
import { clamp01 } from '../../shared/math';

/**
 * Пул частиц на одном THREE.InstancedMesh (1 draw call, 0 аллокаций в update/emit).
 * Обслуживает: ледяную крошку Hockey Stop и приземления, искры гринда по перилам, звёздную вспышку Perfect.
 */

const POOL_SIZE = 640;

const FIREWORK_PALETTES = [
  [0x4fffb0, 0x5ce1e6, 0xffffff],
  [0xffd166, 0xff7b54, 0xfff3b0],
  [0xff4d94, 0xa855f7, 0xfef08a],
  [0x7fe5ff, 0x38bdf8, 0xfde047],
] as const;

export class ParticlePool {
  readonly mesh: THREE.InstancedMesh;
  private readonly geo: THREE.BufferGeometry;
  private readonly mat: THREE.MeshBasicMaterial;

  private readonly px = new Float32Array(POOL_SIZE);
  private readonly py = new Float32Array(POOL_SIZE);
  private readonly pz = new Float32Array(POOL_SIZE);
  private readonly vx = new Float32Array(POOL_SIZE);
  private readonly vy = new Float32Array(POOL_SIZE);
  private readonly vz = new Float32Array(POOL_SIZE);
  private readonly age = new Float32Array(POOL_SIZE);
  private readonly life = new Float32Array(POOL_SIZE);
  private readonly size = new Float32Array(POOL_SIZE);
  private readonly grav = new Float32Array(POOL_SIZE);
  private readonly drag = new Float32Array(POOL_SIZE);
  /** 1 = мягкое облачко (плавно расширяется и растворяется), 0 = обычная искра/крошка. */
  private readonly puffMode = new Uint8Array(POOL_SIZE);

  private cursor = 0;
  private hasLive = false;
  private colorDirty = false;
  private readonly scratchColor = new THREE.Color();

  constructor() {
    this.geo = new THREE.OctahedronGeometry(1, 0);
    this.mat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      toneMapped: false,
    });
    this.mesh = new THREE.InstancedMesh(this.geo, this.mat, POOL_SIZE);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;

    const arr = this.mesh.instanceMatrix.array as Float32Array;
    arr.fill(0);
    this.scratchColor.set('#ffffff');
    for (let i = 0; i < POOL_SIZE; i++) {
      this.mesh.setColorAt(i, this.scratchColor);
    }
    if (this.mesh.instanceColor) {
      this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }
  }

  /** Веер ледяной крошки из-под коньков при Hockey Stop. */
  emitIceSpray(x: number, y: number, z: number, sprayDirX: number, sprayDirZ: number, speedNorm: number): void {
    const count = 2 + Math.floor(speedNorm * 3);
    for (let i = 0; i < count; i++) {
      const spread = (Math.random() - 0.5) * 1.1;
      const cs = Math.cos(spread);
      const sn = Math.sin(spread);
      const dx = sprayDirX * cs - sprayDirZ * sn;
      const dz = sprayDirX * sn + sprayDirZ * cs;
      const sp = (2.2 + Math.random() * 3.4) * (0.5 + 0.6 * speedNorm);
      const tint = Math.random() > 0.35 ? 0xf2fbff : 0xbce8ff;
      this.spawn(
        x + (Math.random() - 0.5) * 0.2,
        y + 0.04 + Math.random() * 0.06,
        z + (Math.random() - 0.5) * 0.2,
        dx * sp,
        1.1 + Math.random() * 1.9,
        dz * sp,
        0.24 + Math.random() * 0.2,
        0.045 + Math.random() * 0.045,
        11.0,
        3.5,
        tint,
      );
    }
  }

  /** Кольцевой всплеск ледяных кристаллов при касании льда. */
  emitLandingBurst(x: number, y: number, z: number, impact: number): void {
    const k = clamp01(impact / 10);
    const count = Math.max(6, Math.round(8 + k * 12));
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
      const sp = (1.6 + Math.random() * 2.4) * (0.55 + 0.6 * k);
      this.spawn(
        x + Math.cos(ang) * 0.14,
        y + 0.04,
        z + Math.sin(ang) * 0.14,
        Math.cos(ang) * sp,
        0.9 + Math.random() * 1.6 * (0.6 + k),
        Math.sin(ang) * sp,
        0.22 + Math.random() * 0.18,
        0.04 + Math.random() * 0.035,
        12.0,
        4.0,
        Math.random() > 0.4 ? 0xffffff : 0x9be2ff,
      );
    }
  }

  /** Яркие золотистые искры из-под лезвий во время гринда по перилам. */
  emitGrindSparks(x: number, y: number, z: number, moveDirX: number, moveDirZ: number, speedNorm: number): void {
    const count = 2 + (Math.random() < speedNorm ? 1 : 0);
    const bx = -moveDirX;
    const bz = -moveDirZ;
    for (let i = 0; i < count; i++) {
      const spread = (Math.random() - 0.5) * 1.3;
      const cs = Math.cos(spread);
      const sn = Math.sin(spread);
      const dx = bx * cs - bz * sn;
      const dz = bx * sn + bz * cs;
      const sp = 2.0 + Math.random() * 3.8;
      const hex = Math.random() > 0.3 ? 0xffd166 : 0xff9f1c;
      this.spawn(
        x + (Math.random() - 0.5) * 0.12,
        y + 0.02,
        z + (Math.random() - 0.5) * 0.12,
        dx * sp,
        1.2 + Math.random() * 2.3,
        dz * sp,
        0.2 + Math.random() * 0.22,
        0.038 + Math.random() * 0.032,
        14.0,
        2.0,
        hex,
      );
    }
  }

  /** Праздничная вспышка звёзд при идеальном приземлении (Perfect). */
  emitPerfectBurst(x: number, y: number, z: number): void {
    const count = 22;
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + Math.random() * 0.2;
      const sp = 2.4 + Math.random() * 3.2;
      const hex = i % 3 === 0 ? 0x5eead4 : 0xffe066;
      this.spawn(
        x,
        y + 0.35 + Math.random() * 0.35,
        z,
        Math.cos(ang) * sp,
        1.8 + Math.random() * 2.6,
        Math.sin(ang) * sp,
        0.34 + Math.random() * 0.22,
        0.055 + Math.random() * 0.04,
        8.5,
        2.8,
        hex,
      );
    }
  }

  /** Вспышка снега и золотых искр при покупке/появлении объекта участка или проезде сквозь арку. */
  emitSpawnPop(x: number, y: number, z: number, count = 32): void {
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + Math.random() * 0.25;
      const sp = 2.2 + Math.random() * 4.4;
      const hex = i % 3 === 0 ? 0xffffff : i % 3 === 1 ? 0xffd166 : 0x4fffb0;
      this.spawn(
        x + (Math.random() - 0.5) * 0.6,
        Math.max(0.15, y * 0.5) + Math.random() * 0.5,
        z + (Math.random() - 0.5) * 0.6,
        Math.cos(ang) * sp,
        2.2 + Math.random() * 3.4,
        Math.sin(ang) * sp,
        0.42 + Math.random() * 0.26,
        0.065 + Math.random() * 0.05,
        8.0,
        2.4,
        hex,
      );
    }
  }

  /** Сферический залп праздничного салюта в небе на 100% застройки (0 аллокаций). */
  emitFireworkBurst(x: number, y: number, z: number, paletteIdx = 0): void {
    const pal = FIREWORK_PALETTES[Math.abs(paletteIdx) % FIREWORK_PALETTES.length]!;
    const count = 56;
    for (let i = 0; i < count; i++) {
      const u = Math.random() * 2 - 1;
      const theta = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.max(0, 1 - u * u));
      const sp = 4.6 + Math.random() * 5.8;
      const hex = pal[i % pal.length]!;
      this.spawn(
        x,
        y,
        z,
        Math.cos(theta) * r * sp,
        u * sp * 0.75 + 1.2,
        Math.sin(theta) * r * sp,
        0.95 + Math.random() * 0.5,
        0.16 + Math.random() * 0.1,
        3.2,
        1.4,
        hex,
      );
    }
  }

  /** Светящийся шлейф падающей «Ледяной кометы». */
  emitCometTrail(x: number, y: number, z: number): void {
    for (let i = 0; i < 4; i++) {
      const hex = i % 2 === 0 ? 0x7fe5ff : 0xffd166;
      this.spawn(
        x + (Math.random() - 0.5) * 0.35,
        y + (Math.random() - 0.5) * 0.35,
        z + (Math.random() - 0.5) * 0.35,
        (Math.random() - 0.5) * 1.6,
        0.6 + Math.random() * 1.4,
        (Math.random() - 0.5) * 1.6,
        0.34 + Math.random() * 0.22,
        0.1 + Math.random() * 0.07,
        2.0,
        2.2,
        hex,
      );
    }
  }

  /** Мощный взрыв Искр при активации трюка в зоне кометы. */
  emitCometExplosion(x: number, z: number): void {
    const count = 48;
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + Math.random() * 0.15;
      const sp = 3.0 + Math.random() * 6.5;
      const hex = i % 3 === 0 ? 0x5ce1e6 : i % 3 === 1 ? 0xffd166 : 0x4fffb0;
      this.spawn(
        x + Math.cos(ang) * 0.4,
        0.25 + Math.random() * 0.4,
        z + Math.sin(ang) * 0.4,
        Math.cos(ang) * sp,
        3.2 + Math.random() * 4.8,
        Math.sin(ang) * sp,
        0.55 + Math.random() * 0.35,
        0.09 + Math.random() * 0.06,
        7.5,
        2.0,
        hex,
      );
    }
  }

  /**
   * Небольшое комичное облачко позади фигуристки при 5%-й пасхалке прыжка:
   * 8 мягких частиц приглушённого салатово-болотного цвета (#8FA858 / #A3B86C),
   * плавно расширяется, чуть поднимается вверх и растворяется за 0.8–1.0 с (0 аллокаций).
   */
  emitEasterEggCloud(x: number, y: number, z: number, backDirX: number, backDirZ: number): void {
    const count = 8;
    const baseX = x + backDirX * 0.34;
    const baseY = y + 0.52;
    const baseZ = z + backDirZ * 0.34;
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + Math.random() * 0.45;
      const radial = 0.42 + Math.random() * 0.55;
      const driftBack = 0.45 + Math.random() * 0.65;
      const hex = i % 2 === 0 ? 0x8fa858 : 0xa3b86c;
      this.spawn(
        baseX + (Math.random() - 0.5) * 0.16,
        baseY + (Math.random() - 0.5) * 0.12,
        baseZ + (Math.random() - 0.5) * 0.16,
        backDirX * driftBack + Math.cos(ang) * radial,
        0.45 + Math.random() * 0.45,
        backDirZ * driftBack + Math.sin(ang) * radial,
        0.82 + Math.random() * 0.18,
        0.13 + Math.random() * 0.055,
        -0.38,
        2.7,
        hex,
        1,
      );
    }
  }

  update(dt: number): void {
    if (!this.hasLive && !this.colorDirty) return;
    const d = Math.min(dt, 0.05);
    const matArr = this.mesh.instanceMatrix.array as Float32Array;
    let anyAlive = false;

    for (let i = 0; i < POOL_SIZE; i++) {
      const lf = this.life[i] ?? 0;
      if (lf <= 0) continue;

      const nextAge = (this.age[i] ?? 0) + d;
      const o = i * 16;
      if (nextAge >= lf) {
        this.life[i] = 0;
        matArr[o] = 0;
        matArr[o + 5] = 0;
        matArr[o + 10] = 0;
        matArr[o + 15] = 1;
        continue;
      }

      anyAlive = true;
      this.age[i] = nextAge;

      const dampK = Math.exp(-(this.drag[i] ?? 0) * d);
      const vx = (this.vx[i] ?? 0) * dampK;
      const vy = (this.vy[i] ?? 0) * dampK - (this.grav[i] ?? 0) * d;
      const vz = (this.vz[i] ?? 0) * dampK;
      this.vx[i] = vx;
      this.vy[i] = vy;
      this.vz[i] = vz;

      const nx = (this.px[i] ?? 0) + vx * d;
      let ny = (this.py[i] ?? 0) + vy * d;
      const nz = (this.pz[i] ?? 0) + vz * d;
      if (ny < 0.02) {
        ny = 0.02;
        this.vy[i] = Math.abs(vy) * 0.25;
      }
      this.px[i] = nx;
      this.py[i] = ny;
      this.pz[i] = nz;

      const t = nextAge / lf;
      let s: number;
      if (this.puffMode[i] === 1) {
        // Плавное расширение облачка от 0.55× до ~1.7× с мягким растворением к концу жизни.
        const expand = 0.55 + 1.25 * Math.sin(Math.min(1, t * 1.35) * Math.PI * 0.5);
        const dissolve = 1 - t * t;
        s = (this.size[i] ?? 0.12) * expand * dissolve;
      } else {
        s = (this.size[i] ?? 0.04) * (1 - t);
      }
      matArr[o] = s;
      matArr[o + 1] = 0;
      matArr[o + 2] = 0;
      matArr[o + 3] = 0;
      matArr[o + 4] = 0;
      matArr[o + 5] = s;
      matArr[o + 6] = 0;
      matArr[o + 7] = 0;
      matArr[o + 8] = 0;
      matArr[o + 9] = 0;
      matArr[o + 10] = s;
      matArr[o + 11] = 0;
      matArr[o + 12] = nx;
      matArr[o + 13] = ny;
      matArr[o + 14] = nz;
      matArr[o + 15] = 1;
    }

    this.hasLive = anyAlive;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.colorDirty && this.mesh.instanceColor) {
      this.mesh.instanceColor.needsUpdate = true;
      this.colorDirty = false;
    }
  }

  clear(): void {
    this.life.fill(0);
    (this.mesh.instanceMatrix.array as Float32Array).fill(0);
    this.mesh.instanceMatrix.needsUpdate = true;
    this.hasLive = false;
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
  }

  private spawn(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    size: number,
    grav: number,
    drag: number,
    hex: number,
    puff = 0,
  ): void {
    const i = this.cursor;
    this.cursor = (i + 1) % POOL_SIZE;
    this.px[i] = x;
    this.py[i] = y;
    this.pz[i] = z;
    this.vx[i] = vx;
    this.vy[i] = vy;
    this.vz[i] = vz;
    this.age[i] = 0;
    this.life[i] = life;
    this.size[i] = size;
    this.grav[i] = grav;
    this.drag[i] = drag;
    this.puffMode[i] = puff;
    this.scratchColor.setHex(hex);
    this.mesh.setColorAt(i, this.scratchColor);
    this.hasLive = true;
    this.colorDirty = true;
  }
}
