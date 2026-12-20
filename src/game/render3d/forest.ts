import {
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  PlaneGeometry,
  Quaternion,
  Vector3,
  type Material,
} from 'three'
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { seeded } from '../logic/rng.ts'
import { LAP_LENGTH } from '../logic/track.ts'
import { inStadium, nearTrack, PENALTY, RANGE_X, trackPoint, BOARD_Z } from './layout.ts'
import { GLSL_NOISE } from './noise.ts'

/**
 * The forest along the course: snow-laden spruces (instanced in chunks so the camera's frustum culls them, near
 * chunks drawn with a detailed tree that casts shadows, far ones with a cheap one), rocky banks with snow caps,
 * and the red course flags along the track edges.
 */

/** Lambert with snow on every upward-facing surface (world normal, broken up by noise), for trees and rocks. */
export function snowCovered(material: MeshLambertMaterial, opts: { threshold: number; noise: number; scale: number; snow?: Color; clump?: number }): MeshLambertMaterial {
  const snow = opts.snow ?? new Color('#f3f7ff')
  material.onBeforeCompile = (shader) => {
    shader.uniforms.snowColour = { value: snow }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSnowN;\nvarying vec3 vSnowP;')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
vec4 snowP = vec4(transformed, 1.0);
vec3 snowN = objectNormal;
#ifdef USE_INSTANCING
snowP = instanceMatrix * snowP;
snowN = mat3(instanceMatrix) * snowN;
#endif
vSnowP = (modelMatrix * snowP).xyz;
vSnowN = normalize(mat3(modelMatrix) * snowN);`,
      )
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform vec3 snowColour;\nvarying vec3 vSnowN;\nvarying vec3 vSnowP;\n${GLSL_NOISE}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
float snowFine = 0.5 * (nNoise(vSnowP.xy * 6.0) + nNoise(vSnowP.zy * 6.0 + 17.0));
float snowNoise = nNoise(vSnowP.xz * ${opts.scale.toFixed(3)} + vSnowP.y * 0.7) - 0.5 + (snowFine - 0.5) * ${(opts.clump ?? 0).toFixed(2)};
diffuseColor.rgb *= 1.0 - ${(opts.clump ?? 0).toFixed(2)} * 0.5 * (1.0 - snowFine);
float snowAmt = smoothstep(${(opts.threshold - 0.08).toFixed(3)}, ${(opts.threshold + 0.08).toFixed(3)}, normalize(vSnowN).y + snowNoise * ${opts.noise.toFixed(3)});
diffuseColor.rgb = mix(diffuseColor.rgb, snowColour, snowAmt);`,
      )
  }
  return material
}

function paint(geo: BufferGeometry, colour: (x: number, y: number, z: number) => [number, number, number]): BufferGeometry {
  const pos = geo.attributes.position
  const out = new Float32Array(pos.count * 3)
  for (let i = 0; i < pos.count; i++) out.set(colour(pos.getX(i), pos.getY(i), pos.getZ(i)), i * 3)
  geo.setAttribute('color', new Float32BufferAttribute(out, 3))
  return geo
}

/**
 * A spruce: drooping tiers with ragged edges, each a smooth-shaded top surface (centre, a mid ring, a drooping
 * outer ring) and a dark underside, narrowing to a spire. The shader lays clumps of snow on the upward faces.
 */
function spruce(tiers: number, segs: number, underside: boolean, seed: number): BufferGeometry {
  const rng = seeded(seed)
  const parts: BufferGeometry[] = []
  const height = 11
  const needle = (k: number): [number, number, number] => [0.04 + k * 0.02, 0.12 + k * 0.04, 0.09 + k * 0.025]
  for (let t = 0; t < tiers; t++) {
    const f = t / (tiers - 1)
    const y = 0.6 + f * (height - 1.6)
    const radius = 1.85 * Math.pow(1 - f, 1.0) + 0.22
    const droop = 0.55 + radius * 0.45
    const top = y + droop * 0.8
    const pos: number[] = [0, top, 0]
    const off = rng() * Math.PI
    const outer: number[] = []
    for (let i = 0; i < segs; i++) {
      const a = off + (i / segs) * Math.PI * 2
      const r = radius * (i % 2 ? 0.74 : 1) * (0.85 + rng() * 0.3)
      // Mid ring: the branch rises from the trunk before it droops.
      pos.push(Math.cos(a) * r * 0.5, top - droop * 0.32, Math.sin(a) * r * 0.5)
      outer.push(Math.cos(a) * r, y - droop * 0.2 + (i % 2 ? 0.16 : -0.06) + rng() * 0.1, Math.sin(a) * r)
    }
    pos.push(...outer)
    const idx: number[] = []
    for (let i = 0; i < segs; i++) {
      const m0 = 1 + i
      const m1 = 1 + ((i + 1) % segs)
      const o0 = 1 + segs + i
      const o1 = 1 + segs + ((i + 1) % segs)
      idx.push(0, m1, m0, m0, m1, o1, m0, o1, o0)
    }
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(pos, 3))
    g.setIndex(idx)
    g.computeVertexNormals()
    const shade = 0.6 + rng() * 0.6
    parts.push(paint(g.toNonIndexed(), () => needle(shade)))
    if (underside) {
      const u: number[] = []
      for (let i = 0; i < segs; i++) {
        const j = (i + 1) % segs
        u.push(0, y - droop * 0.05, 0, outer[i * 3], outer[i * 3 + 1], outer[i * 3 + 2], outer[j * 3], outer[j * 3 + 1], outer[j * 3 + 2])
      }
      const ug = new BufferGeometry()
      ug.setAttribute('position', new Float32BufferAttribute(u, 3))
      ug.computeVertexNormals()
      parts.push(paint(ug, () => [0.05, 0.11, 0.09]))
    }
  }
  // The spire.
  const spire = new BufferGeometry()
  spire.setAttribute('position', new Float32BufferAttribute([0, height + 0.9, 0, 0.18, height - 0.4, 0, -0.09, height - 0.4, 0.16, 0, height + 0.9, 0, -0.09, height - 0.4, 0.16, -0.09, height - 0.4, -0.16, 0, height + 0.9, 0, -0.09, height - 0.4, -0.16, 0.18, height - 0.4, 0], 3))
  spire.computeVertexNormals()
  parts.push(paint(spire, () => needle(0.8)))
  if (underside) {
    const trunk = new CylinderGeometry(0.1, 0.17, 1.4, 5, 1, true).translate(0, 0.6, 0).toNonIndexed()
    paint(trunk, () => [0.22, 0.15, 0.11])
    trunk.deleteAttribute('uv')
    parts.push(trunk)
  }
  return mergeGeometries(parts)
}

export interface Forest {
  group: Group
  /** Switches each chunk between the detailed and the cheap tree by its distance from the camera. */
  update(camera: Vector3): void
  /** Distance (m) up to which chunks use the detailed tree. */
  near: number
  /** Whether the detailed trees cast shadows. */
  setShadows(on: boolean): void
}

interface Chunk {
  centre: Vector3
  hi: InstancedMesh
  lo: InstancedMesh
}

export function forest(quality: 'high' | 'low', groundHeight: (x: number, z: number) => number): Forest {
  const rng = seeded(41)
  const CHUNK = 42
  const cells = new Map<string, Matrix4[]>()
  const m = new Matrix4()
  const q = new Quaternion()
  const up = new Vector3(0, 1, 0)
  const target = quality === 'high' ? 3800 : 2400
  let placed = 0
  for (let tries = 0; tries < 60000 && placed < target; tries++) {
    const x = -235 + rng() * 470
    const z = -265 + rng() * 450
    if (Math.hypot(x, z + 30) > 215) continue
    if (inStadium(x, z)) continue
    if (Math.abs(x - RANGE_X) < 26 && z > -6 && z < BOARD_Z + 10) continue
    if (Math.hypot(x - PENALTY.x, z - PENALTY.z) < 14) continue
    // Stands, screen, towers and buildings round the stadium.
    if (x > -18 && x < 50 && z > -32 && z < -6) continue
    if (x > -60 && x < -14 && z > 2 && z < 34) continue
    const d = nearTrack(x, z).d
    if (d < 7.2) continue
    // A dense wall along the track, thinning into the distance.
    const keep = d < 26 ? 1 : d < 70 ? 0.5 : 0.22
    if (rng() > keep) continue
    const s = 1.0 + rng() * 0.6 + (d > 30 ? 0.3 : 0)
    q.setFromAxisAngle(up, rng() * Math.PI * 2)
    m.compose(new Vector3(x, groundHeight(x, z) - 0.25, z), q, new Vector3(s * (0.9 + rng() * 0.2), s * (0.85 + rng() * 0.35), s * (0.9 + rng() * 0.2)))
    const key = `${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`
    let list = cells.get(key)
    if (!list) cells.set(key, (list = []))
    list.push(m.clone())
    placed++
  }
  const hiGeo = spruce(quality === 'high' ? 9 : 7, quality === 'high' ? 9 : 8, true, 5)
  const loGeo = spruce(5, 7, false, 9)
  const material = snowCovered(new MeshLambertMaterial({ vertexColors: true }), { threshold: 0.66, noise: 0.75, scale: 1.4, clump: 0.7 })
  const group = new Group()
  const chunks: Chunk[] = []
  for (const [key, list] of cells) {
    const [cx, cz] = key.split(',').map(Number)
    const make = (geo: BufferGeometry, shadow: boolean) => {
      const mesh = new InstancedMesh(geo, material, list.length)
      list.forEach((s, i) => mesh.setMatrixAt(i, s))
      mesh.computeBoundingSphere()
      mesh.castShadow = shadow
      mesh.receiveShadow = true
      group.add(mesh)
      return mesh
    }
    chunks.push({ centre: new Vector3((cx + 0.5) * CHUNK, 0, (cz + 0.5) * CHUNK), hi: make(hiGeo, true), lo: make(loGeo, false) })
  }
  return {
    group,
    near: quality === 'high' ? 52 : 45,
    setShadows(on: boolean) {
      for (const c of chunks) c.hi.castShadow = on
    },
    update(camera: Vector3) {
      const near = this.near
      for (const c of chunks) {
        const d = Math.hypot(c.centre.x - camera.x, c.centre.z - camera.z)
        c.hi.visible = d < near
        c.lo.visible = d >= near
      }
    },
  }
}

/** Rocks on the banks of the forest stretch: lumpy, half buried, with snow on their tops. */
export function rocks(groundHeight: (x: number, z: number) => number): InstancedMesh {
  const ico = new IcosahedronGeometry(1, 3)
  ico.deleteAttribute('uv')
  ico.deleteAttribute('normal')
  const geo = mergeVertices(ico)
  const pos = geo.attributes.position as BufferAttribute
  for (let i = 0; i < pos.count; i++) {
    const v = new Vector3().fromBufferAttribute(pos, i)
    const k = 1 + Math.sin(v.x * 3.1 + v.y * 2.3) * 0.16 + Math.sin(v.z * 5.7 - v.x * 1.3) * 0.08 + Math.cos(v.y * 9.1 + v.z * 4) * 0.05
    v.multiplyScalar(k)
    // Flat-ish top shelves and a buried base.
    if (v.y > 0.45) v.y = 0.45 + (v.y - 0.45) * 0.5
    if (v.y < -0.2) v.y = -0.2 + (v.y + 0.2) * 0.3
    pos.setXYZ(i, v.x, v.y, v.z)
  }
  geo.computeVertexNormals()
  const flat = geo
  paint(flat, (x, y, z) => {
    const n = 0.5 + Math.sin(x * 9 + z * 7) * 0.25 + Math.sin(y * 13) * 0.15
    return [0.2 + n * 0.12, 0.2 + n * 0.11, 0.21 + n * 0.1]
  })
  const material = snowCovered(new MeshLambertMaterial({ vertexColors: true }), { threshold: 0.55, noise: 0.7, scale: 2.3 })
  const rng = seeded(17)
  const mats: Matrix4[] = []
  const m = new Matrix4()
  const q = new Quaternion()
  for (let s = 0; s < LAP_LENGTH && mats.length < 150; s += 1.6) {
    // Only along the forest part of the loop, not in the stadium.
    if (s < 40 || s > 262) continue
    if (rng() > 0.55) continue
    const p = trackPoint(s, 0)
    const side = rng() < 0.5 ? -1 : 1
    const d = 7.4 + rng() * 6
    const x = p.x - Math.sin(p.yaw) * side * d
    const z = p.z + Math.cos(p.yaw) * side * d
    if (inStadium(x, z)) continue
    const big = rng() < 0.2
    const sx = (big ? 1.2 : 0.45) + rng() * (big ? 1.0 : 0.6)
    q.setFromAxisAngle(new Vector3(0, 1, 0), rng() * 6.28)
    m.compose(new Vector3(x, groundHeight(x, z) - sx * 0.2, z), q, new Vector3(sx, sx * (0.55 + rng() * 0.4), sx * (0.8 + rng() * 0.5)))
    mats.push(m.clone())
  }
  const mesh = new InstancedMesh(flat, material as Material, mats.length)
  mats.forEach((mm, i) => mesh.setMatrixAt(i, mm))
  mesh.computeBoundingSphere()
  mesh.castShadow = true
  mesh.receiveShadow = true
  return mesh
}

/** Red course flags (a few blue ones) on thin poles along both track edges, waving in one draw call. */
export function courseFlags(time: { value: number }): Group {
  const parts: BufferGeometry[] = []
  const poles: BufferGeometry[] = []
  const rng = seeded(23)
  let k = 0
  for (let s = 4; s < LAP_LENGTH; s += 9.5) {
    // Skip the stadium straight (it has fences and banners) but keep the approach.
    const p = trackPoint(s, 0)
    if (Math.abs(p.z) < 6 && p.x > -26 && p.x < 40) continue
    const side = k++ % 2 ? 1 : -1
    const d = 4.9 + rng() * 0.5
    const x = p.x - Math.sin(p.yaw) * side * d
    const z = p.z + Math.cos(p.yaw) * side * d
    const y = p.y
    const pole = new CylinderGeometry(0.022, 0.026, 1.5, 5).translate(x, y + 0.75, z)
    pole.deleteAttribute('uv')
    poles.push(pole)
    const flag = new PlaneGeometry(0.5, 0.34, 5, 1)
    flag.translate(0.25, 0, 0)
    // Turn the flag to stream back along the track.
    const yaw = -p.yaw + Math.PI + (rng() - 0.5) * 0.5
    flag.rotateY(yaw)
    flag.translate(x, y + 1.32, z)
    const blue = rng() < 0.12
    paint(flag, () => (blue ? [0.08, 0.25, 0.75] : [0.85, 0.06, 0.07]))
    const n = flag.attributes.position.count
    const root = new Float32Array(n * 3)
    const along = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      root.set([x, y + 1.32, z], i * 3)
      along[i] = Math.hypot(flag.attributes.position.getX(i) - x, flag.attributes.position.getZ(i) - z)
    }
    flag.setAttribute('root', new BufferAttribute(root, 3))
    flag.setAttribute('along', new BufferAttribute(along, 1))
    flag.deleteAttribute('uv')
    parts.push(flag)
  }
  const material = new MeshLambertMaterial({ vertexColors: true, side: DoubleSide })
  material.onBeforeCompile = (shader) => {
    shader.uniforms.time = time
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float time;\nattribute vec3 root;\nattribute float along;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
float wave = sin(along * 9.0 - time * 8.0 + root.x * 0.7) * 0.06 * along / 0.5;
vec3 side = normalize(cross(normalize(transformed - root + vec3(0.0001)), vec3(0.0, 1.0, 0.0)));
transformed += side * wave;
transformed.y -= along * along * 0.08;`,
      )
  }
  const group = new Group()
  const flags = new Mesh(mergeGeometries(parts), material)
  flags.castShadow = true
  const poleMesh = new Mesh(mergeGeometries(poles), new MeshLambertMaterial({ color: '#2b2f36' }))
  poleMesh.castShadow = true
  group.add(flags, poleMesh)
  return group
}
