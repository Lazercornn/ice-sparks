import * as THREE from 'three';
import type { DebugStats, GameEvents } from '../shared/types';
import type { EventBus } from '../core/EventBus';
import { GameLoop } from '../core/GameLoop';
import { InputManager, KeyboardSource } from '../core/InputManager';
import { SkaterPhysics, type SkaterTransform } from './physics/SkaterPhysics';
import { PondWorld } from './entities/PondWorld';
import { SkaterMesh, type SkaterVisualInput } from './entities/SkaterMesh';
import { LandingRing } from './vfx/LandingRing';
import { IceTrailSystem } from './vfx/IceTrailSystem';
import { CameraController } from './camera/CameraController';
import { ProceduralAudio } from './audio/ProceduralAudio';

const START_X = 0;
const START_Z = 8;
const STATS_INTERVAL = 0.25;

/**
 * Фасад движка: жизненный цикл WebGLRenderer, сцены, цикла и подсистем.
 * mount()/destroy() идемпотентны — переживают двойной mount React StrictMode.
 */
export class GameEngine {
  private readonly bus: EventBus<GameEvents>;
  private container: HTMLElement | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private cameraCtl: CameraController | null = null;
  private world: PondWorld | null = null;
  private skaterMesh: SkaterMesh | null = null;
  private ring: LandingRing | null = null;
  private trails: IceTrailSystem | null = null;
  private loop: GameLoop | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private readonly unsubscribers: (() => void)[] = [];

  private readonly physics = new SkaterPhysics();
  private readonly input = new InputManager(this.physics.tuning.jumpBufferTime);
  private readonly keyboard = new KeyboardSource(typeof window !== 'undefined' ? window : null);
  private readonly audio = new ProceduralAudio();
  private readonly interp: SkaterTransform = { x: 0, y: 0, z: 0, heading: 0 };
  private readonly visual: SkaterVisualInput = {
    x: 0,
    y: 0,
    z: 0,
    heading: 0,
    vx: 0,
    vz: 0,
    vy: 0,
    speed: 0,
    lean: 0,
    state: 'grounded',
    carve: 0,
  };
  private readonly stats: DebugStats = {
    fps: 0,
    frameMs: 0,
    drawCalls: 0,
    triangles: 0,
    speed: 0,
    state: 'grounded',
    posX: 0,
    posY: 0,
    posZ: 0,
    coyoteMs: 0,
    jumpBufferMs: 0,
    carve: 0,
    comboMult: 1,
    audio: 'locked',
  };
  private time = 0;
  private statsTimer = 0;
  private statsFrames = 0;
  private statsAccum = 0;
  private audioAnnounced = false;

  constructor(bus: EventBus<GameEvents>) {
    this.bus = bus;
    this.input.addSource(this.keyboard);
  }

  mount(container: HTMLElement): void {
    if (this.container) return;
    this.container = container;

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth || 1, container.clientHeight || 1);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.touchAction = 'none';
    container.appendChild(renderer.domElement);
    this.renderer = renderer;

    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog('#c9cbe6', 40, 140);
    this.scene = scene;

    // Свет: 1 Hemisphere + 1 Directional (с тенями, камера теней подогнана под пруд).
    const hemi = new THREE.HemisphereLight('#cfe0ff', '#f2e6ff', 1.35);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight('#ffe6cf', 2.0);
    sun.position.set(-18, 26, 14);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    const sc = sun.shadow.camera;
    sc.left = -30;
    sc.right = 30;
    sc.top = 26;
    sc.bottom = -26;
    sc.near = 1;
    sc.far = 80;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.02;
    scene.add(sun);
    scene.add(sun.target);

    const t = this.physics.tuning;
    this.world = new PondWorld(t.arenaRadiusX, t.arenaRadiusZ);
    scene.add(this.world.group);
    this.trails = new IceTrailSystem();
    scene.add(this.trails.group);
    this.ring = new LandingRing();
    scene.add(this.ring.group);
    this.skaterMesh = new SkaterMesh();
    scene.add(this.skaterMesh.root, this.skaterMesh.scarfGroup);

    const aspect = (container.clientWidth || 1) / (container.clientHeight || 1);
    this.cameraCtl = new CameraController(aspect);

    this.resetSkater();

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    this.keyboard.attach();
    window.addEventListener('keydown', this.onUserGesture);
    window.addEventListener('pointerdown', this.onUserGesture);
    this.unsubscribers.push(this.bus.on('debug:resetSkater', () => this.resetSkater()));

    this.loop = new GameLoop({
      fixedUpdate: (dt) => this.fixedUpdate(dt),
      render: (alpha, frameDt) => this.render(alpha, frameDt),
    });
    this.loop.start();
  }

  destroy(): void {
    if (!this.container) return;
    this.loop?.stop();
    this.loop = null;
    this.keyboard.detach();
    window.removeEventListener('keydown', this.onUserGesture);
    window.removeEventListener('pointerdown', this.onUserGesture);
    for (const u of this.unsubscribers) u();
    this.unsubscribers.length = 0;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;

    this.world?.dispose();
    this.skaterMesh?.dispose();
    this.ring?.dispose();
    this.trails?.dispose();
    this.audio.dispose();
    this.world = null;
    this.skaterMesh = null;
    this.ring = null;
    this.trails = null;
    this.scene?.clear();
    this.scene = null;
    this.cameraCtl = null;

    if (this.renderer) {
      this.renderer.dispose();
      this.renderer.domElement.remove();
      this.renderer = null;
    }
    this.container = null;
  }

  // ---------------------------------------------------------------------------

  private resetSkater(): void {
    this.physics.reset(START_X, START_Z, Math.PI);
    this.physics.interpolate(1, this.interp);
    this.fillVisual();
    this.skaterMesh?.update(this.visual, 0);
    this.skaterMesh?.snapScarf();
    this.cameraCtl?.snap(START_X, START_Z);
    this.trails?.update(START_X, START_Z, Math.PI, 0, 0, false, false, this.time);
  }

  private readonly onUserGesture = (e: Event): void => {
    if (e instanceof KeyboardEvent) {
      if (e.code === 'KeyM' && !e.repeat) {
        this.audio.unlock();
        this.audio.toggleMute();
        return;
      }
      if (e.code === 'F9') return;
    }
    if (this.audio.status === 'running') return;
    const ok = this.audio.unlock();
    if (!this.audioAnnounced) {
      this.audioAnnounced = true;
      this.bus.emit('audio:unlocked', { ok });
    }
  };

  private fixedUpdate(dt: number): void {
    const cmd = this.input.sample();
    const r = this.physics.step(cmd, dt);
    const t = this.physics.tuning;
    if (r.jumped) {
      this.input.consumeJump();
      this.skaterMesh?.onJump();
      this.audio.playJump();
      this.bus.emit('skater:jump', { speed: this.physics.speed });
    }
    if (r.landed) {
      this.skaterMesh?.onLand(r.landImpact);
      this.audio.playLand(r.landImpact);
      this.bus.emit('skater:land', { impact: r.landImpact });
    }
    if (r.brakeStarted) {
      if (r.brakeStartSpeed > 3) this.audio.playBrakeBurst(r.brakeStartSpeed, t.maxSpeed);
      this.bus.emit('skater:brakeStart', { speed: r.brakeStartSpeed });
    }
    if (r.brakeEnded) this.bus.emit('skater:brakeEnd', { springPush: r.springPushed });
    if (r.wallHit) {
      this.audio.playWall(r.wallImpact);
      this.bus.emit('skater:wall', { impact: r.wallImpact });
    }
    this.input.tick(dt);
  }

  private fillVisual(): void {
    const p = this.physics;
    const v = this.visual;
    v.x = this.interp.x;
    v.y = this.interp.y;
    v.z = this.interp.z;
    v.heading = this.interp.heading;
    v.vx = p.vx;
    v.vz = p.vz;
    v.vy = p.vy;
    v.speed = p.speed;
    v.lean = p.lean;
    v.state = p.state;
    v.carve = p.carve;
  }

  private render(alpha: number, frameDt: number): void {
    const renderer = this.renderer;
    const scene = this.scene;
    const camCtl = this.cameraCtl;
    if (!renderer || !scene || !camCtl) return;
    this.time += frameDt;
    const p = this.physics;
    p.interpolate(alpha, this.interp);
    this.fillVisual();
    const v = this.visual;

    this.skaterMesh?.update(v, frameDt);
    this.ring?.update(v.x, v.y, v.z, this.time);
    this.trails?.update(v.x, v.z, v.heading, v.vx, v.vz, p.state !== 'airborne' && v.y < 0.02, p.state === 'braking', this.time);
    camCtl.update(frameDt, v.x, v.y, v.z, v.vx, v.vz, p.tuning.maxSpeed);
    this.world?.update(frameDt, v.x, v.z);
    this.audio.update(v.speed, p.tuning.maxSpeed, p.carve, p.state === 'airborne', p.state === 'braking');

    renderer.render(scene, camCtl.camera);
    this.collectStats(frameDt);
  }

  private collectStats(frameDt: number): void {
    this.statsFrames++;
    this.statsAccum += frameDt;
    this.statsTimer += frameDt;
    if (this.statsTimer < STATS_INTERVAL || !this.renderer) return;
    const s = this.stats;
    const p = this.physics;
    s.fps = this.statsAccum > 0 ? this.statsFrames / this.statsAccum : 0;
    s.frameMs = this.statsFrames > 0 ? (this.statsAccum / this.statsFrames) * 1000 : 0;
    s.drawCalls = this.renderer.info.render.calls;
    s.triangles = this.renderer.info.render.triangles;
    s.speed = p.speed;
    s.state = p.state;
    s.posX = p.x;
    s.posY = p.y;
    s.posZ = p.z;
    s.coyoteMs = p.coyoteTimer * 1000;
    s.jumpBufferMs = this.input.jumpBuffer.remainingSec * 1000;
    s.carve = p.carve;
    s.comboMult = 1;
    s.audio = this.audio.isMuted ? 'muted' : this.audio.status;
    this.bus.emit('debug:stats', s);
    this.statsTimer = 0;
    this.statsFrames = 0;
    this.statsAccum = 0;
  }

  private handleResize(): void {
    const c = this.container;
    if (!c || !this.renderer || !this.cameraCtl) return;
    const w = Math.max(1, c.clientWidth);
    const h = Math.max(1, c.clientHeight);
    this.renderer.setSize(w, h);
    this.cameraCtl.setAspect(w / h);
  }
}
