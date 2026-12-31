import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ArchSpec, OnboardingOrbSpec, RailSpec, RampSpec, RinkSlotSpec, RinkSpec } from '../../shared/types';
import { GrindSpline } from '../physics/GrindSpline';
import { RampCollider, rampProfileHeight } from '../physics/RampCollider';
import { makeRadialTexture } from './PondWorld';

/**
 * Управляет всеми 14 покупаемыми слотами участка «Замёрзший пруд», 6 стартовыми Искрами
 * и пространственными синергиями (круги света фонарей +30%, световые арки +1×, зрители).
 * Каждый слот собирается в 1–2 сшитых меша (vertexColors + shared emissive),
 * удерживая сцену < 100 draw calls даже на 100% застройки, с pop-in анимацией 0 → 1.15 → 1.0.
 */

interface SlotRuntime {
  spec: RinkSlotSpec;
  group: THREE.Group;
  hitboxGroup: THREE.Group | null;
  rampCollider: RampCollider | null;
  railSpline: GrindSpline | null;
  unlocked: boolean;
  animating: boolean;
  scale: number;
  scaleVel: number;
  archCooldown: number;
  isAudience: boolean;
  baseY: number;
}

interface OrbRuntime {
  spec: OnboardingOrbSpec;
  mesh: THREE.Mesh;
  collected: boolean;
}

function paintGeo(raw: THREE.BufferGeometry, hex: string): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw;
  if (g !== raw) raw.dispose();
  if (g.getAttribute('uv')) g.deleteAttribute('uv');
  const count = g.getAttribute('position').count;
  const col = new THREE.Color(hex);
  const arr = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    arr[i * 3] = col.r;
    arr[i * 3 + 1] = col.g;
    arr[i * 3 + 2] = col.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  g.computeVertexNormals();
  return g;
}

export class WorldObjectManager {
  readonly group = new THREE.Group();
  readonly hitboxesGroup = new THREE.Group();

  private readonly slots: SlotRuntime[] = [];
  private readonly orbs: OrbRuntime[] = [];
  private activeRampsList: RampCollider[] = [];
  private activeRailsList: GrindSpline[] = [];

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];

  private readonly opaqueVertexMat: THREE.MeshStandardMaterial;
  private readonly warmBulbMat: THREE.MeshStandardMaterial;
  private readonly archGlowMat: THREE.MeshStandardMaterial;
  private readonly chevronMat: THREE.MeshStandardMaterial;
  private readonly railTubeMat: THREE.MeshStandardMaterial;
  private readonly lanternPoolMat: THREE.MeshBasicMaterial;
  private readonly orbMat: THREE.MeshStandardMaterial;

  private cheerTimer = 0;

  constructor(private readonly rink: RinkSpec, magnetRadius: number) {
    this.opaqueVertexMat = this.trackMat(
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.05, flatShading: true }),
    );
    this.warmBulbMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#ffe6a8',
        emissive: '#ffb84d',
        emissiveIntensity: 1.6,
        roughness: 0.35,
        flatShading: true,
      }),
    );
    this.archGlowMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#a5f3fc',
        emissive: '#38bdf8',
        emissiveIntensity: 2.1,
        roughness: 0.25,
        flatShading: true,
      }),
    );
    this.chevronMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#fef08a',
        emissive: '#f59e0b',
        emissiveIntensity: 1.4,
        roughness: 0.3,
        side: THREE.DoubleSide,
      }),
    );
    this.railTubeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#ffb74d',
        emissive: '#d97706',
        emissiveIntensity: 0.5,
        roughness: 0.24,
        metalness: 0.78,
      }),
    );
    const glowTex = this.trackTex(makeRadialTexture('rgba(255,196,110,0.75)', 'rgba(255,170,80,0)'));
    this.lanternPoolMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        map: glowTex,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        opacity: 0.45,
      }),
    );
    this.orbMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#fff3b0',
        emissive: '#fbbf24',
        emissiveIntensity: 2.2,
        roughness: 0.2,
        flatShading: true,
      }),
    );

    this.buildOnboardingOrbs(rink.onboardingOrbs);
    for (const slot of rink.slots) {
      this.slots.push(this.buildSlot(slot, magnetRadius));
    }

    this.hitboxesGroup.visible = false;
    this.group.add(this.hitboxesGroup);
  }

  get activeRamps(): readonly RampCollider[] {
    return this.activeRampsList;
  }

  get activeRails(): readonly GrindSpline[] {
    return this.activeRailsList;
  }

  get hitboxesVisible(): boolean {
    return this.hitboxesGroup.visible;
  }

  toggleHitboxes(): boolean {
    this.hitboxesGroup.visible = !this.hitboxesGroup.visible;
    return this.hitboxesGroup.visible;
  }

  /** Синхронизирует открытые слоты и собранные орбы с сохранением (например при загрузке или сбросе). */
  syncFromSave(unlockedSlotIds: readonly string[], collectedOrbIds: readonly string[]): void {
    const unlockedSet = new Set(unlockedSlotIds);
    for (const entry of this.slots) {
      const isOpen = unlockedSet.has(entry.spec.id);
      entry.unlocked = isOpen;
      entry.animating = false;
      entry.scale = isOpen ? 1 : 0;
      entry.scaleVel = 0;
      entry.group.visible = isOpen;
      entry.group.scale.setScalar(isOpen ? 1 : 0.001);
      if (entry.hitboxGroup) entry.hitboxGroup.visible = isOpen;
    }

    const orbSet = new Set(collectedOrbIds);
    for (const orb of this.orbs) {
      orb.collected = orbSet.has(orb.spec.id);
      orb.mesh.visible = !orb.collected;
    }

    this.rebuildActiveColliders();
  }

  /** Открывает купленный слот с пружинистой pop-in анимацией scale 0 → 1.15 → 1.0. */
  unlockSlot(slotId: string, animate: boolean): RinkSlotSpec | null {
    const entry = this.slots.find((s) => s.spec.id === slotId);
    if (!entry) return null;
    entry.unlocked = true;
    entry.group.visible = true;
    if (entry.hitboxGroup) entry.hitboxGroup.visible = true;

    if (animate) {
      entry.animating = true;
      entry.scale = 0.02;
      entry.scaleVel = 6.4; // даёт упругий перелёт до ~1.15 перед посадкой в 1.0
      entry.group.scale.setScalar(0.02);
    } else {
      entry.animating = false;
      entry.scale = 1;
      entry.scaleVel = 0;
      entry.group.scale.setScalar(1);
    }
    this.rebuildActiveColliders();
    return entry.spec;
  }

  /** Обновляет свечение тёплых фонарей/гирлянд/окон от AtmosphereController. */
  applyWarmLights(color: THREE.Color, emissiveIntensity: number, glowOpacity: number): void {
    this.warmBulbMat.emissive.copy(color);
    this.warmBulbMat.emissiveIntensity = emissiveIntensity;
    this.lanternPoolMat.opacity = glowOpacity;
  }

  /** Запускает радостное подпрыгивание зрителей при закрытии комбо ×4+. */
  triggerAudienceCheer(): void {
    this.cheerTimer = 1.15;
  }

  /** Возвращает 1.3 (+30%), если фигурист находится в круге света купленного фонаря, иначе 1.0. */
  getLanternMultiplierAt(x: number, z: number): number {
    let best = 1.0;
    for (let i = 0; i < this.slots.length; i++) {
      const sl = this.slots[i]!;
      if (!sl.unlocked || !sl.spec.lanterns || !sl.spec.lanternZoneMult) continue;
      const mult = sl.spec.lanternZoneMult;
      const list = sl.spec.lanterns;
      for (let j = 0; j < list.length; j++) {
        const ln = list[j]!;
        const dx = x - ln.x;
        const dz = z - ln.z;
        if (dx * dx + dz * dz <= ln.radius * ln.radius && mult > best) {
          best = mult;
        }
      }
    }
    return best;
  }

  /** Проверяет проезд сквозь любую открытую световую арку (0 аллокаций в кадре). */
  checkArchPass(prevX: number, prevZ: number, curX: number, curZ: number, dt: number): ArchSpec | null {
    let passed: ArchSpec | null = null;
    for (let i = 0; i < this.slots.length; i++) {
      const sl = this.slots[i]!;
      if (sl.archCooldown > 0) sl.archCooldown = Math.max(0, sl.archCooldown - dt);
      const arch = sl.spec.arch;
      if (!sl.unlocked || !arch || sl.archCooldown > 0) continue;

      const nx = Math.sin(arch.angle);
      const nz = Math.cos(arch.angle);
      const rx = nz;
      const rz = -nx;

      const d0 = (prevX - arch.x) * nx + (prevZ - arch.z) * nz;
      const d1 = (curX - arch.x) * nx + (curZ - arch.z) * nz;
      // Пересечение плоскости ворот в любую сторону.
      if ((d0 <= 0 && d1 > 0) || (d0 >= 0 && d1 < 0)) {
        const lat = Math.abs((curX - arch.x) * rx + (curZ - arch.z) * rz);
        if (lat <= arch.halfWidth + 0.35) {
          sl.archCooldown = 2.0;
          passed = arch;
        }
      }
    }
    return passed;
  }

  /** Проверяет сбор одной из 6 стартовых Искр онбординга. */
  checkOrbPickup(x: number, z: number, radius = 1.35): OnboardingOrbSpec | null {
    const rSq = radius * radius;
    for (let i = 0; i < this.orbs.length; i++) {
      const orb = this.orbs[i]!;
      if (orb.collected) continue;
      const dx = x - orb.spec.x;
      const dz = z - orb.spec.z;
      if (dx * dx + dz * dz <= rSq) {
        orb.collected = true;
        orb.mesh.visible = false;
        return orb.spec;
      }
    }
    return null;
  }

  /** Высота деки активного трамплина под точкой (x, z) для LandingRing. */
  surfaceHeightAt(x: number, z: number, skaterY: number): number {
    let best = 0;
    for (let i = 0; i < this.activeRampsList.length; i++) {
      const h = this.activeRampsList[i]!.deckHeightAt(x, z);
      if (h > best && skaterY >= h - 0.1) best = h;
    }
    return best;
  }

  update(dt: number, time: number): void {
    const d = Math.min(dt, 0.05);
    this.chevronMat.emissiveIntensity = 1.1 + 0.7 * (0.5 + 0.5 * Math.sin(time * 4.4));
    this.archGlowMat.emissiveIntensity = 1.9 + 0.5 * Math.sin(time * 3.2);

    if (this.cheerTimer > 0) this.cheerTimer = Math.max(0, this.cheerTimer - d);
    const cheerBounce = this.cheerTimer > 0 ? Math.abs(Math.sin(time * 16)) * 0.22 : 0;

    // Пружина pop-in (0 → 1.15 → 1.0) и реакция зрителей.
    for (let i = 0; i < this.slots.length; i++) {
      const sl = this.slots[i]!;
      if (!sl.unlocked) continue;
      if (sl.animating) {
        const k = 185;
        const c = 12.2;
        sl.scaleVel += (-(sl.scale - 1) * k - sl.scaleVel * c) * d;
        sl.scale += sl.scaleVel * d;
        if (Math.abs(sl.scale - 1) < 0.003 && Math.abs(sl.scaleVel) < 0.02) {
          sl.scale = 1;
          sl.scaleVel = 0;
          sl.animating = false;
        }
        sl.group.scale.setScalar(Math.max(0.01, sl.scale));
      }
      if (sl.isAudience) {
        sl.group.position.y = sl.baseY + cheerBounce;
      }
    }

    // Вращение и парение стартовых кристаллов-Искр.
    for (let i = 0; i < this.orbs.length; i++) {
      const orb = this.orbs[i]!;
      if (orb.collected) continue;
      orb.mesh.rotation.y = time * 2.4 + i * 0.7;
      orb.mesh.position.y = 0.42 + Math.sin(time * 3.4 + i * 0.9) * 0.1;
    }
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    for (const t of this.textures) t.dispose();
    this.hitboxesGroup.clear();
    this.group.clear();
  }

  // ---------------------------------------------------------------------------

  private rebuildActiveColliders(): void {
    const ramps: RampCollider[] = [];
    const rails: GrindSpline[] = [];
    for (const sl of this.slots) {
      if (!sl.unlocked) continue;
      if (sl.rampCollider) ramps.push(sl.rampCollider);
      if (sl.railSpline) rails.push(sl.railSpline);
    }
    this.activeRampsList = ramps;
    this.activeRailsList = rails;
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

  private buildOnboardingOrbs(specs: readonly OnboardingOrbSpec[]): void {
    const orbGeo = this.trackGeo(new THREE.OctahedronGeometry(0.24, 0));
    for (const spec of specs) {
      const mesh = new THREE.Mesh(orbGeo, this.orbMat);
      mesh.position.set(spec.x, 0.42, spec.z);
      mesh.scale.set(0.85, 1.35, 0.85);
      mesh.castShadow = false;
      this.group.add(mesh);
      this.orbs.push({ spec, mesh, collected: false });
    }
  }

  private addMergedMeshes(
    target: THREE.Group,
    opaqueParts: THREE.BufferGeometry[],
    warmParts: THREE.BufferGeometry[] = [],
    castShadow = true,
  ): void {
    if (opaqueParts.length > 0) {
      const merged = mergeGeometries(opaqueParts, false);
      opaqueParts.forEach((p) => p.dispose());
      if (merged) {
        const mesh = new THREE.Mesh(this.trackGeo(merged), this.opaqueVertexMat);
        mesh.castShadow = castShadow;
        mesh.receiveShadow = true;
        target.add(mesh);
      }
    }
    if (warmParts.length > 0) {
      const mergedWarm = mergeGeometries(warmParts, false);
      warmParts.forEach((p) => p.dispose());
      if (mergedWarm) {
        const mesh = new THREE.Mesh(this.trackGeo(mergedWarm), this.warmBulbMat);
        target.add(mesh);
      }
    }
  }

  private buildSlot(spec: RinkSlotSpec, magnetRadius: number): SlotRuntime {
    const slotGroup = new THREE.Group();
    // Позиционируем пивот группы в точке фокуса на уровне льда (y = 0), чтобы pop-in вырастал прямо из снега/льда!
    const px = spec.focus.x;
    const pz = spec.focus.z;
    slotGroup.position.set(px, 0, pz);
    slotGroup.visible = false;
    this.group.add(slotGroup);

    let hitboxGroup: THREE.Group | null = null;
    let rampCollider: RampCollider | null = null;
    let railSpline: GrindSpline | null = null;

    switch (spec.kind) {
      case 'lantern':
      case 'lantern_alley':
        this.populateLanterns(slotGroup, px, pz, spec);
        break;
      case 'ramp':
        if (spec.ramp) {
          rampCollider = new RampCollider(spec.ramp);
          this.populateRamp(slotGroup, px, pz, spec.ramp);
          hitboxGroup = this.createRampHitbox(spec.ramp);
        }
        break;
      case 'rail':
        if (spec.rail) {
          railSpline = new GrindSpline(spec.rail, 48);
          this.populateRail(slotGroup, px, pz, spec.rail, railSpline);
          hitboxGroup = this.createRailHitbox(spec.rail, railSpline, magnetRadius);
        }
        break;
      case 'trees':
        this.populateTreeGrove(slotGroup, px, pz);
        break;
      case 'garlands':
        this.populateBorderGarlands(slotGroup, px, pz);
        break;
      case 'audience':
        this.populateAudienceBenches(slotGroup);
        break;
      case 'arch':
        if (spec.arch) this.populateLightArch(slotGroup, px, pz, spec.arch);
        break;
      case 'kiosk':
        this.populateCocoaKiosk(slotGroup);
        break;
      case 'snowman_tribune':
        this.populateSnowmanTribune(slotGroup);
        break;
      case 'grand_tree':
        this.populateGrandTree(slotGroup);
        break;
    }

    if (hitboxGroup) {
      hitboxGroup.visible = false;
      this.hitboxesGroup.add(hitboxGroup);
    }

    return {
      spec,
      group: slotGroup,
      hitboxGroup,
      rampCollider,
      railSpline,
      unlocked: false,
      animating: false,
      scale: 0,
      scaleVel: 0,
      archCooldown: 0,
      isAudience: spec.kind === 'audience' || spec.kind === 'snowman_tribune',
      baseY: 0,
    };
  }

  private populateLanterns(group: THREE.Group, ox: number, oz: number, spec: RinkSlotSpec): void {
    const spots = spec.lanterns ?? [{ x: ox, z: oz, radius: 5.2 }];
    const opaque: THREE.BufferGeometry[] = [];
    const bulbs: THREE.BufferGeometry[] = [];
    const glowPlanes: THREE.BufferGeometry[] = [];

    for (const sp of spots) {
      // Ставим сам столб чуть ближе к кромке относительно центра пятна, либо прямо в точке фонаря, если она у края.
      const lx = sp.x - ox;
      const lz = sp.z - oz;

      const post = paintGeo(new THREE.CylinderGeometry(0.07, 0.11, 2.8, 6), '#2b3242');
      post.translate(lx, 1.4, lz);
      opaque.push(post);

      const cap = paintGeo(new THREE.ConeGeometry(0.32, 0.24, 6), '#222836');
      cap.translate(lx, 3.05, lz);
      opaque.push(cap);

      const bulb = new THREE.OctahedronGeometry(0.26, 0).toNonIndexed();
      if (bulb.getAttribute('uv')) bulb.deleteAttribute('uv');
      bulb.translate(lx, 2.82, lz);
      bulbs.push(bulb);

      const pool = new THREE.PlaneGeometry(sp.radius * 2, sp.radius * 2);
      pool.rotateX(-Math.PI / 2);
      pool.translate(lx, 0.025, lz);
      glowPlanes.push(pool);
    }

    this.addMergedMeshes(group, opaque, bulbs, true);
    if (glowPlanes.length > 0) {
      const mergedGlow = mergeGeometries(glowPlanes, false);
      glowPlanes.forEach((p) => p.dispose());
      if (mergedGlow) {
        const gm = new THREE.Mesh(this.trackGeo(mergedGlow), this.lanternPoolMat);
        gm.renderOrder = 2;
        group.add(gm);
      }
    }
  }

  private populateRamp(group: THREE.Group, ox: number, oz: number, spec: RampSpec): void {
    const holder = new THREE.Group();
    holder.position.set(spec.x - ox, 0, spec.z - oz);
    holder.rotation.y = spec.angle;

    const steps = 12;
    const halfL = spec.length * 0.5;
    const halfW = spec.width * 0.5;
    const positions: number[] = [];
    const indices: number[] = [];

    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const z = -halfL + t * spec.length;
      const y = rampProfileHeight(t, spec.height);
      positions.push(-halfW, y, z, halfW, y, z, -halfW, 0, z, halfW, 0, z);
    }
    for (let i = 0; i < steps; i++) {
      const a = i * 4;
      const b = (i + 1) * 4;
      indices.push(a, b, a + 1, a + 1, b, b + 1);
      indices.push(a + 2, b + 2, a, a, b + 2, b);
      indices.push(a + 1, b + 1, a + 3, a + 3, b + 1, b + 3);
    }
    const last = steps * 4;
    indices.push(last, last + 2, last + 1, last + 1, last + 2, last + 3);

    const rawBody = new THREE.BufferGeometry();
    rawBody.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    rawBody.setIndex(indices);
    const bodyPart = paintGeo(rawBody, '#dff2ff');

    const lipPart = paintGeo(new THREE.BoxGeometry(spec.width + 0.14, 0.08, 0.14), '#c45b40');
    lipPart.translate(0, spec.height - 0.02, halfL - 0.05);
    this.addMergedMeshes(holder, [bodyPart, lipPart], [], true);

    // Сшитые направляющие шевроны (1 меш на трамплин).
    const chevShape = new THREE.Shape();
    const cw = spec.width * 0.34;
    chevShape.moveTo(-cw, -0.22);
    chevShape.lineTo(0, 0.18);
    chevShape.lineTo(cw, -0.22);
    chevShape.lineTo(cw, -0.04);
    chevShape.lineTo(0, 0.36);
    chevShape.lineTo(-cw, -0.04);
    chevShape.closePath();

    const chevParts: THREE.BufferGeometry[] = [];
    for (const t of [0.24, 0.52, 0.8]) {
      const dt = 0.03;
      const y0 = rampProfileHeight(Math.max(0, t - dt), spec.height);
      const y1 = rampProfileHeight(Math.min(1, t + dt), spec.height);
      const slope = Math.atan2(y1 - y0, 2 * dt * spec.length);
      const cg = new THREE.ShapeGeometry(chevShape).toNonIndexed();
      cg.rotateX(Math.PI / 2 - slope);
      cg.translate(0, rampProfileHeight(t, spec.height) + 0.016, -halfL + t * spec.length);
      chevParts.push(cg);
    }
    const mergedChev = mergeGeometries(chevParts, false);
    chevParts.forEach((p) => p.dispose());
    if (mergedChev) {
      holder.add(new THREE.Mesh(this.trackGeo(mergedChev), this.chevronMat));
    }
    group.add(holder);
  }

  private populateRail(group: THREE.Group, ox: number, oz: number, spec: RailSpec, spline: GrindSpline): void {
    const curvePts = spec.points.map((p) => new THREE.Vector3(p.x - ox, p.y, p.z - oz));
    const curve = new THREE.CatmullRomCurve3(curvePts, false, 'catmullrom', 0.5);
    const tubeGeo = this.trackGeo(new THREE.TubeGeometry(curve, 44, 0.07, 8, false));
    const tube = new THREE.Mesh(tubeGeo, this.railTubeMat);
    tube.castShadow = true;
    group.add(tube);

    const posts: THREE.BufferGeometry[] = [];
    const postCount = Math.max(3, spec.points.length);
    for (let i = 0; i < postCount; i++) {
      const s = (i / (postCount - 1)) * spline.totalLength;
      const sm = spline.sampleAtDistance(s, {
        x: 0,
        y: 0,
        z: 0,
        tx: 0,
        ty: 0,
        tz: 1,
        s: 0,
        curvature: 0,
      });
      const h = Math.max(0.1, sm.y);
      const pg = paintGeo(new THREE.CylinderGeometry(0.045, 0.065, h, 6), '#2b3548');
      pg.translate(sm.x - ox, h * 0.5, sm.z - oz);
      posts.push(pg);
    }
    this.addMergedMeshes(group, posts, [], true);
  }

  private makePineParts(x: number, z: number, scale: number, opaque: THREE.BufferGeometry[]): void {
    const trunk = paintGeo(new THREE.CylinderGeometry(0.16 * scale, 0.22 * scale, 0.9 * scale, 6), '#6b4a32');
    trunk.translate(x, 0.45 * scale, z);
    opaque.push(trunk);

    const tiers = [
      { r: 1.4, h: 1.75, y: 0.75, c: '#1f5f4a' },
      { r: 1.08, h: 1.45, y: 1.78, c: '#2b7558' },
      { r: 0.75, h: 1.2, y: 2.7, c: '#1f5f4a' },
    ];
    for (const t of tiers) {
      const cone = paintGeo(new THREE.ConeGeometry(t.r * scale, t.h * scale, 7), t.c);
      cone.translate(x, (t.y + t.h * 0.5) * scale, z);
      opaque.push(cone);
      const snow = paintGeo(new THREE.ConeGeometry(t.r * 0.46 * scale, t.h * 0.32 * scale, 7), '#f4f9ff');
      snow.translate(x, (t.y + t.h * 0.85) * scale, z);
      opaque.push(snow);
    }
  }

  private populateTreeGrove(group: THREE.Group, ox: number, oz: number): void {
    // Строго северный, северо-западный и северо-восточный периметры увеличенного (+30%) пруда.
    const sx = this.rink.pondRadiusX / 22;
    const sz = this.rink.pondRadiusZ / 15;
    const spots = [
      { x: -19.5 * sx, z: -11.5 * sz, s: 1.15 },
      { x: -15.8 * sx, z: -14.2 * sz, s: 1.3 },
      { x: -12.0 * sx, z: -16.2 * sz, s: 1.0 },
      { x: -5.5 * sx, z: -17.4 * sz, s: 1.2 },
      { x: 5.8 * sx, z: -17.2 * sz, s: 1.15 },
      { x: 11.8 * sx, z: -16.0 * sz, s: 1.25 },
      { x: 16.8 * sx, z: -13.6 * sz, s: 1.05 },
      { x: 20.4 * sx, z: -9.8 * sz, s: 1.2 },
      { x: -22.6 * sx, z: -5.5 * sz, s: 1.1 },
      { x: 22.8 * sx, z: -4.5 * sz, s: 1.1 },
    ];
    const opaque: THREE.BufferGeometry[] = [];
    for (const sp of spots) {
      this.makePineParts(sp.x - ox, sp.z - oz, sp.s, opaque);
    }
    this.addMergedMeshes(group, opaque, [], true);
  }

  private populateBorderGarlands(group: THREE.Group, ox: number, oz: number): void {
    // Низкие уютные столбики с тёплыми лампочками вдоль северной и боковых дуг пруда.
    const opaque: THREE.BufferGeometry[] = [];
    const bulbs: THREE.BufferGeometry[] = [];
    const rx = this.rink.pondRadiusX * 1.03;
    const rz = this.rink.pondRadiusZ * 1.03;
    const count = 24;
    for (let i = 0; i <= count; i++) {
      // Дуга от запада через север до востока (ang ∈ [0.95*PI .. 2.05*PI]).
      const ang = Math.PI * (0.95 + (i / count) * 1.1);
      const x = Math.cos(ang) * rx - ox;
      const z = Math.sin(ang) * rz - oz;
      const post = paintGeo(new THREE.CylinderGeometry(0.05, 0.06, 0.85, 5), '#4a3525');
      post.translate(x, 0.42, z);
      opaque.push(post);

      const bulb = new THREE.OctahedronGeometry(0.14, 0).toNonIndexed();
      if (bulb.getAttribute('uv')) bulb.deleteAttribute('uv');
      bulb.translate(x, 0.9, z);
      bulbs.push(bulb);
    }
    this.addMergedMeshes(group, opaque, bulbs, false);
  }

  private populateAudienceBenches(group: THREE.Group): void {
    const opaque: THREE.BufferGeometry[] = [];
    const benches = [
      { bx: -2.0, bz: -1.2, rot: -0.5 },
      { bx: 2.0, bz: 1.2, rot: -0.78 },
    ];
    const coatColors = ['#e11d48', '#2563eb', '#16a34a', '#d97706'];
    let cIdx = 0;

    for (const b of benches) {
      const seat = paintGeo(new THREE.BoxGeometry(2.2, 0.12, 0.55), '#8b5a3c');
      seat.translate(0, 0.42, 0);
      seat.rotateY(b.rot);
      seat.translate(b.bx, 0, b.bz);
      opaque.push(seat);

      const back = paintGeo(new THREE.BoxGeometry(2.2, 0.45, 0.1), '#73482f');
      back.translate(0, 0.72, -0.24);
      back.rotateY(b.rot);
      back.translate(b.bx, 0, b.bz);
      opaque.push(back);

      for (const offset of [-0.6, 0.55]) {
        const torso = paintGeo(new THREE.CylinderGeometry(0.16, 0.2, 0.52, 6), coatColors[cIdx++ % coatColors.length]!);
        torso.translate(offset, 0.74, 0.04);
        torso.rotateY(b.rot);
        torso.translate(b.bx, 0, b.bz);
        opaque.push(torso);

        const head = paintGeo(new THREE.IcosahedronGeometry(0.14, 0), '#f3c6a0');
        head.translate(offset, 1.12, 0.04);
        head.rotateY(b.rot);
        head.translate(b.bx, 0, b.bz);
        opaque.push(head);
      }
    }
    this.addMergedMeshes(group, opaque, [], true);
  }

  private populateLightArch(group: THREE.Group, ox: number, oz: number, arch: ArchSpec): void {
    const holder = new THREE.Group();
    holder.position.set(arch.x - ox, 0, arch.z - oz);
    holder.rotation.y = arch.angle;

    const opaque: THREE.BufferGeometry[] = [];
    for (const side of [-1, 1]) {
      const base = paintGeo(new THREE.CylinderGeometry(0.22, 0.28, 0.35, 6), '#334155');
      base.translate(side * arch.halfWidth, 0.175, 0);
      opaque.push(base);
    }
    this.addMergedMeshes(holder, opaque, [], true);

    // Полукруглая светящаяся арка.
    const archGeo = this.trackGeo(new THREE.TorusGeometry(arch.halfWidth, 0.11, 8, 22, Math.PI));
    const archMesh = new THREE.Mesh(archGeo, this.archGlowMat);
    archMesh.position.set(0, 0.3, 0);
    archMesh.castShadow = true;
    holder.add(archMesh);

    group.add(holder);
  }

  private populateCocoaKiosk(group: THREE.Group): void {
    const holder = new THREE.Group();
    holder.position.set(0, 0.15, 0);
    holder.rotation.y = 0.28;

    const opaque: THREE.BufferGeometry[] = [];
    const warm: THREE.BufferGeometry[] = [];

    const walls = paintGeo(new THREE.BoxGeometry(3.8, 2.4, 3.0), '#8a4b3a');
    walls.translate(0, 1.2, 0);
    opaque.push(walls);

    const counter = paintGeo(new THREE.BoxGeometry(2.4, 0.14, 0.55), '#d4a373');
    counter.translate(0, 1.05, 1.65);
    opaque.push(counter);

    const roofShape = new THREE.Shape();
    roofShape.moveTo(-2.3, 0);
    roofShape.lineTo(2.3, 0);
    roofShape.lineTo(0, 1.55);
    roofShape.closePath();
    const roof = paintGeo(new THREE.ExtrudeGeometry(roofShape, { depth: 3.4, bevelEnabled: false }), '#f5f9ff');
    roof.translate(0, 2.4, -1.7);
    opaque.push(roof);

    for (const wx of [-0.75, 0.75]) {
      const win = new THREE.PlaneGeometry(0.85, 0.75).toNonIndexed();
      if (win.getAttribute('uv')) win.deleteAttribute('uv');
      win.translate(wx, 1.45, 1.52);
      warm.push(win);
    }

    this.addMergedMeshes(holder, opaque, warm, true);
    group.add(holder);
  }

  private populateSnowmanTribune(group: THREE.Group): void {
    const holder = new THREE.Group();
    holder.position.set(0, 0.1, 0);
    holder.rotation.y = 1.15;

    const opaque: THREE.BufferGeometry[] = [];
    // Снеговик-талисман
    const b1 = paintGeo(new THREE.IcosahedronGeometry(0.75, 1), '#f8fbff');
    b1.translate(-1.8, 0.7, 0.4);
    const b2 = paintGeo(new THREE.IcosahedronGeometry(0.54, 1), '#f8fbff');
    b2.translate(-1.8, 1.72, 0.4);
    const b3 = paintGeo(new THREE.IcosahedronGeometry(0.36, 1), '#f8fbff');
    b3.translate(-1.8, 2.44, 0.4);
    const hat = paintGeo(new THREE.CylinderGeometry(0.26, 0.26, 0.45, 8), '#1e293b');
    hat.translate(-1.8, 2.95, 0.4);
    const nose = paintGeo(new THREE.ConeGeometry(0.08, 0.35, 5), '#f97316');
    nose.rotateX(Math.PI * 0.5);
    nose.translate(-1.8, 2.44, 0.84);
    opaque.push(b1, b2, b3, hat, nose);

    // Двухъярусная трибуна со зрителями
    const tier1 = paintGeo(new THREE.BoxGeometry(3.4, 0.45, 0.9), '#7c4d32');
    tier1.translate(0.9, 0.225, 0.4);
    const tier2 = paintGeo(new THREE.BoxGeometry(3.4, 0.9, 0.9), '#693f28');
    tier2.translate(0.9, 0.45, -0.45);
    opaque.push(tier1, tier2);

    const colors = ['#ec4899', '#06b6d4', '#eab308', '#8b5cf6', '#10b981'];
    for (let i = 0; i < 5; i++) {
      const sx = -0.3 + i * 0.6;
      const rowZ = i % 2 === 0 ? 0.42 : -0.42;
      const rowY = i % 2 === 0 ? 0.72 : 1.18;
      const body = paintGeo(new THREE.CylinderGeometry(0.15, 0.19, 0.5, 6), colors[i]!);
      body.translate(sx, rowY, rowZ);
      const head = paintGeo(new THREE.IcosahedronGeometry(0.13, 0), '#f3c6a0');
      head.translate(sx, rowY + 0.38, rowZ);
      opaque.push(body, head);
    }

    this.addMergedMeshes(holder, opaque, [], true);
    group.add(holder);
  }

  private populateGrandTree(group: THREE.Group): void {
    // Ёлка стоит в точке focus слота 14 (z = -22.8, сдвинута вглубь северного снега на ~1.5 м дальше пропорции, не закрывая обзор).
    const holder = new THREE.Group();
    holder.position.set(0, 0.12, 0);

    const opaque: THREE.BufferGeometry[] = [];
    const warm: THREE.BufferGeometry[] = [];
    const baubles: THREE.BufferGeometry[] = [];

    this.makePineParts(0, 0, 2.05, opaque);

    // Яркая звезда на макушке + двойная спираль тёплых emissive-гирлянд.
    const star = new THREE.OctahedronGeometry(0.55, 0).toNonIndexed();
    if (star.getAttribute('uv')) star.deleteAttribute('uv');
    star.translate(0, 8.05, 0);
    warm.push(star);

    const garlandBulbs = 44;
    for (let i = 0; i < garlandBulbs; i++) {
      const t = i / garlandBulbs;
      const y = 1.35 + t * 6.0;
      const r = (1 - t * 0.8) * 2.75;
      const ang = i * 0.72;
      const bulb = new THREE.OctahedronGeometry(0.14, 0).toNonIndexed();
      if (bulb.getAttribute('uv')) bulb.deleteAttribute('uv');
      bulb.translate(Math.cos(ang) * r, y, Math.sin(ang) * r);
      warm.push(bulb);
    }

    // Светящиеся ёлочные шары (сшиты в 1 меш без потери бюджета draw calls).
    const baublePalette = ['#4FFFB0', '#FF5D8F', '#5CE1E6', '#FFD166'];
    const baubleCount = 24;
    for (let i = 0; i < baubleCount; i++) {
      const t = (i + 0.4) / baubleCount;
      const y = 1.5 + t * 5.5;
      const r = (1 - t * 0.78) * 2.68;
      const ang = i * 1.38 + 0.55;
      const hex = baublePalette[i % baublePalette.length]!;
      const ball = paintGeo(new THREE.IcosahedronGeometry(0.18, 0), hex);
      ball.translate(Math.cos(ang) * r, y, Math.sin(ang) * r);
      baubles.push(ball);
    }

    this.addMergedMeshes(holder, opaque, warm, true);

    const mergedBaubles = mergeGeometries(baubles, false);
    baubles.forEach((b) => b.dispose());
    if (mergedBaubles) {
      const baubleMat = this.trackMat(
        new THREE.MeshBasicMaterial({
          vertexColors: true,
          toneMapped: false,
        }),
      );
      holder.add(new THREE.Mesh(this.trackGeo(mergedBaubles), baubleMat));
    }

    // Мягкий тёплый золотистый ореол у основания ёлки (выходит на северную кромку льда).
    const haloTex = this.trackTex(makeRadialTexture('rgba(255,214,130,0.92)', 'rgba(255,168,76,0)'));
    const haloMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        map: haloTex,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        opacity: 0.65,
        toneMapped: false,
      }),
    );
    const poolGeo = this.trackGeo(new THREE.PlaneGeometry(18, 18));
    poolGeo.rotateX(-Math.PI / 2);
    const pool = new THREE.Mesh(poolGeo, haloMat);
    pool.position.set(0, 0.035, 2.2);
    pool.renderOrder = 2;
    holder.add(pool);

    group.add(holder);
  }

  private createRampHitbox(spec: RampSpec): THREE.Group {
    const g = new THREE.Group();
    const boxGeo = this.trackGeo(new THREE.BoxGeometry(spec.width, spec.height, spec.length));
    boxGeo.translate(0, spec.height * 0.5, 0);
    const wire = this.trackGeo(new THREE.EdgesGeometry(boxGeo));
    const mat = this.trackMat(new THREE.LineBasicMaterial({ color: '#22d3ee' }));
    const lines = new THREE.LineSegments(wire, mat);
    lines.position.set(spec.x, 0, spec.z);
    lines.rotation.y = spec.angle;
    g.add(lines);
    return g;
  }

  private createRailHitbox(spec: RailSpec, spline: GrindSpline, magnetRadius: number): THREE.Group {
    const g = new THREE.Group();
    const pts = spline.samples.map((s) => new THREE.Vector3(s.x, s.y, s.z));
    const lineGeo = this.trackGeo(new THREE.BufferGeometry().setFromPoints(pts));
    const lineMat = this.trackMat(new THREE.LineBasicMaterial({ color: '#f43f5e' }));
    g.add(new THREE.Line(lineGeo, lineMat));

    const curve = new THREE.CatmullRomCurve3(
      spec.points.map((p) => new THREE.Vector3(p.x, p.y, p.z)),
      false,
      'catmullrom',
      0.5,
    );
    const magnetGeo = this.trackGeo(new THREE.TubeGeometry(curve, 28, magnetRadius, 8, false));
    const magnetMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: '#fb7185',
        wireframe: true,
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
      }),
    );
    g.add(new THREE.Mesh(magnetGeo, magnetMat));
    return g;
  }
}
