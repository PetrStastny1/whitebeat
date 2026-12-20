import {
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshDepthMaterial,
  MeshLambertMaterial,
  PlaneGeometry,
  Quaternion,
  Vector3,
  type Material,
  type Texture,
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

export interface Forest {
  group: Group
  /** Whether the trees cast shadows. */
  setShadows(on: boolean): void
}

/**
 * Turns an instanced unit quad (x −0.5…0.5, y 0…1) into upright cards that face the camera, sized by the
 * instance's x / y scale, with the picture taken from cell `variant` of a cols × rows atlas. In the shadow pass
 * the "camera" is the sun, so the same card turns to the sun and casts the tree's own silhouette.
 */
export function uprightCards(material: Material, cols: number, rows: number): void {
  const prev = material.onBeforeCompile.bind(material)
  material.customProgramCacheKey = () => `upright-${cols}x${rows}`
  material.onBeforeCompile = (shader, renderer) => {
    prev(shader, renderer)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float variant;')
      .replace('#include <uv_vertex>', `#include <uv_vertex>\nvMapUv = vec2((mod(variant, ${cols.toFixed(1)}) + vMapUv.x) / ${cols.toFixed(1)}, (${(rows - 1).toFixed(1)} - floor(variant / ${cols.toFixed(1)}) + vMapUv.y) / ${rows.toFixed(1)});`)
      .replace(
        '#include <project_vertex>',
        `vec3 bbC = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
vec2 bbS = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz));
vec3 bbTo = cameraPosition - bbC;
vec3 bbR = normalize(vec3(bbTo.z, 0.0, -bbTo.x) + vec3(1e-5, 0.0, 0.0));
vec3 bbW = bbC + bbR * transformed.x * bbS.x + vec3(0.0, transformed.y * bbS.y, 0.0);
vec4 mvPosition = viewMatrix * vec4(bbW, 1.0);
gl_Position = projectionMatrix * mvPosition;`,
      )
  }
}

/**
 * The forest along the course: every spruce is a camera-facing card from the spruce atlas (wb-spruces, six trees
 * in a 3×2 grid), all in one instanced draw, casting its silhouette as a shadow. The picture's own light is kept;
 * a cool tint sits it in the scene's light and the fog hazes it with distance. (The earlier low-poly 3D spruces
 * near the track were dropped: next to the photographic cards they read as toys; LOG "Assets".)
 */
export function forest(quality: 'high' | 'low', groundHeight: (x: number, z: number) => number, atlas: Texture): Forest {
  const rng = seeded(41)
  const trees: Matrix4[] = []
  const m = new Matrix4()
  const target = quality === 'high' ? 6500 : 4500
  for (let tries = 0; tries < 90000 && trees.length < target; tries++) {
    const x = -235 + rng() * 470
    const z = -265 + rng() * 450
    if (Math.hypot(x, z + 30) > 215) continue
    if (inStadium(x, z)) continue
    if (Math.abs(x - RANGE_X) < 30 && z > -6 && z < BOARD_Z + 34) continue
    if (Math.hypot(x - PENALTY.x, z - PENALTY.z) < 14) continue
    // Stands, screen, towers and buildings round the stadium.
    if (x > -18 && x < 50 && z > -32 && z < -6) continue
    if (x > -60 && x < -14 && z > 2 && z < 34) continue
    const d = nearTrack(x, z).d
    if (d < 8.2) continue
    // A dense wall along the track, thinning a little into the distance.
    const keep = d < 14 ? 0.3 : d < 26 ? 0.6 : d < 70 ? 0.7 : 0.45
    if (rng() > keep) continue
    const s = 0.95 + rng() * 0.55 + (d > 30 ? 0.2 : 0)
    // The spruce cards are 0.625 as wide as tall; a tree is ~12 m tall at scale 1.
    const h = 12.3 * s * (0.85 + rng() * 0.35)
    trees.push(m.clone().compose(new Vector3(x, groundHeight(x, z) - 0.3, z), new Quaternion(), new Vector3(h * 0.625 * (0.9 + rng() * 0.25), h, 1)))
  }
  const geo = new PlaneGeometry(1, 1).translate(0, 0.5, 0)
  const variant = new Float32Array(trees.length)
  for (let i = 0; i < trees.length; i++) variant[i] = Math.floor(rng() * 6)
  geo.setAttribute('variant', new InstancedBufferAttribute(variant, 1))
  const material = new MeshBasicMaterial({ map: atlas, alphaTest: 0.5, alphaToCoverage: true, color: '#d3dbe6' })
  // The shadow pass draws back faces by default; a card turned to the sun shows it its front.
  material.shadowSide = DoubleSide
  uprightCards(material, 3, 2)
  const depth = new MeshDepthMaterial({ map: atlas, alphaTest: 0.5 })
  uprightCards(depth, 3, 2)
  const mesh = new InstancedMesh(geo, material, trees.length)
  trees.forEach((t, i) => mesh.setMatrixAt(i, t))
  mesh.customDepthMaterial = depth
  mesh.castShadow = true
  // Cards turn to the camera: the instances' bounds are not their drawn bounds.
  mesh.frustumCulled = false
  const group = new Group()
  group.add(mesh)
  return {
    group,
    setShadows(on: boolean) {
      mesh.castShadow = on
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
