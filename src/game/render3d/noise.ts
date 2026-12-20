/** Small deterministic 2D value noise and fBm for building the scenery (CPU side, at load). */

function hash(x: number, y: number): number {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

export function noise2(x: number, y: number): number {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const fx = x - ix
  const fy = y - iy
  const ux = fx * fx * (3 - 2 * fx)
  const uy = fy * fy * (3 - 2 * fy)
  const a = hash(ix, iy)
  const b = hash(ix + 1, iy)
  const c = hash(ix, iy + 1)
  const d = hash(ix + 1, iy + 1)
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy
}

export function fbm(x: number, y: number, octaves = 5): number {
  let sum = 0
  let amp = 0.5
  let f = 1
  for (let i = 0; i < octaves; i++) {
    sum += noise2(x * f, y * f) * amp
    f *= 2.03
    amp *= 0.5
  }
  return sum
}

/** Ridged multifractal: sharp crests, for mountain ranges. */
export function ridged(x: number, y: number, octaves = 6): number {
  let sum = 0
  let amp = 0.55
  let f = 1
  let weight = 1
  for (let i = 0; i < octaves; i++) {
    let n = 1 - Math.abs(noise2(x * f, y * f) * 2 - 1)
    n *= n
    n *= weight
    weight = Math.min(1, n * 1.6)
    sum += n * amp
    f *= 2.1
    amp *= 0.5
  }
  return sum
}

/** GLSL value noise and fBm, shared by the scene shaders. */
export const GLSL_NOISE = `
float nHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float nNoise(vec2 p) { vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(nHash(i), nHash(i + vec2(1.0, 0.0)), f.x), mix(nHash(i + vec2(0.0, 1.0)), nHash(i + vec2(1.0, 1.0)), f.x), f.y); }
float nFbm(vec2 p) { float s = 0.0; float a = 0.5; for (int i = 0; i < 4; i++) { s += nNoise(p) * a; p *= 2.07; a *= 0.5; } return s; }
`
