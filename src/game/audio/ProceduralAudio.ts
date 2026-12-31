import { clamp01 } from '../../shared/math';

/**
 * Процедурный звук на Web Audio API (нулевой вес ассетов).
 * AudioContext создаётся и резюмится строго внутри пользовательского события (unlock()).
 *
 * - Скрежет льда: зацикленный розовый шум → bandpass → gain (громкость ∝ скорости,
 *   тишина в воздухе за 40 мс, частота/Q растут с глубиной карвинга).
 * - Hockey Stop: всплеск широкополосного шума с падающим фильтром 4000 → 900 Гц.
 * - Прыжок: щелчок 180 → 60 Гц; приземление: мягкий глухой удар.
 */

type AudioCtor = typeof AudioContext;

function getAudioCtor(): AudioCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as typeof window & { webkitAudioContext?: AudioCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

export type AudioStatus = 'locked' | 'running' | 'suspended' | 'unsupported' | 'error';

export class ProceduralAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private scrapeFilter: BiquadFilterNode | null = null;
  private scrapeGain: GainNode | null = null;
  private brakeFilter: BiquadFilterNode | null = null;
  private brakeGain: GainNode | null = null;
  private scrapeSource: AudioBufferSourceNode | null = null;
  private brakeSource: AudioBufferSourceNode | null = null;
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
    this.muted = !this.muted;
    if (this.ctx && this.master) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.03);
    }
    return this.muted;
  }

  /** Каждый кадр: непрерывные параметры скрежета/торможения (без аллокаций). */
  update(speed: number, maxSpeed: number, carve: number, airborne: boolean, braking: boolean): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.scrapeGain || !this.scrapeFilter || !this.brakeGain) return;
    const now = ctx.currentTime;
    const sp = clamp01(speed / maxSpeed);
    let g = airborne ? 0 : sp * sp * 0.32 + sp * 0.12 + carve * 0.18;
    if (braking) g *= 0.4;
    // В воздухе — тишина за ~40 мс (контраст полёта).
    this.scrapeGain.gain.setTargetAtTime(g, now, airborne ? 0.013 : 0.06);
    this.scrapeFilter.frequency.setTargetAtTime(1800 + 2800 * clamp01(carve * 0.8 + sp * 0.35), now, 0.08);
    this.scrapeFilter.Q.setTargetAtTime(0.7 + carve * 3.5, now, 0.08);
    const bg = braking && !airborne ? 0.15 + sp * 0.5 : 0;
    this.brakeGain.gain.setTargetAtTime(bg, now, braking ? 0.02 : 0.08);
  }

  /** Всплеск «Снежного веера» при начале хоккейного торможения. */
  playBrakeBurst(speed: number, maxSpeed: number): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.master || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const amp = 0.25 + 0.55 * clamp01(speed / maxSpeed);
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.playbackRate.value = 1.3;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 0.9;
    filter.frequency.setValueAtTime(4000, now);
    filter.frequency.exponentialRampToValueAtTime(900, now + 0.25);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(amp, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);
    src.connect(filter).connect(gain).connect(this.master);
    src.start(now, Math.random() * 1.5);
    src.stop(now + 0.36);
  }

  playJump(): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.master) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(180, now);
    osc.frequency.exponentialRampToValueAtTime(60, now + 0.05);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.35, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);
    osc.connect(gain).connect(this.master);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  playLand(impact: number): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.master || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const amp = 0.12 + 0.3 * clamp01(impact / 12);
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1400, now);
    filter.frequency.exponentialRampToValueAtTime(200, now + 0.12);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(amp, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
    src.connect(filter).connect(gain).connect(this.master);
    src.start(now, Math.random() * 1.5);
    src.stop(now + 0.18);
  }

  playWall(impact: number): void {
    // Мягкий «пуф» о сугроб — тот же глухой удар, чуть тише.
    this.playLand(impact * 0.7);
  }

  dispose(): void {
    try {
      this.scrapeSource?.stop();
      this.brakeSource?.stop();
    } catch {
      /* источник уже остановлен */
    }
    const ctx = this.ctx;
    this.ctx = null;
    this.master = null;
    this.scrapeGain = this.brakeGain = null;
    this.scrapeFilter = this.brakeFilter = null;
    this.scrapeSource = this.brakeSource = null;
    this.noiseBuffer = null;
    if (ctx) ctx.close().catch(() => undefined);
  }

  // ---------------------------------------------------------------------------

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

    // Непрерывный скрежет льда.
    this.scrapeFilter = ctx.createBiquadFilter();
    this.scrapeFilter.type = 'bandpass';
    this.scrapeFilter.frequency.value = 1800;
    this.scrapeFilter.Q.value = 0.7;
    this.scrapeGain = ctx.createGain();
    this.scrapeGain.gain.value = 0;
    this.scrapeSource = ctx.createBufferSource();
    this.scrapeSource.buffer = this.noiseBuffer;
    this.scrapeSource.loop = true;
    this.scrapeSource.connect(this.scrapeFilter).connect(this.scrapeGain).connect(this.master);
    this.scrapeSource.start();

    // Непрерывное шипение при торможении (поверх всплеска).
    this.brakeFilter = ctx.createBiquadFilter();
    this.brakeFilter.type = 'bandpass';
    this.brakeFilter.frequency.value = 1300;
    this.brakeFilter.Q.value = 0.6;
    this.brakeGain = ctx.createGain();
    this.brakeGain.gain.value = 0;
    this.brakeSource = ctx.createBufferSource();
    this.brakeSource.buffer = this.noiseBuffer;
    this.brakeSource.loop = true;
    this.brakeSource.playbackRate.value = 0.8;
    this.brakeSource.connect(this.brakeFilter).connect(this.brakeGain).connect(this.master);
    this.brakeSource.start();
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
    // Кроссфейд краёв, чтобы петля не щёлкала.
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
