import type { LandingQuality } from '../../shared/types';
import { clamp01 } from '../../shared/math';

/**
 * Процедурный звук на Web Audio API (нулевой вес ассетов).
 * AudioContext создаётся и резюмится строго внутри пользовательского события (unlock()).
 *
 * - Скрежет льда: тихий шёлковый срез лезвия (highpass + bandpass 2900–5600 Гц, без шума ветра).
 * - Прыжок и приземление: короткий хруст льда + лёгкий металлический щелчок коньков.
 * - Гринд по перилам: два расстроенных металлических осциллятора + узкий резонансный шорох.
 * - Комбо: эскалация нот по мажорной пентатонике + хрустальная квинта Perfect + арпеджио банкинга.
 */

type AudioCtor = typeof AudioContext;

function getAudioCtor(): AudioCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as typeof window & { webkitAudioContext?: AudioCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

/** Мажорная пентатоника (C5..A6) — никогда не диссонирует. */
const PENTATONIC_HZ = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51, 1567.98, 1760.0] as const;

export type AudioStatus = 'locked' | 'running' | 'suspended' | 'unsupported' | 'error';

export class ProceduralAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private scrapeFilter: BiquadFilterNode | null = null;
  private scrapeGain: GainNode | null = null;
  private brakeFilter: BiquadFilterNode | null = null;
  private brakeGain: GainNode | null = null;
  private grindOscA: OscillatorNode | null = null;
  private grindOscB: OscillatorNode | null = null;
  private grindNoiseFilter: BiquadFilterNode | null = null;
  private grindGain: GainNode | null = null;

  private scrapeSource: AudioBufferSourceNode | null = null;
  private brakeSource: AudioBufferSourceNode | null = null;
  private grindNoiseSource: AudioBufferSourceNode | null = null;

  private failed = false;
  private muted = false;
  private volume = 0.8;

  get status(): AudioStatus {
    if (this.failed) return 'error';
    if (!this.ctx) return getAudioCtor() ? 'locked' : 'unsupported';
    return this.ctx.state === 'running' ? 'running' : 'suspended';
  }

  get isMuted(): boolean {
    return this.muted;
  }

  /** Вызывать ТОЛЬКО из обработчика keydown/pointerdown. Возвращает true, если звук активен. */
  unlock(): boolean {
    if (this.failed) return false;
    try {
      if (!this.ctx) {
        const Ctor = getAudioCtor();
        if (!Ctor) {
          this.failed = true;
          return false;
        }
        this.ctx = new Ctor();
        this.buildGraph(this.ctx);
      }
      if (this.ctx.state !== 'running') {
        this.ctx.resume().catch(() => {
          /* браузер может отклонить — попробуем на следующем событии */
        });
      }
      return true;
    } catch (err) {
      console.warn('[Audio] Web Audio недоступен:', err);
      this.failed = true;
      return false;
    }
  }

  toggleMute(): boolean {
    this.setSettings(this.volume, !this.muted);
    return this.muted;
  }

  /** Применяет громкость [0..1] и состояние Mute из меню паузы или сохранения. */
  setSettings(volume: number, muted: boolean): void {
    this.volume = clamp01(volume);
    this.muted = muted;
    if (this.ctx && this.master) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.03);
    }
  }

  /** При постановке игры на паузу мягко глушит непрерывные петли коньков/гринда. */
  silenceContinuousLoops(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    this.scrapeGain?.gain.setTargetAtTime(0, now, 0.02);
    this.brakeGain?.gain.setTargetAtTime(0, now, 0.02);
    this.grindGain?.gain.setTargetAtTime(0, now, 0.02);
  }

  /** Каждый кадр: непрерывные параметры скрежета, торможения и гринда (без аллокаций). */
  update(
    speed: number,
    maxSpeed: number,
    carve: number,
    airborne: boolean,
    braking: boolean,
    grinding = false,
  ): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.scrapeGain || !this.scrapeFilter || !this.brakeGain) return;
    const now = ctx.currentTime;
    const sp = clamp01(speed / maxSpeed);

    // Тонкий шёлковый срез коньков по льду (без громкого ветра).
    const onPureIce = !airborne && !grinding;
    let g = onPureIce ? sp * sp * 0.085 + sp * 0.025 + carve * 0.075 : 0;
    if (braking) g *= 0.35;
    this.scrapeGain.gain.setTargetAtTime(g, now, onPureIce ? 0.055 : 0.014);
    this.scrapeFilter.frequency.setTargetAtTime(2950 + 2650 * clamp01(carve * 0.75 + sp * 0.35), now, 0.07);
    this.scrapeFilter.Q.setTargetAtTime(1.8 + carve * 3.8, now, 0.07);

    const bg = braking && onPureIce ? 0.06 + sp * 0.2 : 0;
    this.brakeGain.gain.setTargetAtTime(bg, now, braking ? 0.02 : 0.08);

    if (this.grindGain && this.grindOscA && this.grindOscB && this.grindNoiseFilter) {
      const gg = grinding ? 0.08 + sp * 0.14 : 0;
      const pitch = 1 + sp * 0.35;
      this.grindGain.gain.setTargetAtTime(gg, now, grinding ? 0.018 : 0.022);
      this.grindOscA.frequency.setTargetAtTime(330 * pitch, now, 0.05);
      this.grindOscB.frequency.setTargetAtTime(498 * pitch, now, 0.05);
      this.grindNoiseFilter.frequency.setTargetAtTime(3100 + sp * 1400, now, 0.05);
    }
  }

  /** Всплеск «Снежного веера» при начале хоккейного торможения. */
  playBrakeBurst(speed: number, maxSpeed: number): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.master || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const amp = 0.13 + 0.26 * clamp01(speed / maxSpeed);
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.playbackRate.value = 1.45;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 1.25;
    filter.frequency.setValueAtTime(4600, now);
    filter.frequency.exponentialRampToValueAtTime(1400, now + 0.22);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(amp, now + 0.014);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
    src.connect(filter).connect(gain).connect(this.master);
    src.start(now, Math.random() * 1.5);
    src.stop(now + 0.3);
  }

  /** Отталкивание при прыжке: короткий хруст кромки льда + тонкий металлический щелчок лезвия. */
  playJump(): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.master || !this.noiseBuffer) return;
    const now = ctx.currentTime;

    // 1. Короткий ледяной хруст отталкивания зубцом конька.
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.playbackRate.value = 1.7;
    const crunch = ctx.createBiquadFilter();
    crunch.type = 'bandpass';
    crunch.Q.value = 2.4;
    crunch.frequency.setValueAtTime(4100, now);
    crunch.frequency.exponentialRampToValueAtTime(2400, now + 0.045);
    const cGain = ctx.createGain();
    cGain.gain.setValueAtTime(0.0001, now);
    cGain.gain.exponentialRampToValueAtTime(0.14, now + 0.004);
    cGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
    src.connect(crunch).connect(cGain).connect(this.master);
    src.start(now, Math.random() * 1.5);
    src.stop(now + 0.06);

    // 2. Тонкий стальной щелчок конька.
    const click = ctx.createOscillator();
    click.type = 'triangle';
    click.frequency.setValueAtTime(2650, now);
    click.frequency.exponentialRampToValueAtTime(1650, now + 0.026);
    const mGain = ctx.createGain();
    mGain.gain.setValueAtTime(0.0001, now);
    mGain.gain.exponentialRampToValueAtTime(0.065, now + 0.002);
    mGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.032);
    click.connect(mGain).connect(this.master);
    click.start(now);
    click.stop(now + 0.036);
  }

  /** Приземление: хруст льда + металлический контакт коньков (+ аккорд оценки). */
  playLand(impact: number, quality: LandingQuality = 'none'): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.master || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const k = clamp01(impact / 11);

    // 1. Короткий искристый хруст льда (без низкого «деревянного» буханья).
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.playbackRate.value = 1.55;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1200;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.7;
    bp.frequency.setValueAtTime(3600, now);
    bp.frequency.exponentialRampToValueAtTime(1850, now + 0.075);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.08 + 0.15 * k, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);
    src.connect(hp).connect(bp).connect(gain).connect(this.master);
    src.start(now, Math.random() * 1.5);
    src.stop(now + 0.095);

    // 2. Двойной металлический звон лезвий о лёд.
    const freqs = [2950, 4420] as const;
    for (let i = 0; i < freqs.length; i++) {
      const f = freqs[i] ?? 3000;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(f * 0.72, now + 0.032);
      const og = ctx.createGain();
      og.gain.setValueAtTime(0.0001, now);
      og.gain.exponentialRampToValueAtTime((0.035 + 0.04 * k) * (i === 0 ? 1 : 0.65), now + 0.002);
      og.gain.exponentialRampToValueAtTime(0.0001, now + 0.04);
      osc.connect(og).connect(this.master);
      osc.start(now);
      osc.stop(now + 0.045);
    }

    if (quality === 'perfect') this.playPerfectChord();
    else if (quality === 'sloppy') this.playSloppyWobble();
  }

  /** Звонкий металлический контакт при захвате перил. */
  playGrindLatch(): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.master) return;
    const now = ctx.currentTime;
    const freqs = [1180, 2760] as const;
    for (let i = 0; i < freqs.length; i++) {
      const f = freqs[i] ?? 1200;
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(f * 0.88, now + 0.065);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(i === 0 ? 0.14 : 0.08, now + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.08);
      osc.connect(g).connect(this.master);
      osc.start(now);
      osc.stop(now + 0.085);
    }
  }

  /** Эскалация нот комбо вверх по мажорной пентатонике. */
  playComboNote(step: number, isStale = false): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.master) return;
    const now = ctx.currentTime;
    const idx = Math.max(0, Math.min(PENTATONIC_HZ.length - 1, step - 1));
    const freq = PENTATONIC_HZ[idx] ?? 523.25;
    const amp = isStale ? 0.075 : 0.13;

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    const overtone = ctx.createOscillator();
    overtone.type = 'triangle';
    overtone.frequency.setValueAtTime(freq * 2, now);

    const g1 = ctx.createGain();
    g1.gain.setValueAtTime(0.0001, now);
    g1.gain.exponentialRampToValueAtTime(amp, now + 0.006);
    g1.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);

    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.0001, now);
    g2.gain.exponentialRampToValueAtTime(amp * 0.25, now + 0.004);
    g2.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);

    osc.connect(g1).connect(this.master);
    overtone.connect(g2).connect(this.master);
    osc.start(now);
    overtone.start(now);
    osc.stop(now + 0.2);
    overtone.stop(now + 0.1);
  }

  /** Зачисление комбо в банк Искр. */
  playComboBank(multiplier: number, sloppy = false): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.master) return;
    const now = ctx.currentTime;
    const notes = sloppy ? [523.25, 440.0] : multiplier >= 4 ? [523.25, 659.25, 783.99, 1046.5] : [523.25, 659.25, 783.99];
    for (let i = 0; i < notes.length; i++) {
      const f = notes[i] ?? 523.25;
      const t0 = now + i * 0.036;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t0);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(sloppy ? 0.09 : 0.12, t0 + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.2);
      osc.connect(g).connect(this.master);
      osc.start(t0);
      osc.stop(t0 + 0.21);
    }
  }

  /** Мягкий перезвон при сборе стартовой Искры или покупке улучшения/объекта. */
  playPurchaseChime(major = false): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.master) return;
    const now = ctx.currentTime;
    const notes = major ? [659.25, 783.99, 1046.5, 1318.51] : [783.99, 1046.5];
    for (let i = 0; i < notes.length; i++) {
      const f = notes[i] ?? 783.99;
      const t0 = now + i * 0.045;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, t0);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.11, t0 + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.22);
      osc.connect(g).connect(this.master);
      osc.start(t0);
      osc.stop(t0 + 0.23);
    }
  }

  /** Свистящее падение и хрустальный взрыв «Ледяной кометы». */
  playCometImpact(claimed = false): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.master) return;
    const now = ctx.currentTime;
    if (claimed) {
      const chord = [783.99, 1046.5, 1318.51, 1567.98, 2093.0];
      for (let i = 0; i < chord.length; i++) {
        const f = chord[i] ?? 1046.5;
        const t0 = now + i * 0.032;
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f, t0);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(0.12, t0 + 0.006);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.34);
        osc.connect(g).connect(this.master);
        osc.start(t0);
        osc.stop(t0 + 0.35);
      }
      return;
    }
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1250, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.22);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.09, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);
    osc.connect(g).connect(this.master);
    osc.start(now);
    osc.stop(now + 0.27);
  }

  /** Мягкий далёкий хлопок и искристый шлейф праздничного салюта на 100%. */
  playFireworkPop(): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.master || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.playbackRate.value = 1.6;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.4;
    bp.frequency.setValueAtTime(2800, now);
    bp.frequency.exponentialRampToValueAtTime(900, now + 0.16);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.075, now + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
    src.connect(bp).connect(g).connect(this.master);
    src.start(now, Math.random() * 1.2);
    src.stop(now + 0.24);
  }

  playWall(impact: number): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.master || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const amp = 0.05 + 0.1 * clamp01(impact / 12);
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1800;
    filter.Q.value = 0.9;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(amp, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
    src.connect(filter).connect(gain).connect(this.master);
    src.start(now, Math.random() * 1.5);
    src.stop(now + 0.12);
  }

  dispose(): void {
    try {
      this.scrapeSource?.stop();
      this.brakeSource?.stop();
      this.grindNoiseSource?.stop();
      this.grindOscA?.stop();
      this.grindOscB?.stop();
    } catch {
      /* источник уже остановлен */
    }
    const ctx = this.ctx;
    this.ctx = null;
    this.master = null;
    this.scrapeGain = this.brakeGain = this.grindGain = null;
    this.scrapeFilter = this.brakeFilter = this.grindNoiseFilter = null;
    this.scrapeSource = this.brakeSource = this.grindNoiseSource = null;
    this.grindOscA = this.grindOscB = null;
    this.noiseBuffer = null;
    if (ctx) ctx.close().catch(() => undefined);
  }

  // ---------------------------------------------------------------------------

  private playPerfectChord(): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const now = ctx.currentTime;
    const chord = [1046.5, 1567.98] as const; // C6 + G6 (хрустальная квинта)
    for (const f of chord) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(0.1, now + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
      osc.connect(g).connect(this.master);
      osc.start(now);
      osc.stop(now + 0.25);
    }
  }

  private playSloppyWobble(): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(320, now);
    osc.frequency.exponentialRampToValueAtTime(195, now + 0.16);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.1, now + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
    osc.connect(g).connect(this.master);
    osc.start(now);
    osc.stop(now + 0.19);
  }

  private buildGraph(ctx: AudioContext): void {
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -14;
    compressor.knee.value = 12;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.2;
    compressor.connect(ctx.destination);

    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : this.volume;
    this.master.connect(compressor);

    this.noiseBuffer = this.createPinkNoise(ctx, 2.0);

    // Непрерывный скрежет льда: highpass отсекает низкочастотный «ветер», bandpass формирует тонкий срез лезвия.
    const scrapeHp = ctx.createBiquadFilter();
    scrapeHp.type = 'highpass';
    scrapeHp.frequency.value = 2100;
    this.scrapeFilter = ctx.createBiquadFilter();
    this.scrapeFilter.type = 'bandpass';
    this.scrapeFilter.frequency.value = 3000;
    this.scrapeFilter.Q.value = 2.0;
    this.scrapeGain = ctx.createGain();
    this.scrapeGain.gain.value = 0;
    this.scrapeSource = ctx.createBufferSource();
    this.scrapeSource.buffer = this.noiseBuffer;
    this.scrapeSource.loop = true;
    this.scrapeSource.playbackRate.value = 1.25;
    this.scrapeSource.connect(scrapeHp).connect(this.scrapeFilter).connect(this.scrapeGain).connect(this.master);
    this.scrapeSource.start();

    // Непрерывный шорох торможения.
    this.brakeFilter = ctx.createBiquadFilter();
    this.brakeFilter.type = 'bandpass';
    this.brakeFilter.frequency.value = 2200;
    this.brakeFilter.Q.value = 0.9;
    this.brakeGain = ctx.createGain();
    this.brakeGain.gain.value = 0;
    this.brakeSource = ctx.createBufferSource();
    this.brakeSource.buffer = this.noiseBuffer;
    this.brakeSource.loop = true;
    this.brakeSource.playbackRate.value = 1.1;
    this.brakeSource.connect(this.brakeFilter).connect(this.brakeGain).connect(this.master);
    this.brakeSource.start();

    // Непрерывный металлический гринд по перилам.
    this.grindGain = ctx.createGain();
    this.grindGain.gain.value = 0;
    this.grindGain.connect(this.master);

    const oscMix = ctx.createGain();
    oscMix.gain.value = 0.35;
    oscMix.connect(this.grindGain);

    this.grindOscA = ctx.createOscillator();
    this.grindOscA.type = 'triangle';
    this.grindOscA.frequency.value = 330;
    this.grindOscA.connect(oscMix);
    this.grindOscA.start();

    this.grindOscB = ctx.createOscillator();
    this.grindOscB.type = 'sine';
    this.grindOscB.frequency.value = 498;
    this.grindOscB.connect(oscMix);
    this.grindOscB.start();

    this.grindNoiseFilter = ctx.createBiquadFilter();
    this.grindNoiseFilter.type = 'bandpass';
    this.grindNoiseFilter.frequency.value = 3200;
    this.grindNoiseFilter.Q.value = 4.2;
    this.grindNoiseSource = ctx.createBufferSource();
    this.grindNoiseSource.buffer = this.noiseBuffer;
    this.grindNoiseSource.loop = true;
    this.grindNoiseSource.playbackRate.value = 1.4;
    this.grindNoiseSource.connect(this.grindNoiseFilter).connect(this.grindGain);
    this.grindNoiseSource.start();
  }

  /** Розовый шум (фильтр Пола Келлета), бесшовно зацикленный. */
  private createPinkNoise(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.969 * b2 + white * 0.153852;
      b3 = 0.8665 * b3 + white * 0.3104856;
      b4 = 0.55 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.016898;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
      b6 = white * 0.115926;
    }
    const fade = Math.floor(ctx.sampleRate * 0.02);
    for (let i = 0; i < fade; i++) {
      const t = i / fade;
      const a = data[i] ?? 0;
      const b = data[length - fade + i] ?? 0;
      data[i] = a * t + b * (1 - t);
    }
    return buffer;
  }
}
