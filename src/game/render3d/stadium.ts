import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PlaneGeometry,
  Quaternion,
  SRGBColorSpace,
  Vector3,
  type Material,
  type Texture,
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { seeded } from '../logic/rng.ts'
import type { SceneTextures } from './assets.ts'

/**
 * The stadium: grandstands full of instanced spectators (they bob and wave in the vertex shader), a big screen,
 * floodlight towers, a row of national flags, blue sponsor boards (invented marks only), the start/finish gantry
 * and a few cabins. Built once; only the time uniform moves it.
 */

const UP = new Vector3(0, 1, 0)

function canvas(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): CanvasTexture {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  draw(c.getContext('2d')!)
  const t = new CanvasTexture(c)
  t.colorSpace = SRGBColorSpace
  t.anisotropy = 8
  return t
}

function paint(geo: BufferGeometry, rgb: [number, number, number]): BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo
  const n = g.attributes.position.count
  const out = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) out.set(rgb, i * 3)
  g.setAttribute('color', new Float32BufferAttribute(out, 3))
  if (g.attributes.uv) g.deleteAttribute('uv')
  return g
}

/** A stand placed by its front-centre, its length along local x, rows rising towards local -z (away from the track). */
interface StandSpec {
  x: number
  z: number
  len: number
  rows: number
  /** Yaw: 0 faces +z. */
  yaw: number
  roof: boolean
}

const STANDS: StandSpec[] = [
  { x: -18, z: -8.5, len: 22, rows: 8, yaw: 0, roof: true },
  { x: 23, z: -8.5, len: 26, rows: 7, yaw: 0, roof: true },
  // South-west of the straight, facing the approach from the forest.
  { x: -40, z: 13, len: 30, rows: 9, yaw: Math.PI * 0.86, roof: true },
]

function standGeometry(spec: StandSpec, seats: Matrix4[], density: number, rng: () => number): BufferGeometry[] {
  const parts: BufferGeometry[] = []
  const place = new Matrix4().compose(new Vector3(spec.x, 0, spec.z), new Quaternion().setFromAxisAngle(UP, spec.yaw), new Vector3(1, 1, 1))
  const rise = 0.48
  const depth = 0.95
  for (let r = 0; r < spec.rows; r++) {
    const h = 0.6 + r * rise
    const step = new BoxGeometry(spec.len, h, depth).translate(0, h / 2, -r * depth)
    parts.push(paint(step, r % 2 ? [0.55, 0.58, 0.64] : [0.6, 0.63, 0.69]))
    for (let k = 0; k < spec.len / 0.62; k++) {
      if (rng() > density) continue
      const lx = -spec.len / 2 + 0.35 + k * 0.62 + (rng() - 0.5) * 0.15
      const m = new Matrix4().compose(new Vector3(lx, h, -r * depth - 0.15), new Quaternion().setFromAxisAngle(UP, (rng() - 0.5) * 0.5), new Vector3(1, 0.9 + rng() * 0.2, 1))
      seats.push(m.premultiply(place))
    }
  }
  // Back wall and side walls.
  const backH = 0.6 + spec.rows * rise + 1.2
  parts.push(paint(new BoxGeometry(spec.len, backH, 0.3).translate(0, backH / 2, -spec.rows * depth), [0.16, 0.24, 0.42]))
  for (const sx of [-1, 1]) parts.push(paint(new BoxGeometry(0.3, backH, spec.rows * depth).translate((sx * spec.len) / 2, backH / 2, (-spec.rows * depth) / 2 + depth / 2), [0.16, 0.24, 0.42]))
  // Blue front board.
  parts.push(paint(new BoxGeometry(spec.len, 1.0, 0.12).translate(0, 0.5, depth * 0.6), [0.08, 0.2, 0.55]))
  if (spec.roof) {
    const y = backH + 2.4
    parts.push(paint(new BoxGeometry(spec.len + 1.4, 0.3, spec.rows * depth * 0.75).rotateX(-0.1).translate(0, y, -spec.rows * depth * 0.62), [0.2, 0.26, 0.36]))
    parts.push(paint(new BoxGeometry(spec.len + 1.4, 0.12, spec.rows * depth * 0.75).rotateX(-0.1).translate(0, y + 0.2, -spec.rows * depth * 0.62), [0.95, 0.97, 1]))
    for (let k = 0; k <= 4; k++) {
      const lx = -spec.len / 2 + (k * spec.len) / 4
      parts.push(paint(new BoxGeometry(0.22, y, 0.22).translate(lx, y / 2, -spec.rows * depth), [0.3, 0.33, 0.38]))
    }
  }
  return parts.map((p) => p.applyMatrix4(place))
}

/**
 * The crowd: camera-facing cards from the spectator atlas (wb-crowd-sheet, sixteen cheering fans in a 4×4 grid),
 * one instanced draw. Each card picks its fan from its instance number and bobs on its own beat.
 */
function crowd(seats: Matrix4[], time: { value: number }, atlas: Texture): InstancedMesh {
  const geo = new PlaneGeometry(1, 1).translate(0, 0.5, 0)
  const material = new MeshBasicMaterial({ map: atlas, alphaTest: 0.5, alphaToCoverage: true, color: '#d9dee8' })
  material.onBeforeCompile = (shader) => {
    shader.uniforms.time = time
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float time;')
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
float fanId = float(gl_InstanceID);
float fanHash = fract(sin(fanId * 12.9898) * 43758.5453);
float fan = floor(fract(fanHash * 7.31) * 16.0);
vMapUv = vec2((mod(fan, 4.0) + vMapUv.x) / 4.0, (3.0 - floor(fan / 4.0) + vMapUv.y) / 4.0);`,
      )
      .replace(
        '#include <project_vertex>',
        `vec3 fanC = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
float fanS = length(instanceMatrix[1].xyz);
fanC.y += max(0.0, sin(time * (4.0 + fanHash * 3.0) + fanId * 1.7)) * 0.07 * (0.4 + step(0.55, fanHash));
vec3 fanTo = cameraPosition - fanC;
vec3 fanR = normalize(vec3(fanTo.z, 0.0, -fanTo.x) + vec3(1e-5, 0.0, 0.0));
vec3 fanW = fanC + (fanR * transformed.x * 1.2 + vec3(0.0, transformed.y * 1.8, 0.0)) * fanS;
vec4 mvPosition = viewMatrix * vec4(fanW, 1.0);
gl_Position = projectionMatrix * mvPosition;`,
      )
  }
  const mesh = new InstancedMesh(geo, material, seats.length)
  seats.forEach((m, i) => mesh.setMatrixAt(i, m))
  mesh.computeBoundingSphere()
  // The cards turn to the camera, so the instances' own bounds are only roughly right.
  mesh.frustumCulled = false
  return mesh
}

/** Flags of a few nations, drawn once into an atlas (8 cells across). */
const NATIONS: ((g: CanvasRenderingContext2D, w: number, h: number) => void)[] = [
  // Norway
  (g, w, h) => {
    g.fillStyle = '#ba0c2f'
    g.fillRect(0, 0, w, h)
    g.fillStyle = '#fff'
    g.fillRect(w * 0.28, 0, w * 0.18, h)
    g.fillRect(0, h * 0.38, w, h * 0.24)
    g.fillStyle = '#00205b'
    g.fillRect(w * 0.32, 0, w * 0.1, h)
    g.fillRect(0, h * 0.44, w, h * 0.12)
  },
  // Germany
  (g, w, h) => ['#000', '#dd0000', '#ffce00'].forEach((c, i) => ((g.fillStyle = c), g.fillRect(0, (i * h) / 3, w, h / 3 + 1))),
  // France
  (g, w, h) => ['#0055a4', '#fff', '#ef4135'].forEach((c, i) => ((g.fillStyle = c), g.fillRect((i * w) / 3, 0, w / 3 + 1, h))),
  // Czechia
  (g, w, h) => {
    g.fillStyle = '#fff'
    g.fillRect(0, 0, w, h / 2)
    g.fillStyle = '#d7141a'
    g.fillRect(0, h / 2, w, h / 2)
    g.fillStyle = '#11457e'
    g.beginPath()
    g.moveTo(0, 0)
    g.lineTo(w * 0.5, h / 2)
    g.lineTo(0, h)
    g.fill()
  },
  // Sweden
  (g, w, h) => {
    g.fillStyle = '#006aa7'
    g.fillRect(0, 0, w, h)
    g.fillStyle = '#fecc00'
    g.fillRect(w * 0.31, 0, w * 0.14, h)
    g.fillRect(0, h * 0.41, w, h * 0.18)
  },
  // Italy
  (g, w, h) => ['#009246', '#fff', '#ce2b37'].forEach((c, i) => ((g.fillStyle = c), g.fillRect((i * w) / 3, 0, w / 3 + 1, h))),
  // Austria
  (g, w, h) => ['#c8102e', '#fff', '#c8102e'].forEach((c, i) => ((g.fillStyle = c), g.fillRect(0, (i * h) / 3, w, h / 3 + 1))),
  // Finland
  (g, w, h) => {
    g.fillStyle = '#fff'
    g.fillRect(0, 0, w, h)
    g.fillStyle = '#002f6c'
    g.fillRect(w * 0.28, 0, w * 0.16, h)
    g.fillRect(0, h * 0.4, w, h * 0.2)
  },
]

function flagAtlas(): CanvasTexture {
  return canvas(1024, 80, (g) => {
    NATIONS.forEach((draw, i) => {
      g.save()
      g.translate(i * 128, 0)
      draw(g, 128, 80)
      g.restore()
    })
  })
}

/** Waving cloth: vertices keep their pole root and distance along the cloth for the wave. */
function waving(material: MeshLambertMaterial, time: { value: number }, amp: number): MeshLambertMaterial {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.time = time
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float time;\nattribute vec3 root;\nattribute float along;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vec3 flatD = transformed - root; flatD.y = 0.0;
vec3 side = normalize(cross(normalize(flatD + vec3(1e-4, 0.0, 0.0)), vec3(0.0, 1.0, 0.0)));
transformed += side * sin(along * 3.2 - time * 6.0 + root.x * 0.9 + root.z) * ${amp.toFixed(3)} * along;
transformed.y -= along * along * 0.03;`,
      )
  }
  return material
}

function flagPiece(x: number, y: number, z: number, yaw: number, w: number, h: number, cell: number, cells: number): BufferGeometry {
  const flag = new PlaneGeometry(w, h, 8, 2).translate(w / 2, 0, 0)
  const uv = flag.attributes.uv as BufferAttribute
  for (let i = 0; i < uv.count; i++) uv.setX(i, (cell + uv.getX(i)) / cells)
  flag.rotateY(yaw)
  flag.translate(x, y, z)
  const n = flag.attributes.position.count
  const root = new Float32Array(n * 3)
  const along = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    root.set([x, y, z], i * 3)
    along[i] = Math.hypot(flag.attributes.position.getX(i) - x, flag.attributes.position.getZ(i) - z)
  }
  flag.setAttribute('root', new BufferAttribute(root, 3))
  flag.setAttribute('along', new BufferAttribute(along, 1))
  return flag
}

function nationalFlags(time: { value: number }): Group {
  const group = new Group()
  const flags: BufferGeometry[] = []
  const poles: BufferGeometry[] = []
  const spots: [number, number, number][] = []
  for (let x = -28; x <= 36; x += 3.2) if (Math.abs(x) > 6) spots.push([x, -16.5, 0])
  for (let k = 0; k < 8; k++) spots.push([-56 + k * 3.2 * 0.6, 22 + k * 3.2 * 0.8, 1])
  spots.forEach(([x, z], i) => {
    const pole = new CylinderGeometry(0.05, 0.06, 7.5, 5).translate(x, 3.75, z)
    pole.deleteAttribute('uv')
    poles.push(pole)
    flags.push(flagPiece(x, 6.6, z, 0.4 + Math.sin(i) * 0.2, 1.9, 1.2, i % NATIONS.length, NATIONS.length))
  })
  const cloth = new Mesh(mergeGeometries(flags), waving(new MeshLambertMaterial({ map: flagAtlas(), side: DoubleSide }), time, 0.16))
  cloth.castShadow = true
  group.add(cloth, new Mesh(mergeGeometries(poles), new MeshLambertMaterial({ color: '#d9dee8' })))
  return group
}

/**
 * Sponsor boards from the banner atlas (wb-banners: six invented marks, one per row). Each run is cut into panels
 * of one banner each; a free-standing board gets a face on both sides, each reading the right way round.
 */
interface BoardRun {
  /** Start and end of the board along the ground. */
  a: Vector3
  b: Vector3
  /** Height of the board's bottom and its face height. */
  y: number
  h: number
  /** Which side(s) face out: +1 the left of a → b seen from above (normal = up × dir), -1 the other, 0 both. */
  side: number
}

function bannerBoards(runs: BoardRun[], atlas: Texture): Mesh {
  const pos: number[] = []
  const uv: number[] = []
  const idx: number[] = []
  let next = 0
  const quad = (bl: Vector3, right: Vector3, up: Vector3, row: number) => {
    const i = pos.length / 3
    const br = bl.clone().add(right)
    pos.push(...bl.toArray(), ...br.toArray(), ...br.clone().add(up).toArray(), ...bl.clone().add(up).toArray())
    const v0 = 1 - (row + 1) / 6 + 0.004
    const v1 = 1 - row / 6 - 0.004
    uv.push(0, v0, 1, v0, 1, v1, 0, v1)
    idx.push(i, i + 1, i + 2, i, i + 2, i + 3)
  }
  for (const run of runs) {
    const dir = run.b.clone().sub(run.a)
    const len = dir.length()
    dir.normalize()
    const n = new Vector3().crossVectors(UP, dir)
    const panels = Math.max(1, Math.round(len / (run.h * 8)))
    const w = len / panels
    const up = new Vector3(0, run.h, 0)
    for (let k = 0; k < panels; k++) {
      const row = next++ % 6
      const start = run.a.clone().addScaledVector(dir, k * w).setY(run.y)
      // Seen from +n, "right" is dir × up… i.e. -dir; from -n it is +dir.
      if (run.side >= 0) quad(start.clone().addScaledVector(dir, w).addScaledVector(n, 0.03), dir.clone().multiplyScalar(-w), up, row)
      if (run.side <= 0) quad(start.clone().addScaledVector(n, -0.03), dir.clone().multiplyScalar(w), up, row)
    }
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3))
  geo.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  geo.setIndex(idx)
  geo.computeBoundingSphere()
  return new Mesh(geo, new MeshBasicMaterial({ map: atlas, color: '#e8ecf2' }))
}

function boards(atlas: Texture): Group {
  const group = new Group()
  // Along both sides of the straight and up the approach: a dark frame with a banner face on each side.
  const runs: [number, number, number][] = [
    [-30, -6, -4.3],
    [6, 42, -4.3],
    [-40, -20, 4.2],
    [20, 40, 4.2],
  ]
  const faces: BoardRun[] = []
  const frames: BufferGeometry[] = []
  for (const [x0, x1, z] of runs) {
    frames.push(new BoxGeometry(x1 - x0, 0.95, 0.05).translate((x0 + x1) / 2, 0.5, z))
    faces.push({ a: new Vector3(x0, 0, z), b: new Vector3(x1, 0, z), y: 0.1, h: 0.82, side: 0 })
  }
  // The stands' front boards.
  for (const spec of STANDS) {
    const place = new Matrix4().compose(new Vector3(spec.x, 0, spec.z), new Quaternion().setFromAxisAngle(UP, spec.yaw), new Vector3(1, 1, 1))
    const a = new Vector3(spec.len / 2, 0, 0.95 * 0.6 + 0.06).applyMatrix4(place)
    const b = new Vector3(-spec.len / 2, 0, 0.95 * 0.6 + 0.06).applyMatrix4(place)
    faces.push({ a, b, y: 0.06, h: 0.88, side: 1 })
  }
  group.add(new Mesh(mergeGeometries(frames), new MeshLambertMaterial({ color: '#16203a' })), bannerBoards(faces, atlas))
  return group
}

/** The big screen: a live picture of the race (a skier on a sunny course) with a results strip. */
function screenTexture(): CanvasTexture {
  return canvas(640, 360, (g) => {
    const sky = g.createLinearGradient(0, 0, 0, 200)
    sky.addColorStop(0, '#2d6fd6')
    sky.addColorStop(1, '#bcd6f5')
    g.fillStyle = sky
    g.fillRect(0, 0, 640, 360)
    // Mountains and forest.
    g.fillStyle = '#eef3fb'
    g.beginPath()
    g.moveTo(0, 170)
    for (let x = 0; x <= 640; x += 20) g.lineTo(x, 150 - Math.abs(Math.sin(x * 0.013) * 60) - Math.sin(x * 0.05) * 10)
    g.lineTo(640, 200)
    g.lineTo(0, 200)
    g.fill()
    g.fillStyle = '#1f3a30'
    for (let x = 0; x < 640; x += 12) {
      g.beginPath()
      g.moveTo(x, 205)
      g.lineTo(x + 6, 160 + Math.sin(x) * 12)
      g.lineTo(x + 12, 205)
      g.fill()
    }
    g.fillStyle = '#f4f7fc'
    g.fillRect(0, 200, 640, 160)
    // Two skiers: navy suits, bibs.
    for (const [x, s] of [
      [290, 1.4],
      [430, 0.9],
    ] as const) {
      g.save()
      g.translate(x, 300 - (1.4 - s) * 60)
      g.scale(s, s)
      g.strokeStyle = '#141a2a'
      g.lineWidth = 3
      g.beginPath()
      g.moveTo(-40, 40)
      g.lineTo(-5, 52)
      g.moveTo(40, 40)
      g.lineTo(10, 52)
      g.stroke()
      g.fillStyle = '#1b2a5a'
      g.fillRect(-12, -40, 24, 50)
      g.fillStyle = '#fff'
      g.fillRect(-11, -38, 22, 20)
      g.fillStyle = '#c1121f'
      g.fillRect(-11, -38, 22, 5)
      g.fillStyle = '#1b2a5a'
      g.beginPath()
      g.arc(0, -50, 9, 0, 7)
      g.fill()
      g.fillRect(-12, 8, 9, 40)
      g.fillRect(3, 8, 9, 40)
      g.strokeStyle = '#c1121f'
      g.lineWidth = 3
      g.beginPath()
      g.moveTo(-14, -30)
      g.lineTo(-34, 44)
      g.moveTo(14, -30)
      g.lineTo(34, 44)
      g.stroke()
      g.restore()
    }
    // Live bug and lower third.
    g.fillStyle = '#d90429'
    g.fillRect(20, 18, 74, 30)
    g.fillStyle = '#fff'
    g.font = 'italic 900 22px "Barlow Condensed", system-ui, sans-serif'
    g.fillText('LIVE', 34, 41)
    g.fillStyle = 'rgba(8,20,48,0.88)'
    g.fillRect(20, 300, 600, 42)
    g.fillStyle = '#4fd1ff'
    g.fillRect(20, 300, 8, 42)
    g.fillStyle = '#fff'
    g.font = 'italic 800 24px "Barlow Condensed", system-ui, sans-serif'
    g.fillText('SPRINT   1. NOR  18:31.4    2. FRA  +4.2    3. GER  +9.8', 40, 329)
  })
}

function bigScreen(x: number, z: number, yaw: number): Group {
  const group = new Group()
  const frame = new MeshLambertMaterial({ color: '#1b1f27' })
  const w = 9
  const h = 5.1
  const body = new Mesh(new BoxGeometry(w + 0.6, h + 0.6, 0.5), frame)
  body.position.y = 5.6 + h / 2
  body.castShadow = true
  const face = new Mesh(new PlaneGeometry(w, h), new MeshBasicMaterial({ map: screenTexture(), color: new Color(1.25, 1.25, 1.25) }))
  face.position.set(0, 5.6 + h / 2, 0.26)
  for (const sx of [-1, 1]) {
    const leg = new Mesh(new BoxGeometry(0.4, 5.8, 0.4), frame)
    leg.position.set(sx * (w / 2 - 1), 2.9, -0.1)
    leg.castShadow = true
    group.add(leg)
  }
  group.add(body, face)
  group.position.set(x, 0, z)
  group.rotation.y = yaw
  return group
}

function lampTexture(): CanvasTexture {
  return canvas(64, 48, (g) => {
    g.fillStyle = '#1a1d24'
    g.fillRect(0, 0, 64, 48)
    for (let r = 0; r < 3; r++)
      for (let k = 0; k < 4; k++) {
        const grad = g.createRadialGradient(8 + k * 16, 8 + r * 16, 0, 8 + k * 16, 8 + r * 16, 7)
        grad.addColorStop(0, '#ffffff')
        grad.addColorStop(0.6, '#eaf2ff')
        grad.addColorStop(1, '#6d7890')
        g.fillStyle = grad
        g.fillRect(2 + k * 16, 2 + r * 16, 12, 12)
      }
  })
}

function lightTowers(): Group {
  const group = new Group()
  const steel = new MeshLambertMaterial({ color: '#8d95a3' })
  const lamps = new MeshBasicMaterial({ map: lampTexture(), color: new Color(2.2, 2.2, 2.2) })
  const spots: [number, number, number][] = [
    [-52, -20, 0.6],
    [-18, 30, 2.6],
    [-64, 8, 1.9],
    [44, -20, -0.6],
    [30, 66, -2.6],
  ]
  for (const [x, z, yaw] of spots) {
    const mast = new Mesh(new CylinderGeometry(0.22, 0.45, 24, 6), steel)
    mast.position.set(x, 12, z)
    mast.castShadow = true
    const head = new Mesh(new BoxGeometry(3.4, 2.4, 0.3), steel)
    head.position.set(x, 24.6, z)
    head.rotation.set(-0.25, yaw, 0, 'YXZ')
    const face = new Mesh(new PlaneGeometry(3.2, 2.2), lamps)
    face.position.copy(head.position).add(new Vector3(0, 0, 0.17).applyEuler(head.rotation))
    face.rotation.copy(head.rotation)
    group.add(mast, head, face)
  }
  return group
}

function cabins(): Group {
  const group = new Group()
  const walls = new MeshLambertMaterial({ color: '#e9edf3' })
  const roof = new MeshLambertMaterial({ color: '#f7f9fc' })
  const dark = new MeshLambertMaterial({ color: '#33415c' })
  const spots: [number, number, number, number][] = [
    [-8, -24, 7, 0],
    [30, -22, 9, 0],
  ]
  for (const [x, z, w, yaw] of spots) {
    const g = new Group()
    const body = new Mesh(new BoxGeometry(w, 3, 4), walls)
    body.position.y = 1.5
    const band = new Mesh(new BoxGeometry(w + 0.02, 0.6, 4.02), dark)
    band.position.y = 2.2
    const top = new Mesh(new ConeGeometry(Math.hypot(w, 4) / 2 + 0.2, 1.4, 4, 1).rotateY(Math.PI / 4).scale(w / 4, 1, 1), roof)
    top.position.y = 3.7
    for (const m of [body, top, band]) {
      m.castShadow = true
      m.receiveShadow = true
      g.add(m)
    }
    g.position.set(x, 0, z)
    g.rotation.y = yaw
    group.add(g)
  }
  return group
}

/** Start/finish gantry over the straight at x = 0, with a clock. */
function gantry(): Group {
  const group = new Group()
  const blue = new MeshLambertMaterial({ color: '#172a5e' })
  for (const z of [-4.6, 4.6]) {
    const p = new Mesh(new BoxGeometry(0.6, 5.2, 0.6), blue)
    p.position.set(0, 2.6, z)
    p.castShadow = true
    group.add(p)
  }
  const tex = canvas(1024, 128, (g) => {
    g.fillStyle = '#0d2f86'
    g.fillRect(0, 0, 1024, 128)
    g.fillStyle = '#4fd1ff'
    g.fillRect(0, 118, 1024, 10)
    g.fillStyle = '#fff'
    g.font = 'italic 900 84px "Barlow Condensed", system-ui, sans-serif'
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText('START · FINISH · WHITEBEAT', 512, 64)
  })
  const face = new MeshBasicMaterial({ map: tex })
  const beam = new Mesh(new BoxGeometry(0.5, 1.3, 9.8), [blue, blue, blue, blue, face, face])
  beam.position.set(0, 5.2, 0)
  beam.castShadow = true
  group.add(beam)
  return group
}

export interface Stadium {
  group: Group
  crowd: InstancedMesh
}

export function stadium(time: { value: number }, quality: 'high' | 'low', textures: SceneTextures): Stadium {
  const group = new Group()
  const rng = seeded(5)
  const seats: Matrix4[] = []
  const parts: BufferGeometry[] = []
  for (const spec of STANDS) parts.push(...standGeometry(spec, seats, quality === 'high' ? 0.92 : 0.55, rng))
  // Fans standing along the fences of the straight.
  for (let x = -40; x < 40; x += 0.75) {
    if (Math.abs(x) < 7 || rng() < 0.35) continue
    seats.push(new Matrix4().compose(new Vector3(x + rng() * 0.3, 0, -5.3 - rng() * 1.2), new Quaternion().setFromAxisAngle(UP, (rng() - 0.5) * 0.6), new Vector3(1, 0.92 + rng() * 0.16, 1)))
  }
  const stands = new Mesh(mergeGeometries(parts), new MeshLambertMaterial({ vertexColors: true }) as Material)
  stands.castShadow = true
  stands.receiveShadow = true
  // Shuffled, so showing only the first part of the instances (lower quality levels) thins every stand evenly.
  for (let i = seats.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[seats[i], seats[j]] = [seats[j], seats[i]]
  }
  const people = crowd(seats, time, textures.crowd)
  group.add(stands, people, nationalFlags(time), boards(textures.banners), bigScreen(-27, 30, -2.25), lightTowers(), cabins(), gantry())
  return { group, crowd: people }
}
