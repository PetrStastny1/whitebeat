import {
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshDepthMaterial,
  MeshLambertMaterial,
  MeshStandardMaterial,
  Euler,
  PlaneGeometry,
  Quaternion,
  Vector3,
  type Material,
  type Texture,
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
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
    if (d < 13) continue
    // A dense wall behind the corridor, thinning a little into the distance.
    const keep = d < 26 ? 0.65 : d < 70 ? 0.7 : 0.45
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
/** Rock textures: rock_face colour and its packed normal (RG) + roughness (B), tiling. */
export interface RockTextures {
  rock: Texture
  rockNor: Texture
}

/**
 * Rock with snow on it: the rock_face texture mapped triplanar in world space (no UVs needed, no stretching on the
 * scanned boulder), its normal map blended per plane, and snow on everything that faces up (world normal after the
 * rock's own bumps, broken by noise): white, rough, smooth. Standard (PBR) shading.
 */
function snowyRock(tex: RockTextures): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: '#ffffff', roughness: 0.85, metalness: 0 })
  material.onBeforeCompile = (shader) => {
    shader.uniforms.rockMap = { value: tex.rock }
    shader.uniforms.rockNor = { value: tex.rockNor }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRockN;\nvarying vec3 vRockP;')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
vec4 rockP = vec4(transformed, 1.0);
vec3 rockN0 = objectNormal;
#ifdef USE_INSTANCING
rockP = instanceMatrix * rockP;
rockN0 = mat3(instanceMatrix) * rockN0;
#endif
vRockP = (modelMatrix * rockP).xyz;
vRockN = normalize(mat3(modelMatrix) * rockN0);`,
      )
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform sampler2D rockMap;\nuniform sampler2D rockNor;\nvarying vec3 vRockN;\nvarying vec3 vRockP;\n${GLSL_NOISE}`)
      .replace(
        '#include <map_fragment>',
        `vec3 rN = normalize(vRockN);
vec3 tw = pow(abs(rN), vec3(4.0));
tw /= dot(tw, vec3(1.0));
vec2 uvX = vRockP.zy * 0.45;
vec2 uvY = vRockP.xz * 0.45;
vec2 uvZ = vRockP.xy * 0.45;
vec3 rockAlb = texture2D(rockMap, uvX).rgb * tw.x + texture2D(rockMap, uvY).rgb * tw.y + texture2D(rockMap, uvZ).rgb * tw.z;
vec4 nX = texture2D(rockNor, uvX);
vec4 nY = texture2D(rockNor, uvY);
vec4 nZ = texture2D(rockNor, uvZ);
// Whiteout-style blend: each plane's tangent normal added on the axes of that plane.
vec2 dX = nX.rg * 2.0 - 1.0;
vec2 dY = nY.rg * 2.0 - 1.0;
vec2 dZ = nZ.rg * 2.0 - 1.0;
vec3 rockWorldN = normalize(rN + (vec3(0.0, dX.y, dX.x) * sign(rN.x) * tw.x + vec3(dY.x, 0.0, dY.y) * tw.y + vec3(dZ.x, dZ.y, 0.0) * sign(rN.z) * tw.z) * 1.3);
float rockRough = nX.b * tw.x + nY.b * tw.y + nZ.b * tw.z;
// Snow: on what faces up, thicker in the hollows of the noise; it hides the rock's bumps.
float snowN = nNoise(vRockP.xz * 1.7 + vRockP.y * 0.6) - 0.5 + (nNoise(vRockP.xz * 7.0) - 0.5) * 0.35;
float snowAmt = smoothstep(0.38, 0.55, rockWorldN.y + snowN * 0.55);
diffuseColor.rgb *= mix(rockAlb * 0.95, vec3(0.96, 0.975, 1.0), snowAmt);
vec3 rockFinalN = normalize(mix(rockWorldN, rN, snowAmt * 0.85));`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(mix(0.7, 1.0, rockRough), 0.78, snowAmt);')
      .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(rockFinalN, 0.0)).xyz);')
  }
  return material
}

/** Splits placements into chunks along the course, each an InstancedMesh with its own bounds (the frustum culls them). */
function chunked(geometry: BufferGeometry, material: Material, placed: { s: number; m: Matrix4 }[], span: number, shadows: boolean): Group {
  const group = new Group()
  const byChunk = new Map<number, Matrix4[]>()
  for (const p of placed) {
    const k = Math.floor(p.s / span)
    if (!byChunk.has(k)) byChunk.set(k, [])
    byChunk.get(k)!.push(p.m)
  }
  for (const mats of byChunk.values()) {
    const mesh = new InstancedMesh(geometry, material, mats.length)
    mats.forEach((mm, i) => mesh.setMatrixAt(i, mm))
    mesh.computeBoundingSphere()
    mesh.castShadow = shadows
    mesh.receiveShadow = true
    group.add(mesh)
  }
  return group
}

/**
 * Rocky banks: the scanned Poly Haven boulder (decimated) in clusters on the banks along stretches of the forest
 * part of the loop (one side at a time, like the reference's left bank), half buried, snow on their tops, plus
 * single stones scattered further out.
 */
export function rocks(groundHeight: (x: number, z: number) => number, boulder: BufferGeometry, tex: RockTextures): Group {
  const material = snowyRock(tex)
  const rng = seeded(17)
  const placed: { s: number; m: Matrix4 }[] = []
  const q = new Quaternion()
  const put = (s: number, side: number, d: number, size: number, sink: number): void => {
    const p = trackPoint(s, 0)
    const x = p.x - Math.sin(p.yaw) * side * d
    const z = p.z + Math.cos(p.yaw) * side * d
    if (inStadium(x, z)) return
    q.setFromEuler(new Euler((rng() - 0.5) * 0.5, rng() * 6.28, (rng() - 0.5) * 0.5))
    const m = new Matrix4().compose(new Vector3(x, groundHeight(x, z) - size * sink, z), q, new Vector3(size * (0.8 + rng() * 0.5), size * (0.6 + rng() * 0.5), size * (0.8 + rng() * 0.5)))
    placed.push({ s, m })
  }
  // Bank clusters: where the course climbs or drops, rocks crowd the bank on one side.
  const banks: [number, number, number][] = [
    [44, 88, -1],
    [118, 168, 1],
    [198, 236, -1],
    [246, 262, 1],
  ]
  for (const [from, to, side] of banks) {
    for (let s = from; s < to; s += 2 + rng() * 2) {
      put(s, side, 5.6 + rng() * 2, 0.8 + rng() * 1.5, 0.3)
      if (rng() < 0.4) put(s + rng(), side, 7.6 + rng() * 3, 1.4 + rng() * 2.2, 0.35)
    }
  }
  // Stones further out, both sides.
  for (let s = 40; s < 262; s += 6) if (rng() < 0.4) put(s, rng() < 0.5 ? -1 : 1, 9 + rng() * 7, 0.6 + rng() * 1.2, 0.3)
  return chunked(boulder, material, placed, 40, true)
}

/**
 * The forest corridor along the course (the reference's narrow trail through big snowy spruces): crossed pairs of
 * fixed cards from the corridor atlas (wb-forest-wall-left, a spruce cluster on a rocky bank, mirrored on the right;
 * wb-hero-spruce, one big tree), 3–8 m from the track edge on both sides. One card of each pair faces back down the
 * track (the chase camera sees it square on), the other faces the track (it fills in as you pass); neither turns
 * with the camera. An opening is left towards the stadium. Chunked along the course so the frustum culls them;
 * they cast the tree shadows that stripe the track.
 */
export function corridor(groundHeight: (x: number, z: number) => number, atlas: Texture): Group {
  const rng = seeded(47)
  const chunks = new Map<number, { pos: number[]; uv: number[]; idx: number[] }>()
  const quad = (s: number, cx: number, cy: number, cz: number, yaw: number, w: number, h: number, u0: number, u1: number): void => {
    const k = Math.floor(s / 40)
    if (!chunks.has(k)) chunks.set(k, { pos: [], uv: [], idx: [] })
    const c = chunks.get(k)!
    const base = c.pos.length / 3
    const ax = Math.cos(yaw) * (w / 2)
    const az = -Math.sin(yaw) * (w / 2)
    c.pos.push(cx - ax, cy, cz - az, cx + ax, cy, cz + az, cx - ax, cy + h, cz - az, cx + ax, cy + h, cz + az)
    c.uv.push(u0, 0, u1, 0, u0, 1, u1, 1)
    c.idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2)
  }
  for (const side of [-1, 1]) {
    for (let s = 24; s < 276; s += 3.2 + rng() * 3.2) {
      const p = trackPoint(s, 0)
      // An opening on the right towards the stadium on the last climb.
      if (side === 1 && s > 236 && s < 262) continue
      const dirX = Math.cos(p.yaw)
      const dirZ = Math.sin(p.yaw)
      const rx = -dirZ
      const rz = dirX
      const hero = rng() < 0.45
      const d = TRACK_EDGE + (hero ? 2.2 + rng() * 3 : 3.2 + rng() * 5)
      const x = p.x + rx * side * d
      const z = p.z + rz * side * d
      if (inStadium(x, z)) continue
      const y = groundHeight(x, z) - 0.4
      const h = hero ? 7 + rng() * 5 : 9 + rng() * 5
      const w = h * (2 / 3)
      // Left half of the atlas: the forest wall (mirrored on the right so its bank faces the track); right: the hero.
      const [u0, u1] = hero ? (rng() < 0.5 ? [0.5, 1] : [1, 0.5]) : side < 0 ? [0, 0.5] : [0.5, 0]
      const back = Math.atan2(-dirX, -dirZ) + (rng() - 0.5) * 0.3
      const inward = Math.atan2(-rx * side, -rz * side)
      quad(s, x, y, z, back, w, h, u0, u1)
      quad(s, x, y, z, inward, w * 0.85, h, u0, u1)
    }
  }
  const material = new MeshBasicMaterial({ map: atlas, alphaTest: 0.5, alphaToCoverage: true, color: '#d6dde8', side: DoubleSide })
  // A card seen edge-on would smear its picture into streaks: it fades out below ~15° to the view.
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCardN;\nvarying vec3 vCardP;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvCardN = normalize(mat3(modelMatrix) * normal);\nvCardP = (modelMatrix * vec4(transformed, 1.0)).xyz;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCardN;\nvarying vec3 vCardP;')
      .replace('#include <alphatest_fragment>', 'diffuseColor.a *= smoothstep(0.16, 0.34, abs(dot(normalize(cameraPosition - vCardP), normalize(vCardN))));\n#include <alphatest_fragment>')
  }
  const depth = new MeshDepthMaterial({ map: atlas, alphaTest: 0.5, side: DoubleSide })
  const group = new Group()
  for (const c of chunks.values()) {
    const geo = new BufferGeometry()
    geo.setAttribute('position', new Float32BufferAttribute(c.pos, 3))
    geo.setAttribute('uv', new Float32BufferAttribute(c.uv, 2))
    geo.setIndex(c.idx)
    geo.computeVertexNormals()
    geo.computeBoundingSphere()
    const mesh = new Mesh(geo, material)
    mesh.customDepthMaterial = depth
    mesh.castShadow = true
    group.add(mesh)
  }
  return group
}

/** Track edge from the centre line (TRACK_HALF in snow.ts). */
const TRACK_EDGE = 4.4

/** Red course flags (a few blue ones) on thin poles along both track edges every 10 m, waving in one draw call. */
export function courseFlags(time: { value: number }): Group {
  const parts: BufferGeometry[] = []
  const poles: BufferGeometry[] = []
  const rng = seeded(23)
  for (let f = 0; f < Math.floor(LAP_LENGTH / 5); f++) {
    // Both edges: a flag every 10 m on each side, staggered by 5 m; none on the stadium straight (it has boards).
    const s = 4 + f * 5
    const p = trackPoint(s, 0)
    if (Math.abs(p.z) < 6 && p.x > -26 && p.x < 40) continue
    const side = f % 2 ? 1 : -1
    const d = 4.75 + rng() * 0.3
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
