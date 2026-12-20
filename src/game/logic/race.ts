import { BLOCK, COUNTDOWN, DRAFT, EFFORT_TAU, ENERGY, HEART, LANE_WIDTH, LANES, LAPS, PACE, PENALTY_METRES, RANGE, REWARD, STEER } from './config.ts'
import { seeded, type Rng } from './rng.ts'
import { boutDone, boutHits, canFire, fire, newBout, stepBout, type Bout, type Posture } from './shooting.ts'
import { legs, newMotion, stridePeriod, stepMotion, stepRest, type Motion } from './skier.ts'
import { curvatureAt, gradeAt, LAP_LENGTH } from './track.ts'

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
  /** SPRINT held (0 … 1, analogue on a stick) and the line the player steers to (groove units). */
  sprint: number
  laneTarget: number
  /** 0 … 1: spent by sprinting, refilled by cruising, tucking and the range. */
  energy: number
  /** Ran the tank dry: no sprint and a slower cruise until the energy is back above ENERGY.recover. */
  exhausted: boolean
  down: boolean
  /** First race: the gun has gone but nobody moves until the player first touches. */
  waiting: boolean
  /** Blocked by someone on the line ahead (the HUD and the view show contact). */
  blocked: boolean
  /** Stats for the kill criteria. */
  presses: number
  sprintTime: number
  skiTime: number
  bumps: number
}

export type RaceEvent =
  | { type: 'push'; racer: number }
  | { type: 'bump'; racer: number }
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
  /** Finger / button down (the range: hold the breath, release to fire; the first race's start). */
  down: boolean
  pressed: boolean
  released: boolean
  /** Steering: a rate (−1 … 1, keys and sticks) and a direct shift of the line in groove units (a thumb drag). */
  steer: number
  steerBy: number
  /** SPRINT (0 … 1). */
  sprint: number
  /** Drag this step in CSS pixels (aiming on the range). */
  aimDx: number
  aimDy: number
}

export const NO_INPUT: Input = { down: false, pressed: false, released: false, steer: 0, steerBy: 0, sprint: 0, aimDx: 0, aimDy: 0 }

/** Rivals' effort scale (tuned with tools/sim.ts so good play wins about a third of the races). */
export const RIVAL_PACE = 1.4

const RIVALS: { name: string; bib: number; pace: Pace }[] = [
  { name: 'Strenn', bib: 3, pace: { flat: 0.95 * RIVAL_PACE, climb: 0.9 * RIVAL_PACE, kick: 0.06, accuracy: 0.84, shotTime: 2.3 } },
  { name: 'Vellar', bib: 5, pace: { flat: 0.86 * RIVAL_PACE, climb: 0.84 * RIVAL_PACE, kick: 0.04, accuracy: 0.95, shotTime: 2.8 } },
  { name: 'Okko', bib: 9, pace: { flat: 0.92 * RIVAL_PACE, climb: 0.86 * RIVAL_PACE, kick: 0.1, accuracy: 0.76, shotTime: 2.0 } },
  { name: 'Marien', bib: 11, pace: { flat: 0.84 * RIVAL_PACE, climb: 0.8 * RIVAL_PACE, kick: 0.05, accuracy: 0.90, shotTime: 2.5 } },
  { name: 'Talvi', bib: 14, pace: { flat: 0.78 * RIVAL_PACE, climb: 0.74 * RIVAL_PACE, kick: 0.08, accuracy: 0.82, shotTime: 2.6 } },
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

export interface RaceOptions {
  /** The first race: after the countdown everyone waits on the line until the player touches. */
  waitForHold?: boolean
  rivals?: number
}

export function newRace(seed: number, options: RaceOptions = {}): Race {
  const rivals = options.rivals ?? RIVALS.length
  const rng = seeded(seed)
  const player: Racer = makeRacer(0, 7, 'You', true, PLAYER_GRID, { flat: 0, climb: 0, kick: 0, accuracy: 0, shotTime: 0 })
  const racers = [player, ...RIVALS.slice(0, rivals).map((r, i) => makeRacer(i + 1, r.bib, r.name, false, GRID[i], r.pace))]
  const standingWind = (rng() < 0.5 ? -1 : 1) * (1 + Math.floor(rng() * 2))
  return {
    seed,
    rng,
    clock: -COUNTDOWN,
    racers,
    control: { sprint: 0, laneTarget: PLAYER_GRID.lane, energy: 1, exhausted: false, down: false, waiting: options.waitForHold ?? false, blocked: false, presses: 0, sprintTime: 0, skiTime: 0, bumps: 0 },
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
  const c = race.control
  if (c.waiting && race.clock >= 0) {
    // First race: the clock holds at the gun until the player's first hold.
    if (!input.down) return
    c.waiting = false
  }
  const wasCounting = race.clock < 0
  race.clock += dt
  if (race.clock < 0) return
  if (wasCounting) {
    race.events.push({ type: 'go' })
    if (c.waiting) {
      race.clock = 0
      return
    }
  }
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
  if (isRange(r.stage)) {
    c.energy = Math.min(1, c.energy + ENERGY.rangeRegen * dt)
    c.sprint = 0
    rangeStep(race, r, dt, input)
    return
  }
  c.skiTime += dt
  const m = r.motion
  // Steering: the line moves with the thumb (or at a rate with keys and sticks).
  if (isLap(r.stage)) {
    c.laneTarget = Math.max(-STEER.max, Math.min(STEER.max, c.laneTarget + input.steerBy + input.steer * STEER.rate * dt))
    m.lane = c.laneTarget
  } else m.lane = c.laneTarget = 0
  const grade = isPenalty(r.stage) ? 0 : gradeAt(r.s)
  // Sprint, as far as the energy goes; it drains faster uphill and refills while cruising or tucking.
  if (c.energy <= ENERGY.low) c.exhausted = true
  else if (c.energy >= ENERGY.recover) c.exhausted = false
  const sprint = c.exhausted ? 0 : Math.max(0, Math.min(1, input.sprint))
  c.sprint = sprint
  if (sprint > 0) c.sprintTime += dt * sprint
  const descent = grade < -0.025
  m.tuck = descent && sprint < 0.3
  const drain = (sprint / ENERGY.drain) * (1 + ENERGY.climbDrain * Math.max(0, grade) * 10)
  c.energy = Math.max(0, Math.min(1, c.energy - drain * dt + (sprint > 0 ? 0 : m.tuck ? ENERGY.tuckRegen : ENERGY.regen) * dt))
  const want = m.tuck ? 0 : c.exhausted ? PACE.cruise * PACE.empty : PACE.cruise + sprint * (PACE.sprint - PACE.cruise)
  r.pacing += (want - r.pacing) * (1 - Math.exp(-dt / PACE.tau))
  // The pace is held smoothly (no single pushes); undo the leak stepMotion applies.
  m.effort = (r.pacing * legs(m)) / Math.exp(-dt / EFFORT_TAU)
  const before = r.stride
  r.stride = m.tuck ? r.stride : (r.stride + dt / stridePeriod(grade)) % 1
  if (r.stride < before) race.events.push({ type: 'push', racer: r.id })
  move(race, r, grade, dt)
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
  // Rivals manage their heart too: they ease off before the red zone, like a sensible racer.
  const easing = m.hr > HEART.red - 5 ? 0.75 : 1
  const want = m.tuck ? 0 : ((grade > 0.01 ? r.pace.climb : r.pace.flat) + kick) * easing
  r.pacing += (want - r.pacing) * (1 - Math.exp(-dt / 0.8))
  // Rivals ski a smooth effort (no individual pushes); undo the leak stepMotion applies.
  m.effort = (r.pacing * legs(m)) / Math.exp(-dt / EFFORT_TAU)
  r.stride = (r.stride + dt / stridePeriod(grade)) % 1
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

/** The racer right ahead on the same line (closer than BLOCK.gap), if any. */
function blocker(race: Race, r: Racer): Racer | null {
  for (const o of race.racers) {
    if (o === r || o.stage !== r.stage) continue
    const gap = o.s - r.s
    if (gap > 0 && gap < BLOCK.gap && Math.abs(o.motion.laneX - r.motion.laneX) < BLOCK.width) return o
  }
  return null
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
  // Contact: someone on your line just ahead holds you to their speed; running into them costs a little.
  const block = isLap(r.stage) ? blocker(race, r) : null
  const wasBlocked = r.player && race.control.blocked
  if (r.player) race.control.blocked = block !== null
  if (block && m.v > block.motion.v) {
    if (r.player && !wasBlocked && m.v - block.motion.v > 0.6) {
      m.v *= BLOCK.bump
      race.control.bumps++
      race.events.push({ type: 'bump', racer: r.id })
    }
    m.v = Math.min(m.v, block.motion.v)
  }
  // The inside of a curve is shorter: progress along the centre line grows as the line cuts the corner.
  const offset = isLap(r.stage) ? m.laneX * LANE_WIDTH : 0
  r.s += (m.v * dt) / Math.max(0.85, 1 - curvatureAt(r.s) * offset)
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
