import { RANGE } from './config.ts'
import { isLap, isRange, nearestAhead, NO_INPUT, occupiedBeside, player, type Input, type Race } from './race.ts'
import { seeded, type Rng } from './rng.ts'
import { curvatureAt, gradeAt, LAP_LENGTH } from './track.ts'

/**
 * A human-like player for the kill-criteria simulation and the captures. It sees what the HUD shows (the slope,
 * the energy and heart, the rivals ahead, the range marker, the sight) and acts with a person's limits: decisions
 * land after a reaction delay (~0.25 s ± 0.08) and its steering drifts a little.
 *
 * Skiing styles (the skier runs by itself; the player steers and sprints):
 * - smart: steers round whoever blocks it, tucks in behind a rival to draft, takes the inside of curves, sprints
 *   on climbs while energy and heart allow, eases off before the range, empties the tank on the last stretch;
 * - cruise: steers round blockers, never sprints;
 * - sprinter: steers round blockers, sprints all the time (energy and heart run out);
 * - idle: no input at all (stuck behind whoever is in front).
 * Shooting styles: naive (tap as soon as the rifle settles) and patient (hold the breath, correct the wind,
 * release in the quiet gap after a heartbeat).
 */

export type SkiStyle = 'smart' | 'cruise' | 'sprinter' | 'idle'
export type ShootStyle = 'naive' | 'patient'

export interface Thumb {
  ski: SkiStyle
  shoot: ShootStyle
  rng: Rng
  /** Clock time of the next planned press and release on the range (seconds since the gun), or null. */
  pressAt: number | null
  releaseAt: number | null
  down: boolean
  /** For the patient shooter: the wind correction still to drag, in pixels. */
  dragLeft: number
  dragTarget: number
  /** Reaction delay SD in seconds. */
  sd: number
  /** The line it decided on, when it decides next, and its sprint decision (applied after the reaction delay). */
  line: number
  nextLook: number
  sprint: number
  sprintWant: number
  sprintAt: number
}

export function newThumb(ski: SkiStyle, shoot: ShootStyle, seed = 7, sd = 0.08): Thumb {
  return { ski, shoot, rng: seeded(seed), pressAt: null, releaseAt: null, down: false, dragLeft: 0, dragTarget: 0, sd, line: 0, nextLook: 0, sprint: 0, sprintWant: 0, sprintAt: 0 }
}

function gauss(rng: Rng): number {
  return Math.sqrt(-2 * Math.log(Math.max(1e-9, rng()))) * Math.cos(2 * Math.PI * rng())
}

const TAP = 0.09
/** Smart skier: sprint on climbs only with this much energy and below this heart rate; stop this far before the range. */
export const SMART = { energy: 0.3, hr: 172, rangeEase: 45, finish: 70 } as const

/** The player's input for this step. */
export function thumbInput(t: Thumb, race: Race): Input {
  const me = player(race)
  const now = race.clock
  const wasDown = t.down
  if (race.clock < 0) {
    t.down = false
    return { ...NO_INPUT, released: wasDown }
  }
  if (race.control.waiting) {
    t.down = true
    return { ...NO_INPUT, down: true, pressed: !wasDown }
  }
  if (isRange(me.stage)) {
    const aimDx = shootPlan(t, race, now)
    if (t.pressAt !== null && now >= t.pressAt) {
      t.down = true
      t.pressAt = null
    }
    if (t.releaseAt !== null && now >= t.releaseAt && t.down) {
      t.down = false
      t.releaseAt = null
    }
    return { ...NO_INPUT, down: t.down, pressed: t.down && !wasDown, released: !t.down && wasDown, aimDx }
  }
  t.down = false
  if (t.ski === 'idle') return { ...NO_INPUT, released: wasDown }
  skiPlan(t, race, now)
  // Steer towards the chosen line at a stick's rate, with a little drift.
  const err = t.line - race.control.laneTarget
  const steer = Math.abs(err) < 0.05 ? 0 : Math.max(-1, Math.min(1, err * 3 + gauss(t.rng) * 0.05))
  return { ...NO_INPUT, released: wasDown, steer, sprint: t.sprint }
}

/** Picks a line (a few times a second) and a sprint level, like a person reading the race. */
function skiPlan(t: Thumb, race: Race, now: number): void {
  const me = player(race)
  const c = race.control
  const m = me.motion
  if (now >= t.nextLook) {
    t.nextLook = now + 0.25 + t.rng() * 0.15
    let line = t.line
    if (isLap(me.stage)) {
      const ahead = nearestAhead(race, me, m.laneX)
      const blocked = ahead && ahead.gap < 3.5 && ahead.racer.motion.v <= m.v + 0.3
      if (blocked) {
        // Round them: the free side with the most room.
        const options = [ahead.racer.motion.laneX - 0.9, ahead.racer.motion.laneX + 0.9].filter((l) => Math.abs(l) <= 1.3 && !occupiedBeside(race, me, l))
        if (options.length) line = options.sort((a, b) => Math.abs(a - m.laneX) - Math.abs(b - m.laneX))[0]
      } else if (t.ski === 'smart') {
        const draftable = race.racers.find((o) => o !== me && o.stage === me.stage && o.s - me.s > 1.6 && o.s - me.s < 8 && o.motion.v > m.v - 0.6)
        const k = curvatureAt(me.s + 6)
        if (draftable) line = draftable.motion.laneX
        else if (Math.abs(k) > 0.01) line = Math.sign(k) * 1.2
        else line = m.laneX
      }
    } else line = 0
    t.line = Math.max(-1.35, Math.min(1.35, line))
    // Sprint decision.
    let want = 0
    if (t.ski === 'sprinter') want = 1
    else if (t.ski === 'smart' && isLap(me.stage)) {
      const grade = gradeAt(me.s)
      const intoRange = (me.stage === 0 || me.stage === 3) && me.s > LAP_LENGTH - SMART.rangeEase
      const finish = me.stage === 6 && me.s > LAP_LENGTH - SMART.finish
      if (finish) want = 1
      else if (!intoRange && grade > 0.02 && c.energy > SMART.energy && m.hr < SMART.hr) want = 1
    }
    if (want !== t.sprintWant) {
      t.sprintWant = want
      t.sprintAt = now + Math.max(0.1, 0.25 + gauss(t.rng) * t.sd)
    }
  }
  if (now >= t.sprintAt) t.sprint = t.sprintWant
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
