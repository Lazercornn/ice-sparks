import * as THREE from 'three';
import { clamp01, damp } from '../../shared/math';

/**
 * Камера 40° сверху-сзади с Velocity Look-Ahead, динамическим FOV/зумом
 * и мягким Build Showcase (фокус 1.2 с на только что купленный объект,
 * мгновенно прерываемый при первом нажатии клавиши управления!).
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

  private showcaseTimer = 0;
  private showcaseX = 0;
  private showcaseZ = 0;
  private orbitAngle = 0;

  private readonly target = new THREE.Vector3();

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(BASE_FOV, aspect, 0.1, 400);
  }

  get isShowcasing(): boolean {
    return this.showcaseTimer > 0;
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  snap(x: number, z: number): void {
    this.focusX = x;
    this.focusZ = z;
    this.aheadX = this.aheadZ = 0;
    this.showcaseTimer = 0;
    this.apply();
  }

  /** Запускает мягкий показ купленного объекта на durationSec (по умолчанию 1.2 с). */
  startShowcase(x: number, z: number, durationSec = 1.2): void {
    this.showcaseX = x;
    this.showcaseZ = z;
    this.showcaseTimer = durationSec;
  }

  /** Мгновенно возвращает камеру игроку при нажатии клавиши движения. */
  cancelShowcase(): void {
    this.showcaseTimer = 0;
  }

  /** Плавный панорамный орбитальный облёт пруда для Стартового экрана. */
  updateOrbit(dt: number, centerX = 0, centerZ = 0): void {
    const d = Math.min(dt, 0.05);
    this.time += d;
    this.orbitAngle += d * 0.22;
    const radX = 20.5;
    const radZ = 17.5;
    const cam = this.camera;
    cam.position.set(
      centerX + Math.sin(this.orbitAngle) * radX,
      11.5 + Math.sin(this.time * 0.45) * 1.1,
      centerZ + Math.cos(this.orbitAngle) * radZ + 3.5,
    );
    this.target.set(centerX, 0.8, centerZ - 1.5);
    cam.lookAt(this.target);
    if (Math.abs(cam.fov - 48) > 0.05) {
      cam.fov = 48;
      cam.updateProjectionMatrix();
    }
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

    if (this.showcaseTimer > 0) {
      this.showcaseTimer = Math.max(0, this.showcaseTimer - d);
      // Мягко смещаем точку фокуса на 60% к купленному объекту, чтобы игрок не терял ориентацию.
      const goalX = x * 0.35 + this.showcaseX * 0.65;
      const goalZ = z * 0.35 + this.showcaseZ * 0.65;
      this.focusX = damp(this.focusX, goalX, 5.5, d);
      this.focusZ = damp(this.focusZ, goalZ, 5.5, d);
      this.aheadX = damp(this.aheadX, 0, 4, d);
      this.aheadZ = damp(this.aheadZ, 0, 4, d);
      this.focusY = damp(this.focusY, 0.4, 4, d);
      this.fov = damp(this.fov, 49, 3, d);
      this.distMul = damp(this.distMul, 1.08, 3, d);
      this.apply();
      return;
    }

    const speed = Math.hypot(vx, vz);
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
