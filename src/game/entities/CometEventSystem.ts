import * as THREE from 'three';
import type { CometHudState } from '../../shared/types';
import { clamp01, lerp } from '../../shared/math';
import { makeRadialTexture } from './PondWorld';
import type { ParticlePool } from '../vfx/ParticlePool';

/**
 * Случайное событие «Ледяные кометы»:
 * - Раз в 45–60 сек на лёд падает комета со световым шлейфом (~1.05 с полёта)
 *   и оставляет пульсирующую зону радиусом 3.3 м на 15 сек.
 * - Если заехать в зону и сделать там прыжок/трюк — взрыв Искр, мгновенная награда
 *   и временный буст +2× к множителю комбо на 10 сек.
 * - Все меши и Vector3 предвыделены (0 аллокаций в update).
 */

const COMET_MIN_INTERVAL = 45;
const COMET_MAX_INTERVAL = 60;
const FALL_DURATION = 1.05;
const ZONE_DURATION = 15.0;
const ZONE_RADIUS = 3.3;

type CometPhase = 'cooldown' | 'falling' | 'zone';

export class CometEventSystem {
  readonly group = new THREE.Group();

  private phase: CometPhase = 'cooldown';
  private timer = 0;
  private boostTimer = 0;

  private targetX = 0;
  private targetZ = 0;
  private startX = 0;
  private startY = 18;
  private startZ = 0;
  private currentX = 0;
  private currentY = 0;
  private currentZ = 0;

  private readonly headMesh: THREE.Mesh;
  private readonly zoneGroup = new THREE.Group();
  private readonly outerRing: THREE.Mesh;
  private readonly innerPool: THREE.Mesh;
  private readonly crystalCore: THREE.Mesh;
  private readonly ringMat: THREE.MeshBasicMaterial;
  private readonly poolMat: THREE.MeshBasicMaterial;
  private readonly coreMat: THREE.MeshStandardMaterial;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];

  private readonly projVec = new THREE.Vector3();
  private readonly hudState: CometHudState = {
    active: false,
    timeLeft: 0,
    ndcX: 0,
    ndcY: 0,
    offscreen: false,
    boostRemainingSec: 0,
  };

  constructor(
    private readonly arenaRadiusX: number,
    private readonly arenaRadiusZ: number,
  ) {
    this.timer = this.nextInterval();

    // Ядро летящей кометы
    const headGeo = this.trackGeo(new THREE.OctahedronGeometry(0.42, 1));
    const headMat = this.trackMat(
      new THREE.MeshBasicMaterial({ color: '#c8f7ff', toneMapped: false }),
    );
    this.headMesh = new THREE.Mesh(headGeo, headMat);
    this.headMesh.visible = false;
    this.headMesh.renderOrder = 6;
    this.group.add(this.headMesh);

    // Пульсирующая зона кометы на льду
    const ringGeo = this.trackGeo(new THREE.RingGeometry(ZONE_RADIUS - 0.18, ZONE_RADIUS, 48));
    ringGeo.rotateX(-Math.PI / 2);
    this.ringMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: '#5ce1e6',
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
        toneMapped: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      }),
    );
    this.outerRing = new THREE.Mesh(ringGeo, this.ringMat);
    this.outerRing.position.y = 0.035;
    this.outerRing.renderOrder = 4;

    const poolTex = this.trackTex(makeRadialTexture('rgba(92,225,230,0.65)', 'rgba(79,255,176,0)'));
    const poolGeo = this.trackGeo(new THREE.PlaneGeometry(ZONE_RADIUS * 2.2, ZONE_RADIUS * 2.2));
    poolGeo.rotateX(-Math.PI / 2);
    this.poolMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        map: poolTex,
        transparent: true,
        opacity: 0.65,
        depthWrite: false,
        toneMapped: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.innerPool = new THREE.Mesh(poolGeo, this.poolMat);
    this.innerPool.position.y = 0.028;
    this.innerPool.renderOrder = 3;

    const coreGeo = this.trackGeo(new THREE.OctahedronGeometry(0.45, 0));
    this.coreMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#a5f3fc',
        emissive: '#4fffb0',
        emissiveIntensity: 2.4,
        roughness: 0.15,
        flatShading: true,
      }),
    );
    this.crystalCore = new THREE.Mesh(coreGeo, this.coreMat);
    this.crystalCore.scale.set(0.75, 1.55, 0.75);
    this.crystalCore.position.y = 0.7;

    this.zoneGroup.add(this.innerPool, this.outerRing, this.crystalCore);
    this.zoneGroup.visible = false;
    this.group.add(this.zoneGroup);
  }

  get isZoneActive(): boolean {
    return this.phase === 'zone';
  }

  get zoneX(): number {
    return this.targetX;
  }

  get zoneZ(): number {
    return this.targetZ;
  }

  get boostRemainingSec(): number {
    return this.boostTimer;
  }

  reset(): void {
    this.phase = 'cooldown';
    this.timer = this.nextInterval();
    this.boostTimer = 0;
    this.headMesh.visible = false;
    this.zoneGroup.visible = false;
  }

  /** Принудительный спавн кометы (для кнопки тестирования в F9 и автоматического таймера). */
  spawnNow(avoidX = 0, avoidZ = 0): void {
    // Выбираем случайную точку внутри 76% радиуса пруда на комфортном удалении от игрока.
    let tx = 0;
    let tz = 0;
    for (let attempt = 0; attempt < 12; attempt++) {
      const ang = Math.random() * Math.PI * 2;
      const r = 0.25 + Math.random() * 0.5;
      tx = Math.cos(ang) * this.arenaRadiusX * r;
      tz = Math.sin(ang) * this.arenaRadiusZ * r;
      if ((tx - avoidX) ** 2 + (tz - avoidZ) ** 2 > 36) break;
    }
    this.targetX = tx;
    this.targetZ = tz;
    this.startX = tx + (Math.random() > 0.5 ? -9 : 9);
    this.startY = 17;
    this.startZ = tz - 10;
    this.currentX = this.startX;
    this.currentY = this.startY;
    this.currentZ = this.startZ;

    this.phase = 'falling';
    this.timer = FALL_DURATION;
    this.headMesh.position.set(this.startX, this.startY, this.startZ);
    this.headMesh.visible = true;
    this.zoneGroup.visible = false;
  }

  /**
   * Тик логики кометы. Возвращает true в момент удара кометы о лёд (для звука и вспышки).
   */
  step(dt: number, skaterX: number, skaterZ: number, particles: ParticlePool | null): boolean {
    if (this.boostTimer > 0) this.boostTimer = Math.max(0, this.boostTimer - dt);

    if (this.phase === 'cooldown') {
      this.timer -= dt;
      if (this.timer <= 0) {
        this.spawnNow(skaterX, skaterZ);
      }
      return false;
    }

    if (this.phase === 'falling') {
      this.timer -= dt;
      const t = 1 - clamp01(this.timer / FALL_DURATION);
      this.currentX = lerp(this.startX, this.targetX, t);
      this.currentY = lerp(this.startY, 0.25, t * t);
      this.currentZ = lerp(this.startZ, this.targetZ, t);
      this.headMesh.position.set(this.currentX, this.currentY, this.currentZ);
      this.headMesh.rotation.y += dt * 9;
      particles?.emitCometTrail(this.currentX, this.currentY, this.currentZ);

      if (this.timer <= 0) {
        this.phase = 'zone';
        this.timer = ZONE_DURATION;
        this.headMesh.visible = false;
        this.zoneGroup.position.set(this.targetX, 0, this.targetZ);
        this.zoneGroup.visible = true;
        particles?.emitSpawnPop(this.targetX, 0.35, this.targetZ, 34);
        return true;
      }
      return false;
    }

    // phase === 'zone'
    this.timer -= dt;
    if (this.timer <= 0) {
      this.phase = 'cooldown';
      this.timer = this.nextInterval();
      this.zoneGroup.visible = false;
    }
    return false;
  }

  /** Проверяет, находится ли игрок в активной зоне кометы, и активирует награду + буст +2× на 10 с! */
  tryClaimInZone(skaterX: number, skaterZ: number, particles: ParticlePool | null): boolean {
    if (this.phase !== 'zone') return false;
    const dx = skaterX - this.targetX;
    const dz = skaterZ - this.targetZ;
    if (dx * dx + dz * dz > ZONE_RADIUS * ZONE_RADIUS) return false;

    particles?.emitCometExplosion(this.targetX, this.targetZ);
    this.zoneGroup.visible = false;
    this.phase = 'cooldown';
    this.timer = this.nextInterval();
    this.boostTimer = 10.0;
    return true;
  }

  /** Визуальная пульсация зоны и проекция экранного индикатора направления (0 аллокаций). */
  updateVisuals(time: number, camera: THREE.PerspectiveCamera): CometHudState {
    if (this.phase === 'zone') {
      const pulse = 0.5 + 0.5 * Math.sin(time * 7.5);
      const urgency = this.timer < 4.0 ? 0.5 + 0.5 * Math.sin(time * 20) : 1.0;
      const ringScale = 0.94 + pulse * 0.09;
      this.outerRing.scale.set(ringScale, ringScale, 1);
      this.ringMat.opacity = (0.55 + pulse * 0.4) * urgency;
      this.poolMat.opacity = (0.35 + pulse * 0.3) * urgency;
      this.crystalCore.rotation.y = time * 2.8;
      this.crystalCore.position.y = 0.68 + Math.sin(time * 4.2) * 0.14;
    }

    const hs = this.hudState;
    const visibleTarget = this.phase === 'zone' || this.phase === 'falling';
    hs.active = visibleTarget;
    hs.timeLeft = this.phase === 'zone' ? Math.max(0, this.timer) : ZONE_DURATION;
    hs.boostRemainingSec = this.boostTimer;

    if (visibleTarget) {
      const wx = this.phase === 'falling' ? this.currentX : this.targetX;
      const wy = this.phase === 'falling' ? this.currentY : 0.6;
      const wz = this.phase === 'falling' ? this.currentZ : this.targetZ;
      this.projVec.set(wx, wy, wz).project(camera);
      let nx = this.projVec.x;
      let ny = this.projVec.y;
      if (this.projVec.z > 1) {
        nx = -nx;
        ny = -ny;
      }
      hs.ndcX = nx;
      hs.ndcY = ny;
      hs.offscreen = Math.abs(nx) > 0.82 || Math.abs(ny) > 0.78 || this.projVec.z > 1;
    } else {
      hs.ndcX = 0;
      hs.ndcY = 0;
      hs.offscreen = false;
    }

    return hs;
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    for (const t of this.textures) t.dispose();
    this.zoneGroup.clear();
    this.group.clear();
  }

  private nextInterval(): number {
    return COMET_MIN_INTERVAL + Math.random() * (COMET_MAX_INTERVAL - COMET_MIN_INTERVAL);
  }

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.geometries.push(g);
    return g;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.materials.push(m);
    return m;
  }

  private trackTex<T extends THREE.Texture>(t: T): T {
    this.textures.push(t);
    return t;
  }
}
