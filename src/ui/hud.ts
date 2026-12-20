import { HEART, LAPS, RANGE } from '../game/logic/config.ts'
import { FINISHED, gapToNext, isLap, isPenalty, isRange, lapOf, nearestAhead, placeOf, player, type Race, type RaceEvent } from '../game/logic/race.ts'
import { breathFactor, heartSway } from '../game/logic/shooting.ts'
import { gradeAt, heightAt, LAP_LENGTH, planAt } from '../game/logic/track.ts'
import type { RaceView } from '../game/render3d/view.ts'
import { locale, t } from '../i18n/i18n.ts'

/**
 * The race HUD in the DOM, laid out like a TV/game overlay: discipline, time and place top left; the course map
 * with the elevation profile top right; speed gauge, energy and heart rate bottom left; course progress and the
 * shooting rows bottom right; an in-world marker for the range. Everything a sound would say is shown: the heart
 * pulses at its rate, the stride ring closes under the skier, the scope rim flashes on each heartbeat, hits turn
 * dots white and misses red (crossed).
 */

/** The prototype's 900 m race is shown as a 7.5 km sprint: distances and heights in the HUD use the same scale, so gradients stay true. */
export const DISPLAY_SCALE = 7500 / (LAPS * LAP_LENGTH)
const BASE_ALTITUDE = 1480

const HAND = `<svg viewBox="0 0 64 64"><path d="M26 30V10a5 5 0 0 1 10 0v16l2-.5a5 5 0 0 1 6 3.4l.4 1.3 2.4-.4a5 5 0 0 1 5.6 4.6l.6 8.2c.4 6-1.4 11-5 15H28c-3-3-7-8-9.6-12.6l-4.4-7.6a4.6 4.6 0 0 1 7.4-5.3L26 37z" fill="#fff" stroke="#0a1a33" stroke-width="2.4" stroke-linejoin="round"/></svg><span class="press"></span>`
const ICON_SHOOTER = `<svg viewBox="0 0 40 40" aria-hidden="true"><g fill="currentColor"><circle cx="15" cy="7" r="4"/><path d="M11 12h8l3 9-2 1-1 17h-4l-1-12-3 12H7l3-17-3-6z"/><path d="M15 14l18-3 .5 2.2-18 3z"/></g></svg>`
const ICON_WATCH = `<svg viewBox="0 0 32 32" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2.6"><circle cx="16" cy="18" r="11"/><path d="M16 18V11M12 3h8M25 8l2-2" stroke-linecap="round"/></g></svg>`
const ICON_PODIUM = `<svg viewBox="0 0 36 32" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"><path d="M12 14h12v15H12zM2 20h10v9H2zM24 23h10v6H24z"/><path d="M18 3l1.6 3.3 3.6.5-2.6 2.5.6 3.6L18 11.2l-3.2 1.7.6-3.6-2.6-2.5 3.6-.5z" fill="currentColor" stroke="none"/></g></svg>`
const ICON_FLAG = `<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M6 30V3" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/><path d="M7 4h20v14H7z" fill="#fff"/><g fill="#0a1a33"><path d="M7 4h5v4.7H7zM17 4h5v4.7h-5zM12 8.7h5v4.6h-5zM22 8.7h5v4.6h-5zM7 13.3h5V18H7zM17 13.3h5V18h-5z"/></g></svg>`
const ICON_TARGET = `<svg viewBox="0 0 32 32" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2.4"><circle cx="16" cy="16" r="12"/><circle cx="16" cy="16" r="6.5"/></g><circle cx="16" cy="16" r="2.4" fill="currentColor"/></svg>`
const HEART_PATH = 'M17 30 C17 30 3 21 3 11.5 C3 6.5 7 3 11 3 C13.8 3 15.8 4.6 17 6.6 C18.2 4.6 20.2 3 23 3 C27 3 31 6.5 31 11.5 C31 21 17 30 17 30 Z'

/** Heart dial: a half circle from 60 to 200 bpm, centre (60, 60), radius 48 in a 120 × 68 box. */
const DIAL = { lo: 60, hi: 200, cx: 60, cy: 60, r: 48 }
function dialPoint(bpm: number, r = DIAL.r): [number, number] {
  const a = Math.PI * (1 - (Math.min(DIAL.hi, Math.max(DIAL.lo, bpm)) - DIAL.lo) / (DIAL.hi - DIAL.lo))
  return [DIAL.cx + Math.cos(a) * r, DIAL.cy - Math.sin(a) * r]
}
function dialArc(from: number, to: number): string {
  const [x0, y0] = dialPoint(from)
  const [x1, y1] = dialPoint(to)
  return `M${x0.toFixed(1)} ${y0.toFixed(1)}A${DIAL.r} ${DIAL.r} 0 0 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`
}
/** A small sight over a black disc: it wobbles as much as the rifle would at this heart rate. */
const ICON_SIGHT = `<svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="7" fill="#0b0e14" stroke="#fff" stroke-width="2"/><g class="wob" fill="none" stroke="currentColor" stroke-width="2.4"><circle cx="20" cy="20" r="11"/><path d="M20 3v8M20 29v8M3 20h8M29 20h8"/></g></svg>`

/** Gauge arc: 270° sweep, radius 44 in a 100 × 100 box. */
const GAUGE_LEN = 2 * Math.PI * 44 * 0.75
const MAX_KMH = 40

function courseMap(): { path: string; profile: string; fill: string; hi: number; lo: number } {
  const pts: { x: number; z: number }[] = []
  for (let s = 0; s <= LAP_LENGTH; s += 3) pts.push(planAt(s))
  const xs = pts.map((p) => p.x)
  const zs = pts.map((p) => p.z)
  const minX = Math.min(...xs)
  const maxX = Math.max(...xs)
  const minZ = Math.min(...zs)
  const maxZ = Math.max(...zs)
  const scale = Math.min(180 / (maxX - minX), 74 / (maxZ - minZ))
  const ox = 100 - ((minX + maxX) / 2) * scale
  const oz = 44 - ((minZ + maxZ) / 2) * scale
  MAP = { scale, ox, oz }
  const path = pts.map((p, i) => `${i ? 'L' : 'M'}${(ox + p.x * scale).toFixed(1)} ${(oz + p.z * scale).toFixed(1)}`).join('') + 'Z'
  const hs: number[] = []
  for (let s = 0; s <= LAP_LENGTH; s += 5) hs.push(heightAt(s))
  const lo = Math.min(...hs)
  const hi = Math.max(...hs)
  const prof = hs.map((h, i) => `${(i / (hs.length - 1)) * 200} ${(34 - ((h - lo) / (hi - lo)) * 26).toFixed(1)}`)
  return { path, profile: `M${prof.join(' L')}`, fill: `M0 38 L${prof.join(' L')} L200 38Z`, hi, lo }
}

let MAP = { scale: 1, ox: 0, oz: 0 }

function fmt(n: number, digits: number): string {
  const s = n.toFixed(digits)
  return locale() === 'cs' ? s.replace('.', ',') : s
}

function altitude(h: number, lo: number): string {
  const m = Math.round(BASE_ALTITUDE + (h - lo) * DISPLAY_SCALE)
  return `${String(m).replace(/\B(?=(\d{3})+(?!\d))/g, '\u2009')} m`
}

export class Hud {
  readonly root: HTMLElement
  private readonly heart: HTMLElement
  private readonly heartIcon: SVGElement
  private readonly bpm: HTMLElement
  private readonly needle: SVGLineElement
  private readonly zoneName: HTMLElement
  private readonly sight: HTMLElement
  private readonly energy: HTMLElement
  private readonly speed: HTMLElement
  private readonly gauge: SVGCircleElement
  private readonly clock: HTMLElement
  private readonly laps: HTMLElement
  private readonly place: HTMLElement
  private readonly gap: HTMLElement
  private readonly dist: HTMLElement
  private readonly distBar: HTMLElement
  private readonly rows: HTMLElement
  private readonly me: SVGCircleElement
  private readonly rivals: SVGGElement
  private readonly profileDot: SVGCircleElement
  private readonly marker: HTMLElement
  private readonly markerDist: HTMLElement
  private readonly tuck: HTMLElement
  private readonly coach: HTMLElement
  readonly sprintButton: HTMLButtonElement
  private readonly sprintFill: SVGCircleElement
  private readonly stickEl: HTMLElement
  private readonly draft: HTMLElement
  private readonly countdown: HTMLElement
  private readonly banner: HTMLElement
  private readonly scope: HTMLElement
  private readonly rim: HTMLElement
  private readonly reticle: HTMLElement
  private readonly aperture: SVGCircleElement
  private readonly breath: SVGCircleElement
  private readonly fx: HTMLElement
  private readonly pips: HTMLElement
  private readonly wind: HTMLElement
  readonly pauseButton: HTMLButtonElement
  private readonly profileLo: number
  private readonly profileHi: number
  private beatClock = 0
  private lastCount = 99
  /** First race: the coach (ghost hand) and the control pictogram. */
  tutorial = false
  private readonly coached = new Set<string>()
  private coachStep = ''
  private coachTime = 0
  private sprinted = 0
  private lastStage = -1
  private lastRows = ''

  constructor(root: HTMLElement) {
    this.root = root
    const map = courseMap()
    this.profileLo = map.lo
    this.profileHi = map.hi
    root.innerHTML = `
      <div class="hcard race-card">
        <div class="disc">${ICON_SHOOTER}<b>${t('hud.biathlon')}</b><i>/</i><span>${t('hud.sprint', { km: fmt(7.5, 1) })}</span></div>
        <div class="line">
          <span class="ico">${ICON_WATCH}</span><span class="time num" data-testid="clock">0:00.0</span>
          <span class="sep"></span>
          <span class="ico">${ICON_PODIUM}</span><span class="pos num" data-testid="place">–</span>
          <span class="gap num" data-testid="gap"></span>
        </div>
        <div class="laps" data-testid="laps"></div>
      </div>
      <div class="hcard map-card" aria-hidden="true">
        <svg class="map" viewBox="0 0 200 88"><path class="course" d="${map.path}"/><path class="course-hi" d="${map.path}"/><g class="rivals"></g><circle class="me-halo" r="7"/><circle class="me" r="4.2"/></svg>
        <div class="profile">
          <div class="alt"><span>${altitude(map.hi, map.lo)}</span><span>${altitude(map.lo, map.lo)}</span></div>
          <svg viewBox="0 0 200 38" preserveAspectRatio="none"><path class="fill" d="${map.fill}"/><path class="line" d="${map.profile}"/><circle class="dot" r="3"/></svg>
        </div>
      </div>
      <div class="vitals">
        <div class="gauge"><svg viewBox="0 0 100 100"><circle class="track" cx="50" cy="50" r="44"/><circle class="value" cx="50" cy="50" r="44"/></svg><div class="read"><b class="num speed">0.0</b><span>km/h</span></div></div>
        <div class="hcard bars">
          <div class="label">${t('hud.energy')}</div>
          <div class="bar energy"><i></i></div>
          <div class="heart" data-testid="heart" data-zone="">
            <svg class="dial" viewBox="0 0 120 66" aria-hidden="true">
              <path class="z calm" d="${dialArc(DIAL.lo, HEART.calm - 1)}"/><path class="z race" d="${dialArc(HEART.calm + 1, HEART.red - 1)}"/><path class="z red" d="${dialArc(HEART.red + 1, DIAL.hi)}"/>
              <line class="needle" x1="60" y1="60" x2="60" y2="20"/><circle class="hub" cx="60" cy="60" r="5"/>
            </svg>
            <div class="read"><svg viewBox="0 0 34 34" aria-hidden="true"><path class="icon" d="${HEART_PATH}"/></svg><b class="bpm num" data-testid="bpm">0</b></div>
            <div class="zone"><span class="ico sight">${ICON_SIGHT}</span><span class="name"></span></div>
          </div>
        </div>
      </div>
      <div class="hcard progress-card">
        <div class="dist"><span class="ico">${ICON_FLAG}</span><b class="num" data-testid="distance"></b></div>
        <div class="track-bar"><i></i></div>
        <div class="label shoot">${t('hud.shooting')}</div>
        <div class="rows" data-testid="shooting"></div>
      </div>
      <div class="range-marker" data-testid="range-marker" hidden><div class="tag"><span class="ico">${ICON_TARGET}</span><div><b>${t('hud.range')}</b><small class="num"></small></div></div><div class="arrow"></div></div>
      <div class="tuck" data-testid="tuck" hidden><span>⌄</span><span>⌄</span><span>⌄</span></div>
      <div class="banner hcard" data-testid="penalty" hidden></div>
      <div class="scope" data-testid="scope">
        <div class="tube"></div>
        <div class="lens">
          <div class="fx"></div>
          <div class="reticle"><svg viewBox="-100 -100 200 200" aria-hidden="true">
            <path class="thin" d="M-100 0H100M0 -100V100"/>
            <path class="post" d="M-100 0H-78M78 0H100M0 40V100"/>
            <circle class="aperture" r="22"/><circle class="breath" r="30" stroke-dasharray="0 999"/>
          </svg></div>
          <div class="glass"></div>
        </div>
        <div class="rim"></div>
        <div class="pips" data-testid="targets"></div>
        <div class="wind" data-testid="wind"></div>
      </div>
      <div class="coach" data-testid="coach" hidden><div class="ghost">${HAND}<i class="ring1"></i><i class="ring2"></i></div><div class="cap"></div></div>
      <button class="sprint-btn" data-testid="sprint" aria-label="${t('hud.sprint')}"><svg class="ring" viewBox="0 0 100 100" aria-hidden="true"><circle class="track" cx="50" cy="50" r="45"/><circle class="fill" cx="50" cy="50" r="45"/></svg><svg class="chev" viewBox="0 0 40 30" aria-hidden="true"><path d="M6 24l14-12 14 12M6 14L20 2l14 12"/></svg><b>${t('hud.sprint')}</b></button>
      <div class="stick" data-testid="stick" hidden><i class="knob"></i></div>
      <div class="draft" data-testid="draft" hidden><span>»</span>${t('hud.draft')}</div>
      <div class="countdown" data-testid="countdown"></div>
      <button class="pause-button" data-testid="pause-button" aria-label="${t('pause.button')}"><svg viewBox="0 0 18 18"><rect x="3" y="2" width="4" height="14" rx="1"/><rect x="11" y="2" width="4" height="14" rx="1"/></svg></button>`
    const q = <T extends Element>(sel: string) => root.querySelector(sel) as T
    this.heart = q('.heart')
    this.heartIcon = q('.heart .read svg')
    this.bpm = q('.bpm')
    this.needle = q('.heart .needle')
    this.zoneName = q('.heart .zone .name')
    this.sight = q('.heart .sight')
    this.energy = q('.bar.energy i')
    this.speed = q('.gauge .speed')
    this.gauge = q('.gauge .value')
    this.clock = q('.race-card .time')
    this.laps = q('.laps')
    this.place = q('.race-card .pos')
    this.gap = q('.race-card .gap')
    this.dist = q('.progress-card .dist b')
    this.distBar = q('.track-bar i')
    this.rows = q('.rows')
    this.me = q('.map .me')
    this.rivals = q('.map .rivals')
    this.profileDot = q('.profile .dot')
    this.marker = q('.range-marker')
    this.markerDist = q('.range-marker small')
    this.tuck = q('.tuck')
    this.coach = q('.coach')
    this.sprintButton = q('.sprint-btn')
    this.sprintFill = q('.sprint-btn .fill')
    this.stickEl = q('.stick')
    this.draft = q('.draft')
    this.countdown = q('.countdown')
    this.banner = q('.banner')
    this.scope = q('.scope')
    this.rim = q('.scope .rim')
    this.reticle = q('.scope .reticle')
    this.aperture = q('.scope .aperture')
    this.breath = q('.scope .breath')
    this.fx = q('.scope .fx')
    this.pips = q('.scope .pips')
    this.wind = q('.scope .wind')
    this.pauseButton = q('.pause-button')
    this.pips.innerHTML = '<i></i><i></i><i></i><i></i><i></i>'
    this.gauge.setAttribute('stroke-dasharray', `0 999`)
  }

  /** The floating joystick under the left thumb (null hides it); k = knob offset −1 … 1. */
  stick(at: { x: number; y: number; kx: number; ky: number } | null): void {
    this.stickEl.hidden = at === null
    if (!at) return
    this.stickEl.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px)`
    ;(this.stickEl.firstElementChild as HTMLElement).style.transform = `translate(${(at.kx * 40).toFixed(1)}px, ${(at.ky * 40).toFixed(1)}px)`
  }

  reset(): void {
    this.coached.clear()
    this.coachStep = ''
    this.coachTime = 0
    this.sprinted = 0
    this.fx.innerHTML = ''
    this.lastCount = 99
    this.lastStage = -1
    this.lastRows = ''
    this.countdown.innerHTML = ''
  }

  events(events: readonly RaceEvent[], view: RaceView): void {
    for (const e of events) {
      if (e.type === 'beat') {
        this.rim.removeAttribute('data-beat')
        void this.rim.offsetWidth
        this.rim.setAttribute('data-beat', '')
      } else if (e.type === 'shot' && e.racer === 0) {
        // A hit: the disc flashes white with a pop. A miss: a red mark where the shot went (and a red dot in the row).
        const lens = this.fx.getBoundingClientRect()
        const at = e.hit ? view.scopeView(this.raceRef!)?.targets[e.target] : view.shotScreen(e.target, e.x, e.y)
        if (!at) continue
        const fx = document.createElement('i')
        fx.className = e.hit ? 'flash' : 'missmark'
        fx.style.left = `${(at.x - lens.left).toFixed(1)}px`
        fx.style.top = `${(at.y - lens.top).toFixed(1)}px`
        this.fx.append(fx)
        setTimeout(() => fx.remove(), e.hit ? 700 : 1600)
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

  private raceRef: Race | null = null

  update(race: Race, view: RaceView, dt: number): void {
    this.raceRef = race
    const me = player(race)
    const m = me.motion
    // Heart: pulse at its own rate; the bar and the zone (colour plus a hatched bar and a shake in the red).
    this.beatClock += (dt * m.hr) / 60
    const phase = this.beatClock % 1
    const pulse = 1 + Math.exp(-phase * 9) * 0.25
    this.heartIcon.style.transform = `scale(${pulse.toFixed(3)})`
    this.bpm.textContent = String(Math.round(m.hr))
    const zone = m.hr >= HEART.red ? 'red' : m.hr >= HEART.calm ? 'race' : 'calm'
    if (this.heart.dataset.zone !== zone) {
      this.heart.dataset.zone = zone
      this.zoneName.textContent = t(`hud.zone.${zone}`)
    }
    const [nx, ny] = dialPoint(m.hr, 40)
    this.needle.setAttribute('x2', nx.toFixed(1))
    this.needle.setAttribute('y2', ny.toFixed(1))
    // The sight icon wobbles as much as the rifle would at this heart rate (standing): calm = still.
    this.sight.style.setProperty('--wob', `${(heartSway(m.hr) * 3.2).toFixed(2)}px`)
    // Energy: drains in the red zone and with the acid that builds there, refills while calm.
    const energy = race.control.energy
    this.energy.style.width = `${(energy * 100).toFixed(1)}%`
    this.energy.parentElement!.toggleAttribute('data-low', energy < 0.35)
    // Speed gauge.
    const kmh = race.clock < 0 || isRange(me.stage) ? 0 : m.v * 3.6
    this.speed.textContent = fmt(kmh, 1)
    this.gauge.setAttribute('stroke-dasharray', `${(Math.min(1, kmh / MAX_KMH) * GAUGE_LEN).toFixed(1)} 999`)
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
      }
      this.laps.innerHTML = marks.join('')
      this.laps.setAttribute('aria-label', t('hud.lap', { n: lapOf(me.stage), total: LAPS }))
    }
    const place = placeOf(race, me)
    this.place.innerHTML = `${place}<small> / ${race.racers.length}</small>`
    const gap = race.clock > 2 ? gapToNext(race) : null
    if (gap === null) this.gap.textContent = ''
    else {
      this.gap.textContent = `${gap >= 0 ? '+' : '−'}${fmt(Math.abs(gap), 1)}`
      this.gap.toggleAttribute('data-ahead', gap < 0)
    }
    // Distance along the race (shown on the sprint scale).
    const lapsDone = Math.floor(Math.min(me.stage, 6) / 3)
    const along = me.stage === FINISHED ? LAPS * LAP_LENGTH : lapsDone * LAP_LENGTH + (isLap(me.stage) ? Math.max(0, me.s) : LAP_LENGTH)
    this.dist.textContent = `${fmt((along * DISPLAY_SCALE) / 1000, 1)} / ${fmt(7.5, 1)} km`
    this.distBar.style.width = `${((along / (LAPS * LAP_LENGTH)) * 100).toFixed(1)}%`
    // Shooting rows: one per bout, five dots each.
    const rowsKey = JSON.stringify(me.bouts) + (me.range ? me.range.bout.shots.map((s) => (s.hit ? 1 : 0)).join('') : '')
    if (rowsKey !== this.lastRows) {
      this.lastRows = rowsKey
      const rows: string[] = []
      for (let b = 0; b < 2; b++) {
        const shots: (boolean | null)[] = me.bouts[b] ? me.bouts[b].slice() : me.range && b === me.bouts.length ? [0, 1, 2, 3, 4].map((j) => me.range!.bout.shots.find((s) => s.target === j)?.hit ?? null) : [null, null, null, null, null]
        while (shots.length < 5) shots.push(null)
        rows.push(`<div class="row"><span class="n">${b + 1}</span>${shots.map((h) => `<i data-state="${h === null ? '' : h ? 'hit' : 'miss'}"></i>`).join('')}</div>`)
      }
      this.rows.innerHTML = rows.join('')
    }
    // Course map: everyone's position on the loop, the player highlighted; the profile dot.
    const lapS = isLap(me.stage) ? ((me.s % LAP_LENGTH) + LAP_LENGTH) % LAP_LENGTH : isRange(me.stage) || isPenalty(me.stage) ? LAP_LENGTH - 0.01 : 0
    const p = planAt(lapS)
    this.me.setAttribute('cx', (MAP.ox + p.x * MAP.scale).toFixed(1))
    this.me.setAttribute('cy', (MAP.oz + p.z * MAP.scale).toFixed(1))
    const halo = this.me.previousElementSibling as SVGCircleElement
    halo.setAttribute('cx', this.me.getAttribute('cx')!)
    halo.setAttribute('cy', this.me.getAttribute('cy')!)
    if (this.rivals.childElementCount !== race.racers.length - 1) this.rivals.innerHTML = race.racers.slice(1).map(() => '<circle r="2.4"/>').join('')
    race.racers.slice(1).forEach((r, i) => {
      const rs = isLap(r.stage) ? ((r.s % LAP_LENGTH) + LAP_LENGTH) % LAP_LENGTH : r.stage === FINISHED ? 0 : LAP_LENGTH - 0.01
      const rp = planAt(rs)
      const dot = this.rivals.children[i] as SVGCircleElement
      dot.setAttribute('cx', (MAP.ox + rp.x * MAP.scale).toFixed(1))
      dot.setAttribute('cy', (MAP.oz + rp.z * MAP.scale).toFixed(1))
    })
    this.profileDot.setAttribute('cx', ((lapS / LAP_LENGTH) * 200).toFixed(1))
    this.profileDot.setAttribute('cy', (34 - ((heightAt(lapS) - this.profileLo) / (this.profileHi - this.profileLo)) * 26).toFixed(1))
    // The range marker over the range entry while it lies ahead.
    const mark = view.rangeMarker(race)
    const showMark = !!mark && mark.visible && mark.metres < 140 && view.scopeAmount === 0 && mark.x > 60 && mark.x < innerWidth - 60 && mark.y > 120
    this.marker.hidden = !showMark
    if (showMark && mark) {
      const x = Math.max(90, Math.min(innerWidth - 90, mark.x))
      const y = Math.max(150, Math.min(innerHeight * 0.55, mark.y))
      this.marker.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`
      this.markerDist.textContent = `${Math.round((mark.metres * DISPLAY_SCALE) / 10) * 10} m`
    }
    // Countdown numbers.
    if (race.clock < 0) {
      const n = Math.ceil(-race.clock)
      if (n !== this.lastCount) {
        this.lastCount = n
        this.countdown.innerHTML = `<span>${n}</span>`
      }
    } else if (race.clock > 1.2 && this.countdown.innerHTML) this.countdown.innerHTML = ''
    const skiing = (isLap(me.stage) || isPenalty(me.stage)) && race.clock >= 0
    const anchor = view.playerAnchor()
    this.tuck.hidden = !(skiing && m.tuck)
    if (skiing && m.tuck) {
      this.tuck.style.transform = `translate(${anchor.feet.x.toFixed(1)}px, ${(anchor.feet.y - 30).toFixed(1)}px)`
    }
    // Penalty flags.
    if (isPenalty(me.stage)) {
      const left = Math.ceil((me.penaltyLeft - me.s) / 48 - 1e-6)
      this.banner.hidden = false
      this.banner.innerHTML = `<span>${t('hud.penalty')}</span><span class="flags" aria-label="${left}">${'⚑'.repeat(Math.max(0, left))}</span>`
    } else this.banner.hidden = true
    // The scope: the lens shows the whole plate; the reticle moves over it with the sway.
    const scopeOn = view.scopeAmount > 0.6 && isRange(me.stage)
    this.scope.toggleAttribute('data-on', scopeOn)
    this.root.toggleAttribute('data-scope', scopeOn)
    this.scope.style.setProperty('--r', `${view.lensRadius().toFixed(1)}px`)
    if (isRange(me.stage)) {
      const bout = me.range!.bout
      Array.from(this.pips.children).forEach((pip, j) => {
        const shot = bout.shots.find((s) => s.target === j)
        ;(pip as HTMLElement).dataset.state = shot ? (shot.hit ? 'hit' : 'miss') : j === bout.target && bout.shots.length < 5 ? 'now' : ''
      })
      const clicks = Math.abs(bout.wind)
      const arrow = bout.wind === 0 ? '' : `<svg viewBox="0 0 30 22"><path d="${bout.wind > 0 ? 'M2 11h20M15 4l8 7-8 7' : 'M28 11H8M15 4l-8 7 8 7'}" stroke="#fff" stroke-width="3.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`
      const windHtml = `<span>${t('hud.wind')}</span>${arrow}<span class="num">${clicks === 0 ? '0' : clicks}</span>`
      if (this.wind.innerHTML !== windHtml) this.wind.innerHTML = windHtml
      this.wind.dataset.wind = String(bout.wind)
      const sv = scopeOn ? view.scopeView(race) : null
      const shooting = me.range!.step === 'shoot' && bout.shots.length < 5
      this.reticle.toggleAttribute('data-live', shooting)
      if (sv) {
        const r = view.lensRadius()
        const lensX = innerWidth / 2 - r
        const lensY = innerHeight / 2 - r
        // The reticle's svg spans 200 units across the lens diameter; the aperture rings the black disc.
        this.reticle.style.width = this.reticle.style.height = `${(r * 2).toFixed(1)}px`
        this.reticle.style.transform = `translate(${(sv.aim.x - lensX - r).toFixed(1)}px, ${(sv.aim.y - lensY - r).toFixed(1)}px)`
        const unit = 100 / r
        this.aperture.setAttribute('r', (RANGE.standingRadius * sv.ppm * 1.45 * unit).toFixed(2))
        this.breath.setAttribute('r', (RANGE.standingRadius * sv.ppm * 1.85 * unit).toFixed(2))
        // Breath: the ring fills while the breath is held, cyan while calm, dashed red when held too long.
        const len = 2 * Math.PI * Number(this.breath.getAttribute('r'))
        const frac = Math.min(1, bout.held / RANGE.breath.hold)
        this.breath.setAttribute('stroke-dasharray', `${(frac * len).toFixed(1)} ${len.toFixed(1)}`)
        this.reticle.toggleAttribute('data-long', bout.held > RANGE.breath.hold || breathFactor(bout.held) > 1)
      }
    } else if (this.fx.childElementCount) this.fx.innerHTML = ''
    this.updateCoach(race, view, scopeOn, dt)
  }

  /**
   * The first race's coach: a ghost hand shows the one gesture for each moment (hold to start, release on the
   * first descent, tap on a target, a calm heart before the range); a small pictogram shows push or glide all
   * race. Each step shows until the player has done it.
   */
  private updateCoach(race: Race, view: RaceView, scopeOn: boolean, dt: number): void {
    const me = player(race)
    const c = race.control
    const lap = isLap(me.stage) && race.clock >= 0 && !c.waiting
    const skiing = (lap || isPenalty(me.stage)) && race.clock >= 0
    // The SPRINT button: shown while skiing; its ring is the energy; pressed while sprinting.
    this.sprintButton.hidden = !skiing || race.clock < 0
    this.sprintButton.toggleAttribute('data-on', c.sprint > 0)
    this.sprintButton.toggleAttribute('data-empty', c.exhausted)
    this.sprintFill.setAttribute('stroke-dasharray', `${(c.energy * 2 * Math.PI * 45).toFixed(1)} 999`)
    // Drafting: a chevron badge over the skier.
    this.draft.hidden = !(lap && me.drafting)
    if (!this.draft.hidden) {
      const a = view.playerAnchor().head
      this.draft.style.transform = `translate(${a.x.toFixed(1)}px, ${(a.y - 34).toFixed(1)}px)`
    }
    let step = ''
    if (this.tutorial) {
      this.coachTime += dt
      const ahead = lap ? nearestAhead(race, me, me.motion.laneX) : null
      const climb = lap && gradeAt(me.s) > 0.03
      if (c.sprint > 0) this.sprinted += dt
      if (c.waiting) step = 'start'
      else if (lap && ahead && ahead.gap < 5 && !this.coached.has('steer')) step = 'steer'
      else if (climb && me.stage === 0 && !this.coached.has('sprint') && this.sprinted < 1.2) step = 'sprint'
      else if (lap && me.stage === 0 && me.s > LAP_LENGTH - 55 && (c.sprint > 0 || m(me) > 160) && !this.coached.has('ease')) step = 'ease'
      else if (scopeOn && me.stage === 1 && me.range!.bout.shots.length < 2) step = 'shoot'
      // A step is learnt once it has been done (steer: off the blocked line; sprint: held a while) or shown 6 s.
      if (this.coachStep === 'steer' && (!ahead || ahead.gap >= 5 || this.coachTime > 6)) this.coached.add('steer')
      if (this.coachStep === 'sprint' && (this.sprinted >= 1.2 || this.coachTime > 8)) this.coached.add('sprint')
      if (this.coachStep && step !== this.coachStep && !['steer', 'sprint'].includes(this.coachStep)) this.coached.add(this.coachStep)
    }
    if (step !== this.coachStep) {
      this.coachStep = step
      this.coachTime = 0
      this.coach.dataset.step = step
      const caption = step ? t(`hint.${step as 'start' | 'steer' | 'sprint' | 'ease' | 'shoot'}`) : ''
      this.coach.querySelector('.cap')!.textContent = caption
    }
    this.coach.hidden = step === ''
    if (step === 'shoot') {
      const sv = view.scopeView(race)
      if (sv) this.coach.style.transform = `translate(${sv.aim.x.toFixed(1)}px, ${sv.aim.y.toFixed(1)}px)`
    } else if (step === 'sprint' || step === 'ease') {
      const box = this.sprintButton.getBoundingClientRect()
      this.coach.style.transform = `translate(${(box.left + box.width / 2).toFixed(1)}px, ${(box.top - box.height * 0.2).toFixed(1)}px)`
    } else if (step) {
      const a = view.playerAnchor()
      this.coach.style.transform = `translate(${a.feet.x.toFixed(1)}px, ${(view.portrait ? innerHeight * 0.6 : innerHeight * 0.64).toFixed(1)}px)`
    }
  }
}

const m = (r: { motion: { hr: number } }): number => r.motion.hr

export function formatTime(s: number): string {
  const m = Math.floor(s / 60)
  const rest = s - m * 60
  return `${m}:${rest < 10 ? '0' : ''}${rest.toFixed(1)}`
}
