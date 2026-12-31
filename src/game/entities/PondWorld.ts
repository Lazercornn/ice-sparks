import * as THREE from 'three';

/**
 * Базовый замёрзший пруд на 0%: небо (с поддержкой северного сияния на 100%),
 * снежный берег, фактурный лёд, мягкие снежные валуны по кромке, далёкие горы и снегопад.
 * Все покупаемые ёлки, фонари, гирлянды, домик и объекты трюков живут в WorldObjectManager!
 */

const SNOW_COUNT = 650;
const SNOW_AREA = 60;
const SNOW_HEIGHT = 22;

export interface SkyUniforms {
  [uniform: string]: THREE.IUniform;
  uTop: { value: THREE.Color };
  uMid: { value: THREE.Color };
  uHorizon: { value: THREE.Color };
  uAuroraColor: { value: THREE.Color };
  uAuroraColorB: { value: THREE.Color };
  uAuroraStrength: { value: number };
  uTime: { value: number };
}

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

export function makeRadialTexture(inner: string, outer: string, size = 128): THREE.CanvasTexture {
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

    const tiled = (draw: (ox: number, oy: number) => void): void => {
      for (let ox = -size; ox <= size; ox += size) {
        for (let oy = -size; oy <= size; oy += size) draw(ox, oy);
      }
    };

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
  readonly skyUniforms: SkyUniforms;
  readonly iceMaterial: THREE.MeshStandardMaterial;
  private auroraCurtain: THREE.Mesh | null = null;

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];
  private readonly snowPositions: Float32Array;
  private readonly snowSpeeds: Float32Array;
  private readonly snowGeo: THREE.BufferGeometry;
  private readonly snowPoints: THREE.Points;
  private elapsed = 0;

  constructor(private readonly radiusX: number, private readonly radiusZ: number) {
    const rnd = mulberry32(42);
    this.skyUniforms = this.buildSky();
    this.buildGround(rnd);
    this.iceMaterial = this.buildIce();
    this.buildSnowbanks(rnd);
    this.buildMountains(rnd);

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
        size: 0.15,
        map: flake,
        transparent: true,
        depthWrite: false,
        opacity: 0.85,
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
    this.snowGeo.getAttribute('position').needsUpdate = true;
    if (this.auroraCurtain) {
      this.auroraCurtain.visible = this.skyUniforms.uAuroraStrength.value > 0.02;
    }
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    for (const t of this.textures) t.dispose();
    this.group.clear();
  }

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

  private buildSky(): SkyUniforms {
    const uniforms: SkyUniforms = {
      uTop: { value: new THREE.Color('#B8C8D8') },
      uMid: { value: new THREE.Color('#C3D1DF') },
      uHorizon: { value: new THREE.Color('#D1DEE8') },
      uAuroraColor: { value: new THREE.Color('#4FFFB0') },
      uAuroraColorB: { value: new THREE.Color('#5CE1E6') },
      uAuroraStrength: { value: 0 },
      uTime: { value: 0 },
    };
    const geo = this.track(new THREE.SphereGeometry(220, 28, 14));
    const mat = this.trackMat(
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms,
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
          uniform vec3 uAuroraColor;
          uniform vec3 uAuroraColorB;
          uniform float uAuroraStrength;
          uniform float uTime;
          varying vec3 vDir;
          void main() {
            float h = clamp(vDir.y, -0.2, 1.0);
            vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.28, h));
            col = mix(col, uTop, smoothstep(0.28, 0.88, h));

            if (uAuroraStrength > 0.01 && vDir.z < 0.1) {
              float northMask = smoothstep(0.1, -0.55, vDir.z);
              float bandY = smoothstep(0.05, 0.25, h) * (1.0 - smoothstep(0.32, 0.65, h));
              float wave = sin(vDir.x * 7.5 + uTime * 0.65) * 0.5 + 0.5;
              float wave2 = sin(vDir.x * 13.0 - uTime * 0.45 + vDir.y * 6.0) * 0.5 + 0.5;
              float curtain = pow(wave * 0.65 + wave2 * 0.35, 1.5);
              vec3 aurCol = mix(uAuroraColor, uAuroraColorB, sin(vDir.x * 4.5 + uTime * 0.4) * 0.5 + 0.5);
              col += aurCol * (northMask * bandY * curtain * uAuroraStrength * 0.72);
            }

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

    // Переливающаяся лента северного сияния (#4FFFB0 ↔ #5CE1E6) за северной опушкой на 100%.
    const curtainGeo = this.track(
      new THREE.CylinderGeometry(
        this.radiusX * 1.25,
        this.radiusX * 1.32,
        11.5,
        44,
        1,
        true,
        Math.PI * 0.64,
        Math.PI * 0.72,
      ),
    );
    curtainGeo.translate(0, 5.8, 3);
    const curtainMat = this.trackMat(
      new THREE.ShaderMaterial({
        side: THREE.DoubleSide,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
        blending: THREE.AdditiveBlending,
        fog: false,
        uniforms,
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform vec3 uAuroraColor;
          uniform vec3 uAuroraColorB;
          uniform float uAuroraStrength;
          uniform float uTime;
          varying vec2 vUv;
          void main() {
            float edgeX = sin(vUv.x * 3.14159265);
            float fadeY = smoothstep(0.0, 0.24, vUv.y) * (1.0 - smoothstep(0.45, 1.0, vUv.y));
            float w1 = sin(vUv.x * 22.0 + uTime * 0.9) * 0.5 + 0.5;
            float w2 = sin(vUv.x * 37.0 - uTime * 0.6 + vUv.y * 5.0) * 0.5 + 0.5;
            float rays = pow(w1 * 0.6 + w2 * 0.4, 1.75);
            vec3 aurCol = mix(uAuroraColor, uAuroraColorB, sin(vUv.x * 9.0 - uTime * 0.55 + vUv.y * 2.5) * 0.5 + 0.5);
            float a = edgeX * fadeY * (0.3 + 0.7 * rays) * uAuroraStrength * 0.56;
            if (a < 0.004) discard;
            gl_FragColor = vec4(aurCol, a);
          }
        `,
      }),
    );
    this.auroraCurtain = new THREE.Mesh(curtainGeo, curtainMat);
    this.auroraCurtain.visible = false;
    this.auroraCurtain.renderOrder = 3;
    this.group.add(this.auroraCurtain);

    return uniforms;
  }

  private buildGround(rnd: () => number): void {
    const geo = this.track(new THREE.PlaneGeometry(220, 220, 60, 60));
    geo.rotateX(-Math.PI / 2);
    const pos = geo.getAttribute('position');
    const a = this.radiusX;
    const b = this.radiusZ;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const r = Math.sqrt((x / a) * (x / a) + (z / b) * (z / b));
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

  private buildIce(): THREE.MeshStandardMaterial {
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
        emissive: '#1d4060',
        emissiveIntensity: 0.18,
      }),
    );
    const ice = new THREE.Mesh(geo, mat);
    ice.receiveShadow = true;
    this.group.add(ice);
    return mat;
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
    mesh.receiveShadow = true;
    this.group.add(mesh);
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
      const d = 120 + rnd() * 30;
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
