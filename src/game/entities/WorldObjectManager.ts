import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { RailSpec, RampSpec, RinkSpec } from '../../shared/types';
import { GrindSpline } from '../physics/GrindSpline';
import { RampCollider, rampProfileHeight } from '../physics/RampCollider';

/**
 * 3D-объекты трюковой арены: трамплины с направляющими шевронами и изогнутые перила,
 * плюс отладочный слой хитбоксов и сплайнов (F9 → «Хитбоксы и сплайны»).
 * Геометрии сгруппированы через mergeGeometries / InstancedMesh для экономии draw calls под Спринты 3–4.
 */

const CHEVRON_SLOTS = [0.24, 0.52, 0.8] as const;

export class WorldObjectManager {
  readonly group = new THREE.Group();
  readonly hitboxesGroup = new THREE.Group();
  readonly ramps: readonly RampCollider[];
  readonly rails: readonly GrindSpline[];

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly chevronMats: THREE.MeshStandardMaterial[] = [];

  constructor(rink: RinkSpec, magnetRadius: number) {
    this.ramps = rink.ramps.map((r) => new RampCollider(r));
    this.rails = rink.rails.map((r) => new GrindSpline(r, 48));

    this.buildBatchedRamps(rink.ramps);
    this.buildBatchedRails(rink.rails, this.rails);

    for (const spec of rink.ramps) this.buildRampHitbox(spec);
    for (let i = 0; i < rink.rails.length; i++) {
      this.buildRailHitbox(rink.rails[i]!, this.rails[i]!, magnetRadius);
    }

    this.hitboxesGroup.visible = false;
    this.group.add(this.hitboxesGroup);
  }

  get hitboxesVisible(): boolean {
    return this.hitboxesGroup.visible;
  }

  setHitboxesVisible(visible: boolean): void {
    this.hitboxesGroup.visible = visible;
  }

  toggleHitboxes(): boolean {
    this.hitboxesGroup.visible = !this.hitboxesGroup.visible;
    return this.hitboxesGroup.visible;
  }

  update(time: number): void {
    for (let i = 0; i < this.chevronMats.length; i++) {
      const mat = this.chevronMats[i]!;
      const wave = 0.5 + 0.5 * Math.sin(time * 4.2 - i * 1.15);
      mat.emissiveIntensity = 0.9 + wave * 1.25;
    }
  }

  /** Возвращает высоту поверхности (деки трамплина) под точкой (x, z) для LandingRing. */
  surfaceHeightAt(x: number, z: number, skaterY: number): number {
    let best = 0;
    for (let i = 0; i < this.ramps.length; i++) {
      const h = this.ramps[i]!.deckHeightAt(x, z);
      if (h > best && skaterY >= h - 0.1) best = h;
    }
    return best;
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    this.chevronMats.length = 0;
    this.hitboxesGroup.clear();
    this.group.clear();
  }

  // ---------------------------------------------------------------------------

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.geometries.push(g);
    return g;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.materials.push(m);
    return m;
  }

  private buildBatchedRamps(specs: readonly RampSpec[]): void {
    if (specs.length === 0) return;

    const bodyParts: THREE.BufferGeometry[] = [];
    const lipParts: THREE.BufferGeometry[] = [];
    const chevTransforms: THREE.Matrix4[][] = CHEVRON_SLOTS.map(() => []);

    const chevUnitShape = new THREE.Shape();
    chevUnitShape.moveTo(-0.34, -0.22);
    chevUnitShape.lineTo(0, 0.18);
    chevUnitShape.lineTo(0.34, -0.22);
    chevUnitShape.lineTo(0.34, -0.04);
    chevUnitShape.lineTo(0, 0.36);
    chevUnitShape.lineTo(-0.34, -0.04);
    chevUnitShape.closePath();
    const chevGeo = this.trackGeo(new THREE.ShapeGeometry(chevUnitShape));
    chevGeo.rotateX(Math.PI / 2);

    const worldM = new THREE.Matrix4();
    const localM = new THREE.Matrix4();
    const rotY = new THREE.Quaternion();
    const rotX = new THREE.Quaternion();
    const pos = new THREE.Vector3();
    const scl = new THREE.Vector3();
    const axisY = new THREE.Vector3(0, 1, 0);
    const axisX = new THREE.Vector3(1, 0, 0);

    for (const spec of specs) {
      rotY.setFromAxisAngle(axisY, spec.angle);
      pos.set(spec.x, 0, spec.z);
      scl.set(1, 1, 1);
      worldM.compose(pos, rotY, scl);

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

      const bodyGeo = new THREE.BufferGeometry();
      bodyGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      bodyGeo.setIndex(indices);
      const nonIdxBody = bodyGeo.toNonIndexed();
      bodyGeo.dispose();
      nonIdxBody.applyMatrix4(worldM);
      nonIdxBody.computeVertexNormals();
      bodyParts.push(nonIdxBody);

      const lipBox = new THREE.BoxGeometry(spec.width + 0.14, 0.08, 0.14);
      lipBox.deleteAttribute('uv');
      lipBox.translate(0, spec.height - 0.02, halfL - 0.05);
      const nonIdxLip = lipBox.toNonIndexed();
      lipBox.dispose();
      nonIdxLip.applyMatrix4(worldM);
      nonIdxLip.computeVertexNormals();
      lipParts.push(nonIdxLip);

      for (let s = 0; s < CHEVRON_SLOTS.length; s++) {
        const t = CHEVRON_SLOTS[s]!;
        const dt = 0.03;
        const y0 = rampProfileHeight(Math.max(0, t - dt), spec.height);
        const y1 = rampProfileHeight(Math.min(1, t + dt), spec.height);
        const slopeAngle = Math.atan2(y1 - y0, 2 * dt * spec.length);

        rotX.setFromAxisAngle(axisX, -slopeAngle);
        localM.compose(
          new THREE.Vector3(0, rampProfileHeight(t, spec.height) + 0.016, -halfL + t * spec.length),
          rotX,
          new THREE.Vector3(spec.width, 1, 1),
        );
        const m = new THREE.Matrix4().multiplyMatrices(worldM, localM);
        chevTransforms[s]!.push(m);
      }
    }

    const mergedBodies = mergeGeometries(bodyParts, false);
    bodyParts.forEach((g) => g.dispose());
    if (mergedBodies) {
      const deckMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: '#e3f4ff',
          roughness: 0.35,
          metalness: 0.08,
          flatShading: true,
        }),
      );
      const mesh = new THREE.Mesh(this.trackGeo(mergedBodies), deckMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }

    const mergedLips = mergeGeometries(lipParts, false);
    lipParts.forEach((g) => g.dispose());
    if (mergedLips) {
      const lipMat = this.trackMat(
        new THREE.MeshStandardMaterial({ color: '#c2593f', roughness: 0.75, flatShading: true }),
      );
      const mesh = new THREE.Mesh(this.trackGeo(mergedLips), lipMat);
      mesh.castShadow = true;
      this.group.add(mesh);
    }

    for (let s = 0; s < CHEVRON_SLOTS.length; s++) {
      const mats = chevTransforms[s]!;
      if (mats.length === 0) continue;
      const cMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: '#fef08a',
          emissive: '#f59e0b',
          emissiveIntensity: 1.4,
          roughness: 0.3,
          side: THREE.DoubleSide,
        }),
      );
      this.chevronMats.push(cMat);
      const inst = new THREE.InstancedMesh(chevGeo, cMat, mats.length);
      mats.forEach((m, idx) => inst.setMatrixAt(idx, m));
      inst.instanceMatrix.needsUpdate = true;
      this.group.add(inst);
    }
  }

  private buildBatchedRails(specs: readonly RailSpec[], splines: readonly GrindSpline[]): void {
    if (specs.length === 0) return;

    const tubeParts: THREE.BufferGeometry[] = [];
    const postSpots: { x: number; z: number; h: number }[] = [];

    for (let i = 0; i < specs.length; i++) {
      const spec = specs[i]!;
      const spline = splines[i]!;
      const curvePts = spec.points.map((p) => new THREE.Vector3(p.x, p.y, p.z));
      const curve = new THREE.CatmullRomCurve3(curvePts, false, 'catmullrom', 0.5);
      const tube = new THREE.TubeGeometry(curve, 44, 0.07, 8, false);
      tube.deleteAttribute('uv');
      const nonIdx = tube.toNonIndexed();
      tube.dispose();
      tubeParts.push(nonIdx);

      const postCount = Math.max(3, spec.points.length);
      for (let p = 0; p < postCount; p++) {
        const s = (p / (postCount - 1)) * spline.totalLength;
        const sample = spline.sampleAtDistance(s, {
          x: 0,
          y: 0,
          z: 0,
          tx: 0,
          ty: 0,
          tz: 1,
          s: 0,
          curvature: 0,
        });
        postSpots.push({ x: sample.x, z: sample.z, h: Math.max(0.1, sample.y) });
      }
    }

    const mergedTubes = mergeGeometries(tubeParts, false);
    tubeParts.forEach((g) => g.dispose());
    if (mergedTubes) {
      const tubeMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: '#ffb74d',
          emissive: '#d97706',
          emissiveIntensity: 0.45,
          roughness: 0.25,
          metalness: 0.78,
        }),
      );
      const mesh = new THREE.Mesh(this.trackGeo(mergedTubes), tubeMat);
      mesh.castShadow = true;
      this.group.add(mesh);
    }

    if (postSpots.length > 0) {
      const postGeo = this.trackGeo(new THREE.CylinderGeometry(0.045, 0.065, 1, 6));
      postGeo.translate(0, 0.5, 0);
      const postMat = this.trackMat(
        new THREE.MeshStandardMaterial({ color: '#2b3548', roughness: 0.55, metalness: 0.5 }),
      );
      const posts = new THREE.InstancedMesh(postGeo, postMat, postSpots.length);
      const m = new THREE.Matrix4();
      postSpots.forEach((sp, idx) => {
        m.makeScale(1, sp.h, 1);
        m.setPosition(sp.x, 0, sp.z);
        posts.setMatrixAt(idx, m);
      });
      posts.instanceMatrix.needsUpdate = true;
      posts.castShadow = true;
      this.group.add(posts);
    }
  }

  private buildRampHitbox(spec: RampSpec): void {
    const boxGeo = this.trackGeo(new THREE.BoxGeometry(spec.width, spec.height, spec.length));
    boxGeo.translate(0, spec.height * 0.5, 0);
    const wire = this.trackGeo(new THREE.EdgesGeometry(boxGeo));
    const mat = this.trackMat(new THREE.LineBasicMaterial({ color: '#22d3ee' }));
    const lines = new THREE.LineSegments(wire, mat);
    lines.position.set(spec.x, 0, spec.z);
    lines.rotation.y = spec.angle;
    this.hitboxesGroup.add(lines);
  }

  private buildRailHitbox(spec: RailSpec, spline: GrindSpline, magnetRadius: number): void {
    const pts = spline.samples.map((s) => new THREE.Vector3(s.x, s.y, s.z));
    const lineGeo = this.trackGeo(new THREE.BufferGeometry().setFromPoints(pts));
    const lineMat = this.trackMat(new THREE.LineBasicMaterial({ color: '#f43f5e' }));
    this.hitboxesGroup.add(new THREE.Line(lineGeo, lineMat));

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
    this.hitboxesGroup.add(new THREE.Mesh(magnetGeo, magnetMat));
  }
}
