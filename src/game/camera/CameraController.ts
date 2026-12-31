import * as THREE from 'three';
import { clamp01, damp } from '../../shared/math';

/**
 * Камера 40° сверху-сзади (с юга на север) с Velocity Look-Ahead,
 * динамическим FOV/отъездом на скорости и в прыжке. Сглаживание не зависит от FPS.
 */

const BASE_FOV = 46;
const MAX_FOV = 52;
const TILT = (40 * Math.PI) / 180;
const BASE_DIST = 14;
const LOOK_AHEAD_MAX = 2.8;
const LOOK_AHEAD_PER_SPEED = 0.26;

export class CameraController {
  readonly camera: THREE.PerspectiveCamera;
  private focusX = 0;
  private focusZ = 0;
  private aheadX = 0;
  private aheadZ = 0;
  private fov = BASE_FOV;
  private distMul = 1;
  private focusY = 0;
  private time = 0;
  private readonly target = new THREE.Vector3();

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(BASE_FOV, aspect, 0.1, 400);
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  snap(x: number, z: number): void {
    this.focusX = x;
    this.focusZ = z;
    this.aheadX = this.aheadZ = 0;
    this.apply();
  }

  update(
    dt: number,
    x: number,
    y: number,
    z: number,
    vx: number,
    vz: number,
    maxSpeed: number,
    grinding = false,
  ): void {
    const d = Math.min(dt, 0.05);
    this.time += d;
    const speed = Math.hypot(vx, vz);

    // Look-ahead по вектору скорости, с ограничением длины.
    let ax = vx * LOOK_AHEAD_PER_SPEED;
    let az = vz * LOOK_AHEAD_PER_SPEED;
    const al = Math.hypot(ax, az);
    if (al > LOOK_AHEAD_MAX) {
      ax *= LOOK_AHEAD_MAX / al;
      az *= LOOK_AHEAD_MAX / al;
    }
    this.aheadX = damp(this.aheadX, ax, 2.5, d);
    this.aheadZ = damp(this.aheadZ, az, 2.5, d);
    this.focusX = damp(this.focusX, x, 6, d);
    this.focusZ = damp(this.focusZ, z, 6, d);
    this.focusY = damp(this.focusY, y * 0.35, 4, d);

    // Динамический FOV и отъезд: скорость + высота прыжка; во время гринда — лёгкое приближение (-6%).
    const speedK = clamp01((speed - maxSpeed * 0.55) / (maxSpeed * 0.5));
    const airK = grinding ? 0 : clamp01(y / 1.6);
    const k = Math.max(speedK, airK);
    const targetDistMul = grinding ? 0.94 : 1 + 0.12 * k;
    this.fov = damp(this.fov, BASE_FOV + (MAX_FOV - BASE_FOV) * (grinding ? speedK * 0.6 : k), 3, d);
    this.distMul = damp(this.distMul, targetDistMul, 3.5, d);
    this.apply();
  }

  private apply(): void {
    const cam = this.camera;
    const dist = BASE_DIST * this.distMul;
    // Лёгкое «дыхание» камеры, чтобы стартовый кадр не был мёртвым.
    const swayX = Math.sin(this.time * 0.35) * 0.12;
    const swayY = Math.sin(this.time * 0.5) * 0.06;
    const tx = this.focusX + this.aheadX;
    const tz = this.focusZ + this.aheadZ;
    cam.position.set(tx + swayX, this.focusY + Math.sin(TILT) * dist + swayY, tz + Math.cos(TILT) * dist);
    this.target.set(tx, this.focusY + 0.6, tz);
    cam.lookAt(this.target);
    if (Math.abs(cam.fov - this.fov) > 0.01) {
      cam.fov = this.fov;
      cam.updateProjectionMatrix();
    }
  }
}
