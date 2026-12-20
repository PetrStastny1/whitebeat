import { HEART, LAPS, RANGE, RING } from '../game/logic/config.ts'
import { FINISHED, gapToNext, isLap, isPenalty, isRange, lapOf, placeOf, player, type Race, type RaceEvent } from '../game/logic/race.ts'
import { breathFactor } from '../game/logic/shooting.ts'
import { sectionAt } from '../game/logic/track.ts'
import type { RaceView } from '../game/render3d/view.ts'
import { t } from '../i18n/i18n.ts'

/**
 * The race HUD in the DOM. Everything a sound would say is shown: the heart pulses at its rate and changes
 * shape cues by zone, the stride ring closes under the skier, the scope rim flashes on each heartbeat,
 * hits turn pips white, misses show a crossed pip and penalty flags.
 */

const HEART_PATH = 'M17 30 C17 30 3 21 3 11.5 C3 6.5 7 3 11 3 C13.8 3 15.8 4.6 17 6.6 C18.2 4.6 20.2 3 23 3 C27 3 31 6.5 31 11.5 C31 21 17 30 17 30 Z'
const HAND = `<svg viewBox="0 0 64 64"><path d="M26 30V10a5 5 0 0 1 10 0v16l2-.5a5 5 0 0 1 6 3.4l.4 1.3 2.4-.4a5 5 0 0 1 5.6 4.6l.6 8.2c.4 6-1.4 11-5 15H28c-3-3-7-8-9.6-12.6l-4.4-7.6a4.6 4.6 0 0 1 7.4-5.3L26 37z" fill="#fff" stroke="#0f1d36" stroke-width="2.4" stroke-linejoin="round"/></svg><span class="press"></span>`

export class Hud {
  readonly root: HTMLElement
  private readonly heart: HTMLElement
  private readonly heartIcon: SVGElement
  private readonly bpm: HTMLElement
  private readonly clock: HTMLElement
  private readonly laps: HTMLElement
  private readonly place: HTMLElement
  private readonly gap: HTMLElement
  private readonly ring: HTMLElement
  private readonly ringClosing: SVGCircleElement
  private readonly streak: SVGTextElement
  private readonly tuck: HTMLElement
  private readonly hint: HTMLElement
  private readonly countdown: HTMLElement
  private readonly banner: HTMLElement
  private readonly scope: HTMLElement
  private readonly rim: HTMLElement
  private readonly cross: HTMLElement
  private readonly breath: SVGCircleElement
  private readonly pips: HTMLElement
  private readonly wind: HTMLElement
  readonly pauseButton: HTMLButtonElement
  private beatClock = 0
  private lastCount = 99
  private perfects = 0
  private tucked = false
  private lastStage = -1

  constructor(root: HTMLElement) {
    this.root = root
    root.innerHTML = `
      <div class="top">
        <div class="heart panel" data-testid="heart" data-zone="calm">
          <svg viewBox="0 0 34 34" aria-hidden="true"><path class="icon" d="${HEART_PATH}"/></svg>
          <div><div><span class="bpm num" data-testid="bpm">0</span> <span class="unit">${t('hud.bpm')}</span></div><div class="zone" aria-hidden="true"><i></i><i></i><i></i></div></div>
        </div>
        <div class="clock panel"><div class="time num" data-testid="clock">0:00.0</div><div class="laps" data-testid="laps"></div></div>
        <div class="place panel"><div class="pos num" data-testid="place">–</div><div class="gap num" data-testid="gap"></div></div>
      </div>
      <div class="ring" data-testid="ring" hidden>
        <svg viewBox="0 0 150 150"><circle class="target" cx="75" cy="75" r="30"/><circle class="closing" cx="75" cy="75" r="70"/><text class="streak" x="75" y="132" text-anchor="middle"></text></svg>
      </div>
      <div class="tuck" data-testid="tuck" hidden><span>⌄</span><span>⌄</span><span>⌄</span></div>
      <div class="banner panel" data-testid="penalty" hidden></div>
      <div class="scope" data-testid="scope">
        <div class="mask"></div><div class="rim"></div>
        <div class="cross"><svg viewBox="0 0 120 120"><line class="hair" x1="0" y1="60" x2="44" y2="60"/><line class="hair" x1="76" y1="60" x2="120" y2="60"/><line class="hair" x1="60" y1="0" x2="60" y2="44"/><line class="hair" x1="60" y1="76" x2="60" y2="120"/><circle class="dot" cx="60" cy="60" r="16"/><circle class="breath" cx="60" cy="60" r="24" stroke-dasharray="0 999"/></svg></div>
        <div class="pips" data-testid="targets"></div>
        <div class="wind" data-testid="wind"></div>
      </div>
      <div class="hint" data-testid="hint" hidden><div class="hand">${HAND}</div><div class="caption"></div></div>
      <div class="countdown" data-testid="countdown"></div>
      <button class="pause-button" data-testid="pause-button" aria-label="${t('pause.button')}"><svg viewBox="0 0 18 18"><rect x="3" y="2" width="4" height="14" rx="1"/><rect x="11" y="2" width="4" height="14" rx="1"/></svg></button>`
    const q = <T extends Element>(sel: string) => root.querySelector(sel) as T
    this.heart = q('.heart')
    this.heartIcon = q('.heart svg')
    this.bpm = q('.bpm')
    this.clock = q('.clock .time')
    this.laps = q('.laps')
    this.place = q('.place .pos')
    this.gap = q('.place .gap')
    this.ring = q('.ring')
    this.ringClosing = q('.ring .closing')
    this.streak = q('.ring .streak')
    this.tuck = q('.tuck')
    this.hint = q('.hint')
    this.countdown = q('.countdown')
    this.banner = q('.banner')
    this.scope = q('.scope')
    this.rim = q('.scope .rim')
    this.cross = q('.scope .cross')
    this.breath = q('.scope .breath')
    this.pips = q('.scope .pips')
    this.wind = q('.scope .wind')
    this.pauseButton = q('.pause-button')
    this.pips.innerHTML = '<i></i><i></i><i></i><i></i><i></i>'
  }

  reset(): void {
    this.perfects = 0
    this.tucked = false
    this.lastCount = 99
    this.lastStage = -1
    this.countdown.innerHTML = ''
  }

  events(events: readonly RaceEvent[], view: RaceView): void {
    for (const e of events) {
      if (e.type === 'push' && e.racer === 0 && e.quality !== 'auto') {
        if (e.quality === 'perfect') this.perfects++
        this.popup(view, t(`hud.${e.quality}`), e.quality)
      } else if (e.type === 'fumble') this.popup(view, t('hud.slip'), 'slip')
      else if (e.type === 'beat') {
        this.rim.removeAttribute('data-beat')
        void this.rim.offsetWidth
        this.rim.setAttribute('data-beat', '')
      } else if (e.type === 'clean' && e.racer === 0) {
        const c = document.createElement('div')
        c.className = 'clean'
        c.textContent = t('hud.clean')
        this.scope.append(c)
        setTimeout(() => c.remove(), 1500)
      } else if (e.type === 'go') {
        this.countdown.innerHTML = `<span>${t('hud.go')}</span>`
      }
    }
  }

  private popup(view: RaceView, text: string, kind: string): void {
    const a = view.playerAnchor().head
    const p = document.createElement('div')
    p.className = 'popup'
    p.dataset.q = kind
    p.textContent = text
    p.style.left = `${a.x}px`
    p.style.top = `${a.y - 20}px`
    this.root.append(p)
    setTimeout(() => p.remove(), 720)
  }

  update(race: Race, view: RaceView, dt: number): void {
    const me = player(race)
    const m = me.motion
    // Heart: pulse at its own rate, zone by band (colour plus a hatched red band and a shake in the red).
    this.beatClock += (dt * m.hr) / 60
    const phase = this.beatClock % 1
    const pulse = 1 + Math.exp(-phase * 9) * 0.22
    this.heartIcon.style.transform = `scale(${pulse.toFixed(3)})`
    this.bpm.textContent = String(Math.round(m.hr))
    this.heart.dataset.zone = m.hr >= HEART.red ? 'red' : m.hr >= HEART.calm ? 'race' : 'calm'
    // Clock, laps and range marks.
    const clock = Math.max(0, me.finishTime ?? race.clock)
    this.clock.textContent = formatTime(clock)
    if (this.lastStage !== me.stage) {
      this.lastStage = me.stage
      const marks: string[] = []
      for (let lap = 1; lap <= LAPS; lap++) {
        const now = lapOf(me.stage) === lap && me.stage !== FINISHED
        const done = me.stage === FINISHED || lapOf(me.stage) > lap || (lapOf(me.stage) === lap && !isLap(me.stage))
        marks.push(`<i data-state="${now && isLap(me.stage) ? 'now' : done ? 'done' : ''}"></i>`)
        if (lap < LAPS) marks.push(`<b data-state="${me.stage > lap * 3 - 2 ? 'done' : ''}"></b>`)
      }
      this.laps.innerHTML = marks.join('')
      this.laps.setAttribute('aria-label', t('hud.lap', { n: lapOf(me.stage), total: LAPS }))
    }
    const place = placeOf(race, me)
    this.place.innerHTML = `${place}<small>/${race.racers.length}</small>`
    const gap = race.clock > 2 ? gapToNext(race) : null
    if (gap === null) this.gap.textContent = ''
    else {
      this.gap.textContent = `${gap >= 0 ? '+' : '−'}${Math.abs(gap).toFixed(1)}`
      this.gap.toggleAttribute('data-ahead', gap < 0)
    }
    // Countdown numbers.
    if (race.clock < 0) {
      const n = Math.ceil(-race.clock)
      if (n !== this.lastCount) {
        this.lastCount = n
        this.countdown.innerHTML = `<span>${n}</span>`
      }
    } else if (race.clock > 1.2 && this.countdown.innerHTML) this.countdown.innerHTML = ''
    // The stride ring under the skier.
    const skiing = (isLap(me.stage) || isPenalty(me.stage)) && race.clock >= 0
    const anchor = view.playerAnchor()
    this.ring.hidden = !skiing || m.tuck
    if (skiing) {
      const c = race.control
      const closing = Math.min(1, c.ring)
      const r = 30 + (1 - closing) * 40
      this.ringClosing.setAttribute('r', r.toFixed(1))
      this.ring.toggleAttribute('data-window', c.ring >= RING.perfect && c.ring <= RING.late)
      this.ring.toggleAttribute('data-auto', c.down && c.holdTime > 0.2)
      this.streak.textContent = c.streak > 1 ? '›'.repeat(Math.min(5, c.streak - 1)) : ''
      this.ring.style.transform = `translate(${anchor.feet.x.toFixed(1)}px, ${anchor.feet.y.toFixed(1)}px) scale(${view.portrait ? 0.82 : 1})`
    }
    this.tuck.hidden = !(skiing && m.tuck)
    if (skiing && m.tuck) {
      this.tucked = true
      this.tuck.style.transform = `translate(${anchor.feet.x.toFixed(1)}px, ${(anchor.feet.y + 18).toFixed(1)}px)`
    }
    // Penalty flags.
    if (isPenalty(me.stage)) {
      const left = Math.ceil((me.penaltyLeft - me.s) / 48 - 1e-6)
      this.banner.hidden = false
      this.banner.innerHTML = `<span>${t('hud.penalty')}</span><span class="flags" aria-label="${left}">${'⚑'.repeat(Math.max(0, left))}</span>`
    } else this.banner.hidden = true
    // The scope.
    const scopeOn = view.scopeAmount > 0.6 && isRange(me.stage)
    this.scope.toggleAttribute('data-on', scopeOn)
    if (isRange(me.stage)) {
      const bout = me.range!.bout
      Array.from(this.pips.children).forEach((pip, j) => {
        const shot = bout.shots.find((s) => s.target === j)
        ;(pip as HTMLElement).dataset.state = shot ? (shot.hit ? 'hit' : 'miss') : j === bout.target && bout.shots.length < 5 ? 'now' : ''
      })
      const clicks = Math.abs(bout.wind)
      const arrow = bout.wind === 0 ? '' : `<svg viewBox="0 0 30 22"><path d="${bout.wind > 0 ? 'M2 11h20M15 4l8 7-8 7' : 'M28 11H8M15 4l-8 7 8 7'}" stroke="#fff" stroke-width="3.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`
      this.wind.innerHTML = `<span>${t('hud.wind')}</span>${arrow}<span class="num">${clicks === 0 ? '0' : clicks}</span>`
      this.wind.dataset.wind = String(bout.wind)
      // Breath: the ring fills while the breath is held, green while calm, dashed red when held too long.
      const held = bout.held
      const frac = Math.min(1, held / RANGE.breath.hold)
      const len = 2 * Math.PI * 24
      this.breath.setAttribute('stroke-dasharray', `${(frac * len).toFixed(1)} ${len.toFixed(1)}`)
      this.cross.toggleAttribute('data-long', held > RANGE.breath.hold || breathFactor(held) > 1)
    }
    this.updateHint(race, scopeOn)
  }

  /** Hints: the hand shows the gesture; a short caption backs it up. They retire once the player has it. */
  private updateHint(race: Race, scopeOn: boolean): void {
    const me = player(race)
    let kind: 'tap' | 'hold' | null = null
    let caption = ''
    if (scopeOn && me.stage === 1 && me.range!.bout.shots.length < 2) {
      kind = 'hold'
      caption = t('hint.shoot')
    } else if (isLap(me.stage) && race.clock >= 0 && me.stage === 0) {
      const section = sectionAt(me.s)
      if (this.perfects < 3 && race.clock < 14) {
        kind = 'tap'
        caption = t('hint.tap')
      } else if (!this.tucked && (section.kind === 'descent' || (section.kind === 'flat' && me.s > 100 && me.s < 115))) {
        kind = 'hold'
        caption = t('hint.hold')
      }
    }
    this.hint.hidden = kind === null
    if (kind) {
      this.hint.dataset.kind = kind
      const cap = this.hint.querySelector('.caption')!
      if (cap.textContent !== caption) cap.textContent = caption
    }
  }
}

export function formatTime(s: number): string {
  const m = Math.floor(s / 60)
  const rest = s - m * 60
  return `${m}:${rest < 10 ? '0' : ''}${rest.toFixed(1)}`
}
