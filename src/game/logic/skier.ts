import { EFFORT_TAU, HEART, LANE_SHIFT, SPEED, STRIDE } from './config.ts'

/** Pure skiing physics shared by the player and the rivals. */

export interface Motion {
  /** Metres per second along the track. */
  v: number
  /** Leaky average of push quality: 1 = a full push on every stride. */
  effort: number
  /** Beats per minute. */
  hr: number
  /** Seconds spent in the red zone (acid after HEART.acidAfter). */
  red: number
  tuck: boolean
  /** Groove index (-1, 0, 1) the skier is heading to, and the lateral position now (in groove units). */
  lane: number
  laneX: number
}

export const newMotion = (lane = 0): Motion => ({ v: 0, effort: 0, hr: HEART.start, red: 0, tuck: false, lane, laneX: lane })

/** Stride period at a gradient: shorter strides uphill, longer downhill. */
export function stridePeriod(grade: number): number {
  if (grade > 0.01) return STRIDE.flat + (STRIDE.uphill - STRIDE.flat) * Math.min(1, grade / 0.07)
  if (grade < -0.01) return STRIDE.flat + (STRIDE.downhill - STRIDE.flat) * Math.min(1, -grade / 0.07)
  return STRIDE.flat
}

/** Effort added by one push, so pushes of quality q on every ring average to effort q. */
export function pushEffort(q: number, period: number): number {
  return (q * period) / EFFORT_TAU
}

/** The speed the skier eases towards. `draft` multiplies it in a rival's slipstream. */
export function targetSpeed(grade: number, effort: number, tuck: boolean, draft: number): number {
  const flat = SPEED.rest + SPEED.push * effort
  let v = flat
  if (grade > 0) v = flat / (1 + SPEED.climb * grade)
  else if (grade < 0) v = Math.max(flat, SPEED.downBase + SPEED.down * -grade * (tuck ? 1 : SPEED.uprightShare))
  return v * draft
}

/** Heart-rate target for an effort at a gradient; tucking and drafting lighten the load. */
export function heartTarget(grade: number, effort: number, tuck: boolean, heartLoad: number): number {
  const load = tuck ? 0 : effort * (1 + HEART.climbLoad * Math.max(0, grade)) * heartLoad
  return Math.min(HEART.max, HEART.base + HEART.perLoad * load)
}

/** One fixed step of motion. Pushes have already been added to `effort` by the caller. */
export function stepMotion(m: Motion, grade: number, dt: number, draft: number, heartLoad: number): void {
  m.effort *= Math.exp(-dt / EFFORT_TAU)
  const target = targetSpeed(grade, m.effort, m.tuck, draft)
  const tau = target > m.v ? SPEED.accelTau : SPEED.brakeTau
  m.v += (target - m.v) * (1 - Math.exp(-dt / tau))
  const hrTarget = heartTarget(grade, m.effort, m.tuck, heartLoad)
  const hrTau = hrTarget > m.hr ? HEART.riseTau : HEART.fallTau
  m.hr += (hrTarget - m.hr) * (1 - Math.exp(-dt / hrTau))
  m.hr = Math.max(HEART.floor, m.hr)
  m.red = m.hr >= HEART.red ? m.red + dt : Math.max(0, m.red - dt * 2)
  const dir = Math.sign(m.lane - m.laneX)
  m.laneX = dir === 0 ? m.laneX : dir > 0 ? Math.min(m.lane, m.laneX + dt / LANE_SHIFT) : Math.max(m.lane, m.laneX - dt / LANE_SHIFT)
}

/** Push strength left in the legs: acid after a few seconds in the red. */
export function legs(m: Motion): number {
  return m.red > HEART.acidAfter ? HEART.acidPush : 1
}

/** Recovery while standing on the range mat. */
export function stepRest(m: Motion, dt: number): void {
  m.hr += (HEART.rangeFloor - m.hr) * (1 - Math.exp(-dt / HEART.rangeTau))
  m.red = 0
  m.effort = 0
}
