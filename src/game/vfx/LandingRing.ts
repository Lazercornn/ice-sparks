import * as THREE from 'three';
import { clamp01 } from '../../shared/math';

/**
 * Landing Ring: мягкая тень + светящееся кольцо строго на y = 0.02 под игроком.
 * Кольцо проявляется в воздухе и сжимается по мере приближения ко льду.
 */
export class LandingRing {
  readonly group = new THREE.Group();
  private readonly shadow: THREE.Mesh;
  private readonly ring: THREE.Mesh;
  private readonly shadowMat: THREE.MeshBasicMaterial;
  private readonly ringMat: THREE.MeshBasicMaterial;
  private readonly shadowGeo: THREE.CircleGeometry;
  private readonly ringGeo: THREE.RingGeometry;
  private readonly shadowTex: THREE.CanvasTexture;

  constructor() {
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
      g.addColorStop(0, 'rgba(20,35,60,0.75)');
      g.addColorStop(0.6, 'rgba(20,35,60,0.35)');
      g.addColorStop(1, 'rgba(20,35,60,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
    }
    this.shadowTex = new THREE.CanvasTexture(canvas);
    this.shadowTex.colorSpace = THREE.SRGBColorSpace;

    this.shadowGeo = new THREE.CircleGeometry(0.55, 20);
    this.shadowGeo.rotateX(-Math.PI / 2);
    this.shadowMat = new THREE.MeshBasicMaterial({
      map: this.shadowTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.shadow = new THREE.Mesh(this.shadowGeo, this.shadowMat);
    this.shadow.renderOrder = 3;

    this.ringGeo = new THREE.RingGeometry(0.5, 0.58, 40);
    this.ringGeo.rotateX(-Math.PI / 2);
    this.ringMat = new THREE.MeshBasicMaterial({
      color: '#bff3ff',
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    this.ring = new THREE.Mesh(this.ringGeo, this.ringMat);
    this.ring.renderOrder = 4;

    this.group.add(this.shadow, this.ring);
    this.group.position.y = 0.02;
  }

  update(x: number, y: number, z: number, time: number, surfaceY = 0): void {
    this.group.position.set(x, surfaceY + 0.02, z);
    const h = Math.max(0, y - surfaceY);
    const air = clamp01(h / 0.25);
    // Тень: чуть уменьшается и бледнеет с высотой.
    const sScale = 1 - clamp01(h / 3) * 0.35;
    this.shadow.scale.set(sScale, 1, sScale);
    this.shadowMat.opacity = 1 - clamp01(h / 3) * 0.55;
    // Кольцо: больше на высоте, сжимается к моменту касания.
    const rScale = 0.9 + h * 0.55;
    this.ring.scale.set(rScale, 1, rScale);
    this.ringMat.opacity = air * (0.75 + Math.sin(time * 14) * 0.1);
  }

  dispose(): void {
    this.shadowGeo.dispose();
    this.ringGeo.dispose();
    this.shadowMat.dispose();
    this.ringMat.dispose();
    this.shadowTex.dispose();
    this.group.clear();
  }
}
