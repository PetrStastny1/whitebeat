/** Tuning in one place. Units: metres, seconds, metres per second, beats per minute. */

/** Logic runs on a fixed step so a seed and an input stream replay exactly. */
export const STEP = 1 / 60

/** The sprint: three laps of one stadium loop, prone after lap 1, standing after lap 2. */
export const LAPS = 3
export const COUNTDOWN = 3
/** Penalty loop per miss (a flat oval beside the stadium). */
export const PENALTY_METRES = 48

/** Lanes: three classic grooves side by side. */
export const LANES = [-1, 0, 1] as const
export const LANE_WIDTH = 1.5
/** Seconds to slide from one groove to the next. */
export const LANE_SHIFT = 0.32

/**
 * Skiing runs by itself: the skier keeps a sustainable pace that follows the terrain (shorter strides uphill,
 * a tuck downhill). The player steers across the track (the line: overtaking, drafting, the inside of curves)
 * and holds SPRINT for more pace, paid in energy and heart rate. Stride period on the flat; shorter uphill,
 * longer downhill.
 */
export const STRIDE = { flat: 0.66, uphill: 0.54, downhill: 0.8 } as const
/** Effort: the cruise the skier holds alone, and the effort at full sprint. */
export const PACE = { cruise: 0.69, sprint: 1.21, tau: 0.55, empty: 0.72 } as const
/** Energy 0 … 1: a full sprint empties it in `drain` seconds on the flat (faster uphill), cruising refills it;
 * running it dry means no sprint and a slower cruise (PACE.empty) until it is back at `recover`. */
export const ENERGY = { drain: 9, climbDrain: 2.2, regen: 0.03, tuckRegen: 0.07, rangeRegen: 0.12, low: 0.02, recover: 0.4 } as const
/** Steering: lateral range of the line (groove units, ±), and the rate of a full stick or key. */
export const STEER = { max: 1.35, rate: 2.4 } as const
/** Contact: closer than this behind someone on the same line blocks you (a bump costs a little speed). */
export const BLOCK = { gap: 1.25, width: 0.62, bump: 0.96 } as const

/**
 * Speed model (arcade, readable): the skier's effort is a leaky average of push quality (1 = perfect every
 * ring, 0 = no pushes), and speed eases towards a target that follows effort, the gradient and the tuck.
 */
export const EFFORT_TAU = 1.1
export const SPEED = {
  /** With no input the skier still moves at an easy recovery pace (never stops, B2 of the critique). */
  rest: 3.4,
  /** Added on the flat at effort 1. */
  push: 6.4,
  /** Uphill slows the target by this factor per unit gradient. */
  climb: 4.6,
  /** Downhill: gliding pace at gradient g is downBase + down × |g| (tuck) or × uprightShare (upright). */
  downBase: 7.4,
  down: 72,
  uprightShare: 0.55,
  /** Ease time constants towards the target: speeding up and slowing down (momentum). */
  accelTau: 1.15,
  brakeTau: 2.2,
} as const
/** Drafting: in a rival's groove, this close behind. */
export const DRAFT = { min: 0.9, max: 7.5, speed: 1.05, heart: 0.72 } as const
/** Closer than this behind someone slower in your groove: step out into a free groove (assist; nobody is ever held up). */
export const PASS_GAP = 1.6

export const HEART = {
  start: 112,
  floor: 82,
  max: 200,
  /** Target bpm = base + perLoad × load, where load is effort weighted by the gradient. */
  base: 95,
  perLoad: 81,
  climbLoad: 4,
  riseTau: 3.2,
  fallTau: 5.5,
  /** Recovery on the range mat (standing still, breathing). */
  rangeFloor: 96,
  rangeTau: 12,
  red: 178,
  /** Seconds in the red before the legs go acid, and the push left then. */
  acidAfter: 2,
  acidPush: 0.5,
  /** Zones for the HUD band (calm < race < red). */
  calm: 140,
} as const

/** The range. */
export const RANGE = {
  /** Skiing onto the mat and getting into position, then off it again. */
  approach: 1.6,
  setup: 1.1,
  leave: 1.2,
  /** After a shot the rifle settles on the next target. */
  recoil: 0.42,
  /** Target centres 0.25 m apart on the board (metres at the board). */
  spacing: 0.25,
  /** Hit radius: prone 45 mm, standing 115 mm (the real biathlon zones). */
  proneRadius: 0.0225,
  standingRadius: 0.0575,
  /** Breathing figure-eight amplitude at hr 150, before the posture factor. */
  sway: 0.06,
  /** The heartbeat kick: amplitude (× sway) and how fast it settles. */
  kick: 1.9,
  kickTau: 0.11,
  /** Posture: prone is steadier, standing sways more and feels more wind. */
  prone: { sway: 0.32, wind: 0.6 },
  standing: { sway: 1.6, wind: 1.3 },
  /** Holding the breath: the sway shrinks to `low` over `settle`, holds until `hold`, then grows to `high` by `burst`. */
  breath: { settle: 0.9, low: 0.4, hold: 3.6, high: 1.9, burst: 6.5 },
  /** One wind click moves the shot this far at the board. */
  click: 0.011,
  /** Metres at the board per CSS pixel of drag. */
  dragScale: 0.00042,
} as const

/** Reward: coins for the place, the hits and a clean bout. */
export const REWARD = { base: 20, place: [60, 40, 28, 18, 12, 8], hit: 4, clean: 15 } as const
