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
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Object3D,
  PlaneGeometry,
  RingGeometry,
  Scene,
  SRGBColorSpace,
  Vector3,
  type Material,
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { LAP_LENGTH } from '../logic/track.ts'
import { corridor, courseFlags, forest, rocks, type Forest } from './forest.ts'
import { BOARD_Y, BOARD_Z, MAT_Z, matX, nearTrack, PENALTY, penaltyPoint, RANGE_X, trackPoint } from './layout.ts'
import type { SceneTextures } from './assets.ts'
import { sky, treelines } from './scenery.ts'
import { setSnowTextures, TRACK_HALF, TRACK_REPEAT, trackSnow, valleySnow } from './snow.ts'
import { stadium } from './stadium.ts'
import { FOG, HAZE, skyProbe, SUN_COLOUR, SUN_DIR, SUN_INTENSITY, type Quality } from './style.ts'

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
  /** Prone hit-zone rings inside the discs. */
  zones: InstancedMesh
}

export const SLOTS = 6

/** Poly Haven props (tools/props.ts): the boulder, baked to float geometry in model space. */
export interface Props {
  boulder: BufferGeometry
}

export async function loadProps(base: string): Promise<Props> {
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(`${base}models/props.glb`)
  gltf.scene.updateMatrixWorld(true)
  const bake = (name: string): BufferGeometry => {
    const mesh = gltf.scene.getObjectByName(name) as Mesh
    const src = mesh.geometry
    const geo = new BufferGeometry()
    // Quantised attributes: read them denormalised into floats, then apply the node's dequantising transform.
    for (const [key, size] of [['position', 3], ['normal', 3], ['uv', 2], ['_half', 1]] as const) {
      const a = src.getAttribute(key)
      if (!a) continue
      const out = new Float32Array(a.count * size)
      for (let i = 0; i < a.count; i++) for (let c = 0; c < size; c++) out[i * size + c] = a.getComponent(i, c)
      geo.setAttribute(key, new Float32BufferAttribute(out, size))
    }
    geo.setIndex(src.index ? Array.from(src.index.array) : null)
    geo.applyMatrix4(mesh.matrixWorld)
    if (!geo.getAttribute('normal')) geo.computeVertexNormals()
    return geo
  }
  return { boulder: bake('boulder') }
}

export function buildWorld(quality: Quality, textures: SceneTextures, props: Props): World {
  setSnowTextures(textures.snow, textures['snow-nor'], textures.corduroy)
  const scene = new Scene()
  const time = { value: 0 }
  const wind = { value: 0 }
  scene.fog = new Fog(HAZE, FOG.near, FOG.far)
  scene.background = HAZE.clone()

  scene.add(skyProbe())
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

  const skyDome = sky(textures.backdrop)
  scene.add(skyDome, treelines(textures.treeline, groundHeight))
  scene.add(terrain(quality))
  scene.add(trackRibbon(), penaltyTrack())
  const trees = forest(quality, groundHeight, textures.spruces)
  scene.add(trees.group, rocks(groundHeight, props.boulder, { rock: textures.rock, rockNor: textures['rock-nor'] }), corridor(groundHeight, textures.corridor), courseFlags(time))
  const arena = stadium(time, quality, textures)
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
  const h = near.y + berm + (hills - near.y) * away * 0.6 + Math.max(0, near.d - 30) * 0.05 * away
  const ox = Math.max(-46 - x, 0, x - 42)
  const oz = Math.max(-26 - z, 0, z - (BOARD_Z + 6))
  const flat = (1 - smooth(0, 14, Math.hypot(ox, oz))) * smooth(4.5, 9, near.d)
  return h * (1 - flat) + berm * flat
}

function smooth(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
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
  const mesh = new Mesh(geo, valleySnow(quality))
  mesh.receiveShadow = true
  return mesh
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
  const pts = Array.from({ length: 901 }, (_, i) => trackPoint((i / 900) * LAP_LENGTH, 0))
  // Whole tiles per lap so the texture meets itself at the start line.
  const tiles = Math.round(LAP_LENGTH / TRACK_REPEAT)
  return ribbon(pts, TRACK_HALF, LAP_LENGTH / tiles, trackSnow())
}

function penaltyTrack(): Group {
  const group = new Group()
  const pts = Array.from({ length: 81 }, (_, i) => penaltyPoint(i, 80))
  group.add(ribbon(pts, 1.6, TRACK_REPEAT, trackSnow()))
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
  // The snow berm behind the targets: a long low mound across all lanes, in the valley's snow.
  const bermGeo = new CylinderGeometry(5, 5, 34, 32, 1)
  bermGeo.setAttribute('color', new Float32BufferAttribute(new Float32Array(bermGeo.attributes.position.count * 3).fill(0.97), 3))
  const berm = new Mesh(bermGeo, valleySnow('low'))
  berm.rotation.z = Math.PI / 2
  berm.scale.set(1, 1, 0.55)
  berm.position.set(RANGE_X, -3.1, BOARD_Z + 3.2)
  berm.receiveShadow = true
  group.add(berm)
  // Target bank: a dark steel housing with a white plate per lane (the classic look: five big black discs are
  // drawn on top as instances, their numbers under them), a red band on top. Drawn sharp enough for the scope.
  const faceTex = canvasTexture(2048, 512, (g) => {
    const grad = g.createLinearGradient(0, 0, 0, 512)
    grad.addColorStop(0, '#ffffff')
    grad.addColorStop(1, '#eef2f7')
    g.fillStyle = grad
    g.fillRect(0, 0, 2048, 512)
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    // 1.45 m across 2048 px: 1412 px per metre; targets 0.25 m apart, centred 0.02 m above the plate's middle.
    const ppm = 2048 / 1.45
    for (let j = 0; j < 5; j++) {
      const x = 1024 + (j - 2) * 0.25 * ppm
      // A grey collar round each disc and its number under it (1 is the shooter's leftmost: the face is turned).
      g.strokeStyle = 'rgba(30,40,60,0.28)'
      g.lineWidth = 6
      g.beginPath()
      g.arc(x, 256 - 0.02 * ppm, 0.0575 * ppm + 14, 0, Math.PI * 2)
      g.stroke()
      g.fillStyle = '#1a2233'
      g.font = '800 64px system-ui, sans-serif'
      g.fillText(String(5 - j), x, 452)
    }
    g.fillStyle = '#c8102e'
    g.fillRect(0, 0, 2048, 26)
    g.fillStyle = '#c8102e'
    g.fillRect(0, 498, 2048, 14)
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
  const discs = new InstancedMesh(new CircleGeometry(1, 48), new MeshBasicMaterial({ color: '#07090d' }), SLOTS * 5)
  const covers = new InstancedMesh(new CircleGeometry(1, 48), new MeshBasicMaterial({ color: '#ffffff' }), SLOTS * 5)
  // Prone: the hit zone (45 mm) inside the 115 mm black, a thin grey ring.
  const zones = new InstancedMesh(new RingGeometry(0.86, 1, 48), new MeshBasicMaterial({ color: '#5d6676' }), SLOTS * 5)
  for (const mesh of [discs, covers, zones]) {
    mesh.frustumCulled = false
    group.add(mesh)
  }
  scene.add(group)
  return { discs, covers, zones }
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
