/**
 * Synthesised sounds (no files): a soft heartbeat thump on the range, the rifle's crack, a bright ping on a
 * hit, a soft swish for each push and countdown beeps. Everything the sounds say is also on screen.
 */
export class Sound {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  enabled = true

  /** Audio starts on the first user gesture (browser rule). */
  unlock(): void {
    if (this.ctx) {
      void this.ctx.resume()
      return
    }
    this.ctx = new AudioContext()
    this.master = this.ctx.createGain()
    this.master.gain.value = 0.5
    this.master.connect(this.ctx.destination)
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
