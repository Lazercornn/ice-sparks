import * as THREE from 'three';

/**
 * Ленточные следы лезвий (Ribbon Trail) на кольцевом буфере.
 * Предвыделенная геометрия, 0 аллокаций в рантайме, 1 draw call на ленту.
 * Затухание — в шейдере по атрибуту aBirth; разрывы — вырожденными cap-сэмплами и aBreak.
 */

const SAMPLES = 160;
const SPACING = 0.22;
const LIFETIME = 7.0;
const TRAIL_Y = 0.012;

class Ribbon {
  readonly mesh: THREE.Mesh;
  private readonly geo: THREE.BufferGeometry;
  private readonly positions: Float32Array;
  private readonly births: Float32Array;
  private readonly breaks: Float32Array;
  private readonly posAttr: THREE.BufferAttribute;
  private readonly birthAttr: THREE.BufferAttribute;
  private readonly breakAttr: THREE.BufferAttribute;
  /** Индекс «живого» сэмпла, который следует за коньком. */
  private head = 0;
  private active = false;
  private lastX = 0;
  private lastZ = 0;

  constructor(material: THREE.ShaderMaterial) {
    const verts = SAMPLES * 2;
    this.positions = new Float32Array(verts * 3);
    this.births = new Float32Array(verts).fill(-1000);
    this.breaks = new Float32Array(verts).fill(1);
    const side = new Float32Array(verts);
    for (let i = 0; i < SAMPLES; i++) {
      side[i * 2] = -1;
      side[i * 2 + 1] = 1;
    }
    const indices = new Uint16Array(SAMPLES * 6);
    for (let i = 0; i < SAMPLES; i++) {
      const a = i * 2;
      const b = ((i + 1) % SAMPLES) * 2;
      const o = i * 6;
      indices[o] = a;
      indices[o + 1] = a + 1;
      indices[o + 2] = b;
      indices[o + 3] = a + 1;
      indices[o + 4] = b + 1;
      indices[o + 5] = b;
    }
    this.geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage);
    this.birthAttr = new THREE.BufferAttribute(this.births, 1).setUsage(THREE.DynamicDrawUsage);
    this.breakAttr = new THREE.BufferAttribute(this.breaks, 1).setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('position', this.posAttr);
    this.geo.setAttribute('aBirth', this.birthAttr);
    this.geo.setAttribute('aBreak', this.breakAttr);
    this.geo.setAttribute('aSide', new THREE.BufferAttribute(side, 1));
    this.geo.setIndex(new THREE.BufferAttribute(indices, 1));
    this.geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
    this.mesh = new THREE.Mesh(this.geo, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
  }

  /** Прерывает ленту (прыжок/остановка): следующий сэмпл начнёт новый независимый отрезок. */
  cut(): void {
    this.active = false;
  }

  /**
   * px, pz — точка лезвия; dirX/dirZ — нормализованное направление движения;
   * width — полуширина следа.
   */
  update(px: number, pz: number, dirX: number, dirZ: number, width: number, time: number): void {
    if (!this.active) {
      // Начало нового отрезка: cap на конце старого уже схлопнут; ставим схлопнутый старт + якорь + живой сэмпл.
      this.head = (this.head + 1) % SAMPLES;
      this.head = (this.head + 1) % SAMPLES;
      this.writeSample(this.head, px, pz, dirX, dirZ, 0, time, 1);
      this.head = (this.head + 1) % SAMPLES;
      this.writeSample(this.head, px, pz, dirX, dirZ, width, time, 0);
      this.head = (this.head + 1) % SAMPLES;
      this.writeSample(this.head, px, pz, dirX, dirZ, width, time, 0);
      this.writeEndCaps(px, pz, time);
      this.lastX = px;
      this.lastZ = pz;
      this.active = true;
      this.flush();
      return;
    }
    const dx = px - this.lastX;
    const dz = pz - this.lastZ;
    if (dx * dx + dz * dz >= SPACING * SPACING) {
      this.writeSample(this.head, px, pz, dirX, dirZ, width, time, 0);
      this.head = (this.head + 1) % SAMPLES;
      this.lastX = px;
      this.lastZ = pz;
    }
    this.writeSample(this.head, px, pz, dirX, dirZ, width, time, 0);
    this.writeEndCaps(px, pz, time);
    this.flush();
  }

  dispose(): void {
    this.geo.dispose();
  }

  /**
   * Два вырожденных барьерных сэмпла впереди head не дают кольцевому буферу
   * соединять живое лезвие с хвостом ленты через весь каток.
   */
  private writeEndCaps(px: number, pz: number, time: number): void {
    const cap1 = (this.head + 1) % SAMPLES;
    this.writeSample(cap1, px, pz, 0, 1, 0, time, 1);

    const cap2 = (this.head + 2) % SAMPLES;
    const tail = (this.head + 3) % SAMPLES;
    const tv = tail * 2 * 3;
    const tx = ((this.positions[tv] ?? 0) + (this.positions[tv + 3] ?? 0)) * 0.5;
    const tz = ((this.positions[tv + 2] ?? 0) + (this.positions[tv + 5] ?? 0)) * 0.5;
    this.writeSample(cap2, tx, tz, 0, 1, 0, -1000, 1);
  }

  private writeSample(
    i: number,
    px: number,
    pz: number,
    dirX: number,
    dirZ: number,
    width: number,
    time: number,
    isBreak: number,
  ): void {
    const nx = -dirZ * width;
    const nz = dirX * width;
    const v = i * 2;
    const p = this.positions;
    p[v * 3] = px - nx;
    p[v * 3 + 1] = TRAIL_Y;
    p[v * 3 + 2] = pz - nz;
    p[v * 3 + 3] = px + nx;
    p[v * 3 + 4] = TRAIL_Y;
    p[v * 3 + 5] = pz + nz;
    this.births[v] = time;
    this.births[v + 1] = time;
    this.breaks[v] = isBreak;
    this.breaks[v + 1] = isBreak;
  }

  private flush(): void {
    this.posAttr.needsUpdate = true;
    this.birthAttr.needsUpdate = true;
    this.breakAttr.needsUpdate = true;
  }
}

export class IceTrailSystem {
  readonly group = new THREE.Group();
  private readonly material: THREE.ShaderMaterial;
  private readonly left: Ribbon;
  private readonly right: Ribbon;
  private wasOnIce = false;

  constructor() {
    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      uniforms: {
        uTime: { value: 0 },
        uLifetime: { value: LIFETIME },
        uColor: { value: new THREE.Color('#E8F4FA') },
        uOpacity: { value: 0.92 },
      },
      vertexShader: /* glsl */ `
        attribute float aBirth;
        attribute float aBreak;
        attribute float aSide;
        uniform float uTime;
        uniform float uLifetime;
        varying float vAlpha;
        varying float vBreak;
        varying float vSide;
        void main() {
          float age = clamp((uTime - aBirth) / uLifetime, 0.0, 1.0);
          vAlpha = pow(1.0 - age, 1.55);
          vBreak = aBreak;
          vSide = aSide;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying float vAlpha;
        varying float vBreak;
        varying float vSide;
        void main() {
          if (vBreak > 0.001) discard;
          float core = 1.0 - smoothstep(0.0, 0.65, abs(vSide));
          float edge = 1.0 - smoothstep(0.28, 1.0, abs(vSide));
          float a = clamp(vAlpha * edge * uOpacity, 0.0, 0.96);
          if (a < 0.003) discard;
          vec3 vivid = mix(uColor * 1.18, vec3(1.0), core * 0.28);
          gl_FragColor = vec4(vivid, a);
        }
      `,
    });
    this.left = new Ribbon(this.material);
    this.right = new Ribbon(this.material);
    this.group.add(this.left.mesh, this.right.mesh);
  }

  /** Меняет цвет и яркость ленточного следа при выборе/покупке нового тира коньков. */
  setStyle(hexColor: string, opacity: number): void {
    (this.material.uniforms.uColor!.value as THREE.Color).set(hexColor);
    this.material.uniforms.uOpacity!.value = opacity;
  }

  /**
   * x/z — центр между лезвиями; heading — угол коньков; vx/vz — скорость.
   * onIce=false (в воздухе) прерывает ленты.
   */
  update(
    x: number,
    z: number,
    heading: number,
    vx: number,
    vz: number,
    onIce: boolean,
    braking: boolean,
    time: number,
  ): void {
    this.material.uniforms.uTime!.value = time;
    const speed = Math.hypot(vx, vz);
    if (!onIce || speed < 0.25) {
      if (this.wasOnIce) {
        this.left.cut();
        this.right.cut();
      }
      this.wasOnIce = false;
      return;
    }
    this.wasOnIce = true;
    const dirX = vx / speed;
    const dirZ = vz / speed;
    const rx = Math.cos(heading);
    const rz = -Math.sin(heading);
    const half = 0.12;
    const width = braking ? 0.16 : 0.044;
    this.left.update(x + rx * half, z + rz * half, dirX, dirZ, width, time);
    this.right.update(x - rx * half, z - rz * half, dirX, dirZ, width, time);
  }

  dispose(): void {
    this.left.dispose();
    this.right.dispose();
    this.material.dispose();
    this.group.clear();
  }
}
