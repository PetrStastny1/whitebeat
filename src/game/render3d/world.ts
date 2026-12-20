import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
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
  RepeatWrapping,
  Scene,
  SRGBColorSpace,
  Vector3,
  type Material,
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { seeded } from '../logic/rng.ts'
import { LAP_LENGTH } from '../logic/track.ts'
import { courseFlags, forest, rocks, type Forest } from './forest.ts'
import { BOARD_Y, BOARD_Z, MAT_Z, matX, nearTrack, PENALTY, penaltyPoint, RANGE_X, trackPoint } from './layout.ts'
import { GLSL_NOISE } from './noise.ts'
import { mountains, sky } from './scenery.ts'
import { stadium } from './stadium.ts'
import { HAZE, HEMI_GROUND, HEMI_INTENSITY, HEMI_SKY, SUN_COLOUR, SUN_DIR, SUN_INTENSITY, type Quality } from './style.ts'

/**
 * The static valley: sky and mountains, snow terrain with rocky banks, the groomed course (skating lane with
 * corduroy, classic grooves along both edges, red course flags), the spruce forest, the stadium and the range.
 * Everything that moves later is returned in `World`.
 */

export interface World {
  scene: Scene
  sun: DirectionalLight
  /** Uniforms that tick with time (flags, crowd) and the wind. */
  time: { value: number }
  wind: { value: number }
  boards: Boards
  forest: Forest
  crowd: InstancedMesh
  /** Sky: kept centred on the camera. */
  followCamera: Object3D[]
}

export interface Boards {
  /** Black discs, five per lane (prone: small, standing: large). */
  discs: InstancedMesh
  /** White flaps that flip over a hit disc. */
  covers: InstancedMesh
}

export const SLOTS = 6

export function buildWorld(quality: Quality): World {
  const scene = new Scene()
  const time = { value: 0 }
  const wind = { value: 0 }
  scene.fog = new Fog(HAZE, 90, 620)
  scene.background = HAZE.clone()

  scene.add(new HemisphereLight(HEMI_SKY, HEMI_GROUND, HEMI_INTENSITY))
  const sun = new DirectionalLight(SUN_COLOUR, SUN_INTENSITY)
  sun.position.copy(SUN_DIR).multiplyScalar(80)
  sun.castShadow = true
  const map = quality === 'high' ? 2048 : 1024
  sun.shadow.mapSize.set(map, map)
  sun.shadow.bias = -0.0005
  sun.shadow.normalBias = 0.035
  sun.shadow.radius = quality === 'high' ? 2.5 : 1
  const cam = sun.shadow.camera
  const extent = quality === 'high' ? 34 : 24
  cam.left = -extent
  cam.right = extent
  cam.top = extent
  cam.bottom = -extent
  cam.near = 1
  cam.far = 200
  scene.add(sun, sun.target)

  const skyDome = sky()
  scene.add(skyDome, mountains(quality))
  scene.add(terrain(quality))
  scene.add(trackRibbon(), penaltyTrack())
  const trees = forest(quality, groundHeight)
  scene.add(trees.group, rocks(groundHeight), courseFlags(time))
  const arena = stadium(time, quality)
  scene.add(arena.group)
  const boards = range(scene)
  return { scene, sun, time, wind, boards, forest: trees, crowd: arena.crowd, followCamera: [skyDome] }
}

/** Height of the snow ground at (x, z): the track bed with a small groomed berm, forested banks rising away from it, flat in the stadium. */
export function groundHeight(x: number, z: number): number {
  const near = nearTrack(x, z)
  const hills = 3 + Math.sin(x * 0.03) * 4 + Math.cos(z * 0.025 + 1) * 5 + Math.sin((x + z) * 0.07) * 1.4
  const away = smooth(5.2, 24, near.d)
  const berm = Math.exp(-((near.d - 5.4) ** 2) / 0.5) * 0.32
  const h = near.y + berm + (hills - near.y) * away * 0.6 + Math.max(0, near.d - 30) * 0.12 * away
  const ox = Math.max(-46 - x, 0, x - 42)
  const oz = Math.max(-26 - z, 0, z - (BOARD_Z + 6))
  const flat = (1 - smooth(0, 14, Math.hypot(ox, oz))) * smooth(4.5, 9, near.d)
  return h * (1 - flat) + berm * flat
}

function smooth(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/**
 * Snow: Lambert white with a wind-rippled surface (normal from noise), cold blue shade from the sky light and a
 * sparkle that glints towards the sun from the viewing angle.
 */
function snowMaterial(quality: Quality): MeshLambertMaterial {
  const material = new MeshLambertMaterial({ color: '#ffffff', vertexColors: true })
  material.onBeforeCompile = (shader) => {
    shader.uniforms.sunDir = { value: SUN_DIR }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSnowWorld;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvSnowWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform vec3 sunDir;\nvarying vec3 vSnowWorld;\n${GLSL_NOISE}`)
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
{
  vec2 sp = vSnowWorld.xz;
  float camD = length(cameraPosition - vSnowWorld);
  float fade = 1.0 - smoothstep(25.0, 90.0, camD);
  ${
    quality === 'high'
      ? `float h0 = nFbm(sp * 0.45) + nNoise(sp * 3.1) * 0.12;
  float hx = nFbm((sp + vec2(0.12, 0.0)) * 0.45) + nNoise((sp + vec2(0.12, 0.0)) * 3.1) * 0.12;
  float hz = nFbm((sp + vec2(0.0, 0.12)) * 0.45) + nNoise((sp + vec2(0.0, 0.12)) * 3.1) * 0.12;`
      : `float h0 = nNoise(sp * 0.6); float hx = nNoise((sp + vec2(0.12, 0.0)) * 0.6); float hz = nNoise((sp + vec2(0.0, 0.12)) * 0.6);`
  }
  vec3 g = vec3(h0 - hx, 0.0, h0 - hz) * 2.6 * fade;
  normal = normalize(normal + (viewMatrix * vec4(g, 0.0)).xyz);
}`,
      )
      .replace(
        '#include <opaque_fragment>',
        `vec3 viewDir = normalize(cameraPosition - vSnowWorld);
vec2 cell = floor(vSnowWorld.xz * 40.0);
float glint = step(0.994, nHash(cell + floor(dot(viewDir, vec3(13.0, 5.0, 9.0)))));
float facing = pow(max(dot(reflect(-sunDir, vec3(0.0, 1.0, 0.0)), viewDir), 0.0), 3.0);
float nearGlint = 1.0 - smoothstep(4.0, 30.0, length(cameraPosition - vSnowWorld));
outgoingLight += vec3(1.6, 1.55, 1.45) * glint * (0.3 + facing) * nearGlint;
#include <opaque_fragment>`,
      )
  }
  return material
}

function terrain(quality: Quality): Mesh {
  const size = 470
  const seg = quality === 'high' ? 150 : 110
  const geo = new PlaneGeometry(size, size, seg, seg)
  geo.rotateX(-Math.PI / 2)
  geo.translate(0, 0, -30)
  const pos = geo.attributes.position as BufferAttribute
  const colours = new Float32Array(pos.count * 3)
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    const z = pos.getZ(i)
    pos.setY(i, groundHeight(x, z) - 0.04)
    const near = nearTrack(x, z).d
    // Trodden, slightly greyer snow along the track edges; whiter away from it.
    const trod = 1 - smooth(4.8, 9, near)
    const c = 1 - trod * 0.04
    colours.set([c * 0.985, c * 0.99, c], i * 3)
  }
  geo.setAttribute('color', new Float32BufferAttribute(colours, 3))
  geo.computeVertexNormals()
  const mesh = new Mesh(geo, snowMaterial(quality))
  mesh.receiveShadow = true
  return mesh
}

/** Track half width: a skating lane in the middle, a pair of classic grooves near each edge. */
export const TRACK_HALF = 4.4
const TRACK_REPEAT = 1.2

/** The groomed surface: fine corduroy across, faint skate marks, classic groove pairs near both edges, soft edges. */
function grooveTexture(): CanvasTexture {
  const W = 512
  const H = 256
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const g = c.getContext('2d')!
  g.fillStyle = '#f6f8fc'
  g.fillRect(0, 0, W, H)
  const rng = seeded(3)
  // Corduroy ridges across the track (repeat-safe: an integer number of ridges per tile).
  for (let y = 0; y < H; y += 8) {
    g.fillStyle = `rgba(118,136,182,${0.3 + rng() * 0.08})`
    g.fillRect(0, y, W, 2.5)
    g.fillStyle = 'rgba(140,156,196,0.14)'
    g.fillRect(0, y + 2.5, W, 1.5)
    g.fillStyle = 'rgba(255,255,255,0.85)'
    g.fillRect(0, y + 4.5, W, 2)
  }
  // Skate marks: faint diagonal strokes in the middle lane.
  g.lineWidth = 2
  for (let k = 0; k < 26; k++) {
    const x = W * (0.28 + rng() * 0.44)
    const y = rng() * H
    const dir = rng() < 0.5 ? -1 : 1
    g.strokeStyle = `rgba(150,168,205,${0.12 + rng() * 0.12})`
    g.beginPath()
    g.moveTo(x, y)
    g.lineTo(x + dir * 30, y + 120)
    g.stroke()
  }
  // Classic groove pairs near each edge (17 cm gauge).
  const perM = W / (TRACK_HALF * 2)
  for (const centre of [-3.45, 3.45]) {
    for (const side of [-1, 1]) {
      const x = W / 2 + (centre + side * 0.11) * perM
      g.fillStyle = 'rgba(96,116,165,0.55)'
      g.fillRect(x - 3, 0, 6, H)
      g.fillStyle = 'rgba(60,78,130,0.45)'
      g.fillRect(x - 3, 0, 2, H)
      g.fillStyle = 'rgba(255,255,255,1)'
      g.fillRect(x + 3, 0, 2, H)
    }
  }
  // Soft edges into untouched snow.
  const edge = g.createLinearGradient(0, 0, W, 0)
  edge.addColorStop(0, 'rgba(250,252,255,1)')
  edge.addColorStop(0.035, 'rgba(250,252,255,0)')
  edge.addColorStop(0.965, 'rgba(250,252,255,0)')
  edge.addColorStop(1, 'rgba(250,252,255,1)')
  g.fillStyle = edge
  g.fillRect(0, 0, W, H)
  const t = new CanvasTexture(c)
  t.colorSpace = SRGBColorSpace
  t.wrapT = RepeatWrapping
  t.anisotropy = 16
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

const trackMaterial = (() => {
  let m: MeshLambertMaterial | null = null
  return () => (m ??= new MeshLambertMaterial({ map: grooveTexture(), color: '#f2f5fb', polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }))
})()

function trackRibbon(): Mesh {
  const pts = Array.from({ length: 901 }, (_, i) => trackPoint((i / 900) * LAP_LENGTH, 0))
  // Whole tiles per lap so the texture meets itself at the start line.
  const tiles = Math.round(LAP_LENGTH / TRACK_REPEAT)
  return ribbon(pts, TRACK_HALF, LAP_LENGTH / tiles, trackMaterial())
}

function penaltyTrack(): Group {
  const group = new Group()
  const pts = Array.from({ length: 81 }, (_, i) => penaltyPoint(i, 80))
  group.add(ribbon(pts, 1.6, TRACK_REPEAT, trackMaterial()))
  // Red-and-white marker poles round the outside of the oval.
  const parts: BufferGeometry[] = []
  for (let k = 0; k < 4; k++) {
    const seg = new CylinderGeometry(0.035, 0.035, 0.25, 6).translate(0, 0.125 + k * 0.25, 0).toNonIndexed()
    const n = seg.attributes.position.count
    const col = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) col.set(k % 2 ? [1, 1, 1] : [0.85, 0.08, 0.1], i * 3)
    seg.setAttribute('color', new Float32BufferAttribute(col, 3))
    seg.deleteAttribute('uv')
    parts.push(seg)
  }
  const markers = new InstancedMesh(mergeGeometries(parts), new MeshLambertMaterial({ vertexColors: true }), 16)
  const m = new Matrix4()
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2
    markers.setMatrixAt(i, m.makeTranslation(PENALTY.x + Math.cos(a) * (PENALTY.rx + 2.3), 0, PENALTY.z + Math.sin(a) * (PENALTY.rz + 2.3)))
  }
  markers.castShadow = true
  group.add(markers)
  return group
}

function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): CanvasTexture {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  draw(c.getContext('2d')!)
  const t = new CanvasTexture(c)
  t.colorSpace = SRGBColorSpace
  t.anisotropy = 8
  return t
}

function range(scene: Scene): Boards {
  const group = new Group()
  // Shooting mats, one per lane: red rubber on a wooden base, with lane numbers on boards in front.
  const mats = new InstancedMesh(new BoxGeometry(1.7, 0.06, 2.6), new MeshLambertMaterial({ color: '#b3202b' }), SLOTS)
  const bases = new InstancedMesh(new BoxGeometry(2.0, 0.05, 2.9), new MeshLambertMaterial({ color: '#7a5a3c' }), SLOTS)
  const m = new Matrix4()
  for (let i = 0; i < SLOTS; i++) {
    mats.setMatrixAt(i, m.makeTranslation(matX(i), 0.06, MAT_Z + 0.4))
    bases.setMatrixAt(i, m.makeTranslation(matX(i), 0.025, MAT_Z + 0.4))
  }
  mats.receiveShadow = true
  bases.receiveShadow = true
  group.add(mats, bases)
  // A blue rail in front of the mats and lane dividers.
  const rail = new Mesh(new BoxGeometry(SLOTS * 2.3 + 1, 0.1, 0.1), new MeshLambertMaterial({ color: '#1d4fd8' }))
  rail.position.set(RANGE_X, 0.6, MAT_Z + 2.1)
  rail.castShadow = true
  group.add(rail)
  // The snow berm behind the targets: a long rounded mound (snow shader via the terrain-like material).
  const berm = new Mesh(new CylinderGeometry(5, 5, 30, 24, 1, false, 0, Math.PI), new MeshLambertMaterial({ color: '#f6f8fd' }))
  berm.rotation.z = Math.PI / 2
  berm.rotation.y = Math.PI / 2
  berm.scale.set(1, 1, 0.5)
  berm.position.set(RANGE_X, -0.8, BOARD_Z + 4.5)
  berm.receiveShadow = true
  group.add(berm)
  // Target bank: a dark steel housing with a white face per lane, numbers above, snow on top.
  const faceTex = canvasTexture(512, 128, (g) => {
    const grad = g.createLinearGradient(0, 0, 0, 128)
    grad.addColorStop(0, '#fbfcfe')
    grad.addColorStop(1, '#e3e8f0')
    g.fillStyle = grad
    g.fillRect(0, 0, 512, 128)
    g.textAlign = 'center'
    for (let j = 0; j < 5; j++) {
      const x = 512 / 2 + (j - 2) * 88
      // A thin ring round each target (the large standing size) and its number.
      g.strokeStyle = 'rgba(40,50,70,0.35)'
      g.lineWidth = 2
      g.beginPath()
      g.arc(x, 64, 20, 0, Math.PI * 2)
      g.stroke()
      g.fillStyle = '#7d8798'
      g.font = '700 20px system-ui, sans-serif'
      g.fillText(String(5 - j), x, 118)
    }
    g.fillStyle = '#c8102e'
    g.fillRect(0, 0, 512, 6)
  })
  const housing = new InstancedMesh(new BoxGeometry(1.62, 0.46, 0.3), new MeshLambertMaterial({ color: '#3a4656' }), SLOTS)
  const faces = new InstancedMesh(new PlaneGeometry(1.45, 0.36), new MeshBasicMaterial({ map: faceTex }), SLOTS)
  const caps = new InstancedMesh(new BoxGeometry(1.7, 0.06, 0.38), new MeshLambertMaterial({ color: '#ffffff' }), SLOTS)
  const legs = new InstancedMesh(new BoxGeometry(0.1, BOARD_Y, 0.1), new MeshLambertMaterial({ color: '#28303c' }), SLOTS * 2)
  const turn = new Matrix4().makeRotationY(Math.PI)
  for (let i = 0; i < SLOTS; i++) {
    housing.setMatrixAt(i, m.makeTranslation(matX(i), BOARD_Y, BOARD_Z + 0.16))
    faces.setMatrixAt(i, new Matrix4().makeTranslation(matX(i), BOARD_Y - 0.02, BOARD_Z).multiply(turn))
    caps.setMatrixAt(i, m.makeTranslation(matX(i), BOARD_Y + 0.26, BOARD_Z + 0.16))
    legs.setMatrixAt(i * 2, m.makeTranslation(matX(i) - 0.6, BOARD_Y / 2, BOARD_Z + 0.16))
    legs.setMatrixAt(i * 2 + 1, m.makeTranslation(matX(i) + 0.6, BOARD_Y / 2, BOARD_Z + 0.16))
  }
  housing.castShadow = true
  group.add(housing, faces, caps, legs)
  // Lane numbers above each target.
  for (let i = 0; i < SLOTS; i++) {
    const plate = new Mesh(
      new PlaneGeometry(0.34, 0.26),
      new MeshBasicMaterial({
        map: canvasTexture(64, 48, (g) => {
          g.fillStyle = '#f2b705'
          g.fillRect(0, 0, 64, 48)
          g.fillStyle = '#10141c'
          g.font = '800 34px system-ui, sans-serif'
          g.textAlign = 'center'
          g.textBaseline = 'middle'
          g.fillText(String(i + 1), 32, 26)
        }),
      }),
    )
    plate.rotation.y = Math.PI
    plate.position.set(matX(i), BOARD_Y + 0.5, BOARD_Z + 0.05)
    group.add(plate)
  }
  const discs = new InstancedMesh(new CircleGeometry(1, 32), new MeshBasicMaterial({ color: '#0b0e14' }), SLOTS * 5)
  const covers = new InstancedMesh(new CircleGeometry(1, 32), new MeshBasicMaterial({ color: '#ffffff' }), SLOTS * 5)
  for (const mesh of [discs, covers]) {
    mesh.frustumCulled = false
    group.add(mesh)
  }
  scene.add(group)
  return { discs, covers }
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

/** The approach marker's world point: the range entry at the end of the lap. */
export const RANGE_MARK = new Vector3(matX(2.5), 2.2, MAT_Z - 1)
