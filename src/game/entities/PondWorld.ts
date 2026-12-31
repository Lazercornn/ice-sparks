import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Уютный замёрзший пруд: небо, снежная земля, лёд, снежные борта, ёлки, фонари, домик, снегопад.
 * Все повторяющиеся объекты — InstancedMesh; свет — Hemisphere + Directional (+ emissive и glow-пятна).
 */

const SNOW_COUNT = 700;
const SNOW_AREA = 60;
const SNOW_HEIGHT = 22;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function paintVertexColor(geo: THREE.BufferGeometry, color: THREE.Color): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const count = g.getAttribute('position').count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    colors[i * 3] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  if (g.getAttribute('uv')) g.deleteAttribute('uv');
  return g;
}

function makeRadialTexture(inner: string, outer: string, size = 128): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, inner);
    grad.addColorStop(1, outer);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeIceTexture(): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const rnd = mulberry32(7);
  if (ctx) {
    ctx.fillStyle = '#e7f4fc';
    ctx.fillRect(0, 0, size, size);

    // Помощник бесшовного рисования по тайлу (9 копий по краям).
    const tiled = (draw: (ox: number, oy: number) => void): void => {
      for (let ox = -size; ox <= size; ox += size) {
        for (let oy = -size; oy <= size; oy += size) draw(ox, oy);
      }
    };

    // 1. Мягкие облака глубины подлёдной воды.
    for (let i = 0; i < 110; i++) {
      const x = rnd() * size;
      const y = rnd() * size;
      const r = 36 + rnd() * 110;
      const dark = rnd() > 0.45;
      tiled((ox, oy) => {
        const g = ctx.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
        g.addColorStop(0, dark ? 'rgba(132,184,218,0.28)' : 'rgba(255,255,255,0.42)');
        g.addColorStop(1, dark ? 'rgba(132,184,218,0)' : 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
      });
    }

    // 2. Лёгкие дуги старых следов коньков (ориентиры скорости по всему пруду).
    ctx.lineWidth = 1.25;
    for (let i = 0; i < 75; i++) {
      const cx = rnd() * size;
      const cy = rnd() * size;
      const rad = 60 + rnd() * 160;
      const a0 = rnd() * Math.PI * 2;
      const span = 0.25 + rnd() * 0.55;
      const alpha = 0.14 + rnd() * 0.16;
      tiled((ox, oy) => {
        ctx.strokeStyle = `rgba(255,255,255,${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(cx + ox, cy + oy, rad, a0, a0 + span);
        ctx.stroke();
      });
    }

    // 3. Мягкие снежные пятна-позёмка на поверхности льда.
    for (let i = 0; i < 85; i++) {
      const x = rnd() * size;
      const y = rnd() * size;
      const rx = 14 + rnd() * 38;
      const ry = 8 + rnd() * 20;
      const rot = rnd() * Math.PI;
      const alpha = 0.28 + rnd() * 0.28;
      tiled((ox, oy) => {
        ctx.save();
        ctx.translate(x + ox, y + oy);
        ctx.rotate(rot);
        ctx.scale(1, ry / rx);
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
        g.addColorStop(0, `rgba(255,255,255,${alpha.toFixed(3)})`);
        g.addColorStop(0.55, `rgba(244,250,255,${(alpha * 0.55).toFixed(3)})`);
        g.addColorStop(1, 'rgba(244,250,255,0)');
        ctx.fillStyle = g;
        ctx.fillRect(-rx, -rx, rx * 2, rx * 2);
        ctx.restore();
      });
    }

    // 4. Тонкие морозные трещины с двойной гранью (тень + светлый блик).
    for (let i = 0; i < 48; i++) {
      const pts: [number, number][] = [];
      let x = rnd() * size;
      let y = rnd() * size;
      let ang = rnd() * Math.PI * 2;
      pts.push([x, y]);
      const segs = 4 + Math.floor(rnd() * 5);
      for (let s = 0; s < segs; s++) {
        ang += (rnd() - 0.5) * 0.9;
        const len = 18 + rnd() * 42;
        x += Math.cos(ang) * len;
        y += Math.sin(ang) * len;
        pts.push([x, y]);
      }
      tiled((ox, oy) => {
        ctx.strokeStyle = 'rgba(105,158,194,0.42)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        pts.forEach(([px, py], idx) => (idx === 0 ? ctx.moveTo(px + ox, py + oy) : ctx.lineTo(px + ox, py + oy)));
        ctx.stroke();

        ctx.strokeStyle = 'rgba(255,255,255,0.48)';
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        pts.forEach(([px, py], idx) =>
          idx === 0 ? ctx.moveTo(px + ox + 1.1, py + oy + 1.1) : ctx.lineTo(px + ox + 1.1, py + oy + 1.1),
        );
        ctx.stroke();
      });
    }

    // 5. Мелкие искрящиеся блики кристаллов льда.
    for (let i = 0; i < 240; i++) {
      const x = rnd() * size;
      const y = rnd() * size;
      const r = 1.1 + rnd() * 2.0;
      ctx.fillStyle = rnd() > 0.35 ? 'rgba(255,255,255,0.65)' : 'rgba(170,218,245,0.5)';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 3);
  tex.anisotropy = 4;
  return tex;
}

export class PondWorld {
  readonly group = new THREE.Group();
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];
  private readonly snowPositions: Float32Array;
  private readonly snowSpeeds: Float32Array;
  private readonly snowGeo: THREE.BufferGeometry;
  private readonly snowPoints: THREE.Points;
  private elapsed = 0;
  private readonly lanternHeads: THREE.InstancedMesh;

  constructor(private readonly radiusX: number, private readonly radiusZ: number) {
    const rnd = mulberry32(42);
    this.buildSky();
    this.buildGround(rnd);
    this.buildIce();
    this.buildSnowbanks(rnd);
    this.buildTrees(rnd);
    this.lanternHeads = this.buildLanterns();
    this.buildCabin();
    this.buildMountains(rnd);

    // Снегопад (Points, 1 draw call).
    this.snowPositions = new Float32Array(SNOW_COUNT * 3);
    this.snowSpeeds = new Float32Array(SNOW_COUNT);
    for (let i = 0; i < SNOW_COUNT; i++) {
      this.snowPositions[i * 3] = (rnd() - 0.5) * SNOW_AREA;
      this.snowPositions[i * 3 + 1] = rnd() * SNOW_HEIGHT;
      this.snowPositions[i * 3 + 2] = (rnd() - 0.5) * SNOW_AREA;
      this.snowSpeeds[i] = 0.6 + rnd() * 0.9;
    }
    this.snowGeo = this.track(new THREE.BufferGeometry());
    this.snowGeo.setAttribute('position', new THREE.BufferAttribute(this.snowPositions, 3));
    const flake = this.trackTex(makeRadialTexture('rgba(255,255,255,1)', 'rgba(255,255,255,0)', 32));
    const snowMat = this.trackMat(
      new THREE.PointsMaterial({
        size: 0.16,
        map: flake,
        transparent: true,
        depthWrite: false,
        opacity: 0.9,
        sizeAttenuation: true,
      }),
    );
    this.snowPoints = new THREE.Points(this.snowGeo, snowMat);
    this.snowPoints.frustumCulled = false;
    this.group.add(this.snowPoints);
  }

  update(dt: number, focusX: number, focusZ: number): void {
    this.elapsed += dt;
    const p = this.snowPositions;
    const s = this.snowSpeeds;
    const half = SNOW_AREA / 2;
    const time = this.elapsed;
    for (let i = 0; i < SNOW_COUNT; i++) {
      const i3 = i * 3;
      const speed = s[i] ?? 1;
      let x = (p[i3] ?? 0) + Math.sin(time * 0.7 + i) * 0.25 * dt;
      let y = (p[i3 + 1] ?? 0) - speed * dt;
      let z = (p[i3 + 2] ?? 0) + Math.cos(time * 0.5 + i * 0.7) * 0.2 * dt;
      if (y < 0) y += SNOW_HEIGHT;
      // Держим снегопад вокруг фокуса камеры (тороидальная обёртка).
      const dx = x - focusX;
      const dz = z - focusZ;
      if (dx > half) x -= SNOW_AREA;
      else if (dx < -half) x += SNOW_AREA;
      if (dz > half) z -= SNOW_AREA;
      else if (dz < -half) z += SNOW_AREA;
      p[i3] = x;
      p[i3 + 1] = y;
      p[i3 + 2] = z;
    }
    const attr = this.snowGeo.getAttribute('position');
    attr.needsUpdate = true;

    // Лёгкое мерцание фонарей.
    const mat = this.lanternHeads.material;
    if (mat instanceof THREE.MeshStandardMaterial) {
      mat.emissiveIntensity = 2.2 + Math.sin(time * 3.1) * 0.12 + Math.sin(time * 7.3) * 0.06;
    }
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    for (const t of this.textures) t.dispose();
    this.group.clear();
  }

  // ---------------------------------------------------------------------------

  private track<T extends THREE.BufferGeometry>(g: T): T {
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

  private buildSky(): void {
    const geo = this.track(new THREE.SphereGeometry(180, 24, 12));
    const mat = this.trackMat(
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {
          uTop: { value: new THREE.Color('#2b3f73') },
          uMid: { value: new THREE.Color('#8f9fd0') },
          uHorizon: { value: new THREE.Color('#f3c6c0') },
        },
        vertexShader: /* glsl */ `
          varying vec3 vDir;
          void main() {
            vDir = normalize(position);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform vec3 uTop;
          uniform vec3 uMid;
          uniform vec3 uHorizon;
          varying vec3 vDir;
          void main() {
            float h = clamp(vDir.y, -0.2, 1.0);
            vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.25, h));
            col = mix(col, uTop, smoothstep(0.25, 0.85, h));
            gl_FragColor = vec4(col, 1.0);
            #include <colorspace_fragment>
          }
        `,
      }),
    );
    const sky = new THREE.Mesh(geo, mat);
    sky.renderOrder = -1;
    sky.frustumCulled = false;
    this.group.add(sky);
  }

  private buildGround(rnd: () => number): void {
    const geo = this.track(new THREE.PlaneGeometry(170, 170, 56, 56));
    geo.rotateX(-Math.PI / 2);
    const pos = geo.getAttribute('position');
    const a = this.radiusX;
    const b = this.radiusZ;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const r = Math.sqrt((x / a) * (x / a) + (z / b) * (z / b));
      // Внутри пруда земля чуть ниже льда; снаружи — пологие сугробы.
      let y = -0.05;
      if (r > 1.05) {
        const t = Math.min(1, (r - 1.05) / 0.6);
        y = t * 0.9 + (rnd() - 0.3) * 0.55 * t + Math.max(0, r - 2) * 1.6;
      }
      pos.setY(i, y);
    }
    geo.computeVertexNormals();
    const mat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#eef4ff', roughness: 0.95, metalness: 0, flatShading: true }),
    );
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  private buildIce(): void {
    const geo = this.track(new THREE.CircleGeometry(1, 72));
    geo.rotateX(-Math.PI / 2);
    geo.scale(this.radiusX + 0.6, 1, this.radiusZ + 0.6);
    const tex = this.trackTex(makeIceTexture());
    const mat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#bfe3f5',
        map: tex,
        roughness: 0.18,
        metalness: 0.05,
        emissive: '#16324a',
        emissiveIntensity: 0.25,
      }),
    );
    const ice = new THREE.Mesh(geo, mat);
    ice.receiveShadow = true;
    this.group.add(ice);
  }

  private buildSnowbanks(rnd: () => number): void {
    const count = 96;
    const geo = this.track(new THREE.IcosahedronGeometry(1, 0));
    const mat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#f7fbff', roughness: 1, flatShading: true }),
    );
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + rnd() * 0.04;
      const push = 1.08 + rnd() * 0.05;
      p.set(Math.cos(ang) * this.radiusX * push, -0.15, Math.sin(ang) * this.radiusZ * push);
      e.set(rnd() * Math.PI, rnd() * Math.PI, rnd() * Math.PI);
      q.setFromEuler(e);
      const base = 0.9 + rnd() * 0.7;
      s.set(base * 1.4, base * 0.6, base * 1.1);
      m.compose(p, q, s);
      mesh.setMatrixAt(i, m);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  private buildTrees(rnd: () => number): void {
    // Одна геометрия ёлки с вертекс-цветами: ствол + 3 яруса + снежные шапки.
    const trunkCol = new THREE.Color('#6b4a32');
    const greenA = new THREE.Color('#1f5f4a');
    const greenB = new THREE.Color('#2b7558');
    const snowCol = new THREE.Color('#f4f9ff');
    const parts: THREE.BufferGeometry[] = [];
    const trunk = new THREE.CylinderGeometry(0.18, 0.24, 1.0, 6);
    trunk.translate(0, 0.5, 0);
    parts.push(paintVertexColor(trunk, trunkCol));
    const tiers = [
      { r: 1.5, h: 1.9, y: 0.8, c: greenA },
      { r: 1.15, h: 1.6, y: 1.9, c: greenB },
      { r: 0.8, h: 1.3, y: 2.9, c: greenA },
    ];
    for (const tier of tiers) {
      const cone = new THREE.ConeGeometry(tier.r, tier.h, 7);
      cone.translate(0, tier.y + tier.h / 2, 0);
      parts.push(paintVertexColor(cone, tier.c));
      const cap = new THREE.ConeGeometry(tier.r * 0.45, tier.h * 0.32, 7);
      cap.translate(0, tier.y + tier.h - tier.h * 0.16 + 0.02, 0);
      parts.push(paintVertexColor(cap, snowCol));
    }
    const merged = mergeGeometries(parts, false);
    for (const p of parts) p.dispose();
    trunk.dispose();
    if (!merged) return;
    merged.computeVertexNormals();
    const geo = this.track(merged);
    const mat = this.trackMat(
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true }),
    );

    // Высокие объекты — только на севере, западе и востоке (юг — ближе к камере).
    const positions: { x: number; z: number; s: number }[] = [];
    let guard = 0;
    while (positions.length < 46 && guard++ < 2000) {
      const ang = Math.PI + rnd() * Math.PI * 1.0 - 0.15 + (rnd() - 0.5) * 0.3; // север ± края
      const dist = 1.25 + rnd() * 0.9;
      const x = Math.cos(ang) * this.radiusX * dist;
      const z = Math.sin(ang) * this.radiusZ * dist;
      if (z > 4) continue;
      let ok = true;
      for (const q of positions) {
        if ((q.x - x) * (q.x - x) + (q.z - z) * (q.z - z) < 6.5) {
          ok = false;
          break;
        }
      }
      if (ok) positions.push({ x, z, s: 0.8 + rnd() * 0.7 });
    }
    // Немного дальних ёлок по бокам.
    for (let i = 0; i < 14; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      positions.push({ x: side * (this.radiusX * 1.6 + rnd() * 12), z: 2 + rnd() * 14, s: 0.8 + rnd() * 0.6 });
    }

    const mesh = new THREE.InstancedMesh(geo, mat, positions.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    positions.forEach((pt, i) => {
      p.set(pt.x, 0.2, pt.z);
      q.setFromAxisAngle(up, rnd() * Math.PI * 2);
      s.setScalar(pt.s);
      m.compose(p, q, s);
      mesh.setMatrixAt(i, m);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  private buildLanterns(): THREE.InstancedMesh {
    const spots = [
      { x: -14, z: -14.2 },
      { x: 0, z: -16.6 },
      { x: 14, z: -14.2 },
      { x: -23.5, z: -2 },
      { x: 23.5, z: -2 },
    ];
    const postGeo = this.track(new THREE.CylinderGeometry(0.07, 0.1, 2.6, 6));
    postGeo.translate(0, 1.3, 0);
    const headGeo = this.track(new THREE.OctahedronGeometry(0.28, 0));
    const postMat = this.trackMat(new THREE.MeshStandardMaterial({ color: '#2d2f3a', roughness: 0.6, metalness: 0.4 }));
    const headMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#ffe2a8',
        emissive: '#ffb04a',
        emissiveIntensity: 2.2,
        roughness: 0.4,
        flatShading: true,
      }),
    );
    const glowTex = this.trackTex(makeRadialTexture('rgba(255,190,110,0.85)', 'rgba(255,170,90,0)'));
    const glowGeo = this.track(new THREE.PlaneGeometry(1, 1));
    glowGeo.rotateX(-Math.PI / 2);
    const glowMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        map: glowTex,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        opacity: 0.55,
      }),
    );

    const posts = new THREE.InstancedMesh(postGeo, postMat, spots.length);
    const heads = new THREE.InstancedMesh(headGeo, headMat, spots.length);
    const glows = new THREE.InstancedMesh(glowGeo, glowMat, spots.length);
    const m = new THREE.Matrix4();
    spots.forEach((sp, i) => {
      m.makeTranslation(sp.x, 0, sp.z);
      posts.setMatrixAt(i, m);
      m.makeTranslation(sp.x, 2.75, sp.z);
      heads.setMatrixAt(i, m);
      m.makeScale(9, 1, 9);
      m.setPosition(sp.x, 0.03, sp.z);
      glows.setMatrixAt(i, m);
    });
    posts.castShadow = true;
    glows.renderOrder = 2;
    this.group.add(posts, heads, glows);
    return heads;
  }

  private buildCabin(): void {
    const cabin = new THREE.Group();
    const wallGeo = this.track(new THREE.BoxGeometry(4.2, 2.6, 3.4));
    wallGeo.translate(0, 1.3, 0);
    const wallMat = this.trackMat(new THREE.MeshStandardMaterial({ color: '#8a4b3a', roughness: 0.9, flatShading: true }));
    const roofShape = new THREE.Shape();
    roofShape.moveTo(-2.6, 0);
    roofShape.lineTo(2.6, 0);
    roofShape.lineTo(0, 1.9);
    roofShape.closePath();
    const roofGeo = this.track(new THREE.ExtrudeGeometry(roofShape, { depth: 3.9, bevelEnabled: false }));
    roofGeo.translate(0, 2.6, -1.95);
    const roofMat = this.trackMat(new THREE.MeshStandardMaterial({ color: '#f5f9ff', roughness: 1, flatShading: true }));
    const winGeo = this.track(new THREE.PlaneGeometry(0.9, 0.8));
    const winMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#ffd58a', emissive: '#ffaa40', emissiveIntensity: 2.4 }),
    );
    const walls = new THREE.Mesh(wallGeo, wallMat);
    const roof = new THREE.Mesh(roofGeo, roofMat);
    walls.castShadow = roof.castShadow = true;
    walls.receiveShadow = true;
    const win1 = new THREE.Mesh(winGeo, winMat);
    win1.position.set(-0.9, 1.4, 1.71);
    const win2 = new THREE.Mesh(winGeo, winMat);
    win2.position.set(0.9, 1.4, 1.71);
    cabin.add(walls, roof, win1, win2);
    cabin.position.set(-9, 0.3, -23);
    cabin.rotation.y = 0.25;
    this.group.add(cabin);
  }

  private buildMountains(rnd: () => number): void {
    const count = 14;
    const geo = this.track(new THREE.ConeGeometry(1, 1, 5));
    geo.translate(0, 0.5, 0);
    const mat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#a9b8dc', roughness: 1, flatShading: true, fog: true }),
    );
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < count; i++) {
      const ang = Math.PI * 1.05 + (i / (count - 1)) * Math.PI * 0.9;
      const d = 95 + rnd() * 25;
      p.set(Math.cos(ang) * d, -2, Math.sin(ang) * d);
      q.setFromAxisAngle(up, rnd() * Math.PI);
      const w = 18 + rnd() * 16;
      s.set(w, 16 + rnd() * 22, w);
      m.compose(p, q, s);
      mesh.setMatrixAt(i, m);
    }
    this.group.add(mesh);
  }
}
