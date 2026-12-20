import { CanvasTexture, DataTexture, LinearMipmapLinearFilter, MeshStandardMaterial, RepeatWrapping, RGBAFormat, SRGBColorSpace, Texture, Vector2 } from 'three'
import { seeded } from '../logic/rng.ts'
import { GLSL_NOISE } from './noise.ts'
import { SUN_DIR, type Quality } from './style.ts'

/**
 * Snow surfaces: the untouched snow of the valley and the groomed course. Both are PBR (standard) lit by the sun
 * and the HDRI sky probe (so shade comes out blue), carry the Poly Haven snow_02 detail (its normal and roughness
 * maps tiled in world space at two scales, its albedo's fine light/dark), share a sparkle (tiny glints that only
 * show in sunlight, stronger towards the sun's mirror direction) and differ in their larger surface: wind ripples
 * on the valley snow, a generated corduroy normal map (fine ridges across, deep classic groove pairs, skate
 * scuffs) on the course.
 */

/** Track half width: a skating lane in the middle, a pair of classic grooves near each edge. */
export const TRACK_HALF = 4.4
/** Metres of course per texture tile along the track. */
export const TRACK_REPEAT = 1.2
/** Corduroy ridges per tile (≈ 3.75 cm apart, as a groomer's comb leaves them). */
const RIDGES = 32
/** Classic grooves: centre of each pair from the track centre and the half gauge (m). */
const GROOVES = [-3.45, 3.45]
const GAUGE = 0.11

const SPARKLE = `
{
  vec3 sView = normalize(cameraPosition - vSnowWorld);
  float sDist = length(cameraPosition - vSnowWorld);
  // Cells of ~1.2 cm close by; each glints for some view directions only, so they twinkle as the camera moves.
  vec2 sCell = floor(vSnowWorld.xz * 80.0);
  float sKey = nHash(sCell + floor(dot(sView, vec3(19.0, 7.0, 13.0)) * 2.0));
  float sGlint = step(0.9965, sKey) + step(0.9993, nHash(floor(vSnowWorld.xz * 22.0))) * 0.6;
  float sToward = pow(max(dot(reflect(-sunDir, vec3(0.0, 1.0, 0.0)), sView), 0.0), 4.0);
  float sNear = 1.0 - smoothstep(3.0, 28.0, sDist);
  // Only where the sun reaches (the direct light's share of the diffuse light).
  float sLit = smoothstep(0.25, 0.6, dot(reflectedLight.directDiffuse, vec3(0.333)) / max(dot(outgoingLight, vec3(0.333)), 1e-3));
  outgoingLight += vec3(1.9, 1.85, 1.75) * sGlint * (0.35 + 1.4 * sToward) * sNear * sLit;
}`

/** Poly Haven snow maps, set once before the materials are made. */
let SNOW: { col: Texture; nor: Texture; corduroy: Texture } | null = null
export function setSnowTextures(col: Texture, nor: Texture, corduroy: Texture): void {
  SNOW = { col, nor, corduroy }
}

/** The detail: two tile sizes so the repeat does not read; it fades out with distance (mips would grey it anyway). */
const DETAIL = `
vec2 sdUv1 = vSnowWorld.xz / 1.7;
vec2 sdUv2 = vSnowWorld.xz / 6.3 + 0.37;
vec4 sdN1 = texture2D(snowNor, sdUv1);
vec4 sdN2 = texture2D(snowNor, sdUv2);
float sdDist = length(cameraPosition - vSnowWorld);
float sdFade = 1.0 - smoothstep(30.0, 150.0, sdDist);
float sdLum = dot(texture2D(snowCol, sdUv1).rgb, vec3(0.333)) * 0.6 + dot(texture2D(snowCol, sdUv2).rgb, vec3(0.333)) * 0.4;
diffuseColor.rgb *= mix(1.0, clamp(sdLum / 0.78, 0.85, 1.08), sdFade * detailAmount);
float sdRough = mix(sdN1.b, sdN2.b, 0.4);`

function snowShader(material: MeshStandardMaterial, ripple: string, detailAmount = 1): MeshStandardMaterial {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.sunDir = { value: SUN_DIR }
    shader.uniforms.snowCol = { value: SNOW?.col ?? null }
    shader.uniforms.snowNor = { value: SNOW?.nor ?? null }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSnowWorld;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvSnowWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform vec3 sunDir;\nuniform sampler2D snowCol;\nuniform sampler2D snowNor;\nvarying vec3 vSnowWorld;\nconst float detailAmount = ${detailAmount.toFixed(2)};\n${GLSL_NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${DETAIL}`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.62, 0.95, sdRough);')
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
${ripple}
{
  vec2 sd = (sdN1.rg * 2.0 - 1.0) * 0.9 + (sdN2.rg * 2.0 - 1.0) * 0.6;
  normal = normalize(normal + (viewMatrix * vec4(sd.x, 0.0, sd.y, 0.0)).xyz * sdFade * detailAmount);
}`,
      )
      .replace('#include <opaque_fragment>', `${SPARKLE}\n#include <opaque_fragment>`)
  }
  return material
}

/** Valley snow: white with a wind-rippled surface (normal from noise, two scales on high quality). */
export function valleySnow(quality: Quality): MeshStandardMaterial {
  const heights =
    quality === 'high'
      ? `float h0 = nFbm(sp * 0.45) + nNoise(sp * 3.1) * 0.12 + nNoise(sp * 11.0) * 0.025;
  float hx = nFbm((sp + vec2(0.06, 0.0)) * 0.45) + nNoise((sp + vec2(0.06, 0.0)) * 3.1) * 0.12 + nNoise((sp + vec2(0.06, 0.0)) * 11.0) * 0.025;
  float hz = nFbm((sp + vec2(0.0, 0.06)) * 0.45) + nNoise((sp + vec2(0.0, 0.06)) * 3.1) * 0.12 + nNoise((sp + vec2(0.0, 0.06)) * 11.0) * 0.025;`
      : `float h0 = nNoise(sp * 0.6); float hx = nNoise((sp + vec2(0.06, 0.0)) * 0.6); float hz = nNoise((sp + vec2(0.0, 0.06)) * 0.6);`
  return snowShader(
    new MeshStandardMaterial({ color: '#ffffff', vertexColors: true, metalness: 0 }),
    `{
  vec2 sp = vSnowWorld.xz;
  float fade = 1.0 - smoothstep(25.0, 110.0, length(cameraPosition - vSnowWorld));
  ${heights}
  vec3 g = vec3(h0 - hx, 0.0, h0 - hz) * 4.6 * fade;
  normal = normalize(normal + (viewMatrix * vec4(g, 0.0)).xyz);
}`,
  )
}

function smooth(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/**
 * The groomed surface as a height field over one tile (u across the whole width, v along 1.2 m), turned into a
 * tangent-space normal map. Corduroy ridges are rounded crests with narrow troughs; the classic grooves are
 * U-shaped cuts 4 cm deep with a little lip; skate scuffs are shallow diagonal strokes; all of it is generated.
 */
function corduroy(): { normal: DataTexture; height: Float32Array; W: number; H: number } {
  const W = 1024
  const H = 128
  const rng = seeded(31)
  const h = new Float32Array(W * H)
  const perM = W / (TRACK_HALF * 2)
  // Skate scuffs: a few diagonal strokes in the middle lane (each wraps along v).
  const scuffs = Array.from({ length: 10 }, () => ({ x: (0.3 + rng() * 0.4) * W, y: rng() * H, dir: rng() < 0.5 ? -1 : 1, depth: 0.15 + rng() * 0.2 }))
  for (let y = 0; y < H; y++) {
    const phase = (y / H) * RIDGES
    const f = phase - Math.floor(phase)
    // Rounded crest, sharp trough.
    const ridge = Math.pow(Math.sin(f * Math.PI), 0.6)
    for (let x = 0; x < W; x++) {
      const m = (x - W / 2) / perM
      // Corduroy fades out towards the soft edges.
      const edge = 1 - smooth(TRACK_HALF - 0.35, TRACK_HALF, Math.abs(m))
      let v = ridge * 0.35 * edge
      for (const c of GROOVES) {
        for (const side of [-1, 1]) {
          const d = Math.abs(m - (c + side * GAUGE))
          // The groove: 4 cm deep, 7 cm wide with smooth walls, and a small lip of pushed-up snow.
          v -= 4 * (1 - smooth(0.022, 0.042, d))
          v += 0.35 * Math.exp(-((d - 0.055) ** 2) / 0.0002)
        }
      }
      for (const s of scuffs) {
        const along = (((y - s.y) % H) + H) % H
        const sx = s.x + s.dir * along * 0.25
        const d = Math.abs(x - sx)
        if (d < 4) v -= s.depth * (1 - d / 4) * Math.sin((along / H) * Math.PI)
      }
      h[y * W + x] = v
    }
  }
  const data = new Uint8Array(W * H * 4)
  // Height units → slope: one unit is 1 cm; a pixel is 0.86 cm across and 0.94 cm along.
  const sx = 1 / ((TRACK_HALF * 2 * 100) / W)
  const sy = 1 / ((TRACK_REPEAT * 100) / H)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const hl = h[y * W + Math.max(0, x - 1)]
      const hr = h[y * W + Math.min(W - 1, x + 1)]
      const hd = h[((y + H - 1) % H) * W + x]
      const hu = h[((y + 1) % H) * W + x]
      const nx = -((hr - hl) / 2) * sx
      const ny = -((hu - hd) / 2) * sy
      const len = Math.hypot(nx, ny, 1)
      const i = (y * W + x) * 4
      data[i] = Math.round((nx / len) * 127.5 + 127.5)
      data[i + 1] = Math.round((ny / len) * 127.5 + 127.5)
      data[i + 2] = Math.round((1 / len) * 127.5 + 127.5)
      data[i + 3] = 255
    }
  }
  const normal = new DataTexture(data, W, H, RGBAFormat)
  normal.wrapT = RepeatWrapping
  normal.minFilter = LinearMipmapLinearFilter
  normal.generateMipmaps = true
  normal.anisotropy = 16
  normal.needsUpdate = true
  return { normal, height: h, W, H }
}

/** Colour of the groomed surface: brighter crests, faintly greyer troughs and groove floors, soft edges. */
function grooveColour(height: Float32Array, W: number, H: number): CanvasTexture {
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const g = c.getContext('2d')!
  const img = g.createImageData(W, H)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const v = height[y * W + x]
      const m = Math.abs((x - W / 2) / (W / (TRACK_HALF * 2)))
      // Groove floors are compacted and shadowed: a cold grey-blue; crests a touch brighter.
      const k = Math.max(-1, Math.min(0.4, v * 0.25))
      const edge = smooth(TRACK_HALF - 0.3, TRACK_HALF, m)
      const i = (y * W + x) * 4
      const base = 0.955 + k * 0.09
      img.data[i] = Math.round(255 * Math.min(1, (base - (k < 0 ? -k * 0.08 : 0)) * (1 - edge) + 0.985 * edge))
      img.data[i + 1] = Math.round(255 * Math.min(1, (base - (k < 0 ? -k * 0.05 : 0)) * (1 - edge) + 0.99 * edge))
      img.data[i + 2] = Math.round(255 * Math.min(1, (base + 0.02) * (1 - edge) + edge))
      img.data[i + 3] = 255
    }
  }
  g.putImageData(img, 0, 0)
  const t = new CanvasTexture(c)
  t.colorSpace = SRGBColorSpace
  t.wrapT = RepeatWrapping
  t.anisotropy = 16
  return t
}

let track: MeshStandardMaterial | null = null

/** The course material (shared by the loop and the penalty oval). */
export function trackSnow(): MeshStandardMaterial {
  if (track) return track
  const { normal, height, W, H } = corduroy()
  const material = new MeshStandardMaterial({
    metalness: 0,
    map: grooveColour(height, W, H),
    normalMap: normal,
    normalScale: new Vector2(1, 1),
    color: '#f4f7fc',
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  })
  // The groomed course: the detail at half strength (the corduroy is the main relief); the owner's corduroy
  // picture (wb-corduroy: fine combed lines along the track) multiplies the colour, ~2 m per tile.
  track = snowShader(material, '', 0.5)
  const base = track.onBeforeCompile
  track.onBeforeCompile = (shader, renderer) => {
    base(shader, renderer)
    shader.uniforms.corduroy = { value: SNOW?.corduroy ?? null }
    shader.fragmentShader = shader.fragmentShader.replace('uniform sampler2D snowCol;', 'uniform sampler2D snowCol;\nuniform sampler2D corduroy;').replace(
      '#include <color_fragment>',
      `#include <color_fragment>
{
  vec2 cuv = vec2(vMapUv.x * ${((TRACK_HALF * 2) / 2).toFixed(2)}, vMapUv.y * ${(TRACK_REPEAT / 2).toFixed(2)});
  float cl = dot(texture2D(corduroy, cuv).rgb, vec3(0.333));
  float edge = smoothstep(${(0.5 - 0.35 / (TRACK_HALF * 2)).toFixed(3)}, 0.5, abs(vMapUv.x - 0.5));
  float cFade = 1.0 - smoothstep(18.0, 60.0, length(cameraPosition - vSnowWorld));
  diffuseColor.rgb *= mix(1.0, clamp(cl / 0.8, 0.7, 1.12), 0.85 * cFade * (1.0 - edge));
}`,
    )
  }
  return track
}
