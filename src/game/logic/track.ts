/**
 * One stadium loop: the gradient profile the race runs on and the plan (x, z) the scene draws. Distance `s`
 * runs 0 … LAP_LENGTH from the start line; the range sits at the end of the stadium straight.
 */

export interface Section {
  kind: 'flat' | 'climb' | 'descent'
  from: number
  to: number
  grade: number
}

/** Climbs and descents balance out so the loop closes in height. */
export const SECTIONS: readonly Section[] = [
  { kind: 'flat', from: 0, to: 30, grade: 0 },
  { kind: 'climb', from: 30, to: 90, grade: 0.07 },
  { kind: 'flat', from: 90, to: 115, grade: 0 },
  { kind: 'descent', from: 115, to: 170, grade: -0.08 },
  { kind: 'flat', from: 170, to: 195, grade: 0 },
  { kind: 'descent', from: 195, to: 225, grade: -0.05 },
  { kind: 'flat', from: 225, to: 240, grade: 0 },
  // The last climb into the stadium: arrive hot, or ease off and shoot calmer.
  { kind: 'climb', from: 240, to: 280, grade: 0.0425 },
  { kind: 'flat', from: 280, to: 300, grade: 0 },
]
export const LAP_LENGTH = 300
/** Grade blends between sections over this distance, so a climb never starts as a wall. */
const BLEND = 7

function rawGrade(s: number): number {
  const x = ((s % LAP_LENGTH) + LAP_LENGTH) % LAP_LENGTH
  for (const sec of SECTIONS) if (x < sec.to) return sec.grade
  return 0
}

/** The gradient under the skis at s (rise per metre), smoothed between sections. */
export function gradeAt(s: number): number {
  let sum = 0
  const n = 6
  for (let i = 0; i <= n; i++) sum += rawGrade(s - BLEND / 2 + (BLEND * i) / n)
  return sum / (n + 1)
}

export function sectionAt(s: number): Section {
  const x = ((s % LAP_LENGTH) + LAP_LENGTH) % LAP_LENGTH
  return SECTIONS.find((sec) => x < sec.to) ?? SECTIONS[SECTIONS.length - 1]
}

const HEIGHTS: number[] = (() => {
  const out = [0]
  for (let i = 1; i <= LAP_LENGTH; i++) out.push(out[i - 1] + gradeAt(i - 0.5))
  return out
})()

/** Height of the track above the start line at s. */
export function heightAt(s: number): number {
  const x = ((s % LAP_LENGTH) + LAP_LENGTH) % LAP_LENGTH
  const i = Math.floor(x)
  const f = x - i
  return HEIGHTS[i] * (1 - f) + HEIGHTS[Math.min(LAP_LENGTH, i + 1)] * f
}

/**
 * The plan: a rounded loop with a long straight through the stadium (along +x at z = 0, start at x = -18)
 * and a wavy back stretch through the forest. Sampled by arc length so s maps evenly onto it.
 */
const PLAN_SAMPLES = 1200
function rawPlan(u: number): { x: number; z: number } {
  const a = u * Math.PI * 2
  const x = Math.sin(a) * 58 + Math.sin(a * 2) * 6
  // (1 - cos a) raised to a power flattens the bottom of the loop into the stadium straight.
  const z = Math.pow((1 - Math.cos(a)) / 2, 1.5) * 70 + Math.sin(a * 3) * 4 * Math.sin(a / 2)
  return { x, z: -z }
}

const PLAN: { x: number; z: number; s: number }[] = (() => {
  const pts: { x: number; z: number; s: number }[] = []
  let len = 0
  let prev = rawPlan(0)
  for (let i = 0; i <= PLAN_SAMPLES; i++) {
    const p = rawPlan(i / PLAN_SAMPLES)
    len += Math.hypot(p.x - prev.x, p.z - prev.z)
    pts.push({ ...p, s: len })
    prev = p
  }
  const k = LAP_LENGTH / len
  return pts.map((p) => ({ x: p.x * k, z: p.z * k, s: p.s * k }))
})()

/** Point on the plan at s, with the unit heading (dx, dz) along the track. */
export function planAt(s: number): { x: number; z: number; dx: number; dz: number } {
  const x = ((s % LAP_LENGTH) + LAP_LENGTH) % LAP_LENGTH
  let lo = 0
  let hi = PLAN.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (PLAN[mid].s <= x) lo = mid
    else hi = mid
  }
  const a = PLAN[lo]
  const b = PLAN[hi]
  const f = (x - a.s) / Math.max(1e-6, b.s - a.s)
  const dx = b.x - a.x
  const dz = b.z - a.z
  const d = Math.hypot(dx, dz) || 1
  return { x: a.x + dx * f, z: a.z + dz * f, dx: dx / d, dz: dz / d }
}

/** Signed curvature of the plan at s (radians of heading per metre; + turns towards the right of travel). */
export function curvatureAt(s: number): number {
  const a = planAt(s - 1.5)
  const b = planAt(s + 1.5)
  const cross = a.dx * b.dz - a.dz * b.dx
  return Math.asin(Math.max(-1, Math.min(1, cross))) / 3
}
