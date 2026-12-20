import { LANE_WIDTH } from '../logic/config.ts'
import { heightAt, LAP_LENGTH, planAt } from '../logic/track.ts'

/**
 * Where things stand in the world (metres, y up). The stadium straight runs along +x at z ≈ 0 with the
 * start/finish arch at x = 0; the loop goes off into the forest towards -z. The range lies south of the
 * straight: mats in a row at z = MAT_Z, the target boards 50 m further at z = BOARD_Z, shooters face +z.
 */

/** The race's heights are gentle; the scene shows them a little steeper so climbs and descents read. */
export const VERT = 1.9

export const MAT_Z = 7
export const BOARD_Z = 57
export const BOARD_Y = 0.95
export const MAT_SPACING = 2.3
/** Mat (and board) x for a racer slot: the range lies just past the arch, so skiers turn off into it. */
export const matX = (slot: number): number => 6.4 + slot * MAT_SPACING
export const RANGE_X = matX(2.5)

/** The penalty oval, south-west of the arch. */
export const PENALTY = { x: -9.5, z: 10, rx: 8, rz: 3.4 } as const

export interface Pose2 {
  x: number
  y: number
  z: number
  /** Heading: the direction of travel as an angle in the xz plane (atan2(dz, dx)). */
  yaw: number
}

/** A point on the track at s with a lateral offset in groove units (+ = right of travel). */
export function trackPoint(s: number, laneX: number): Pose2 {
  const p = planAt(s)
  // Right of travel when heading (dx, dz) is (-dz, dx) rotated… with y up and heading +x, right is +z.
  const ox = -p.dz * laneX * LANE_WIDTH
  const oz = p.dx * laneX * LANE_WIDTH
  return { x: p.x + ox, y: heightAt(s) * VERT, z: p.z + oz, yaw: Math.atan2(p.dz, p.dx) }
}

/** A point on the penalty oval after `metres` of it (one loop is drawn for any loop length). */
export function penaltyPoint(metres: number, loop: number): Pose2 {
  const a = (metres / loop) * Math.PI * 2 - Math.PI / 2
  const x = PENALTY.x + Math.cos(a) * PENALTY.rx
  const z = PENALTY.z + Math.sin(a) * PENALTY.rz
  const dx = -Math.sin(a) * PENALTY.rx
  const dz = Math.cos(a) * PENALTY.rz
  return { x, y: 0, z, yaw: Math.atan2(dz, dx) }
}

/** Samples of the track centre line, for the terrain and the forest. */
export const TRACK_SAMPLES: { x: number; z: number; y: number }[] = Array.from({ length: 600 }, (_, i) => {
  const s = (i / 600) * LAP_LENGTH
  const p = planAt(s)
  return { x: p.x, z: p.z, y: heightAt(s) * VERT }
})

/** Distance to the track centre line and the track height there. */
export function nearTrack(x: number, z: number): { d: number; y: number } {
  let best = Infinity
  let y = 0
  for (const p of TRACK_SAMPLES) {
    const d = (p.x - x) ** 2 + (p.z - z) ** 2
    if (d < best) {
      best = d
      y = p.y
    }
  }
  return { d: Math.sqrt(best), y }
}

/** The flat stadium and range area (kept clear of trees and hills). */
export function inStadium(x: number, z: number): boolean {
  return x > -42 && x < 40 && z > -9 && z < BOARD_Z + 5 && !(z > 20 && Math.abs(x) > 18) && !(x < -32 && z < -4)
}
