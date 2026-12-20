import { RANGE } from './config.ts'
import { isLap, isRange, nearestAhead, occupiedBeside, player, type Input, type Race } from './race.ts'
import { seeded, type Rng } from './rng.ts'
import { gradeAt, LAP_LENGTH } from './track.ts'

/**
 * A human-like one-thumb player for the kill-criteria simulation and the capture video. It sees what the HUD
 * shows (the slope, the heart gauge, the range marker, the sight) and acts with a person's limits: every
 * decision to hold or release lands after a reaction delay (~0.25 s ± 0.08), thresholds wobble.
 *
 * Skiing styles (skiing is hold = push, release = glide):
 * - smart: releases on descents (tuck), eases off when the heart nears the red and holds again once it has come
 *   down, glides the last metres into the range to arrive calmer, holds through the final sprint;
 * - glide: holds everywhere except descents;
 * - hold: the finger never lifts (pushes on descents too, runs the heart into the red);
 * - idle: no input.
 * Shooting styles: naive (tap as soon as the rifle settles) and patient (hold the breath, correct the wind,
 * release in the quiet gap after a heartbeat).
 */

export type SkiStyle = 'smart' | 'glide' | 'hold' | 'idle'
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
  /** Reaction delay SD in seconds. */
  sd: number
  /** Smart skier: easing off for the heart until it is back below the low mark. */
  easing: boolean
}

export function newThumb(ski: SkiStyle, shoot: ShootStyle, seed = 7, sd = 0.08): Thumb {
  return { ski, shoot, rng: seeded(seed), pressAt: null, releaseAt: null, down: false, dragLeft: 0, dragTarget: 0, nextSwipe: 0, sd, easing: false }
}

function gauss(rng: Rng): number {
  return Math.sqrt(-2 * Math.log(Math.max(1e-9, rng()))) * Math.cos(2 * Math.PI * rng())
}

const TAP = 0.09

/** The thumb's input for this step. */
export function thumbInput(t: Thumb, race: Race): Input {
  const me = player(race)
  const now = race.clock
  const wasDown = t.down
  let aimDx = 0
  if (race.clock < 0) return idle(t)
  if (race.control.waiting) {
    t.down = true
    return { down: true, pressed: !wasDown, released: false, swipe: 0, aimDx: 0, aimDy: 0 }
  }
  if (isRange(me.stage)) aimDx = shootPlan(t, race, now)
  else skiPlan(t, race, now)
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

/** Smart skier's heart marks: ease off above HIGH, push again below LOW. */
export const SMART = { high: 177, low: 168, rangeGlide: 26, sprint: 70 } as const

function skiPlan(t: Thumb, race: Race, now: number): void {
  const me = player(race)
  const grade = me.stage === 2 || me.stage === 5 ? 0 : gradeAt(me.s)
  const descent = grade < -0.025
  let want: boolean
  if (t.ski === 'idle') want = false
  else if (t.ski === 'hold') want = true
  else if (t.ski === 'glide') want = !descent
  else {
    const hr = me.motion.hr
    if (hr > SMART.high) t.easing = true
    else if (hr < SMART.low) t.easing = false
    const intoRange = (me.stage === 0 || me.stage === 3) && me.s > LAP_LENGTH - SMART.rangeGlide
    const sprint = me.stage === 6 && me.s > LAP_LENGTH - SMART.sprint
    want = sprint ? !descent : !descent && !t.easing && !intoRange
  }
  // Act on a change after a human reaction delay.
  if (want && !t.down && t.pressAt === null) {
    t.pressAt = now + reaction(t)
    t.releaseAt = null
  } else if (!want && t.down && t.releaseAt === null) {
    t.releaseAt = now + reaction(t)
    t.pressAt = null
  } else if (want && t.down) t.releaseAt = null
  else if (!want && !t.down) t.pressAt = null
}

function reaction(t: Thumb): number {
  return Math.max(0.1, 0.25 + gauss(t.rng) * t.sd)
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
