import * as THREE from 'three';
import type { ComboTickPayload, DebugStats, GameEvents, LandingQuality } from '../shared/types';
import { clamp01 } from '../shared/math';
import type { EventBus } from '../core/EventBus';
import { GameLoop } from '../core/GameLoop';
import { InputManager, KeyboardSource } from '../core/InputManager';
import { DEFAULT_RINKS, DEFAULT_TRICKS } from '../data/schema';
import {
  calcAudienceComboBonus,
  calcGlobalIncomeMultiplier,
  calcPassiveIncomePerSec,
  calcRinkProgress,
  getComboTimeoutSec,
  getSkateSpec,
  getUpgradeMultiplier,
  getUpgradeSpec,
} from '../economy/EconomyFormulas';
import { useGameStore } from '../economy/useGameStore';
import { SkaterPhysics, type SkaterTransform } from './physics/SkaterPhysics';
import { TrickDetector } from './tricks/TrickDetector';
import { ComboSystem, type ComboStepContext } from './tricks/ComboSystem';
import { PondWorld } from './entities/PondWorld';
import { WorldObjectManager } from './entities/WorldObjectManager';
import { SkaterMesh, type SkaterVisualInput } from './entities/SkaterMesh';
import { LandingRing } from './vfx/LandingRing';
import { IceTrailSystem } from './vfx/IceTrailSystem';
import { ParticlePool } from './vfx/ParticlePool';
import { AtmosphereController } from './vfx/AtmosphereController';
import { CameraController } from './camera/CameraController';
import { ProceduralAudio } from './audio/ProceduralAudio';

const START_X = 0;
const START_Z = 8.5;
const STATS_INTERVAL = 0.25;

/**
 * Фасад движка: жизненный цикл WebGLRenderer, сцены, цикла, атмосферы и живого катка.
 * mount()/destroy() идемпотентны — переживают двойной mount React StrictMode.
 */
export class GameEngine {
  private readonly bus: EventBus<GameEvents>;
  private container: HTMLElement | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private fog: THREE.Fog | null = null;
  private hemiLight: THREE.HemisphereLight | null = null;
  private dirLight: THREE.DirectionalLight | null = null;
  private cameraCtl: CameraController | null = null;
  private world: PondWorld | null = null;
  private objects: WorldObjectManager | null = null;
  private atmosphere = new AtmosphereController();
  private particles: ParticlePool | null = null;
  private skaterMesh: SkaterMesh | null = null;
  private ring: LandingRing | null = null;
  private trails: IceTrailSystem | null = null;
  private loop: GameLoop | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private readonly unsubscribers: (() => void)[] = [];

  private readonly physics = new SkaterPhysics();
  private readonly tricks = new TrickDetector(DEFAULT_TRICKS);
  private readonly combo = new ComboSystem(DEFAULT_TRICKS);
  private readonly input = new InputManager(this.physics.tuning.jumpBufferTime);
  private readonly keyboard = new KeyboardSource(typeof window !== 'undefined' ? window : null);
  private readonly audio = new ProceduralAudio();

  private readonly interp: SkaterTransform = { x: 0, y: 0, z: 0, heading: 0, spinOffset: 0 };
  private readonly visual: SkaterVisualInput = {
    x: 0,
    y: 0,
    z: 0,
    heading: 0,
    spinOffset: 0,
    spinVel: 0,
    vx: 0,
    vz: 0,
    vy: 0,
    speed: 0,
    lean: 0,
    state: 'grounded',
    carve: 0,
    wobble: 0,
  };
  private readonly comboCtx: ComboStepContext = {
    airborne: false,
    grinding: false,
    braking: false,
    carve: 0,
    speed: 0,
    carveMinSpeed: this.physics.tuning.carveMinSpeed,
  };
  private readonly comboTickMsg: ComboTickPayload = {
    active: false,
    baseScore: 0,
    multiplier: 1,
    timerNorm: 0,
    onHold: false,
    inLightZone: false,
    incomeMultiplier: 1,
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
    rinkProgress: 0,
    hitboxes: false,
    audio: 'locked',
  };

  private time = 0;
  private passiveTimer = 0;
  private passivePerSec = 0;
  private rinkProgress = 0;
  private currentZoneMult = 1.0;
  private statsTimer = 0;
  private statsFrames = 0;
  private statsAccum = 0;
  private gradeSeq = 0;
  private wasComboActive = false;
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
    const fog = new THREE.Fog('#C7D5E2', 40, 140);
    scene.fog = fog;
    this.scene = scene;
    this.fog = fog;

    // Строгий бюджет освещения: 1 HemisphereLight + 1 DirectionalLight (0 PointLight).
    const hemi = new THREE.HemisphereLight('#D8E4EE', '#B9C7D4', 1.25);
    scene.add(hemi);
    this.hemiLight = hemi;

    const sun = new THREE.DirectionalLight('#E6EEF5', 1.55);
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
    this.dirLight = sun;

    const rink = DEFAULT_RINKS.rinks[0]!;
    this.world = new PondWorld(rink.pondRadiusX, rink.pondRadiusZ);
    scene.add(this.world.group);

    this.objects = new WorldObjectManager(rink, DEFAULT_TRICKS.grind.magnetRadius);
    scene.add(this.objects.group);

    this.trails = new IceTrailSystem();
    scene.add(this.trails.group);
    this.ring = new LandingRing();
    scene.add(this.ring.group);
    this.particles = new ParticlePool();
    scene.add(this.particles.mesh);
    this.skaterMesh = new SkaterMesh();
    scene.add(this.skaterMesh.root, this.skaterMesh.scarfGroup);

    const aspect = (container.clientWidth || 1) / (container.clientHeight || 1);
    this.cameraCtl = new CameraController(aspect);

    this.applyFullProgressionFromStore(true);
    this.resetSkater();

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    this.keyboard.attach();
    window.addEventListener('keydown', this.onUserGesture);
    window.addEventListener('pointerdown', this.onUserGesture);

    this.unsubscribers.push(
      this.bus.on('debug:resetSkater', () => this.resetSkater()),
      this.bus.on('debug:toggleHitboxes', () => {
        this.objects?.toggleHitboxes();
      }),
      this.bus.on('progression:statsChanged', () => {
        this.syncEconomyModifiers();
        this.audio.playPurchaseChime(false);
      }),
      this.bus.on('progression:skateChanged', () => {
        this.syncEconomyModifiers();
        this.syncSkateVisuals();
        this.audio.playPurchaseChime(true);
        this.particles?.emitSpawnPop(this.physics.x, this.physics.y + 0.5, this.physics.z, 22);
      }),
      this.bus.on('progression:slotPurchased', ({ slotId, animate }) => {
        const slot = this.objects?.unlockSlot(slotId, animate) ?? null;
        if (this.objects) {
          this.physics.setWorldObjects(this.objects.activeRamps, this.objects.activeRails);
        }
        this.syncEconomyModifiers();
        this.atmosphere.setTargetProgress(this.rinkProgress, false);
        this.audio.playPurchaseChime(true);
        if (slot) {
          this.particles?.emitSpawnPop(slot.focus.x, slot.focus.y, slot.focus.z, 36);
          // Если игрок не держит клавишу движения прямо сейчас — мягко показываем новый объект (1.2 с).
          if (!this.input.hasActivity) {
            this.cameraCtl?.startShowcase(slot.focus.x, slot.focus.z, 1.2);
          }
        }
      }),
      this.bus.on('progression:reset', () => {
        this.applyFullProgressionFromStore(true);
        this.resetSkater();
      }),
    );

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
    this.objects?.dispose();
    this.particles?.dispose();
    this.skaterMesh?.dispose();
    this.ring?.dispose();
    this.trails?.dispose();
    this.audio.dispose();
    this.world = null;
    this.objects = null;
    this.particles = null;
    this.skaterMesh = null;
    this.ring = null;
    this.trails = null;
    this.fog = null;
    this.hemiLight = null;
    this.dirLight = null;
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

  private applyFullProgressionFromStore(immediateAtmosphere: boolean): void {
    const s = useGameStore.getState();
    this.objects?.syncFromSave(s.unlockedSlots, s.collectedOrbs);
    if (this.objects) {
      this.physics.setWorldObjects(this.objects.activeRamps, this.objects.activeRails);
    }
    this.syncEconomyModifiers();
    this.syncSkateVisuals();
    this.atmosphere.setTargetProgress(this.rinkProgress, immediateAtmosphere);
  }

  private syncEconomyModifiers(): void {
    const s = useGameStore.getState();
    const speedScale = getUpgradeMultiplier(getUpgradeSpec('speed'), s.upgradeLevels.speed);
    const jumpScale = getUpgradeMultiplier(getUpgradeSpec('jump'), s.upgradeLevels.jump);
    const spinScale = getUpgradeMultiplier(getUpgradeSpec('spin'), s.upgradeLevels.spin);
    const comboSec = getComboTimeoutSec(s.upgradeLevels.comboTimer);

    this.physics.setStatScales(speedScale, jumpScale, spinScale);
    this.tricks.setSpinRateScale(spinScale);

    const incomeMult = calcGlobalIncomeMultiplier(s.equippedSkateId, s.unlockedSlots);
    const audienceBonus = calcAudienceComboBonus(s.unlockedSlots);
    this.combo.setEconomyModifiers(comboSec, incomeMult, audienceBonus);

    this.passivePerSec = calcPassiveIncomePerSec(s.equippedSkateId, s.unlockedSlots);
    this.rinkProgress = calcRinkProgress(s.unlockedSlots);
  }

  private syncSkateVisuals(): void {
    const s = useGameStore.getState();
    const skate = getSkateSpec(s.equippedSkateId);
    this.trails?.setStyle(skate.trailColor, skate.trailOpacity);
    this.skaterMesh?.setBladeStyle(skate.bladeColor, skate.tier);
  }

  private resetSkater(): void {
    this.physics.reset(START_X, START_Z, Math.PI);
    this.tricks.reset();
    this.combo.reset();
    this.particles?.clear();
    this.physics.interpolate(1, this.interp);
    this.fillVisual();
    this.skaterMesh?.update(this.visual, 0);
    this.skaterMesh?.snapScarf();
    this.cameraCtl?.snap(START_X, START_Z);
    this.trails?.update(START_X, START_Z, Math.PI, 0, 0, false, false, this.time);
    this.emitComboTick();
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

  private awardTrick(trickId: string, label: string, rawPoints: number, quality: LandingQuality = 'none'): void {
    const payload = this.combo.registerTrick(trickId, label, rawPoints, quality, this.currentZoneMult);
    this.audio.playComboNote(payload.multiplier, payload.entry.isStale);
    this.bus.emit('combo:trick', payload);
  }

  private emitGrade(quality: Exclude<LandingQuality, 'none'>, label: string, sublabel: string): void {
    this.bus.emit('combo:grade', {
      seq: ++this.gradeSeq,
      quality,
      label,
      sublabel,
    });
  }

  private resolveAirSpinOnContact(isGrindCapture: boolean): LandingQuality {
    const report = this.tricks.finishAirFromPhysics(this.physics);
    if (!report.hasSpin) return 'none';

    const mod = DEFAULT_TRICKS.landingModifiers;
    const p = this.physics;

    if (report.quality === 'sloppy' && !isGrindCapture) {
      p.applySloppyLanding(mod.sloppySpeedMult, mod.sloppyWobbleSec);
      this.emitGrade('sloppy', 'Криво!', 'Авто-банк ×0.7');
      const banked = this.combo.bankSloppy();
      if (banked) {
        this.audio.playComboBank(banked.multiplier, true);
        this.bus.emit('combo:banked', banked);
      }
      return 'sloppy';
    }

    const effectiveQuality: LandingQuality =
      report.quality === 'sloppy' && isGrindCapture ? 'clean' : report.quality;

    this.awardTrick(report.trickId, report.label, report.basePoints, effectiveQuality);
    this.bus.emit('skater:spin', { degrees: report.degrees });

    if (effectiveQuality === 'perfect') {
      if (!isGrindCapture) p.applyPerfectLanding(mod.perfectSpeedBoost);
      this.particles?.emitPerfectBurst(p.x, p.y, p.z);
      this.emitGrade('perfect', 'Идеально!', '+25% очков · +15% скорость');
    } else if (effectiveQuality === 'clean') {
      this.emitGrade('clean', 'Чисто!', `${report.degrees}°`);
    }
    return effectiveQuality;
  }

  private fixedUpdate(dt: number): void {
    const cmd = this.input.sample();
    // Любое нажатие клавиши движения мгновенно прерывает Build Showcase камеру!
    if (this.input.hasActivity && this.cameraCtl?.isShowcasing) {
      this.cameraCtl.cancelShowcase();
    }

    const p = this.physics;
    const bs = DEFAULT_TRICKS.baseScores;
    const r = p.step(cmd, dt);
    const maxSp = p.effectiveMaxSpeed;
    this.tricks.tickCooldowns(dt);

    this.currentZoneMult = this.objects?.getLanternMultiplierAt(p.x, p.z) ?? 1.0;

    // Сбор стартовой онбординг-дуги из 6 Искр.
    const pickedOrb = this.objects?.checkOrbPickup(p.x, p.z);
    if (pickedOrb) {
      this.audio.playPurchaseChime(false);
      this.particles?.emitSpawnPop(pickedOrb.x, 0.4, pickedOrb.z, 16);
      this.bus.emit('orb:collected', { orbId: pickedOrb.id, sparks: pickedOrb.sparks });
    }

    // Проезд сквозь световую арку: рефреш таймера комбо + +1×!
    const passedArch = this.objects?.checkArchPass(p.prevX, p.prevZ, p.x, p.z, dt);
    if (passedArch) {
      const payload = this.combo.passLightArch(passedArch.id, 15, this.currentZoneMult);
      this.audio.playComboNote(payload.multiplier, false);
      this.particles?.emitSpawnPop(passedArch.x, 1.4, passedArch.z, 22);
      this.bus.emit('combo:trick', payload);
      this.bus.emit('arch:passed', { archId: passedArch.id, multiplier: payload.multiplier });
    }

    if (r.rampLaunched) {
      this.tricks.beginAir();
      this.skaterMesh?.onJump();
      this.audio.playJump();
      this.awardTrick('ramp_launch', 'Трамплин', bs.rampLaunch);
      this.bus.emit('skater:jump', { speed: p.speed });
    }

    if (r.jumped) {
      this.input.consumeJump();
      this.tricks.beginAir();
      this.skaterMesh?.onJump();
      this.audio.playJump();
      if (r.railJumped) {
        this.awardTrick('rail_transfer', 'Перепрыжка', bs.railTransfer);
      }
      this.bus.emit('skater:jump', { speed: p.speed });
    }

    if (r.grindStarted) {
      this.resolveAirSpinOnContact(true);
      this.audio.playGrindLatch();
      this.awardTrick(`grind_${r.grindRailId}`, 'Гринд', bs.grindEntry);
      this.bus.emit('skater:grindStart', { railId: r.grindRailId, speed: p.speed });
    }

    if (p.state === 'grinding') {
      if (r.grindDistance > 0) this.combo.addGrindDistance(r.grindDistance, this.currentZoneMult);
      const sp = p.speed;
      if (sp > 0.5) {
        this.particles?.emitGrindSparks(p.x, p.y, p.z, p.vx / sp, p.vz / sp, clamp01(sp / maxSp));
      }
    }

    if (r.landed) {
      const quality = this.resolveAirSpinOnContact(false);
      this.skaterMesh?.onLand(r.landImpact);
      this.audio.playLand(r.landImpact, quality);
      this.particles?.emitLandingBurst(p.x, p.y, p.z, r.landImpact);
      this.bus.emit('skater:land', { impact: r.landImpact, quality });
    }

    if (r.brakeStarted) {
      if (r.brakeStartSpeed > 3) this.audio.playBrakeBurst(r.brakeStartSpeed, maxSp);
      if (this.tricks.checkHockeyStopTrick(r.brakeStartSpeed)) {
        this.awardTrick('hockey_stop', 'Снежный веер', bs.hockeyStop);
      }
      this.bus.emit('skater:brakeStart', { speed: r.brakeStartSpeed });
    }
    if (r.brakeEnded) this.bus.emit('skater:brakeEnd', { springPush: r.springPushed });

    if (p.state === 'braking' && p.speed > 1.8) {
      const sp = p.speed;
      this.particles?.emitIceSpray(p.x, p.y, p.z, p.vx / sp, p.vz / sp, clamp01(sp / maxSp));
    }

    if (this.tricks.stepCarveGlue(p.carve, p.speed, p.tuning.carveMinSpeed, p.state === 'grounded' && p.y < 0.05, dt)) {
      this.awardTrick('carve_arc', 'Глубокая дуга', bs.carveArc);
    }

    if (r.wallHit) {
      this.audio.playWall(r.wallImpact);
      this.bus.emit('skater:wall', { impact: r.wallImpact });
    }

    // Таймер комбо и чистый банкинг (+ реакция зрителей на ×4+).
    this.comboCtx.airborne = p.state === 'airborne';
    this.comboCtx.grinding = p.state === 'grinding';
    this.comboCtx.braking = p.state === 'braking';
    this.comboCtx.carve = p.carve;
    this.comboCtx.speed = p.speed;
    const banked = this.combo.step(dt, this.comboCtx);
    if (banked) {
      if (banked.audienceBonus > 0) this.objects?.triggerAudienceCheer();
      this.audio.playComboBank(banked.multiplier, false);
      this.bus.emit('combo:banked', banked);
    }
    if (this.combo.active || this.wasComboActive) {
      this.emitComboTick();
      this.wasComboActive = this.combo.active;
    }

    // Дискретный тик пассивного дохода ровно раз в 1.0 с (AGENT_RULES §2.3).
    this.passiveTimer += dt;
    if (this.passiveTimer >= 1.0) {
      this.passiveTimer -= 1.0;
      if (this.passivePerSec > 0) {
        useGameStore.getState().addSparks(this.passivePerSec);
      }
    }

    this.input.tick(dt);
  }

  private emitComboTick(): void {
    const m = this.comboTickMsg;
    m.active = this.combo.active;
    m.baseScore = this.combo.baseScore;
    m.multiplier = this.combo.multiplier;
    m.timerNorm = this.combo.timerNorm;
    m.onHold = this.combo.onHold;
    m.inLightZone = this.currentZoneMult > 1.01;
    m.incomeMultiplier = this.combo.currentIncomeMultiplier * this.currentZoneMult;
    this.bus.emit('combo:tick', m);
  }

  private fillVisual(): void {
    const p = this.physics;
    const v = this.visual;
    v.x = this.interp.x;
    v.y = this.interp.y;
    v.z = this.interp.z;
    v.heading = this.interp.heading;
    v.spinOffset = this.interp.spinOffset;
    v.spinVel = p.spinVel;
    v.vx = p.vx;
    v.vz = p.vz;
    v.vy = p.vy;
    v.speed = p.speed;
    v.lean = p.lean;
    v.state = p.state;
    v.carve = p.carve;
    v.wobble = p.wobbleTimer;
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
    const surfaceY = this.objects?.surfaceHeightAt(v.x, v.z, v.y) ?? 0;
    this.ring?.update(v.x, v.y, v.z, this.time, surfaceY);
    const onPureIce = (p.state === 'grounded' || p.state === 'braking') && v.y < 0.03;
    this.trails?.update(v.x, v.z, v.heading, v.vx, v.vz, onPureIce, p.state === 'braking', this.time);
    this.particles?.update(frameDt);
    this.objects?.update(frameDt, this.time);

    if (this.world && this.fog && this.dirLight && this.hemiLight) {
      this.atmosphere.update(
        frameDt,
        this.time,
        this.world.skyUniforms,
        this.fog,
        this.dirLight,
        this.hemiLight,
        this.world.iceMaterial,
        (col, em, glow) => this.objects?.applyWarmLights(col, em, glow),
      );
    }

    camCtl.update(frameDt, v.x, v.y, v.z, v.vx, v.vz, p.effectiveMaxSpeed, p.state === 'grinding');
    this.world?.update(frameDt, v.x, v.z);
    this.audio.update(
      v.speed,
      p.effectiveMaxSpeed,
      p.carve,
      p.state === 'airborne',
      p.state === 'braking',
      p.state === 'grinding',
    );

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
    s.comboMult = this.combo.active ? this.combo.multiplier : 1;
    s.rinkProgress = Math.round(this.rinkProgress * 100);
    s.hitboxes = this.objects?.hitboxesVisible ?? false;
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
