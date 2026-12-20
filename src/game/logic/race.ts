import { PASS_GAP, STREAK, COUNTDOWN, EFFORT_TAU, DRAFT, HEART, HOLD_AFTER, LANES, LAPS, PENALTY_METRES, QUALITY, RANGE, REWARD, RING, AUTO_QUALITY } from './config.ts'
import { seeded, type Rng } from './rng.ts'
import { boutDone, boutHits, canFire, fire, newBout, stepBout, type Bout, type Posture } from './shooting.ts'
import { legs, newMotion, pushEffort, ringPeriod, stepMotion, stepRest, type Motion } from './skier.ts'
import { gradeAt, LAP_LENGTH } from './track.ts'

/**
 * The sprint race: three laps, a prone bout after lap 1 and a standing bout after lap 2, a penalty loop per
 * miss, AI rivals with simple pacing, drafting in a rival's groove. Pure and deterministic: a seed and an
 * input stream replay the same race.
 *
 * A racer's stage: 0 lap 1, 1 range (prone), 2 penalty, 3 lap 2, 4 range (standing), 5 penalty, 6 lap 3, 7 finished.
 */

export const FINISHED = 7
export const isLap = (stage: number): boolean => stage === 0 || stage === 3 || stage === 6
export const isRange = (stage: number): boolean => stage === 1 || stage === 4
export const isPenalty = (stage: number): boolean => stage === 2 || stage === 5
export const lapOf = (stage: number): number => Math.min(LAPS, Math.floor(stage / 3) + 1)

export interface RangeVisit {
  bout: Bout
  step: 'approach' | 'setup' | 'shoot' | 'leave'
  timer: number
  /** Heart rate on arrival at the mat (the decision the lap before made). */
  arriveHr: number
  /** Rivals: seconds to their next shot. */
  nextShot: number
}

export interface Pace {
  flat: number
  climb: number
  /** Extra effort on the last lap. */
  kick: number
  accuracy: number
  /** Seconds per shot on the mat. */
  shotTime: number
}

export interface Racer {
  id: number
  bib: number
  name: string
  player: boolean
  motion: Motion
  stage: number
  /** Metres into the current lap, or penalty metres skied. */
  s: number
  penaltyLeft: number
  finishTime: number | null
  hits: number
  range: RangeVisit | null
  /** Race clock when the racer passed each checkpoint (stage × 20 + 25 m block). */
  splits: Record<number, number>
  pace: Pace
  /** Stride clock for the scene (0 … 1 per stride), and the last push quality. */
  stride: number
  lastPush: number
  drafting: boolean
  cleanBouts: number
  /** Rivals: the effort they are easing towards. */
  pacing: number
  /** Hits of each finished bout, target by target. */
  bouts: boolean[][]
}

export interface PlayerControl {
  /** Ring phase: 0 just pushed … 1 closed (the perfect moment). */
  ring: number
  holdTime: number
  down: boolean
  /** Perfect pushes in a row: each one after the first adds STREAK.step to the push (the rhythm bonus). */
  streak: number
  /** Stats for the kill criteria. */
  presses: number
  downTime: number
  skiTime: number
  perfect: number
  good: number
  early: number
  fumbles: number
  autos: number
}

export type RaceEvent =
  | { type: 'push'; racer: number; quality: 'perfect' | 'good' | 'early' | 'auto' }
  | { type: 'fumble' }
  | { type: 'beat' }
  | { type: 'shot'; racer: number; hit: boolean; target: number; x: number; y: number }
  | { type: 'clean'; racer: number }
  | { type: 'stage'; racer: number; stage: number }
  | { type: 'lane'; lane: number }
  | { type: 'go' }
  | { type: 'finish'; racer: number }

export interface Race {
  seed: number
  rng: Rng
  /** Seconds since the gun (negative during the countdown). */
  clock: number
  racers: Racer[]
  control: PlayerControl
  events: RaceEvent[]
  /** Standing bout wind in clicks (prone is calm). */
  standingWind: number
  done: boolean
}

export interface Input {
  down: boolean
  pressed: boolean
  released: boolean
  swipe: -1 | 0 | 1
  /** Drag this step in CSS pixels (aiming on the range). */
  aimDx: number
  aimDy: number
}

export const NO_INPUT: Input = { down: false, pressed: false, released: false, swipe: 0, aimDx: 0, aimDy: 0 }

const RIVALS: { name: string; bib: number; pace: Pace }[] = [
  { name: 'Strenn', bib: 3, pace: { flat: 0.95, climb: 0.9, kick: 0.06, accuracy: 0.84, shotTime: 2.3 } },
  { name: 'Vellar', bib: 5, pace: { flat: 0.86, climb: 0.84, kick: 0.04, accuracy: 0.95, shotTime: 2.8 } },
  { name: 'Okko', bib: 9, pace: { flat: 0.92, climb: 0.86, kick: 0.1, accuracy: 0.76, shotTime: 2.0 } },
  { name: 'Marien', bib: 11, pace: { flat: 0.84, climb: 0.8, kick: 0.05, accuracy: 0.90, shotTime: 2.5 } },
  { name: 'Talvi', bib: 14, pace: { flat: 0.78, climb: 0.74, kick: 0.08, accuracy: 0.82, shotTime: 2.6 } },
]

/** Start grid: staggered across the three grooves, the player at the back (there is always a groove to pass in). */
const GRID: { s: number; lane: number }[] = [
  { s: 0, lane: -1 },
  { s: -2, lane: 1 },
  { s: -4, lane: 0 },
  { s: -6, lane: -1 },
  { s: -8, lane: 1 },
]
const PLAYER_GRID = { s: -10, lane: 0 }

export function newRace(seed: number, rivals = RIVALS.length): Race {
  const rng = seeded(seed)
  const player: Racer = makeRacer(0, 7, 'You', true, PLAYER_GRID, { flat: 0, climb: 0, kick: 0, accuracy: 0, shotTime: 0 })
  const racers = [player, ...RIVALS.slice(0, rivals).map((r, i) => makeRacer(i + 1, r.bib, r.name, false, GRID[i], r.pace))]
  const standingWind = (rng() < 0.5 ? -1 : 1) * (1 + Math.floor(rng() * 2))
  return {
    seed,
    rng,
    clock: -COUNTDOWN,
    racers,
    control: { ring: 0.3, holdTime: 0, down: false, streak: 0, presses: 0, downTime: 0, skiTime: 0, perfect: 0, good: 0, early: 0, fumbles: 0, autos: 0 },
    events: [],
    standingWind,
    done: false,
  }
}

function makeRacer(id: number, bib: number, name: string, player: boolean, grid: { s: number; lane: number }, pace: Pace): Racer {
  return { id, bib, name, player, motion: newMotion(grid.lane), stage: 0, s: grid.s, penaltyLeft: 0, finishTime: null, hits: 0, range: null, splits: {}, pace, stride: 0, lastPush: 0, drafting: false, cleanBouts: 0, pacing: 0, bouts: [] }
}

export const player = (race: Race): Racer => race.racers[0]

/** One fixed step. Events of this step are appended to race.events (the caller clears them). */
export function stepRace(race: Race, input: Input, dt: number): void {
  const wasCounting = race.clock < 0
  race.clock += dt
  if (race.clock < 0) return
  if (wasCounting) race.events.push({ type: 'go' })
  for (const r of race.racers) {
    if (r.stage === FINISHED) continue
    if (r.player) stepPlayer(race, r, input, dt)
    else stepRival(race, r, dt)
    split(race, r)
  }
  if (player(race).stage === FINISHED) race.done = true
}

function stepPlayer(race: Race, r: Racer, input: Input, dt: number): void {
  const c = race.control
  c.down = input.down
  if (input.pressed) c.presses++
  if (input.down) c.downTime += dt
  if (isRange(r.stage)) {
    rangeStep(race, r, dt, input)
    return
  }
  c.skiTime += dt
  const m = r.motion
  if (input.swipe !== 0 && isLap(r.stage)) {
    const lane = Math.max(LANES[0], Math.min(LANES[2], m.lane + input.swipe))
    if (lane !== m.lane) {
      m.lane = lane
      race.events.push({ type: 'lane', lane })
    }
  }
  const grade = isPenalty(r.stage) ? 0 : gradeAt(r.s)
  const period = ringPeriod(grade)
  c.ring += dt / period
  if (input.pressed) {
    c.holdTime = 0
    if (c.ring < RING.fumble) {
      c.fumbles++
      c.streak = 0
      m.hr = Math.min(HEART.max, m.hr + HEART.fumble)
      m.v *= 0.985
      race.events.push({ type: 'fumble' })
    } else {
      const quality = c.ring < RING.good ? 'early' : c.ring < RING.perfect ? 'good' : 'perfect'
      c[quality]++
      c.streak = quality === 'perfect' ? c.streak + 1 : quality === 'good' ? c.streak : 0
      const bonus = quality === 'perfect' ? STREAK.step * Math.min(STREAK.max, c.streak - 1) : 0
      push(race, r, QUALITY[quality] + bonus, period, quality)
      c.ring = 0
    }
  }
  if (input.down) {
    c.holdTime += dt
    if (c.holdTime >= HOLD_AFTER) {
      m.tuck = grade < -0.025
      if (!m.tuck && c.ring >= 1) {
        c.autos++
        c.streak = 0
        push(race, r, AUTO_QUALITY, period, 'auto')
        c.ring = 0
      }
    }
  } else {
    c.holdTime = 0
    m.tuck = false
  }
  if (c.ring > RING.late) {
    c.ring -= 1
    c.streak = 0
  }
  r.stride = m.tuck ? r.stride : Math.min(1, c.ring)
  steerAround(race, r, PASS_GAP)
  move(race, r, grade, dt)
}

function push(race: Race, r: Racer, q: number, period: number, quality: 'perfect' | 'good' | 'early' | 'auto'): void {
  const m = r.motion
  const power = q * legs(m)
  m.effort += pushEffort(power, period)
  m.v += 0.12 * power
  r.lastPush = q
  race.events.push({ type: 'push', racer: r.id, quality })
}

function stepRival(race: Race, r: Racer, dt: number): void {
  if (isRange(r.stage)) {
    rangeStep(race, r, dt, NO_INPUT)
    return
  }
  const m = r.motion
  const grade = isPenalty(r.stage) ? 0 : gradeAt(r.s)
  const kick = r.stage === 6 ? r.pace.kick : 0
  m.tuck = grade < -0.025
  const want = m.tuck ? 0 : (grade > 0.01 ? r.pace.climb : r.pace.flat) + kick
  r.pacing += (want - r.pacing) * (1 - Math.exp(-dt / 0.8))
  // Rivals ski a smooth effort (no individual pushes); undo the leak stepMotion applies.
  m.effort = (r.pacing * legs(m)) / Math.exp(-dt / EFFORT_TAU)
  r.stride = (r.stride + dt / ringPeriod(grade)) % 1
  steerAround(race, r, 2.6)
  move(race, r, grade, dt)
}

/** Held up behind someone in the groove: step out into a free groove (the player gets this as an assist). */
function steerAround(race: Race, r: Racer, within: number): void {
  const m = r.motion
  if (!isLap(r.stage) || m.lane !== m.laneX) return
  const ahead = nearestAhead(race, r, m.lane)
  if (!ahead || ahead.gap > within || ahead.racer.motion.v > m.v + 0.4) return
  const free = [m.lane - 1, m.lane + 1].filter((l) => l >= LANES[0] && l <= LANES[2]).find((l) => (nearestAhead(race, r, l)?.gap ?? 99) > 4 && !occupiedBeside(race, r, l))
  if (free === undefined) return
  m.lane = free
  if (r.player) race.events.push({ type: 'lane', lane: free })
}

export function occupiedBeside(race: Race, r: Racer, lane: number): boolean {
  return race.racers.some((o) => o !== r && o.stage === r.stage && Math.abs(o.motion.laneX - lane) < 0.6 && Math.abs(o.s - r.s) < 1.6)
}

/** The nearest racer ahead in a groove on the same lap, and the gap to them in metres. */
export function nearestAhead(race: Race, r: Racer, lane: number): { racer: Racer; gap: number } | null {
  let best: { racer: Racer; gap: number } | null = null
  for (const o of race.racers) {
    if (o === r || o.stage !== r.stage || !isLap(o.stage)) continue
    if (Math.abs(o.motion.laneX - lane) > 0.5) continue
    const gap = o.s - r.s
    if (gap > 0 && (!best || gap < best.gap)) best = { racer: o, gap }
  }
  return best
}

function move(race: Race, r: Racer, grade: number, dt: number): void {
  const m = r.motion
  let draft = 1
  let heartLoad = 1
  r.drafting = false
  const ahead = isLap(r.stage) ? nearestAhead(race, r, m.laneX) : null
  if (ahead && ahead.gap >= DRAFT.min && ahead.gap <= DRAFT.max) {
    draft = DRAFT.speed
    heartLoad = DRAFT.heart
    r.drafting = true
  }
  stepMotion(m, grade, dt, draft, heartLoad)
  r.s += m.v * dt
  if (isLap(r.stage) && r.s >= LAP_LENGTH) {
    if (r.stage === 6) {
      r.stage = FINISHED
      r.finishTime = race.clock - (r.s - LAP_LENGTH) / Math.max(0.1, m.v)
      race.events.push({ type: 'finish', racer: r.id })
    } else {
      r.stage += 1
      r.s = LAP_LENGTH
      const posture: Posture = r.stage === 1 ? 'prone' : 'standing'
      r.range = { bout: newBout(posture, posture === 'prone' ? 0 : race.standingWind), step: 'approach', timer: RANGE.approach, arriveHr: m.hr, nextShot: r.pace.shotTime }
    }
    race.events.push({ type: 'stage', racer: r.id, stage: r.stage })
  } else if (isPenalty(r.stage) && r.s >= r.penaltyLeft) {
    r.stage += 1
    r.s = 0
    r.penaltyLeft = 0
    race.events.push({ type: 'stage', racer: r.id, stage: r.stage })
  }
}

function rangeStep(race: Race, r: Racer, dt: number, input: Input): void {
  const visit = r.range!
  const m = r.motion
  stepRest(m, dt)
  m.v = visit.step === 'approach' ? m.v * Math.exp(-dt * 2.2) : 0
  m.tuck = false
  const beat = stepBout(visit.bout, m.hr, dt, race.rng)
  if (beat && r.player && visit.step === 'shoot') race.events.push({ type: 'beat' })
  visit.timer -= dt
  if (visit.step === 'approach' && visit.timer <= 0) {
    visit.step = 'setup'
    visit.timer = RANGE.setup
  } else if (visit.step === 'setup' && visit.timer <= 0) {
    visit.step = 'shoot'
  } else if (visit.step === 'shoot') {
    if (r.player) playerShoots(race, r, visit, input)
    else rivalShoots(race, r, visit, dt)
    if (boutDone(visit.bout) && visit.bout.recoil <= 0) {
      visit.step = 'leave'
      visit.timer = RANGE.leave
      if (boutHits(visit.bout) === 5) {
        r.cleanBouts++
        race.events.push({ type: 'clean', racer: r.id })
      }
    }
  } else if (visit.step === 'leave' && visit.timer <= 0) {
    const misses = 5 - boutHits(visit.bout)
    r.hits += 5 - misses
    r.bouts.push([...visit.bout.hits])
    r.range = null
    m.v = 2.5
    if (misses > 0) {
      r.stage += 1
      r.s = 0
      r.penaltyLeft = misses * PENALTY_METRES
    } else {
      r.stage += 2
      r.s = 0
    }
    race.events.push({ type: 'stage', racer: r.id, stage: r.stage })
  }
}

function playerShoots(race: Race, r: Racer, visit: RangeVisit, input: Input): void {
  const b = visit.bout
  if (input.down) {
    b.aimX += input.aimDx * RANGE.dragScale
    b.aimY -= input.aimDy * RANGE.dragScale
    b.aimX = Math.max(-0.12, Math.min(0.12, b.aimX))
    b.aimY = Math.max(-0.12, Math.min(0.12, b.aimY))
  }
  if (canFire(b) && input.down && !b.holding && (input.pressed || b.held === 0)) b.holding = true
  if (b.holding && (input.released || !input.down)) {
    const shot = fire(b, r.motion.hr)
    race.events.push({ type: 'shot', racer: r.id, hit: shot.hit, target: shot.target, x: shot.x, y: shot.y })
  }
}

function rivalShoots(race: Race, r: Racer, visit: RangeVisit, dt: number): void {
  visit.nextShot -= dt
  if (visit.nextShot > 0 || visit.bout.recoil > 0) return
  const b = visit.bout
  const accuracy = r.pace.accuracy - (b.posture === 'standing' ? 0.08 : 0)
  const hit = race.rng() < accuracy
  const target = b.target
  b.shots.push({ x: 0, y: 0, hit, target })
  if (hit) b.hits[target] = true
  b.target = Math.min(4, b.target + 1)
  b.recoil = RANGE.recoil
  visit.nextShot = r.pace.shotTime * (0.8 + race.rng() * 0.4)
  race.events.push({ type: 'shot', racer: r.id, hit, target, x: 0, y: 0 })
}

/** Checkpoints every 25 m of a lap, for split gaps. */
function split(race: Race, r: Racer): void {
  if (!isLap(r.stage) && r.stage !== FINISHED) return
  const key = r.stage === FINISHED ? FINISHED * 20 : r.stage * 20 + Math.floor(Math.max(0, r.s) / 25)
  if (r.splits[key] === undefined) r.splits[key] = r.stage === FINISHED ? r.finishTime! : race.clock
}

/** A single number that orders racers: further along is larger. */
export function progressScore(r: Racer): number {
  if (r.stage === FINISHED) return 1e7 - (r.finishTime ?? 0)
  let within = r.s
  if (isRange(r.stage)) within = (r.range?.bout.shots.length ?? 0) * 10 + (r.range?.step === 'leave' ? 60 : 0)
  return r.stage * 1000 + within
}

export function standings(race: Race): Racer[] {
  return [...race.racers].sort((a, b) => progressScore(b) - progressScore(a))
}

export function placeOf(race: Race, r: Racer): number {
  return standings(race).indexOf(r) + 1
}

/**
 * Split gap of the player to the racer just ahead (positive, seconds behind) or, when leading, to the one
 * just behind (negative). Null until there is a shared checkpoint.
 */
export function gapToNext(race: Race): number | null {
  const order = standings(race)
  const me = player(race)
  const i = order.indexOf(me)
  const other = i > 0 ? order[i - 1] : order[1]
  if (!other) return null
  const keys = Object.keys(me.splits).map(Number)
  const shared = i > 0 ? keys.filter((k) => other.splits[k] !== undefined) : Object.keys(other.splits).map(Number).filter((k) => me.splits[k] !== undefined)
  if (shared.length === 0) return null
  const k = Math.max(...shared)
  return me.splits[k] - other.splits[k]
}

export interface Result {
  time: number
  place: number
  hits: number
  clean: number
  coins: number
  medal: 'gold' | 'silver' | 'bronze' | null
}

export function result(race: Race): Result {
  const me = player(race)
  const place = placeOf(race, me)
  const cleanBouts = me.cleanBouts
  const coins = REWARD.base + (REWARD.place[place - 1] ?? 0) + me.hits * REWARD.hit + cleanBouts * REWARD.clean
  return { time: me.finishTime ?? race.clock, place, hits: me.hits, clean: cleanBouts, coins, medal: place === 1 ? 'gold' : place === 2 ? 'silver' : place === 3 ? 'bronze' : null }
}
