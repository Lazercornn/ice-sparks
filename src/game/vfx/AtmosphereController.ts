import * as THREE from 'three';
import { clamp01, damp, lerp } from '../../shared/math';
import type { SkyUniforms } from '../entities/PondWorld';

/**
 * Динамическая смена времени суток от прогресса застройки участка rinkProgress ∈ [0, 1]:
 * - 0%:   пасмурный день (Sky #B8C8D8, Fog #C7D5E2, Dir #E6EEF5)
 * - 40%:  розово-золотой закат (Sky #D98C8C, Fog #E8B4A0, Dir #FFD2A6, фонари #FFB84D)
 * - 75%:  глубокая сапфировая ночь (Sky #182644, Fog #22365E, Dir #7DA0D6, фонари #FFCC66)
 * - 100%: праздничная ночь с северным сиянием (Sky #101B36, Fog #1C2F57, Dir #8AB8F0, аврора #4FFFB0)
 *
 * В update() — 0 аллокаций (все THREE.Color предвыделены).
 */

interface AtmoKeyframe {
  at: number;
  skyTop: THREE.Color;
  skyMid: THREE.Color;
  skyHorizon: THREE.Color;
  fog: THREE.Color;
  dirColor: THREE.Color;
  dirIntensity: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  iceEmissive: number;
  lanternColor: THREE.Color;
  lanternEmissive: number;
  glowOpacity: number;
  auroraStrength: number;
}

const KEYFRAMES: readonly AtmoKeyframe[] = [
  {
    at: 0.0,
    skyTop: new THREE.Color('#B8C8D8'),
    skyMid: new THREE.Color('#C3D1DF'),
    skyHorizon: new THREE.Color('#D1DEE8'),
    fog: new THREE.Color('#C7D5E2'),
    dirColor: new THREE.Color('#E6EEF5'),
    dirIntensity: 1.55,
    hemiSky: new THREE.Color('#D8E4EE'),
    hemiGround: new THREE.Color('#B9C7D4'),
    hemiIntensity: 1.25,
    iceEmissive: 0.14,
    lanternColor: new THREE.Color('#FFB84D'),
    lanternEmissive: 0.9,
    glowOpacity: 0.28,
    auroraStrength: 0.0,
  },
  {
    at: 0.4,
    skyTop: new THREE.Color('#8E6E9E'),
    skyMid: new THREE.Color('#D98C8C'),
    skyHorizon: new THREE.Color('#F2BFA4'),
    fog: new THREE.Color('#E8B4A0'),
    dirColor: new THREE.Color('#FFD2A6'),
    dirIntensity: 1.85,
    hemiSky: new THREE.Color('#F2C2B8'),
    hemiGround: new THREE.Color('#B896AC'),
    hemiIntensity: 1.05,
    iceEmissive: 0.2,
    lanternColor: new THREE.Color('#FFB84D'),
    lanternEmissive: 1.9,
    glowOpacity: 0.5,
    auroraStrength: 0.0,
  },
  {
    at: 0.75,
    skyTop: new THREE.Color('#182644'),
    skyMid: new THREE.Color('#20335A'),
    skyHorizon: new THREE.Color('#304B7A'),
    fog: new THREE.Color('#22365E'),
    dirColor: new THREE.Color('#7DA0D6'),
    dirIntensity: 1.15,
    hemiSky: new THREE.Color('#4F73AD'),
    hemiGround: new THREE.Color('#1D2E50'),
    hemiIntensity: 0.82,
    iceEmissive: 0.34,
    lanternColor: new THREE.Color('#FFCC66'),
    lanternEmissive: 2.85,
    glowOpacity: 0.76,
    auroraStrength: 0.22,
  },
  {
    at: 1.0,
    skyTop: new THREE.Color('#101B36'),
    skyMid: new THREE.Color('#182A50'),
    skyHorizon: new THREE.Color('#25426E'),
    fog: new THREE.Color('#1C2F57'),
    dirColor: new THREE.Color('#8AB8F0'),
    dirIntensity: 1.25,
    hemiSky: new THREE.Color('#5C88C4'),
    hemiGround: new THREE.Color('#1A2C4E'),
    hemiIntensity: 0.9,
    iceEmissive: 0.4,
    lanternColor: new THREE.Color('#FFCC66'),
    lanternEmissive: 3.3,
    glowOpacity: 0.88,
    auroraStrength: 0.95,
  },
];

export class AtmosphereController {
  private currentProgress = 0;
  private targetProgress = 0;
  private readonly scratchLantern = new THREE.Color('#FFB84D');
  private readonly auroraColor = new THREE.Color('#4FFFB0');
  private readonly auroraColorB = new THREE.Color('#5CE1E6');
  private readonly baseIceEmissive = new THREE.Color('#1d4060');
  private readonly auroraIceEmissive = new THREE.Color('#1d5e58');

  setTargetProgress(progress: number, immediate = false): void {
    this.targetProgress = clamp01(progress);
    if (immediate) this.currentProgress = this.targetProgress;
  }

  get progress(): number {
    return this.currentProgress;
  }

  update(
    dt: number,
    time: number,
    sky: SkyUniforms,
    fog: THREE.Fog,
    dirLight: THREE.DirectionalLight,
    hemiLight: THREE.HemisphereLight,
    iceMat: THREE.MeshStandardMaterial,
    onWarmLights?: (color: THREE.Color, emissiveIntensity: number, glowOpacity: number) => void,
  ): void {
    this.currentProgress = damp(this.currentProgress, this.targetProgress, 2.2, Math.min(dt, 0.05));
    const p = clamp01(this.currentProgress);

    let a = KEYFRAMES[0]!;
    let b = KEYFRAMES[KEYFRAMES.length - 1]!;
    for (let i = 0; i < KEYFRAMES.length - 1; i++) {
      const k0 = KEYFRAMES[i]!;
      const k1 = KEYFRAMES[i + 1]!;
      if (p >= k0.at && p <= k1.at) {
        a = k0;
        b = k1;
        break;
      }
    }
    const span = Math.max(1e-5, b.at - a.at);
    const t = clamp01((p - a.at) / span);

    sky.uTop.value.copy(a.skyTop).lerp(b.skyTop, t);
    sky.uMid.value.copy(a.skyMid).lerp(b.skyMid, t);
    sky.uHorizon.value.copy(a.skyHorizon).lerp(b.skyHorizon, t);
    sky.uAuroraColor.value.copy(this.auroraColor);
    sky.uAuroraColorB.value.copy(this.auroraColorB);
    const aurora = lerp(a.auroraStrength, b.auroraStrength, t);
    sky.uAuroraStrength.value = aurora;
    sky.uTime.value = time;

    fog.color.copy(a.fog).lerp(b.fog, t);
    dirLight.color.copy(a.dirColor).lerp(b.dirColor, t);
    dirLight.intensity = lerp(a.dirIntensity, b.dirIntensity, t);

    hemiLight.color.copy(a.hemiSky).lerp(b.hemiSky, t);
    hemiLight.groundColor.copy(a.hemiGround).lerp(b.hemiGround, t);
    hemiLight.intensity = lerp(a.hemiIntensity, b.hemiIntensity, t);

    iceMat.emissive.copy(this.baseIceEmissive).lerp(this.auroraIceEmissive, aurora * 0.65);
    iceMat.emissiveIntensity = lerp(a.iceEmissive, b.iceEmissive, t);

    if (onWarmLights) {
      this.scratchLantern.copy(a.lanternColor).lerp(b.lanternColor, t);
      const flicker = 1 + Math.sin(time * 3.1) * 0.04 + Math.sin(time * 7.3) * 0.02;
      const emissive = lerp(a.lanternEmissive, b.lanternEmissive, t) * flicker;
      const glow = lerp(a.glowOpacity, b.glowOpacity, t);
      onWarmLights(this.scratchLantern, emissive, glow);
    }
  }
}
