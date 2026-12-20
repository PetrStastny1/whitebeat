import {
  BufferGeometry,
  Float32BufferAttribute,
  HalfFloatType,
  LinearFilter,
  Mesh,
  OrthographicCamera,
  Scene,
  ShaderMaterial,
  Vector2,
  WebGLRenderTarget,
  type Camera,
  type WebGLRenderer,
} from 'three'

/**
 * A cheap post chain for the high-quality preset: the scene renders into an MSAA half-float target, a soft
 * threshold bright pass goes to quarter resolution, a separable blur runs there and once more at an eighth, and
 * one composite pass adds the bloom, tone maps (ACES), grades (contrast, saturation, cool shadows / warm
 * highlights), vignettes, adds the scope's lens edge, dithers and writes sRGB. Six full-screen passes in all,
 * four of them at ≤ 1/4 resolution.
 */

const QUAD = (() => {
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3))
  g.setAttribute('uv', new Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2))
  return g
})()

const VERT = `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`

function pass(fragmentShader: string, uniforms: Record<string, { value: unknown }>): Mesh<BufferGeometry, ShaderMaterial> {
  const m = new Mesh(QUAD, new ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false }))
  m.frustumCulled = false
  return m
}

function target(w: number, h: number, samples = 0): WebGLRenderTarget {
  return new WebGLRenderTarget(w, h, { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: samples > 0, samples })
}

export class Post {
  private scene: WebGLRenderTarget
  private q1: WebGLRenderTarget
  private q2: WebGLRenderTarget
  private e1: WebGLRenderTarget
  private e2: WebGLRenderTarget
  private readonly quadScene = new Scene()
  private readonly quadCam = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private readonly bright: Mesh<BufferGeometry, ShaderMaterial>
  private readonly blur: Mesh<BufferGeometry, ShaderMaterial>
  private readonly composite: Mesh<BufferGeometry, ShaderMaterial>
  /** 0 … 1: how far the view is in the scope (lens edge and darker surround). */
  scope = 0
  /** Bloom passes on (off at lower adaptive levels: the chain still gives MSAA and the grade). */
  bloom = true

  constructor() {
    this.scene = target(2, 2, 4)
    this.q1 = target(1, 1)
    this.q2 = target(1, 1)
    this.e1 = target(1, 1)
    this.e2 = target(1, 1)
    this.bright = pass(
      `uniform sampler2D src; uniform vec2 texel; varying vec2 vUv;
      void main() {
        vec3 c = vec3(0.0);
        c += texture2D(src, vUv + texel * vec2(-1.0, -1.0)).rgb;
        c += texture2D(src, vUv + texel * vec2(1.0, -1.0)).rgb;
        c += texture2D(src, vUv + texel * vec2(-1.0, 1.0)).rgb;
        c += texture2D(src, vUv + texel * vec2(1.0, 1.0)).rgb;
        c *= 0.25;
        float l = max(c.r, max(c.g, c.b));
        float k = smoothstep(0.85, 2.2, l);
        gl_FragColor = vec4(c * k, 1.0);
      }`,
      { src: { value: null }, texel: { value: new Vector2() } },
    )
    this.blur = pass(
      `uniform sampler2D src; uniform vec2 dir; varying vec2 vUv;
      void main() {
        vec3 c = texture2D(src, vUv).rgb * 0.227;
        c += (texture2D(src, vUv + dir * 1.385).rgb + texture2D(src, vUv - dir * 1.385).rgb) * 0.316;
        c += (texture2D(src, vUv + dir * 3.231).rgb + texture2D(src, vUv - dir * 3.231).rgb) * 0.070;
        gl_FragColor = vec4(c, 1.0);
      }`,
      { src: { value: null }, dir: { value: new Vector2() } },
    )
    this.composite = pass(
      `uniform sampler2D src; uniform sampler2D glowA; uniform sampler2D glowB; uniform float exposure; uniform float scope; uniform float bloomOn; uniform vec2 aspect; uniform vec2 texel;
      varying vec2 vUv;
      vec3 wbFit(vec3 v) { vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081; return a / b; }
      vec3 aces(vec3 color) {
        const mat3 inM = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
        const mat3 outM = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
        color *= exposure / 0.6;
        color = outM * wbFit(inM * color);
        return clamp(color, 0.0, 1.0);
      }
      vec3 toSRGB(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
      void main() {
        vec2 d = (vUv - 0.5) * aspect;
        float r = length(d);
        // The scope's lens: a slight chromatic fringe towards its rim.
        vec2 shift = d * scope * 0.0015;
        vec3 c = vec3(texture2D(src, vUv + shift).r, texture2D(src, vUv).g, texture2D(src, vUv - shift).b);
        // Sharpen (unsharp mask on the four neighbours): crisp needles, flags and corduroy, like the reference.
        // (in display range, after the tone curve, so the sun and other HDR highlights cannot ring)
        vec3 nb = aces(texture2D(src, vUv + vec2(texel.x, 0.0)).rgb) + aces(texture2D(src, vUv - vec2(texel.x, 0.0)).rgb) + aces(texture2D(src, vUv + vec2(0.0, texel.y)).rgb) + aces(texture2D(src, vUv - vec2(0.0, texel.y)).rgb);
        vec3 sharp = aces(c);
        if (bloomOn > 0.5) c += texture2D(glowA, vUv).rgb * 0.3 + texture2D(glowB, vUv).rgb * 0.22;
        c = aces(c);
        c = clamp(c + (sharp - nb * 0.25) * 0.5 * (1.0 - scope), 0.0, 1.0);
        float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
        // Grade: vibrance (muted colours gain most), an S-curve for crisp contrast, cool shadows, warm-white highlights.
        float sat = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
        c = mix(vec3(luma), c, 1.1 + 0.22 * (1.0 - sat));
        c = clamp(c, 0.0, 1.0);
        c = mix(c, c * c * (3.0 - 2.0 * c), 0.35);
        c += vec3(-0.012, 0.0, 0.022) * (1.0 - smoothstep(0.0, 0.55, luma));
        c += vec3(0.012, 0.006, -0.008) * smoothstep(0.55, 1.0, luma);
        c *= mix(1.0, 1.0 - smoothstep(0.35, 0.95, r) * 0.32, 1.0);
        c = clamp(c, 0.0, 1.0);
        c = toSRGB(c);
        c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
        gl_FragColor = vec4(c, 1.0);
      }`,
      { src: { value: null }, glowA: { value: null }, glowB: { value: null }, exposure: { value: 1 }, scope: { value: 0 }, bloomOn: { value: 1 }, aspect: { value: new Vector2(1, 1) }, texel: { value: new Vector2(1, 1) } },
    )
    this.quadScene.add(this.bright)
  }

  setSize(w: number, h: number, exposure: number): void {
    const W = Math.max(1, Math.round(w))
    const H = Math.max(1, Math.round(h))
    this.scene.setSize(W, H)
    this.q1.setSize(Math.ceil(W / 4), Math.ceil(H / 4))
    this.q2.setSize(Math.ceil(W / 4), Math.ceil(H / 4))
    this.e1.setSize(Math.ceil(W / 8), Math.ceil(H / 8))
    this.e2.setSize(Math.ceil(W / 8), Math.ceil(H / 8))
    this.composite.material.uniforms.exposure.value = exposure
    this.composite.material.uniforms.texel.value.set(1 / W, 1 / H)
    this.composite.material.uniforms.aspect.value.set(W / Math.max(W, H), H / Math.max(W, H)).multiplyScalar(1.4)
  }

  private run(renderer: WebGLRenderer, mesh: Mesh<BufferGeometry, ShaderMaterial>, to: WebGLRenderTarget | null): void {
    this.quadScene.children[0] = mesh
    renderer.setRenderTarget(to)
    renderer.render(this.quadScene, this.quadCam)
  }

  render(renderer: WebGLRenderer, scene: Scene, camera: Camera): void {
    renderer.setRenderTarget(this.scene)
    renderer.render(scene, camera)
    const c = this.composite.material.uniforms
    c.src.value = this.scene.texture
    c.scope.value = this.scope
    c.bloomOn.value = this.bloom ? 1 : 0
    if (!this.bloom) {
      this.run(renderer, this.composite, null)
      return
    }
    const b = this.bright.material.uniforms
    b.src.value = this.scene.texture
    b.texel.value.set(1 / this.scene.width, 1 / this.scene.height)
    this.run(renderer, this.bright, this.q1)
    const u = this.blur.material.uniforms
    u.src.value = this.q1.texture
    u.dir.value.set(1 / this.q1.width, 0)
    this.run(renderer, this.blur, this.q2)
    u.src.value = this.q2.texture
    u.dir.value.set(0, 1 / this.q1.height)
    this.run(renderer, this.blur, this.q1)
    u.src.value = this.q1.texture
    u.dir.value.set(2 / this.q1.width, 0)
    this.run(renderer, this.blur, this.e1)
    u.src.value = this.e1.texture
    u.dir.value.set(0, 1 / this.e1.height)
    this.run(renderer, this.blur, this.e2)
    c.glowA.value = this.q1.texture
    c.glowB.value = this.e2.texture
    this.run(renderer, this.composite, null)
  }

  dispose(): void {
    for (const t of [this.scene, this.q1, this.q2, this.e1, this.e2]) t.dispose()
  }
}
