import { AdditiveBlending, BufferGeometry, Color, Float32BufferAttribute, NormalBlending, Points, ShaderMaterial, Vector3 } from 'three'

/**
 * Particles in two draw calls: a pool of snow spray / breath / hit puffs simulated on the CPU, and falling
 * snow animated on the GPU round the camera (drifting with the range wind).
 */

const POOL = 700

export class Spray {
  readonly points: Points
  private readonly pos = new Float32Array(POOL * 3)
  private readonly vel = new Float32Array(POOL * 3)
  private readonly life = new Float32Array(POOL)
  private readonly max = new Float32Array(POOL)
  private readonly size = new Float32Array(POOL)
  private readonly alpha = new Float32Array(POOL)
  private readonly tint = new Float32Array(POOL * 3)
  private readonly drag = new Float32Array(POOL)
  private readonly gravity = new Float32Array(POOL)
  private next = 0
  private seed = 1

  constructor() {
    const geo = new BufferGeometry()
    geo.setAttribute('position', new Float32BufferAttribute(this.pos, 3))
    geo.setAttribute('size', new Float32BufferAttribute(this.size, 1))
    geo.setAttribute('alpha', new Float32BufferAttribute(this.alpha, 1))
    geo.setAttribute('tint', new Float32BufferAttribute(this.tint, 3))
    const material = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: NormalBlending,
      uniforms: { scale: { value: 600 } },
      vertexShader: `attribute float size; attribute float alpha; attribute vec3 tint; uniform float scale;
        varying float vAlpha; varying vec3 vTint;
        void main() { vAlpha = alpha; vTint = tint; vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = size * scale / max(0.5, -mv.z); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying float vAlpha; varying vec3 vTint;
        void main() { vec2 d = gl_PointCoord - 0.5; float r = dot(d, d) * 4.0; if (r > 1.0) discard;
          gl_FragColor = vec4(vTint, vAlpha * (1.0 - r)); }`,
    })
    this.points = new Points(geo, material)
    this.points.frustumCulled = false
  }

  private rand(): number {
    this.seed = (this.seed * 16807) % 2147483647
    return this.seed / 2147483647
  }

  /** Emit n particles at p with velocity v ± spread; size in metres, life in seconds. */
  emit(p: Vector3, v: Vector3, n: number, spread: number, size: number, life: number, colour = WHITE, gravity = 6, drag = 2.5): void {
    for (let k = 0; k < n; k++) {
      const i = this.next
      this.next = (this.next + 1) % POOL
      this.pos.set([p.x + (this.rand() - 0.5) * 0.2, p.y + this.rand() * 0.05, p.z + (this.rand() - 0.5) * 0.2], i * 3)
      this.vel.set([v.x + (this.rand() - 0.5) * spread, v.y + this.rand() * spread * 0.8, v.z + (this.rand() - 0.5) * spread], i * 3)
      this.life[i] = this.max[i] = life * (0.7 + this.rand() * 0.6)
      this.size[i] = size * (0.6 + this.rand() * 0.8)
      this.tint.set([colour.r, colour.g, colour.b], i * 3)
      this.gravity[i] = gravity
      this.drag[i] = drag
    }
  }

  update(dt: number): void {
    for (let i = 0; i < POOL; i++) {
      if (this.life[i] <= 0) {
        this.alpha[i] = 0
        continue
      }
      this.life[i] -= dt
      const f = Math.exp(-dt * this.drag[i])
      this.vel[i * 3] *= f
      this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * f - this.gravity[i] * dt
      this.vel[i * 3 + 2] *= f
      this.pos[i * 3] += this.vel[i * 3] * dt
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt
      const t = this.life[i] / this.max[i]
      this.alpha[i] = Math.max(0, Math.min(1, t * 1.6)) * 0.9
    }
    const geo = this.points.geometry
    for (const name of ['position', 'size', 'alpha', 'tint']) geo.attributes[name].needsUpdate = true
  }
}

export const WHITE = new Color('#ffffff')
export const BREATH = new Color('#eef3ff')

/** Falling snow in a box round the camera; positions wrap in the shader so nothing is updated per frame. */
export function snowfall(count: number): { points: Points; uniforms: { time: { value: number }; centre: { value: Vector3 }; wind: { value: number } } } {
  const pos = new Float32Array(count * 3)
  let seed = 7
  const r = () => {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  for (let i = 0; i < count; i++) pos.set([r() * 60, r() * 30, r() * 60], i * 3)
  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3))
  const uniforms = { time: { value: 0 }, centre: { value: new Vector3() }, wind: { value: 0 } }
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms,
    vertexShader: `uniform float time; uniform vec3 centre; uniform float wind;
      varying float vFade;
      void main() {
        vec3 p = position;
        p.y = mod(p.y - time * (1.1 + fract(position.x * 7.13) * 0.8), 30.0);
        p.x = p.x + time * wind * 0.9 + sin(time * 0.8 + position.z) * 0.6;
        vec3 w = centre + mod(p - centre + vec3(30.0, 0.0, 30.0), vec3(60.0, 30.0, 60.0)) - vec3(30.0, 8.0, 30.0);
        vec4 mv = modelViewMatrix * vec4(w, 1.0);
        vFade = smoothstep(60.0, 8.0, -mv.z) * smoothstep(1.5, 4.0, -mv.z);
        gl_PointSize = (1.5 + fract(position.z * 3.7) * 2.0) * 22.0 / max(2.0, -mv.z) + 1.0;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `varying float vFade; void main() { vec2 d = gl_PointCoord - 0.5; float r = dot(d, d) * 4.0; if (r > 1.0) discard; gl_FragColor = vec4(vec3(0.95), (1.0 - r) * 0.75 * vFade); }`,
  })
  const points = new Points(geo, material)
  points.frustumCulled = false
  return { points, uniforms }
}
