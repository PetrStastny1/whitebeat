import { RANGE } from './config.ts'
import { isLap, isRange, nearestAhead, occupiedBeside, player, type Input, type Race } from './race.ts'
import { seeded, type Rng } from './rng.ts'
import { ringPeriod } from './skier.ts'
import { gradeAt, sectionAt } from './track.ts'

/**
 * A human-like one-thumb player for the kill-criteria simulation and the capture video. It sees what the HUD
 * shows (the ring, the slope, the sight) and acts with a thumb's limits: taps last ~90 ms, land with timing
 * error (SD ~45 ms, a slight late bias) and now and then are missed altogether.
 *
 * Skiing styles:
 * - rhythm: a tap on every closing ring, hold on descents (tuck);
 * - hold: the finger stays down (auto stride, tuck on descents), no taps;
 * - hybrid: the finger stays down, with rhythm taps only on climbs (the bonus where it pays most);
 * - masher: taps as fast as a thumb goes (~6 per second);
 * - idle: no input.
 * Shooting styles: naive (tap as soon as the rifle settles) and patient (hold the breath, correct the wind,
 * release in the quiet gap after a heartbeat).
 */

export type SkiStyle = 'rhythm' | 'hold' | 'hybrid' | 'masher' | 'idle'
export type ShootStyle = 'naive' | 'patient'

export interface Thumb {
  ski: SkiStyle
  shoot: ShootStyle
  rng: Rng
  /** Clock time of the next planned press and release (seconds since the gun), or null. */
  pressAt: number | null
  releaseAt: number | null
  down: boolean
  /** For the patient shooter: the wind correction still to drag, in pixels. */
  dragLeft: number
  dragTarget: number
  nextSwipe: number
  /** Timing skill: SD of the tap error in seconds. */
  sd: number
  /** Chance a planned tap is simply missed. */
  lapse: number
}

export function newThumb(ski: SkiStyle, shoot: ShootStyle, seed = 7, sd = 0.045, lapse = 0.04): Thumb {
  return { ski, shoot, rng: seeded(seed), pressAt: null, releaseAt: null, down: false, dragLeft: 0, dragTarget: 0, nextSwipe: 0, sd, lapse }
}

function gauss(rng: Rng): number {
  return Math.sqrt(-2 * Math.log(Math.max(1e-9, rng()))) * Math.cos(2 * Math.PI * rng())
}

const TAP = 0.09

/** The thumb's input for this step. */
export function thumbInput(t: Thumb, race: Race, dt: number): Input {
  const me = player(race)
  const now = race.clock
  const wasDown = t.down
  let aimDx = 0
  if (race.clock < 0) return idle(t)
  if (isRange(me.stage)) aimDx = shootPlan(t, race, now)
  else skiPlan(t, race, now, dt)
  // Execute planned press / release.
  if (t.pressAt !== null && now >= t.pressAt) {
    t.down = true
    t.pressAt = null
  }
  if (t.releaseAt !== null && now >= t.releaseAt && t.down) {
    t.down = false
    t.releaseAt = null
  }
  return { down: t.down, pressed: t.down && !wasDown, released: !t.down && wasDown, swipe: overtake(t, race, now), aimDx, aimDy: 0 }
}

/** Held up in the groove: swipe into a free one (at most every 0.8 s, like a person reacting). */
function overtake(t: Thumb, race: Race, now: number): -1 | 0 | 1 {
  const me = player(race)
  const m = me.motion
  if (t.ski === 'idle' || !isLap(me.stage) || m.lane !== m.laneX || now < t.nextSwipe) return 0
  const ahead = nearestAhead(race, me, m.lane)
  if (!ahead || ahead.gap > 3.2 || ahead.racer.motion.v > m.v + 0.5) return 0
  for (const dir of t.rng() < 0.5 ? ([-1, 1] as const) : ([1, -1] as const)) {
    const lane = m.lane + dir
    if (lane < -1 || lane > 1 || occupiedBeside(race, me, lane)) continue
    if ((nearestAhead(race, me, lane)?.gap ?? 99) < 3.5) continue
    t.nextSwipe = now + 0.8
    return dir
  }
  return 0
}

function idle(t: Thumb): Input {
  const wasDown = t.down
  t.down = false
  return { down: false, pressed: false, released: wasDown, swipe: 0, aimDx: 0, aimDy: 0 }
}

function skiPlan(t: Thumb, race: Race, now: number, dt: number): void {
  const c = race.control
  const me = player(race)
  const grade = me.stage === 2 || me.stage === 5 ? 0 : gradeAt(me.s)
  const descent = grade < -0.025
  // Hybrid taps where the bonus pays: the climbs and the final sprint of the last lap.
  const climb = (sectionAt(me.s).kind === 'climb' && me.stage !== 2 && me.stage !== 5) || (me.stage === 6 && me.s > 240)
  const period = ringPeriod(grade)
  const untilClosed = Math.max(0, (1 - c.ring) * period)
  if (t.ski === 'idle') {
    t.down = false
    t.pressAt = t.releaseAt = null
    return
  }
  if (t.ski === 'hold' || (t.ski === 'hybrid' && !climb)) {
    if (!t.down && t.pressAt === null) t.pressAt = now
    t.releaseAt = null
    return
  }
  if (t.ski === 'masher') {
    if (t.pressAt === null && !t.down) t.pressAt = now + 1 / 6 - TAP + gauss(t.rng) * 0.02
    if (t.down && t.releaseAt === null) t.releaseAt = now + TAP
    return
  }
  // rhythm (and hybrid on climbs): tuck on descents, a tap on each closing ring otherwise.
  if (t.ski === 'rhythm' && descent) {
    if (!t.down && t.pressAt === null) t.pressAt = now
    t.releaseAt = null
    return
  }
  if (t.down && t.releaseAt === null) {
    // Coming out of a hold (or a tap in progress): lift the finger, ready for the next ring.
    t.releaseAt = now + (t.ski === 'hybrid' ? Math.max(0, Math.min(TAP, untilClosed - 0.12)) : TAP)
    return
  }
  if (!t.down && t.pressAt === null && c.ring < 0.7 && untilClosed > dt) {
    if (t.rng() < t.lapse) {
      t.pressAt = now + untilClosed + period * 0.5
      return
    }
    t.pressAt = now + untilClosed + 0.012 + gauss(t.rng) * t.sd
  }
}

/** Shooting: returns the aim drag this step in pixels. */
function shootPlan(t: Thumb, race: Race, now: number): number {
  const me = player(race)
  const visit = me.range!
  if (visit.step !== 'shoot') {
    t.pressAt = null
    t.releaseAt = null
    t.down = false
    t.dragTarget = 0
    return 0
  }
  const b = visit.bout
  if (b.recoil > 0 || b.shots.length >= 5) {
    t.down = false
    t.pressAt = null
    t.releaseAt = null
    return 0
  }
  if (t.shoot === 'naive') {
    if (!t.down && t.pressAt === null) t.pressAt = now + 0.25 + t.rng() * 0.25
    if (t.down && t.releaseAt === null) t.releaseAt = now + TAP
    return 0
  }
  // Patient: press, drag against the wind arrow once per bout, hold the breath, release just after a beat settles.
  if (!t.down && t.pressAt === null) {
    t.pressAt = now + 0.2
    if (b.shots.length === 0) t.dragLeft = ((-b.wind * RANGE.click * RANGE[b.posture].wind) / RANGE.dragScale) * (1 + gauss(t.rng) * 0.3)
  }
  let dx = 0
  if (t.down && Math.abs(t.dragLeft) > 0.5) {
    dx = Math.sign(t.dragLeft) * Math.min(Math.abs(t.dragLeft), 14)
    t.dragLeft -= dx
  }
  const beatPeriod = 60 / me.motion.hr
  const quiet = b.sinceBeat > 0.3 && b.sinceBeat < beatPeriod - 0.08
  if (t.down && t.releaseAt === null && b.held > RANGE.breath.settle && quiet && Math.abs(t.dragLeft) <= 0.5) {
    t.releaseAt = now + 0.03 + Math.abs(gauss(t.rng)) * 0.05
  }
  if (t.down && t.releaseAt === null && b.held > RANGE.breath.hold) t.releaseAt = now
  return dx
}
