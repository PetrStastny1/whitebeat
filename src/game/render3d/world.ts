import {
  AdditiveBlending,
  BackSide,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  Float32BufferAttribute,
  Fog,
  Group,
  HemisphereLight,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Object3D,
  PlaneGeometry,
  Quaternion,
  RepeatWrapping,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  SRGBColorSpace,
  Sprite,
  SpriteMaterial,
  Vector3,
  type Material,
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { LANE_WIDTH } from '../logic/config.ts'
import { seeded } from '../logic/rng.ts'
import { LAP_LENGTH } from '../logic/track.ts'
import { BOARD_Y, BOARD_Z, inStadium, MAT_Z, matX, nearTrack, PENALTY, penaltyPoint, RANGE_X, trackPoint } from './layout.ts'

/**
 * The static valley: sky with a low sun, snow terrain with cold shadows and a sparkle, the groomed track with
 * its grooves, an instanced spruce forest, the stadium (arch, banners, flags, crowd stands) and the range
 * (mats, berm, target boards). Everything that moves later is returned in `World`.
 */

/** Direction towards the sun: low, north-east (in front of a skier on the straight, behind the shooters). */
export const SUN_DIR = new Vector3(0.55, 0.2, -0.81).normalize()

export interface World {
  scene: Scene
  sun: DirectionalLight
  /** Uniforms that tick with time (flag waving, snow sparkle). */
  time: { value: number }
  wind: { value: number }
  boards: Boards
  crowd: InstancedMesh[]
  crowdBase: Matrix4[][]
  /** Sky and sun: kept centred on the camera. */
  followCamera: Object3D[]
}

export interface Boards {
  /** Black discs, five per lane (prone: small, standing: large). */
  discs: InstancedMesh
  /** White flaps that flip over a hit disc. */
  covers: InstancedMesh
  /** Lights above each board, one per target. */
  lamps: InstancedMesh
}

export const SLOTS = 6

export function buildWorld(): World {
  const scene = new Scene()
  const time = { value: 0 }
  const wind = { value: 0 }
  scene.fog = new Fog('#dbe3f2', 70, 330)
  scene.background = new Color('#9fbbe6')

  const hemi = new HemisphereLight('#c4d6fb', '#f3eef2', 1.9)
  scene.add(hemi)
  const sun = new DirectionalLight('#ffd6a8', 3.4)
  sun.position.copy(SUN_DIR).multiplyScalar(60)
  sun.castShadow = true
  sun.shadow.mapSize.set(1024, 1024)
  sun.shadow.bias = -0.0006
  sun.shadow.normalBias = 0.04
  const cam = sun.shadow.camera
  cam.left = -22
  cam.right = 22
  cam.top = 22
  cam.bottom = -22
  cam.near = 1
  cam.far = 160
  scene.add(sun, sun.target)

  const skyDome = sky()
  const sunDisc = sunGlow()
  scene.add(skyDome, sunDisc)
  const snow = snowMaterial(time)
  scene.add(terrain(snow))
  scene.add(trackRibbon())
  scene.add(penaltyRibbon())
  scene.add(forest(), mountains())
  scene.add(stadium(time, wind))
  const boards = range(scene)
  const { meshes, base } = crowdStands(scene)
  return { scene, sun, time, wind, boards, crowd: meshes, crowdBase: base, followCamera: [skyDome, sunDisc] }
}

/** Sky dome: deep blue overhead to a warm haze at the horizon, warmest towards the sun. */
function sky(): Mesh {
  const material = new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    fog: false,
    uniforms: { sunDir: { value: SUN_DIR } },
    vertexShader: `varying vec3 vDir; void main() { vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`,
    fragmentShader: `uniform vec3 sunDir; varying vec3 vDir;
      void main() {
        float h = clamp(vDir.y, -0.2, 1.0);
        vec3 zenith = vec3(0.24, 0.42, 0.78);
        vec3 horizon = vec3(0.86, 0.89, 0.96);
        vec3 col = mix(horizon, zenith, pow(max(h, 0.0), 0.55));
        float sunAmt = max(dot(normalize(vDir), sunDir), 0.0);
        col = mix(col, vec3(1.0, 0.8, 0.58), pow(sunAmt, 6.0) * 0.55 * (1.0 - max(h, 0.0)));
        col += vec3(1.0, 0.86, 0.66) * pow(sunAmt, 120.0) * 0.6;
        col = mix(col, vec3(0.86, 0.89, 0.96), smoothstep(0.02, -0.12, h));
        gl_FragColor = vec4(col, 1.0);
      }`,
  })
  const mesh = new Mesh(new SphereGeometry(500, 32, 16), material)
  mesh.renderOrder = -10
  mesh.frustumCulled = false
  return mesh
}

function radialTexture(stops: [number, string][]): CanvasTexture {
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const g = c.getContext('2d')!
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64)
  for (const [at, colour] of stops) grad.addColorStop(at, colour)
  g.fillStyle = grad
  g.fillRect(0, 0, 128, 128)
  const t = new CanvasTexture(c)
  t.colorSpace = SRGBColorSpace
  return t
}

/** The sun disc and its glow (a cheap stand-in for bloom); the view keeps it centred on the camera. */
function sunGlow(): Group {
  const group = new Group()
  const glow = new Sprite(new SpriteMaterial({ map: radialTexture([[0, 'rgba(255,236,200,0.95)'], [0.12, 'rgba(255,214,160,0.7)'], [0.4, 'rgba(255,190,130,0.18)'], [1, 'rgba(255,180,120,0)']]), blending: AdditiveBlending, depthWrite: false, fog: false, transparent: true }))
  glow.scale.setScalar(190)
  const disc = new Sprite(new SpriteMaterial({ map: radialTexture([[0, 'rgba(255,255,245,1)'], [0.42, 'rgba(255,248,225,1)'], [0.5, 'rgba(255,230,190,0)'], [1, 'rgba(255,230,190,0)']]), depthWrite: false, fog: false, transparent: true }))
  disc.scale.setScalar(26)
  for (const sprite of [glow, disc]) {
    sprite.position.copy(SUN_DIR).multiplyScalar(420)
    sprite.renderOrder = -9
    group.add(sprite)
  }
  return group
}

/**
 * Snow: Lambert white with cold shadows (the blue hemisphere fills them), a faint wind-blown variation and a
 * sparkle that glints in the sun from the viewing angle.
 */
function snowMaterial(time: { value: number }): MeshLambertMaterial {
  const material = new MeshLambertMaterial({ color: '#ffffff', vertexColors: true })
  material.onBeforeCompile = (shader) => {
    shader.uniforms.time = time
    shader.uniforms.sunDir = { value: SUN_DIR }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSnowWorld;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvSnowWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;')
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 sunDir;
varying vec3 vSnowWorld;
float sHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float sNoise(vec2 p) { vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(sHash(i), sHash(i + vec2(1.0, 0.0)), f.x), mix(sHash(i + vec2(0.0, 1.0)), sHash(i + vec2(1.0, 1.0)), f.x), f.y); }`,
      )
      .replace(
        '#include <opaque_fragment>',
        `float drift = sNoise(vSnowWorld.xz * 0.08) * 0.6 + sNoise(vSnowWorld.xz * 0.6) * 0.4;
outgoingLight *= mix(0.93, 1.02, drift);
vec3 viewDir = normalize(cameraPosition - vSnowWorld);
vec2 cell = floor(vSnowWorld.xz * 34.0);
float glint = step(0.993, sHash(cell + floor(dot(viewDir, vec3(9.0, 4.0, 7.0)))));
float facing = pow(max(dot(reflect(-sunDir, normal), viewDir), 0.0), 2.0);
float near = 1.0 - smoothstep(6.0, 40.0, length(cameraPosition - vSnowWorld));
outgoingLight += vec3(1.0, 0.96, 0.88) * glint * (0.25 + facing) * near * 0.7;
#include <opaque_fragment>`,
      )
  }
  return material
}

/** Height of the snow ground at (x, z): the track bed near the track, rolling forested hills away from it, flat in the stadium. */
export function groundHeight(x: number, z: number): number {
  const near = nearTrack(x, z)
  const hills = 3 + Math.sin(x * 0.03) * 4 + Math.cos(z * 0.025 + 1) * 5 + Math.sin((x + z) * 0.07) * 1.4
  const away = smooth(5, 26, near.d)
  const h = near.y + (hills - near.y) * away * 0.55 + Math.max(0, near.d - 30) * 0.12 * away
  const ox = Math.max(-42 - x, 0, x - 40)
  const oz = Math.max(-9 - z, 0, z - (BOARD_Z + 6))
  const flat = (1 - smooth(0, 12, Math.hypot(ox, oz))) * smooth(4, 9, near.d)
  return h * (1 - flat)
}

function smooth(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

function terrain(material: Material): Mesh {
  const size = 420
  const seg = 130
  const geo = new PlaneGeometry(size, size, seg, seg)
  geo.rotateX(-Math.PI / 2)
  geo.translate(0, 0, -30)
  const pos = geo.attributes.position as BufferAttribute
  const colours = new Float32Array(pos.count * 3)
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    const z = pos.getZ(i)
    const h = groundHeight(x, z)
    pos.setY(i, h - 0.04)
    const near = nearTrack(x, z).d
    // Slightly warmer, trodden snow along the track edges and round the stadium; whiter away from it.
    const trod = 1 - smooth(3.5, 9, near)
    const c = 1 - trod * 0.05
    colours[i * 3] = c * 0.99
    colours[i * 3 + 1] = c * 0.99
    colours[i * 3 + 2] = c
  }
  geo.setAttribute('color', new Float32BufferAttribute(colours, 3))
  geo.computeVertexNormals()
  const mesh = new Mesh(geo, material)
  mesh.receiveShadow = true
  return mesh
}

/** Corduroy and the classic grooves, drawn once into a canvas and repeated along the track. */
function grooveTexture(): CanvasTexture {
  const c = document.createElement('canvas')
  c.width = 128
  c.height = 64
  const g = c.getContext('2d')!
  g.fillStyle = '#f4f7fd'
  g.fillRect(0, 0, 128, 64)
  // Corduroy ridges across the track.
  for (let y = 0; y < 64; y += 4) {
    g.fillStyle = 'rgba(140,162,210,0.22)'
    g.fillRect(0, y, 128, 1.5)
  }
  // Three pairs of grooves along it.
  const laneTexels = 128 / 3.6
  for (const lane of [-1, 0, 1]) {
    const centre = 64 + lane * laneTexels
    for (const side of [-1, 1]) {
      const x = centre + side * 5
      g.fillStyle = 'rgba(120,142,196,0.55)'
      g.fillRect(x - 2, 0, 4, 64)
      g.fillStyle = 'rgba(80,100,160,0.35)'
      g.fillRect(x - 2, 0, 1.5, 64)
      g.fillStyle = 'rgba(255,255,255,1)'
      g.fillRect(x + 2, 0, 1.5, 64)
    }
  }
  // Soft edges.
  const edge = g.createLinearGradient(0, 0, 128, 0)
  edge.addColorStop(0, 'rgba(206,218,240,0.9)')
  edge.addColorStop(0.08, 'rgba(206,218,240,0)')
  edge.addColorStop(0.92, 'rgba(206,218,240,0)')
  edge.addColorStop(1, 'rgba(206,218,240,0.9)')
  g.fillStyle = edge
  g.fillRect(0, 0, 128, 64)
  const t = new CanvasTexture(c)
  t.colorSpace = SRGBColorSpace
  t.wrapT = RepeatWrapping
  t.anisotropy = 4
  return t
}

function ribbon(points: { x: number; y: number; z: number; yaw: number }[], halfWidth: number, metresPer: number, material: Material): Mesh {
  const pos: number[] = []
  const uv: number[] = []
  const idx: number[] = []
  let along = 0
  points.forEach((p, i) => {
    if (i > 0) along += Math.hypot(p.x - points[i - 1].x, p.z - points[i - 1].z)
    const rx = -Math.sin(p.yaw)
    const rz = Math.cos(p.yaw)
    pos.push(p.x - rx * halfWidth, p.y + 0.06, p.z - rz * halfWidth, p.x + rx * halfWidth, p.y + 0.06, p.z + rz * halfWidth)
    uv.push(0, along / metresPer, 1, along / metresPer)
    if (i > 0) {
      const a = (i - 1) * 2
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
    }
  })
  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3))
  geo.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  geo.setIndex(idx)
  geo.computeVertexNormals()
  const mesh = new Mesh(geo, material)
  mesh.receiveShadow = true
  return mesh
}

function trackRibbon(): Mesh {
  const pts = Array.from({ length: 601 }, (_, i) => trackPoint((i / 600) * LAP_LENGTH, 0))
  return ribbon(pts, LANE_WIDTH * 1.8, 2.2, new MeshLambertMaterial({ map: grooveTexture(), color: '#e4ebf8', polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }))
}

function penaltyRibbon(): Group {
  const group = new Group()
  // Red-and-white marker poles round the outside of the oval.
  const pole = colourPole()
  const markers = new InstancedMesh(pole, new MeshLambertMaterial({ vertexColors: true }), 16)
  const m = new Matrix4()
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2
    markers.setMatrixAt(i, m.makeTranslation(PENALTY.x + Math.cos(a) * (PENALTY.rx + 2.1), 0, PENALTY.z + Math.sin(a) * (PENALTY.rz + 2.1)))
  }
  markers.castShadow = true
  group.add(markers, penaltyTrack())
  return group
}

function colourPole(): BufferGeometry {
  const parts: BufferGeometry[] = []
  for (let k = 0; k < 4; k++) {
    const seg = new CylinderGeometry(0.035, 0.035, 0.25, 6).translate(0, 0.125 + k * 0.25, 0)
    paint(seg, () => (k % 2 ? [1, 1, 1] : [0.89, 0.22, 0.29]))
    parts.push(seg.toNonIndexed())
  }
  return mergeGeometries(parts)
}

function penaltyTrack(): Mesh {
  const pts = Array.from({ length: 81 }, (_, i) => penaltyPoint(i, 80))
  const t = grooveTexture()
  return ribbon(pts, 1.4, 2.2, new MeshLambertMaterial({ map: t, color: '#e4ebf8', polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }))
}

/** One low-poly snowy spruce: stacked cones, dark needles with snow caps on the upper faces, a trunk. */
function spruceGeometry(): BufferGeometry {
  const parts: BufferGeometry[] = []
  const trunk = new CylinderGeometry(0.16, 0.22, 1.4, 6)
  trunk.translate(0, 0.7, 0)
  paint(trunk, () => [0.33, 0.24, 0.19])
  parts.push(trunk)
  const tiers = [
    { r: 2.1, h: 2.6, y: 1.0 },
    { r: 1.65, h: 2.3, y: 2.3 },
    { r: 1.2, h: 2.0, y: 3.5 },
    { r: 0.75, h: 1.7, y: 4.6 },
  ]
  for (const t of tiers) {
    const cone = new ConeGeometry(t.r, t.h, 8, 2)
    cone.translate(0, t.y + t.h / 2, 0)
    const top = t.y + t.h
    paint(cone, (x, y, z) => {
      // Snow sits on the outer, upper part of each tier.
      const r = Math.hypot(x, z) / t.r
      const up = (y - t.y) / t.h
      const snow = r > 0.25 && up < 0.62 && up > 0.05 ? 0.92 : y > top - 0.05 ? 0.9 : 0
      const n = (Math.sin(x * 7 + z * 5) + 1) * 0.02
      return snow ? [0.93 + n, 0.95 + n, 0.99] : [0.1 + n, 0.24 + n, 0.2 + n]
    })
    parts.push(cone)
  }
  return mergeGeometries(parts.map((p) => p.toNonIndexed()))
}

function paint(geo: BufferGeometry, colour: (x: number, y: number, z: number) => [number, number, number]): void {
  const pos = geo.attributes.position
  const out = new Float32Array(pos.count * 3)
  for (let i = 0; i < pos.count; i++) out.set(colour(pos.getX(i), pos.getY(i), pos.getZ(i)), i * 3)
  geo.setAttribute('color', new Float32BufferAttribute(out, 3))
}

/** The forest: trees near the track cast shadows across it (the low sun's long stripes); far trees do not. */
function forest(): Group {
  const rng = seeded(41)
  const near: Matrix4[] = []
  const far: Matrix4[] = []
  const m = new Matrix4()
  const q = new Quaternion()
  const up = new Vector3(0, 1, 0)
  for (let tries = 0; tries < 9000 && near.length + far.length < 380; tries++) {
    const x = -200 + rng() * 400
    const z = -230 + rng() * 380
    if (inStadium(x, z)) continue
    if (Math.abs(x - RANGE_X) < 24 && z > -6 && z < BOARD_Z + 9) continue
    if (Math.hypot(x - PENALTY.x, z - PENALTY.z) < 13) continue
    const d = nearTrack(x, z).d
    if (d < 6.5) continue
    // Denser near the track (a corridor through the forest), thinning out into the distance.
    const keep = d < 30 ? 0.95 : d < 80 ? 0.5 : 0.25
    if (rng() > keep) continue
    const s = 0.8 + rng() * 0.75 + (d > 40 ? 0.4 : 0)
    q.setFromAxisAngle(up, rng() * Math.PI * 2)
    m.compose(new Vector3(x, groundHeight(x, z) - 0.2, z), q, new Vector3(s, s * (0.9 + rng() * 0.3), s))
    ;(d < 24 ? near : far).push(m.clone())
  }
  const geo = spruceGeometry()
  const material = new MeshLambertMaterial({ vertexColors: true })
  const group = new Group()
  for (const [list, shadow] of [
    [near, true],
    [far, false],
  ] as const) {
    const mesh = new InstancedMesh(geo, material, list.length)
    list.forEach((s, i) => mesh.setMatrixAt(i, s))
    mesh.castShadow = shadow
    mesh.receiveShadow = true
    group.add(mesh)
  }
  return group
}

/** Snowy mountains on the horizon: big faceted cones, softened by the fog. */
function mountains(): InstancedMesh {
  const geo = new ConeGeometry(1, 1, 9, 4)
  geo.translate(0, 0.5, 0)
  // Jagged ridges: push the vertices in and out a little (the apex stays put).
  const pos = geo.attributes.position
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i)
    if (y > 0.99) continue
    const k = 1 + Math.sin(i * 12.9898) * 0.16 * (1 - y)
    pos.setXYZ(i, pos.getX(i) * k, y + Math.cos(i * 7.31) * 0.03 * (1 - y), pos.getZ(i) * k)
  }
  paint(geo, (x, y, z) => {
    const n = (Math.sin(x * 9 + z * 7) + 1) * 0.03
    return y > 0.42 + n * 3 ? [0.97, 0.98, 1] : [0.55 + n, 0.62 + n, 0.74 + n]
  })
  const rng = seeded(77)
  const count = 16
  const mesh = new InstancedMesh(geo.toNonIndexed(), new MeshLambertMaterial({ vertexColors: true, flatShading: true }), count)
  const m = new Matrix4()
  const q = new Quaternion()
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + rng() * 0.3
    const r = 300 + rng() * 60
    const h = 40 + rng() * 55
    const w = 90 + rng() * 70
    q.setFromAxisAngle(new Vector3(0, 1, 0), rng() * 3)
    m.compose(new Vector3(Math.cos(a) * r, -6, -30 + Math.sin(a) * r), q, new Vector3(w, h, w * (0.7 + rng() * 0.5)))
    mesh.setMatrixAt(i, m)
  }
  return mesh
}

/** A banner texture: a run of panels with the event's own (invented) marks, no real brands. */
function bannerTexture(words: string[], colours: string[]): CanvasTexture {
  const c = document.createElement('canvas')
  c.width = 1024
  c.height = 96
  const g = c.getContext('2d')!
  const w = 1024 / words.length
  words.forEach((word, i) => {
    g.fillStyle = colours[i % colours.length]
    g.fillRect(i * w, 0, w, 96)
    g.fillStyle = 'rgba(255,255,255,0.95)'
    g.font = '800 46px system-ui, sans-serif'
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText(word, i * w + w / 2, 50)
  })
  const t = new CanvasTexture(c)
  t.colorSpace = SRGBColorSpace
  t.anisotropy = 4
  return t
}

const BANNER_COLOURS = ['#1d3f8f', '#e2384b', '#0f8f86', '#f29a1f']

function stadium(time: { value: number }, wind: { value: number }): Group {
  const group = new Group()
  const post = new MeshLambertMaterial({ color: '#2a3852' })
  // Start / finish arch over the straight at x = 0.
  for (const z of [-4.4, 4.4]) {
    const p = new Mesh(new BoxGeometry(0.5, 4.6, 0.5), post)
    p.position.set(0, 2.3, z)
    p.castShadow = true
    group.add(p)
  }
  const archTex = bannerTexture(['WHITEBEAT', '♥ ◎ ◎ ◎ ◎ ◎', 'WHITEBEAT'], ['#e2384b', '#1d3f8f', '#e2384b'])
  const arch = new Mesh(new BoxGeometry(0.4, 1.1, 9.4), [post, post, post, post, new MeshBasicMaterial({ map: archTex }), new MeshBasicMaterial({ map: archTex })])
  arch.position.set(0, 4.5, 0)
  arch.castShadow = true
  group.add(arch)
  // Fences with banners along both sides of the straight.
  const bannerTex = bannerTexture(['WHITEBEAT', 'WINTER CUP', '◎ ◎ ◎ ◎ ◎', 'SNOW VALLEY', 'WHITEBEAT', '♥ 60'], BANNER_COLOURS)
  bannerTex.wrapS = RepeatWrapping
  const bannerMat = new MeshLambertMaterial({ map: bannerTex, side: DoubleSide })
  for (const [x0, x1, z] of [
    [-40, -8, -4.2],
    [8, 38, -4.2],
    [-40, -19, 3.9],
    [17, 38, 3.9],
  ] as const) {
    const len = x1 - x0
    const geo = new PlaneGeometry(len, 0.9)
    const uv = geo.attributes.uv as BufferAttribute
    for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * (len / 24))
    const b = new Mesh(geo, bannerMat)
    b.position.set((x0 + x1) / 2, 0.55, z)
    group.add(b)
  }
  group.add(flags(time, wind))
  return group
}

/** Flags on tall poles round the stadium, waving in the vertex shader (one draw call for all of them). */
function flags(time: { value: number }, wind: { value: number }): Group {
  const group = new Group()
  const spots = [
    [-36, -6.5],
    [-28, -6.5],
    [-20, -6.5],
    [16, -6.5],
    [24, -6.5],
    [32, -6.5],
    [-30, 18],
    [30, 20],
    [-16, 46],
    [16, 46],
  ]
  const colours = ['#e2384b', '#1d3f8f', '#f2b705', '#0f8f86', '#ffffff', '#8a4fd8']
  const parts: BufferGeometry[] = []
  const poles: BufferGeometry[] = []
  spots.forEach(([x, z], i) => {
    const pole = new CylinderGeometry(0.05, 0.06, 6, 5)
    pole.translate(x, 3, z)
    poles.push(pole)
    const flag = new PlaneGeometry(1.8, 1.1, 8, 3)
    flag.translate(0.9, 5.3, 0)
    const c = new Color(colours[i % colours.length])
    paint(flag, (fx, fy) => (fy > 5.3 && i % 2 ? [1, 1, 1] : fx > 1.2 && i % 3 === 0 ? [1, 1, 1] : [c.r, c.g, c.b]))
    flag.translate(x, 0, z)
    // The flag's root x is kept as an attribute so the wave grows towards the free end.
    const root = new Float32Array(flag.attributes.position.count).fill(x)
    flag.setAttribute('rootX', new BufferAttribute(root, 1))
    parts.push(flag)
  })
  const flagMat = new MeshLambertMaterial({ vertexColors: true, side: DoubleSide })
  flagMat.onBeforeCompile = (shader) => {
    shader.uniforms.time = time
    shader.uniforms.wind = wind
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float time;\nuniform float wind;\nattribute float rootX;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
float along = transformed.x - rootX;
float flap = sin(along * 2.6 - time * 7.0 + rootX) * 0.22 * along;
transformed.z += flap;
transformed.y -= along * along * 0.04;`,
      )
  }
  group.add(new Mesh(mergeGeometries(parts), flagMat))
  group.add(new Mesh(mergeGeometries(poles), new MeshLambertMaterial({ color: '#c7ceda' })))
  return group
}

function range(scene: Scene): Boards {
  const group = new Group()
  // Shooting mats, one per lane, with a lane number board.
  const mats = new InstancedMesh(new BoxGeometry(1.7, 0.06, 2.6), new MeshLambertMaterial({ color: '#4f7fc4' }), SLOTS)
  const m = new Matrix4()
  for (let i = 0; i < SLOTS; i++) mats.setMatrixAt(i, m.makeTranslation(matX(i), 0.03, MAT_Z + 0.4))
  mats.receiveShadow = true
  group.add(mats)
  // A rail in front of the mats.
  const rail = new Mesh(new BoxGeometry(SLOTS * 2.3 + 1, 0.08, 0.08), new MeshLambertMaterial({ color: '#c0352f' }))
  rail.position.set(RANGE_X, 0.55, MAT_Z + 2.1)
  group.add(rail)
  // The snow berm behind the targets: a long rounded mound.
  const berm = new Mesh(new CylinderGeometry(5, 5, 26, 18, 1, false, 0, Math.PI), new MeshLambertMaterial({ color: '#f6f8fd' }))
  berm.rotation.z = Math.PI / 2
  berm.rotation.y = Math.PI / 2
  berm.scale.set(1, 1, 0.5)
  berm.position.set(RANGE_X, -0.8, BOARD_Z + 4.5)
  berm.receiveShadow = true
  group.add(berm)
  // Target boards: a dark frame and a white face per lane.
  const frames = new InstancedMesh(new BoxGeometry(1.52, 0.37, 0.12), new MeshLambertMaterial({ color: '#1f2a3a' }), SLOTS)
  const faces = new InstancedMesh(new PlaneGeometry(1.45, 0.32), new MeshBasicMaterial({ color: '#f3f6fb' }), SLOTS)
  const legs = new InstancedMesh(new BoxGeometry(0.08, BOARD_Y, 0.08), new MeshLambertMaterial({ color: '#1f2a3a' }), SLOTS * 2)
  const turn = new Matrix4().makeRotationY(Math.PI)
  for (let i = 0; i < SLOTS; i++) {
    frames.setMatrixAt(i, m.makeTranslation(matX(i), BOARD_Y, BOARD_Z + 0.07))
    faces.setMatrixAt(i, new Matrix4().makeTranslation(matX(i), BOARD_Y, BOARD_Z).multiply(turn))
    legs.setMatrixAt(i * 2, m.makeTranslation(matX(i) - 0.6, BOARD_Y / 2, BOARD_Z + 0.1))
    legs.setMatrixAt(i * 2 + 1, m.makeTranslation(matX(i) + 0.6, BOARD_Y / 2, BOARD_Z + 0.1))
  }
  frames.castShadow = true
  group.add(frames, faces, legs)
  // Number plates above each board.
  for (let i = 0; i < SLOTS; i++) {
    const plate = new Mesh(new PlaneGeometry(0.34, 0.24), new MeshBasicMaterial({ map: numberTexture(i + 1) }))
    plate.rotation.y = Math.PI
    plate.position.set(matX(i), BOARD_Y + 0.42, BOARD_Z)
    group.add(plate)
  }
  const discs = new InstancedMesh(new CircleGeometry(1, 28), new MeshBasicMaterial({ color: '#10141c' }), SLOTS * 5)
  const covers = new InstancedMesh(new CircleGeometry(1, 28), new MeshBasicMaterial({ color: '#ffffff' }), SLOTS * 5)
  const lamps = new InstancedMesh(new CircleGeometry(0.035, 12), new MeshBasicMaterial({ color: '#ffffff' }), SLOTS * 5)
  for (const mesh of [discs, covers, lamps]) {
    mesh.frustumCulled = false
    group.add(mesh)
  }
  scene.add(group)
  return { discs, covers, lamps }
}

function numberTexture(n: number): CanvasTexture {
  const c = document.createElement('canvas')
  c.width = 64
  c.height = 48
  const g = c.getContext('2d')!
  g.fillStyle = '#f2b705'
  g.fillRect(0, 0, 64, 48)
  g.fillStyle = '#10141c'
  g.font = '800 34px system-ui, sans-serif'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText(String(n), 32, 26)
  const t = new CanvasTexture(c)
  t.colorSpace = SRGBColorSpace
  return t
}

/** Stands and the crowd: posed figures are baked in by the athlete module (see attachCrowd). */
function crowdStands(scene: Scene): { meshes: InstancedMesh[]; base: Matrix4[][] } {
  const steps = new Group()
  const wood = new MeshLambertMaterial({ color: '#6b4a3a' })
  for (const [x, z, len] of [
    [-24, -9.5, 26],
    [22, -9.5, 22],
  ] as const) {
    for (let row = 0; row < 3; row++) {
      const step = new Mesh(new BoxGeometry(len, 0.5, 1.4), wood)
      step.position.set(x, 0.25 + row * 0.5, z - row * 1.4)
      step.scale.y = 1 + row * 2
      step.position.y = (0.5 * (1 + row * 2)) / 2
      step.receiveShadow = true
      steps.add(step)
    }
    const roof = new Mesh(new BoxGeometry(len + 1, 0.2, 5.4), new MeshLambertMaterial({ color: '#1d3f8f' }))
    roof.position.set(x, 4.6, z - 1.6)
    roof.castShadow = true
    steps.add(roof)
  }
  scene.add(steps)
  return { meshes: [], base: [] }
}

/** Seats in the stands: [x, y, z] of each spectator's feet. */
export function crowdSeats(): [number, number, number][] {
  const seats: [number, number, number][] = []
  const rng = seeded(5)
  for (const [x, z, len] of [
    [-24, -9.5, 26],
    [22, -9.5, 22],
  ] as const) {
    for (let row = 0; row < 3; row++) {
      for (let k = 0; k < len / 2.4; k++) {
        if (rng() < 0.45) continue
        seats.push([x - len / 2 + 1 + k * 2.4 + rng() * 0.8, 0.5 * (1 + row * 2), z - row * 1.4])
      }
    }
  }
  return seats
}

/** Wind flags along the range, pointing where the wind blows (rotated each frame by the view). */
export function rangeWindFlags(): { group: Group; flags: Object3D[] } {
  const group = new Group()
  const flags: Object3D[] = []
  const pole = new MeshLambertMaterial({ color: '#d8dde6' })
  const cloth = new MeshLambertMaterial({ color: '#f2711c', side: DoubleSide })
  for (const z of [22, 38, BOARD_Z - 3]) {
    for (const x of [RANGE_X - 8.6, RANGE_X + 8.6]) {
      const p = new Mesh(new CylinderGeometry(0.03, 0.03, 2.6, 5), pole)
      p.position.set(x, 1.3, z)
      group.add(p)
      const holder = new Object3D()
      holder.position.set(x, 2.45, z)
      const f = new Mesh(new PlaneGeometry(0.9, 0.32), cloth)
      f.position.x = 0.45
      holder.add(f)
      group.add(holder)
      flags.push(holder)
    }
  }
  return { group, flags }
}
