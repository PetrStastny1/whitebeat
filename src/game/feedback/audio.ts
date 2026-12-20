/**
 * Synthesised sounds (no files): a soft heartbeat thump on the range, the rifle's crack, a bright ping on a
 * hit, a soft swish for each push and countdown beeps, and a quiet synthesised pad as music. Effects and music
 * have their own volume. Everything the sounds say is also on screen (and, where the device can, in a buzz).
 */
export class Sound {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private musicBus: GainNode | null = null
  private musicVoices: OscillatorNode[] = []
  enabled = true
  effects = 0.8
  music = 0.5
  vibration = true

  /** Applies the settings (sound on/off, the two volumes). */
  configure(on: boolean, music: number, effects: number, vibration: boolean): void {
    this.enabled = on
    this.music = music
    this.effects = effects
    this.vibration = vibration
    if (this.master) this.master.gain.value = on ? 0.5 * effects : 0
    if (this.musicBus) this.musicBus.gain.value = on ? 0.05 * music : 0
  }

  /** A short buzz where the device supports it (hits, the gun). */
  buzz(ms: number): void {
    if (this.vibration && typeof navigator.vibrate === 'function') navigator.vibrate(ms)
  }

  /** The pad: three slow detuned voices over an A-minor-ish drone, breathing with an LFO. */
  private startMusic(): void {
    if (!this.ctx || this.musicBus) return
    const ctx = this.ctx
    this.musicBus = ctx.createGain()
    this.musicBus.gain.value = this.enabled ? 0.05 * this.music : 0
    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = 900
    this.musicBus.connect(filter).connect(ctx.destination)
    for (const [f, detune] of [
      [110, -6],
      [164.8, 4],
      [220, 7],
      [261.6, -3],
    ]) {
      const osc = ctx.createOscillator()
      osc.type = 'triangle'
      osc.frequency.value = f
      osc.detune.value = detune
      const g = ctx.createGain()
      g.gain.value = 0.25
      const lfo = ctx.createOscillator()
      lfo.frequency.value = 0.07 + f / 4000
      const depth = ctx.createGain()
      depth.gain.value = 0.18
      lfo.connect(depth).connect(g.gain)
      osc.connect(g).connect(this.musicBus)
      osc.start()
      lfo.start()
      this.musicVoices.push(osc, lfo)
    }
  }

  /** Audio starts on the first user gesture (browser rule). */
  unlock(): void {
    if (this.ctx) {
      void this.ctx.resume()
      return
    }
    this.ctx = new AudioContext()
    this.master = this.ctx.createGain()
    this.master.gain.value = this.enabled ? 0.5 * this.effects : 0
    this.master.connect(this.ctx.destination)
    this.startMusic()
  }

  private tone(freq: number, dur: number, type: OscillatorType, gain: number, slide = 1): void {
    if (!this.enabled || !this.ctx || !this.master) return
    const t = this.ctx.currentTime
    const osc = this.ctx.createOscillator()
    const g = this.ctx.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(freq, t)
    osc.frequency.exponentialRampToValueAtTime(freq * slide, t + dur)
    g.gain.setValueAtTime(gain, t)
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    osc.connect(g).connect(this.master)
    osc.start(t)
    osc.stop(t + dur)
  }

  private noise(dur: number, gain: number, freq: number): void {
    if (!this.enabled || !this.ctx || !this.master) return
    const t = this.ctx.currentTime
    const buffer = this.ctx.createBuffer(1, Math.ceil(this.ctx.sampleRate * dur), this.ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 2
    const src = this.ctx.createBufferSource()
    src.buffer = buffer
    const filter = this.ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.value = freq
    const g = this.ctx.createGain()
    g.gain.value = gain
    src.connect(filter).connect(g).connect(this.master)
    src.start(t)
  }

  beat(): void {
    this.tone(62, 0.16, 'sine', 0.55, 0.7)
  }

  shot(): void {
    this.noise(0.18, 0.7, 1800)
    this.tone(140, 0.08, 'square', 0.12, 0.5)
  }

  hit(): void {
    this.tone(1320, 0.25, 'triangle', 0.18, 1.02)
  }

  /** A soft swish on each push (the stride you hold). */
  push(): void {
    this.noise(0.08, 0.08, 2400)
  }

  beep(high: boolean): void {
    this.tone(high ? 880 : 520, high ? 0.4 : 0.18, 'sine', 0.25)
  }

  clean(): void {
    for (const [i, f] of [660, 880, 1100].entries()) setTimeout(() => this.tone(f, 0.22, 'triangle', 0.16), i * 90)
  }
}
