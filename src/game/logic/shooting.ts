import { RANGE } from './config.ts'
import type { Rng } from './rng.ts'

/**
 * One shooting bout: five round targets, a sight that sways with breathing and kicks on every heartbeat,
 * wind that moves the shot, press = hold the breath (the sway calms), release = fire.
 * Positions are metres on the target board, relative to the centre of the current target.
 */

export type Posture = 'prone' | 'standing'

export interface Shot {
  /** Where the shot landed relative to its target's centre. */
  x: number
  y: number
  hit: boolean
  target: number
}

export interface Bout {
  posture: Posture
  /** Wind in clicks: + pushes shots right. */
  wind: number
  hits: boolean[]
  shots: Shot[]
  /** Index of the target the rifle is on now. */
  target: number
  /** The player's sight correction (drag), kept from target to target like real sight clicks. */
  aimX: number
  aimY: number
  /** Seconds the breath has been held (0 = breathing). */
  held: number
  holding: boolean
  /** Time on the mat, the breathing phase and the heartbeat clock. */
  time: number
  breath: number
  beat: number
  /** Seconds since the last heartbeat and the direction of its kick. */
  sinceBeat: number
  kickX: number
  kickY: number
  recoil: number
}

export function newBout(posture: Posture, wind: number): Bout {
  return { posture, wind, hits: [false, false, false, false, false], shots: [], target: 0, aimX: 0, aimY: 0, held: 0, holding: false, time: 0, breath: 0, beat: 0, sinceBeat: 1, kickX: 0, kickY: 1, recoil: 0 }
}

export const boutDone = (b: Bout): boolean => b.shots.length >= 5

export const hitRadius = (p: Posture): number => (p === 'prone' ? RANGE.proneRadius : RANGE.standingRadius)

/** How much holding the breath scales the sway: calms over `settle`, then grows when held too long. */
export function breathFactor(held: number): number {
  const b = RANGE.breath
  if (held <= 0) return 1
  if (held < b.settle) return 1 + (b.low - 1) * (held / b.settle)
  if (held < b.hold) return b.low
  return Math.min(b.high, b.low + ((b.high - b.low) * (held - b.hold)) / (b.burst - b.hold))
}

/** Sway scale for a heart rate (1 at 150 bpm). */
export const heartSway = (hr: number): number => Math.max(0.3, Math.min(1.8, (hr - 62) / 88))

/** Where the sight points now, relative to the current target's centre (before the wind). */
export function sightOffset(b: Bout, hr: number): { x: number; y: number } {
  const post = RANGE[b.posture].sway
  const amp = RANGE.sway * post * heartSway(hr)
  const calm = breathFactor(b.held)
  // Breathing: a slow figure-eight. Holding the breath freezes its phase and shrinks it.
  const bx = Math.sin(b.breath) * amp * calm
  const by = Math.sin(b.breath * 2) * amp * 0.55 * calm
  // The heartbeat: a kick that settles fast; the quiet gap between beats is the moment to fire.
  const kick = amp * RANGE.kick * Math.exp(-b.sinceBeat / RANGE.kickTau) * Math.max(0.55, calm)
  return { x: b.aimX + bx + b.kickX * kick, y: b.aimY + by + b.kickY * kick }
}

/** Where a shot fired now would land. */
export function shotPoint(b: Bout, hr: number): { x: number; y: number } {
  const s = sightOffset(b, hr)
  return { x: s.x + b.wind * RANGE.click * RANGE[b.posture].wind, y: s.y }
}

export const canFire = (b: Bout): boolean => !boutDone(b) && b.recoil <= 0

/** Advance the bout clock: breathing, heartbeats (with deterministic kick directions), recoil. */
export function stepBout(b: Bout, hr: number, dt: number, rng: Rng): boolean {
  b.time += dt
  if (b.holding) b.held += dt
  else {
    b.held = Math.max(0, b.held - dt * 3)
    b.breath += dt * ((Math.PI * 2) / 3.4)
  }
  b.recoil = Math.max(0, b.recoil - dt)
  b.sinceBeat += dt
  b.beat += (dt * hr) / 60
  if (b.beat >= 1) {
    b.beat -= 1
    b.sinceBeat = 0
    const a = rng() * Math.PI * 2
    b.kickX = Math.cos(a) * 0.6
    b.kickY = Math.sin(a) * 0.4 + 0.6
    return true
  }
  return false
}

/** Fire at the current target. Returns the shot. */
export function fire(b: Bout, hr: number): Shot {
  const p = shotPoint(b, hr)
  const hit = Math.hypot(p.x, p.y) <= hitRadius(b.posture)
  const shot: Shot = { x: p.x, y: p.y, hit, target: b.target }
  b.shots.push(shot)
  if (hit) b.hits[b.target] = true
  b.target = Math.min(4, b.target + 1)
  b.recoil = RANGE.recoil
  b.holding = false
  b.held = 0
  return shot
}

export const boutHits = (b: Bout): number => b.hits.filter(Boolean).length
