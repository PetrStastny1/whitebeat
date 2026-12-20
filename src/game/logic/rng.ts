/** A seeded random source whose position can be read and set, so a saved day replays from where it stopped. */
export interface Rng {
  (): number
  state: number
}

/** Mulberry32: small, fast and deterministic, so a seed replays the same day. */
export function seeded(seed: number): Rng {
  const rng = (() => {
    rng.state = (rng.state + 0x6d2b79f5) >>> 0
    let t = rng.state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }) as Rng
  rng.state = seed >>> 0
  return rng
}
