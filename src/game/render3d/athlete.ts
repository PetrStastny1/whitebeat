import {
  AnimationClip,
  AnimationMixer,
  type AnimationAction,
  LoopOnce,
  Skeleton,
  Texture,
  Bone,
  Box3,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  Euler,
  Float32BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  PlaneGeometry,
  CanvasTexture,
  SRGBColorSpace,
  DoubleSide,
  Matrix4,

  MeshStandardMaterial,
  Object3D,
  Quaternion,
  SkinnedMesh,
  SphereGeometry,
  Uint16BufferAttribute,
  Vector3,
  type Material,
} from 'three'
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js'

/**
 * The athletes. Near: the Mixamo humanoid (Remy, see THIRD_PARTY_NOTICES.md and tools/athletes.ts) in a
 * skin-tight race suit painted per team in the shader (one shared geometry, a material per racer with its kit
 * colours: one draw call each), with Mixamo clips for the start (breathing idle), the range (prone, prone fire,
 * standing aim) and the finish (cheer, victory). Far: the old CC0 low-poly figure (Quaternius) as the LOD.
 * Skiing is posed procedurally on either skeleton: each bone is turned by a rotation given in the character's own
 * frame (x = its left, y = up, z = forward), relative to its parent, so a pose reads like a body. Skis, poles,
 * rifle, cap, goggles and bibs are shared instanced meshes posed from the bones every frame.
 */

export const ATHLETE_HEIGHT = 1.78

export interface AthleteModels {
  racer: GLTF
  lod: GLTF
  /** The photoreal Meshy athlete (Mixamo skeleton, one textured mesh); borrows the racer's clips. */
  real?: GLTF
  /** The photoreal Meshy rifle (any orientation; laid along +z by rifleFromModel). */
  rifle?: GLTF
}

export async function loadAthlete(base: string): Promise<AthleteModels> {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  const [racer, lod, real] = await Promise.all([
    loader.loadAsync(`${base}models/racer.glb`),
    loader.loadAsync(`${base}models/athlete.glb`),
    loader.loadAsync(`${base}models/athlete-real.glb`).catch(() => undefined),
  ])
  const rifle = await loader.loadAsync(`${base}models/rifle.glb`).catch(() => undefined)
  return { racer, lod, real, rifle }
}

export type BoneName =
  | 'Hips'
  | 'Abdomen'
  | 'Torso'
  | 'Neck'
  | 'Head'
  | 'UpperArmL'
  | 'UpperArmR'
  | 'LowerArmL'
  | 'LowerArmR'
  | 'UpperLegL'
  | 'UpperLegR'
  | 'LowerLegL'
  | 'LowerLegR'
  | 'FootL'
  | 'FootR'

/** Mixamo bone names (GLTFLoader drops the colon of "mixamorig:"). */
const MIXAMO: Record<BoneName, string> = {
  Hips: 'mixamorigHips',
  Abdomen: 'mixamorigSpine',
  Torso: 'mixamorigSpine2',
  Neck: 'mixamorigNeck',
  Head: 'mixamorigHead',
  UpperArmL: 'mixamorigLeftArm',
  UpperArmR: 'mixamorigRightArm',
  LowerArmL: 'mixamorigLeftForeArm',
  LowerArmR: 'mixamorigRightForeArm',
  UpperLegL: 'mixamorigLeftUpLeg',
  UpperLegR: 'mixamorigRightUpLeg',
  LowerLegL: 'mixamorigLeftLeg',
  LowerLegR: 'mixamorigRightLeg',
  FootL: 'mixamorigLeftFoot',
  FootR: 'mixamorigRightFoot',
}

const BONES: BoneName[] = ['Hips', 'Abdomen', 'Torso', 'Neck', 'Head', 'UpperArmL', 'UpperArmR', 'LowerArmL', 'LowerArmR', 'UpperLegL', 'UpperLegR', 'LowerLegL', 'LowerLegR', 'FootL', 'FootR']

/** A pose: per bone an [x, y, z] rotation in the character frame (radians), plus whole-body settings. */
export interface Pose {
  bones: Partial<Record<BoneName, [number, number, number]>>
  /** Body pitched forward about its hips (prone ≈ π/2). */
  lie: number
  /** Body turned about the vertical axis. */
  turn: number
}

export interface Look {
  suit: string
  trim: string
  hat: string
  skin?: string
}

/** Per racer: suit base, panel and accent colours (team kits in the style of national colours). */
export const LOOKS: Look[] = [
  { suit: '#16224f', trim: '#d0102a', hat: '#ffffff' },
  { suit: '#f2c200', trim: '#1747b8', hat: '#1747b8' },
  { suit: '#0f2f86', trim: '#ffffff', hat: '#d0102a' },
  { suit: '#d0102a', trim: '#ffffff', hat: '#ffffff' },
  { suit: '#1b1b22', trim: '#e9c400', hat: '#d0102a' },
  { suit: '#ffffff', trim: '#0f3fa8', hat: '#0f3fa8' },
]

const SKIN = ['#e9b48f', '#c98d68', '#f1c7a5', '#a8714f']

/** Where the gear sits on a body (metres, in the bone frames). */
export interface GearFit {
  /** Height of the top of the head above the head bone's pivot. */
  headTop: number
  /** Bib offsets from the torso bone: height, out to the chest, out to the back. */
  bib: { y: number; front: number; back: number }
}

/** One body type, prepared once: the glTF, the scale to athlete height, the bone names, gear fit. */
interface BodySpec {
  kind: 'racer' | 'lod' | 'real'
  /** Clips borrowed from another body with the same bone names (the real athlete plays the racer's). */
  clips?: AnimationClip[]
  gltf: GLTF
  names: Record<BoneName, string>
  scale: number
  fit: GearFit
  /** Racer: the shared geometry (all parts merged, a part id per vertex) and its skeleton's bone names and inverses. */
  shared?: { geometry: BufferGeometry; bones: string[]; inverses: Matrix4[] }
  /** LOD: the vertex-colour material shared by all. */
  material?: MeshStandardMaterial
}

export interface AthleteTextures {
  map: Texture
  normal: Texture
}

/** Prepared once: both body types and the shared gear. */
export class AthleteKit {
  readonly equipment: Equipment
  readonly racer: BodySpec
  readonly lod: BodySpec
  readonly real: BodySpec | null
  private readonly textures: AthleteTextures

  constructor(models: AthleteModels, capacity: number, textures: AthleteTextures) {
    this.textures = textures
    const lodNames = Object.fromEntries(BONES.map((b) => [b, b])) as Record<BoneName, string>
    this.lod = { kind: 'lod', gltf: models.lod, names: lodNames, scale: 1, fit: { headTop: 0, bib: { y: 0.11, front: 0.135, back: 0.15 } }, material: athleteMaterial() }
    this.racer = { kind: 'racer', gltf: models.racer, names: MIXAMO, scale: 1, fit: { headTop: 0, bib: { y: 0.02, front: 0.13, back: 0.125 } }, shared: racerGeometry(models.racer) }
    this.real = models.real ? { kind: 'real', gltf: models.real, names: MIXAMO, scale: 1, fit: { headTop: 0, bib: { y: 0.02, front: 0.13, back: 0.125 } }, clips: realClips(models.racer, models.real) } : null
    for (const spec of [this.racer, this.lod, ...(this.real ? [this.real] : [])]) {
      const probe = new Rig(spec, LOOKS[0], 0, this.material(spec, LOOKS[0], 0))
      const box = new Box3().setFromObject(probe.model, true)
      spec.scale = ATHLETE_HEIGHT / (box.max.y - box.min.y)
      spec.fit.headTop = (box.max.y - probe.at('Head').y) * spec.scale
    }
    this.equipment = new Equipment(capacity, models.rifle ? rifleFromModel(models.rifle) : null)
  }

  private material(spec: BodySpec, look: Look, i: number): Material {
    return spec.kind === 'lod' ? spec.material! : spec.kind === 'real' ? realMaterial(spec.gltf, look) : racerMaterial(this.textures, look, i)
  }

  /** A skinned copy in a look: the photoreal athlete (when loaded), the Mixamo racer, or the low-poly LOD. */
  rig(look: Look, i: number, kind: 'racer' | 'lod' = 'racer'): Rig {
    const spec = kind === 'racer' ? (this.real ?? this.racer) : this.lod
    return new Rig(spec, look, i, this.material(spec, look, i))
  }
}

const HAIR = ['#3b2a1e', '#6b4a2c', '#a07a4a', '#1d1a18', '#c9a16b', '#4a3526']

/** Part ids of the racer's vertices: the suit's panels are painted from the kit colours. */
const PART = { skin: 0, base: 1, trim: 2, white: 3, glove: 4, boot: 5, hair: 6 } as const

/**
 * The race suit material: the body texture only on the head (face, ears, neck), the kit colours everywhere else
 * (base, panels, white accents, black gloves and boots, hair), a lycra sheen, the body's normal map for muscle
 * definition where the body mesh is. One program for all racers; each has its own colours.
 */
function racerMaterial(textures: AthleteTextures, look: Look, i: number): MeshStandardMaterial {
  const kit = [new Color('#ffffff'), new Color(look.suit), new Color(look.trim), new Color('#f2f4f8'), new Color('#121419'), new Color('#1b1e25'), new Color(HAIR[i % HAIR.length])]
  const material = new MeshStandardMaterial({ map: textures.map, normalMap: textures.normal, roughness: 0.42, metalness: 0 })
  material.normalScale.set(0.8, 0.8)
  material.customProgramCacheKey = () => 'racer-suit'
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uKit = { value: kit }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float part;\nattribute float panel;\nattribute float tex;\nvarying float vPart;\nvarying float vPanel;\nvarying float vTex;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvPart = part;\nvPanel = panel;\nvTex = tex;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uKit[7];\nvarying float vPart;\nvarying float vPanel;\nvarying float vTex;')
      .replace(
        '#include <map_fragment>',
        `int part = int(vPart + 0.5);
vec4 sampledDiffuseColor = texture2D(map, vMapUv);
// Suit fabric: a faint knit and seams catch the light; the face keeps its texture.
vec3 kitColour = uKit[0];
for (int k = 1; k < 7; k++) if (k == part) kitColour = uKit[k];
// The suit: base → trim → white along the smooth panel value (a thin trim piping where base meets white).
if (part == 1) kitColour = vPanel < 1.0 ? mix(uKit[1], uKit[2], smoothstep(0.38, 0.62, vPanel)) : mix(uKit[2], uKit[3], smoothstep(1.38, 1.62, vPanel));
diffuseColor.rgb *= part == 0 ? sampledDiffuseColor.rgb : kitColour;`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = part == 0 ? 0.62 : part == 6 ? 0.85 : part >= 4 ? 0.5 : 0.36;')
      .replace('#include <normal_fragment_maps>', 'if (vTex > 0.5) {\n#include <normal_fragment_maps>\n}')
      .replace(
        '#include <opaque_fragment>',
        `outgoingLight += vec3(0.85, 0.92, 1.0) * 0.2 * pow(1.0 - clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0), 3.0);
#include <opaque_fragment>`,
      )
  }
  return material
}

/**
 * The racer's clips for the real athlete: the same Mixamo bone names, so the rotation tracks carry over as they are;
 * the hips' position track is scaled from the racer's proportions to the real athlete's (other position tracks dropped).
 */
function realClips(racer: GLTF, real: GLTF): AnimationClip[] {
  const hips = (g: GLTF) => g.scene.getObjectByName(MIXAMO.Hips)!.position.length()
  const k = hips(real) / Math.max(1e-6, hips(racer))
  return racer.animations.map((clip) => {
    const c = clip.clone()
    c.tracks = c.tracks.filter((t) => !t.name.endsWith('.position') || t.name === `${MIXAMO.Hips}.position`)
    for (const t of c.tracks) if (t.name.endsWith('.position')) for (let j = 0; j < t.values.length; j++) t.values[j]! *= k
    return c
  })
}

/**
 * The real athlete's material: its own photo texture, lycra that shines and skin that does not, a cold rim of snow
 * light; the kit recoloured per team (the navy of the texture becomes the suit colour, its red the trim colour).
 */
function realMaterial(gltf: GLTF, look: Look): MeshStandardMaterial {
  let map: Texture | null = null
  gltf.scene.traverse((o) => {
    const m = (o as SkinnedMesh).material as MeshStandardMaterial | undefined
    if (!map && m && 'map' in m && m.map) map = m.map
  })
  const material = new MeshStandardMaterial({ map, roughness: 0.5, metalness: 0 })
  const suit = new Color(look.suit), trim = new Color(look.trim)
  const key = `real-${look.suit}-${look.trim}`
  material.customProgramCacheKey = () => key
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSuit = { value: suit }
    shader.uniforms.uTrim = { value: trim }
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uSuit;\nuniform vec3 uTrim;\nfloat vFabric;')
      .replace(
        '#include <map_fragment>',
        `vec4 sampledDiffuseColor = texture2D(map, vMapUv);
vec3 c = sampledDiffuseColor.rgb;
float lum = dot(c, vec3(0.299, 0.587, 0.114));
// navy panels: blue clearly above red and green
float navy = smoothstep(0.02, 0.06, c.b - max(c.r, c.g));
// red panels: red far above green and blue (skin keeps a lot of green, so it stays)
float red = smoothstep(0.12, 0.25, c.r - max(c.g, c.b) * 1.6);
// typical linear colours of the texture's navy and red panels
vec3 navyRef = vec3(0.010, 0.017, 0.10), redRef = vec3(0.58, 0.007, 0.013);
vec3 recol = c;
recol = mix(recol, uSuit * (lum / dot(navyRef, vec3(0.299, 0.587, 0.114))), navy);
recol = mix(recol, uTrim * (lum / dot(redRef, vec3(0.299, 0.587, 0.114))), red);
vFabric = max(navy, red);
diffuseColor.rgb *= recol;`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.62, 0.34, vFabric);')
      .replace(
        '#include <opaque_fragment>',
        `outgoingLight += vec3(0.85, 0.92, 1.0) * 0.16 * pow(1.0 - clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0), 3.0);
#include <opaque_fragment>`,
      )
  }
  return material
}

/**
 * The racer's parts merged into one geometry (one draw call): body, suit (the shrink-wrapped clothes), hair and
 * shoes, the skin indices remapped to one skeleton (by bone name). Each vertex gets a part id from its mesh, its
 * strongest bone and where it sits along that bone in the bind pose (shoulder and knee panels, white cuffs, side
 * panels on the torso), and a flag for the body texture (the only part with UVs).
 */
function racerGeometry(gltf: GLTF): { geometry: BufferGeometry; bones: string[]; inverses: Matrix4[] } {
  const meshes: SkinnedMesh[] = []
  gltf.scene.updateMatrixWorld(true)
  gltf.scene.traverse((o) => {
    if (o instanceof SkinnedMesh) meshes.push(o)
  })
  const bones: string[] = []
  const inverses: Matrix4[] = []
  // Quantised meshes carry their dequantisation in their own inverse bind matrices (IBM = IBM_true · D). The mesh
  // with the most joints sets the shared frame; every other mesh's positions are moved into it by
  // D' = shared⁻¹ · own, measured on a joint both have.
  meshes.sort((a, b) => b.skeleton.bones.length - a.skeleton.bones.length)
  const into = new Map<SkinnedMesh, Matrix4>()
  for (const mesh of meshes) {
    let d = new Matrix4()
    const k = mesh.skeleton.bones.findIndex((b) => bones.includes(b.name))
    if (k >= 0) d = inverses[bones.indexOf(mesh.skeleton.bones[k].name)].clone().invert().multiply(mesh.skeleton.boneInverses[k])
    into.set(mesh, d)
    const undo = d.clone().invert()
    mesh.skeleton.bones.forEach((b, j) => {
      if (!bones.includes(b.name)) {
        bones.push(b.name)
        inverses.push(mesh.skeleton.boneInverses[j].clone().multiply(undo))
      }
    })
  }
  const index = new Map(bones.map((n, k) => [n, k]))
  const p = new Vector3()
  // Torso width in the bind pose, for the side panels.
  const hipsX = new Vector3().setFromMatrixPosition(inverses[index.get('mixamorigHips')!].clone().invert()).x
  const parts = meshes.map((mesh) => {
    const src = mesh.geometry
    // Parts by mesh name (the build merges the untextured materials, so their names do not tell).
    const kind = /Hair/.test(mesh.name) ? 'hair' : /Shoe/.test(mesh.name) ? 'shoes' : /Body/.test(mesh.name) ? 'body' : 'suit'
    const n = src.attributes.position.count
    const geo = new BufferGeometry()
    const pos = new Float32Array(n * 3)
    const nor = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) {
      p.fromBufferAttribute(src.attributes.position, i).applyMatrix4(into.get(mesh)!)
      pos.set([p.x, p.y, p.z], i * 3)
      nor.set([src.attributes.normal.getX(i), src.attributes.normal.getY(i), src.attributes.normal.getZ(i)], i * 3)
    }
    geo.setAttribute('position', new Float32BufferAttribute(pos, 3))
    geo.setAttribute('normal', new Float32BufferAttribute(nor, 3))
    const uv = new Float32Array(n * 2)
    if (src.attributes.uv) for (let i = 0; i < n; i++) uv.set([src.attributes.uv.getX(i), src.attributes.uv.getY(i)], i * 2)
    geo.setAttribute('uv', new Float32BufferAttribute(uv, 2))
    const si = src.attributes.skinIndex
    const sw = src.attributes.skinWeight
    const idx = new Uint16Array(n * 4)
    const wts = new Float32Array(n * 4)
    const best = new Int32Array(n)
    for (let i = 0; i < n; i++) {
      let bw = -1
      for (let k = 0; k < 4; k++) {
        const bone = index.get(mesh.skeleton.bones[si.getComponent(i, k)].name)!
        const w = sw.getComponent(i, k)
        idx[i * 4 + k] = bone
        wts[i * 4 + k] = w
        if (w > bw) {
          bw = w
          best[i] = bone
        }
      }
    }
    geo.setAttribute('skinIndex', new Uint16BufferAttribute(idx, 4))
    geo.setAttribute('skinWeight', new Float32BufferAttribute(wts, 4))
    // Along-bone position: distance from the bone's origin over the farthest vertex of that bone in this mesh.
    const dist = new Float32Array(n)
    const reach = new Map<number, number>()
    const torsoX = { max: 0 }
    for (let i = 0; i < n; i++) {
      p.fromArray(pos, i * 3)
      const local = p.clone().applyMatrix4(inverses[best[i]])
      dist[i] = local.length()
      reach.set(best[i], Math.max(reach.get(best[i]) ?? 0, dist[i]))
      if (/Spine/.test(bones[best[i]])) torsoX.max = Math.max(torsoX.max, Math.abs(p.x - hipsX))
    }
    const part = new Float32Array(n)
    const panel = new Float32Array(n)
    const tex = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      const bone = bones[best[i]].replace('mixamorig', '')
      const t = dist[i] / Math.max(1e-6, reach.get(best[i]) ?? 1)
      let c: number
      if (kind === 'hair') c = PART.hair
      else if (kind === 'shoes' || /Foot|Toe/.test(bone)) c = PART.boot
      else if (/Hand|Thumb|Index|Middle|Ring|Pinky/.test(bone)) c = PART.glove
      else if (kind === 'body' && /Head|Neck|Eye/.test(bone)) c = PART.skin
      else if (/Neck/.test(bone)) c = PART.trim
      else if (/Shoulder/.test(bone)) c = PART.trim
      else if (/ForeArm/.test(bone)) c = t > 0.86 ? PART.white : PART.base
      else if (/Arm/.test(bone)) c = t < 0.5 ? PART.trim : t < 0.58 ? PART.white : PART.base
      else if (/UpLeg/.test(bone)) c = t > 0.88 ? PART.trim : PART.base
      else if (/Leg/.test(bone)) c = t < 0.12 ? PART.trim : t < 0.2 ? PART.white : t < 0.5 ? PART.trim : PART.base
      else if (/Spine/.test(bone)) c = Math.abs(pos[i * 3] - hipsX) > torsoX.max * 0.78 ? PART.trim : PART.base
      else c = PART.base
      // Suit panels: one smooth 'panel' value (0 base, 1 trim, 2 white) interpolated across triangles, so panel
      // edges are soft lines instead of jagged triangle steps.
      if (c === PART.base || c === PART.trim || c === PART.white) {
        panel[i] = c - PART.base
        c = PART.base
      }
      part[i] = c
      tex[i] = kind === 'body' ? 1 : 0
    }
    geo.setAttribute('part', new Float32BufferAttribute(part, 1))
    geo.setAttribute('panel', new Float32BufferAttribute(panel, 1))
    geo.setAttribute('tex', new Float32BufferAttribute(tex, 1))
    geo.setIndex(src.index ? Array.from(src.index.array) : null)
    return geo
  })
  return { geometry: mergeGeometries(parts), bones, inverses }
}

function athleteMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.48, metalness: 0 })
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `outgoingLight += vec3(0.85, 0.92, 1.0) * 0.22 * pow(1.0 - clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0), 3.0);
#include <opaque_fragment>`,
    )
  }
  return material
}

/**
 * Merges the file's primitives into one geometry with vertex colours for the kit: a race suit (base colour, panels
 * on the shoulders, upper arms and round the knees), black gloves and ski boots, skin and hair. Parts are told
 * apart by each vertex's strongest bone and its distance along that bone in the bind pose.
 */
function mergedGeometry(meshes: SkinnedMesh[], look: Look, skin: string): BufferGeometry {
  const skeleton = meshes[0].skeleton
  const names = skeleton.bones.map((b) => b.name)
  const base = new Color(look.suit)
  const trim = new Color(look.trim)
  const black = new Color('#15171c')
  const boot = new Color('#20242c')
  const white = new Color('#f4f6fa')
  const p = new Vector3()
  // First pass: per bone, how far its vertices reach from the bone origin (bind pose).
  const reach = new Map<number, number>()
  const info = meshes.map((mesh) => {
    const src = mesh.geometry
    const n = src.attributes.position.count
    const bone = new Int32Array(n)
    const dist = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      const si = src.attributes.skinIndex
      const sw = src.attributes.skinWeight
      let best = 0
      let bw = -1
      for (let k = 0; k < 4; k++) {
        const w = sw.getComponent(i, k)
        if (w > bw) {
          bw = w
          best = si.getComponent(i, k)
        }
      }
      bone[i] = best
      p.fromBufferAttribute(src.attributes.position, i).applyMatrix4(mesh.bindMatrix).applyMatrix4(skeleton.boneInverses[best])
      dist[i] = p.length()
      reach.set(best, Math.max(reach.get(best) ?? 0, dist[i]))
    }
    return { bone, dist }
  })
  const parts = meshes.map((mesh, m) => {
    const src = mesh.geometry
    const n = src.attributes.position.count
    const geo = new BufferGeometry()
    for (const name of ['position', 'normal'] as const) {
      const a = src.attributes[name]
      const out = new Float32Array(n * 3)
      for (let i = 0; i < n; i++) out.set([a.getX(i), a.getY(i), a.getZ(i)], i * 3)
      geo.setAttribute(name, new Float32BufferAttribute(out, 3))
    }
    const si = src.attributes.skinIndex
    const sw = src.attributes.skinWeight
    const idx = new Uint16Array(n * 4)
    const wts = new Float32Array(n * 4)
    for (let i = 0; i < n; i++) {
      idx.set([si.getX(i), si.getY(i), si.getZ(i), si.getW(i)], i * 4)
      wts.set([sw.getX(i), sw.getY(i), sw.getZ(i), sw.getW(i)], i * 4)
    }
    geo.setAttribute('skinIndex', new Uint16BufferAttribute(idx, 4))
    geo.setAttribute('skinWeight', new Float32BufferAttribute(wts, 4))
    const material = (mesh.material as Material).name
    const colours = new Float32Array(n * 3)
    const { bone, dist } = info[m]
    for (let i = 0; i < n; i++) {
      const name = names[bone[i]] ?? ''
      const t = dist[i] / Math.max(1e-6, reach.get(bone[i]) ?? 1)
      let c: Color
      if (/Palm|Hand|Finger|Thumb/.test(name)) c = black
      else if (/Foot/.test(name)) c = t > 0.55 ? trim : boot
      else if (material === 'Skin') c = new Color(skin)
      else if (material === 'Eyes') c = new Color('#1b1f2a')
      else if (material === 'Hair') c = new Color('#6b4a2c')
      else if (/Shoulder/.test(name)) c = trim
      else if (/UpperArm/.test(name)) c = t < 0.55 ? trim : base
      else if (/LowerArm/.test(name)) c = t > 0.8 ? white : base
      else if (/LowerLeg/.test(name)) c = t < 0.22 ? white : t < 0.45 ? trim : base
      else if (/UpperLeg/.test(name)) c = t > 0.82 ? trim : base
      else c = base
      colours.set([c.r, c.g, c.b], i * 3)
    }
    geo.setAttribute('color', new Float32BufferAttribute(colours, 3))
    geo.setIndex(src.index ? Array.from(src.index.array) : null)
    return geo
  })
  return mergeGeometries(parts)
}

/** Clips of the racer: ground contact per clip (the bone that rests on the snow and its height). */
const CLIP_GROUND: Record<string, { bones: BoneName[]; lift: number }> = {
  idle: { bones: ['FootL', 'FootR'], lift: 0.085 },
  aim: { bones: ['FootL', 'FootR'], lift: 0.085 },
  cheer: { bones: ['FootL', 'FootR'], lift: 0.085 },
  victory: { bones: ['FootL', 'FootR'], lift: 0.085 },
  prone: { bones: ['Hips', 'Torso'], lift: 0.13 },
  proneFire: { bones: ['Hips', 'Torso'], lift: 0.13 },
}
export type ClipName = 'idle' | 'prone' | 'proneFire' | 'aim' | 'cheer' | 'victory'

/** One athlete's skinned body and its pose state: procedural poses, blended with Mixamo clips where it has them. */
export class Rig {
  readonly root = new Group()
  readonly model: Object3D
  readonly holder = new Group()
  readonly mesh: SkinnedMesh
  readonly bones = new Map<BoneName, Bone>()
  readonly kind: 'racer' | 'lod' | 'real'
  readonly fit: GearFit
  private readonly restLocal = new Map<BoneName, Quaternion>()
  private readonly restWorld = new Map<BoneName, Quaternion>()
  private readonly restWorldInv = new Map<BoneName, Quaternion>()
  /** Accumulated body-frame rotation of each bone after the last pose. */
  readonly acc = new Map<BoneName, Quaternion>()
  private readonly current: Pose = { bones: {}, lie: 0, turn: 0 }
  private readonly parentOf = new Map<BoneName, BoneName | null>()
  readonly scale: number
  /** The low-poly file's feet are IK targets parented to the root bone: they are placed at the ankles by hand. */
  private readonly ikFeet: boolean
  // Clips.
  private readonly mixer: AnimationMixer | null = null
  private readonly actions = new Map<string, AnimationAction>()
  private readonly skeletonBones: Bone[] = []
  private readonly skeletonRest: Quaternion[] = []
  private readonly hipsRest = new Vector3()
  private readonly saved: Quaternion[] = []
  private readonly savedHips = new Vector3()
  /** The clip playing (or fading out) and how much it shows over the procedural pose. */
  clip: ClipName | null = null
  private clipWeight = 0
  private lastClip: ClipName | null = null

  constructor(spec: BodySpec, look: Look, i: number, material: Material) {
    this.kind = spec.kind
    this.fit = spec.fit
    this.scale = spec.scale
    const gltf = spec.gltf
    const model = cloneSkinned(gltf.scene)
    this.model = model
    const skinned: SkinnedMesh[] = []
    model.traverse((o) => {
      if (o instanceof SkinnedMesh) skinned.push(o)
    })
    const first = skinned[0]
    if (spec.kind === 'real') {
      this.mesh = first
      this.mesh.material = material
    } else if (spec.shared) {
      const byName = new Map<string, Bone>()
      model.traverse((o) => {
        if (o instanceof Bone) byName.set(o.name, o)
      })
      this.mesh = new SkinnedMesh(spec.shared.geometry, material)
      model.add(this.mesh)
      this.mesh.bind(new Skeleton(spec.shared.bones.map((n) => byName.get(n)!), spec.shared.inverses), new Matrix4())
    } else {
      this.mesh = new SkinnedMesh(mergedGeometry(skinned, look, SKIN[i % SKIN.length]), material)
      this.mesh.position.copy(first.position)
      this.mesh.quaternion.copy(first.quaternion)
      this.mesh.scale.copy(first.scale)
      first.parent!.add(this.mesh)
      this.mesh.bind(first.skeleton, first.bindMatrix)
    }
    for (const s of skinned) if (s !== this.mesh) s.removeFromParent()
    this.mesh.frustumCulled = false
    this.mesh.castShadow = true
    // Rest = the idle clip's first frame (arms down, relaxed).
    const clips = spec.clips ?? gltf.animations
    const idle = clips.find((a) => a.name === 'idle')
    if (idle) {
      // Sample the first frame, then keep it as the bones' own values (stopping the mixer restores the bind pose).
      const mixer = new AnimationMixer(model)
      mixer.clipAction(idle).play()
      mixer.update(0)
      const posed: [Object3D, Quaternion, Vector3][] = []
      model.traverse((o) => posed.push([o, o.quaternion.clone(), o.position.clone()]))
      mixer.stopAllAction()
      mixer.uncacheRoot(model)
      for (const [o, q, p] of posed) {
        o.quaternion.copy(q)
        o.position.copy(p)
      }
    }
    model.updateMatrixWorld(true)
    const modelInv = new Quaternion()
    model.getWorldQuaternion(modelInv).invert()
    for (const name of BONES) {
      const bone = model.getObjectByName(spec.names[name]) as Bone
      this.bones.set(name, bone)
      this.restLocal.set(name, bone.quaternion.clone())
      const w = bone.getWorldQuaternion(new Quaternion()).premultiply(modelInv)
      this.restWorld.set(name, w)
      this.restWorldInv.set(name, w.clone().invert())
      this.acc.set(name, new Quaternion())
    }
    const boneObjects = new Map(BONES.map((n) => [this.bones.get(n)!, n]))
    for (const name of BONES) {
      let p = this.bones.get(name)!.parent
      let found: BoneName | null = null
      while (p && !found) {
        found = boneObjects.get(p as Bone) ?? null
        p = p.parent
      }
      this.parentOf.set(name, found)
    }
    this.ikFeet = this.bones.get('FootL')!.parent !== this.bones.get('LowerLegL')
    if (this.ikFeet) {
      const modelInvM = model.matrixWorld.clone().invert()
      for (const side of ['L', 'R'] as const) {
        const shin = this.at(`LowerLeg${side}`).applyMatrix4(modelInvM)
        const foot = this.at(`Foot${side}`).applyMatrix4(modelInvM)
        this.ankle[side] = foot.sub(shin)
      }
    }
    if (spec.kind !== 'lod') {
      this.mixer = new AnimationMixer(model)
      for (const clip of clips) {
        const action = this.mixer.clipAction(clip)
        if (clip.name === 'proneFire') {
          action.setLoop(LoopOnce, 1)
          action.clampWhenFinished = true
        }
        this.actions.set(clip.name, action)
      }
      model.traverse((o) => {
        if (o instanceof Bone) {
          this.skeletonBones.push(o)
          this.skeletonRest.push(o.quaternion.clone())
          this.saved.push(new Quaternion())
        }
      })
      this.hipsRest.copy(this.bones.get('Hips')!.position)
    }
    this.holder.add(model)
    this.holder.scale.setScalar(this.scale)
    this.root.add(this.holder)
  }

  /** Whether this body has the clip (the racer has all; the LOD none). */
  has(clip: ClipName): boolean {
    return this.actions.has(clip)
  }

  /** The clip that shows now (weight over half), or null while skiing on procedural poses. */
  get shownClip(): ClipName | null {
    return this.clipWeight > 0.5 ? this.lastClip : null
  }

  /** Starts a clip (crossfading from the one before) or returns to procedural poses (null). */
  play(clip: ClipName | null): void {
    if (clip === this.clip) return
    const fade = clip === 'proneFire' || this.clip === 'proneFire' ? 0.08 : 0.35
    if (this.clip) this.actions.get(this.clip)?.fadeOut(fade)
    if (clip) {
      const action = this.actions.get(clip)
      if (!action) return
      action.reset().setEffectiveWeight(1).fadeIn(this.clip ? fade : 0).play()
      this.lastClip = clip
    }
    this.clip = clip
  }

  /** A shot on the prone mat: the fire clip once, then back to the prone hold. */
  fireShot(): void {
    if (this.clip !== 'prone' && this.clip !== 'proneFire') return
    const fire = this.actions.get('proneFire')!
    if (this.clip === 'prone') this.actions.get('prone')!.fadeOut(0.08)
    fire.reset().setEffectiveWeight(1).fadeIn(0.08).play()
    this.clip = 'proneFire'
    this.lastClip = 'proneFire'
  }

  /** Eases the current pose towards a target pose (rate per second; Infinity snaps). */
  pose(target: Pose, dt: number, rate = 12): void {
    const k = rate === Infinity ? 1 : 1 - Math.exp(-dt * rate)
    const clip = this.clip
    for (const name of BONES) {
      const want = target.bones[name] ?? [0, 0, 0]
      const have = (this.current.bones[name] ??= [0, 0, 0])
      for (let i = 0; i < 3; i++) have[i] += (want[i] - have[i]) * k
    }
    // A clip carries its own lying and turning.
    this.current.lie += ((clip ? 0 : target.lie) - this.current.lie) * k
    this.current.turn += ((clip ? 0 : target.turn) - this.current.turn) * k
    const wk = rate === Infinity ? 1 : 1 - Math.exp(-dt * 6)
    this.clipWeight += ((clip ? 1 : 0) - this.clipWeight) * wk
    if (clip === 'proneFire') {
      const action = this.actions.get('proneFire')!
      if (action.time >= action.getClip().duration - 0.02) this.play('prone')
    }
    this.apply(dt)
  }

  private readonly euler = new Euler()
  private readonly q = new Quaternion()

  private apply(dt: number): void {
    const mixing = this.mixer !== null && this.clipWeight > 0.001
    // Bones the procedural poses do not touch (fingers, shoulders, upper spine) go back to rest unless a clip moves them.
    if (this.mixer) for (let k = 0; k < this.skeletonBones.length; k++) this.skeletonBones[k].quaternion.copy(this.skeletonRest[k])
    if (this.mixer) this.bones.get('Hips')!.position.copy(this.hipsRest)
    for (const name of BONES) {
      const [x, y, z] = this.current.bones[name]!
      const rel = this.q.setFromEuler(this.euler.set(x, y, z, 'YXZ'))
      const parent = this.parentOf.get(name)
      const acc = this.acc.get(name)!
      if (parent) acc.copy(this.acc.get(parent)!).multiply(rel)
      else acc.copy(rel)
      // local = restLocal · restWorld⁻¹ · rel · restWorld  (rel applied in the body frame, about the bone's pivot)
      this.bones.get(name)!.quaternion.copy(this.restLocal.get(name)!).multiply(this.restWorldInv.get(name)!).multiply(rel).multiply(this.restWorld.get(name)!)
    }
    if (mixing) {
      // Blend: procedural pose → clip by the clip weight.
      for (let k = 0; k < this.skeletonBones.length; k++) this.saved[k].copy(this.skeletonBones[k].quaternion)
      const hips = this.bones.get('Hips')!
      this.savedHips.copy(hips.position)
      this.mixer!.update(dt)
      const w = Math.min(1, this.clipWeight)
      if (w < 0.999) {
        for (let k = 0; k < this.skeletonBones.length; k++) this.skeletonBones[k].quaternion.slerp(this.saved[k], 1 - w)
        hips.position.lerp(this.savedHips, 1 - w)
      }
      // Body-frame rotations for the gear: from the posed bones (world, relative to the holder and rest).
      this.root.updateMatrixWorld(true)
      const holderInv = this.holder.getWorldQuaternion(this.tmpQ).invert()
      for (const name of BONES) {
        const world = this.bones.get(name)!.getWorldQuaternion(this.tmpQ2)
        this.acc.get(name)!.copy(holderInv).multiply(world).multiply(this.restWorldInv.get(name)!)
      }
    } else if (this.mixer) this.mixer.update(dt)
    // Lying down pivots round the hips; turning round the vertical.
    this.holder.rotation.set(this.current.lie, this.current.turn, 0, 'YXZ')
    this.holder.position.set(0, 0, 0)
    this.root.updateMatrixWorld(true)
    if (this.ikFeet) {
      const modelInv = this.tmpM.copy(this.model.matrixWorld).invert()
      for (const side of ['L', 'R'] as const) {
        const shin = this.at(`LowerLeg${side}`, this.tmpA).applyMatrix4(modelInv)
        const ankle = this.tmpB.copy(this.ankle[side]).applyQuaternion(this.acc.get(`LowerLeg${side}`)!).add(shin).applyMatrix4(this.model.matrixWorld)
        const foot = this.bones.get(`Foot${side}`)!
        foot.position.copy(foot.parent!.worldToLocal(ankle))
      }
      this.root.updateMatrixWorld(true)
    }
    // Ground contact: standing, the lower ankle sits just above the snow; lying, the hips rest on the mat.
    const rootY = this.root.getWorldPosition(this.tmp).y
    const ground = mixing && this.clipWeight > 0.5 && this.lastClip ? CLIP_GROUND[this.lastClip] : null
    if (ground) {
      let low = Infinity
      for (const b of ground.bones) low = Math.min(low, this.bones.get(b)!.getWorldPosition(this.tmpA).y)
      this.holder.position.y = rootY + ground.lift - low
    } else if (this.current.lie < 0.6) {
      const l = this.bones.get('FootL')!.getWorldPosition(this.tmpA).y
      const r = this.bones.get('FootR')!.getWorldPosition(this.tmpB).y
      this.holder.position.y = rootY + 0.085 - Math.min(l, r)
    } else {
      const hips = this.bones.get('Hips')!.getWorldPosition(this.tmpA).y
      this.holder.position.y = rootY + 0.2 - hips
    }
    this.holder.updateMatrixWorld(true)
  }

  private readonly tmp = new Vector3()
  private readonly tmpM = new Matrix4()
  private readonly tmpQ = new Quaternion()
  private readonly tmpQ2 = new Quaternion()
  /** Rest offset from each shin pivot to its ankle, in the model frame (IK feet only). */
  private readonly ankle = { L: new Vector3(), R: new Vector3() }
  private readonly tmpA = new Vector3()
  private readonly tmpB = new Vector3()

  /** World position of a bone's pivot. */
  at(name: BoneName, out = new Vector3()): Vector3 {
    return this.bones.get(name)!.getWorldPosition(out)
  }

  /** World position of a hand (the forearm's child bone). */
  hand(side: 'L' | 'R', out = new Vector3()): Vector3 {
    return this.bones.get(side === 'L' ? 'LowerArmL' : 'LowerArmR')!.children.find((c) => c instanceof Bone)!.getWorldPosition(out)
  }

  /** World orientation of a bone's body frame (character frame turned with the bone). */
  frame(name: BoneName, out = new Quaternion()): Quaternion {
    return this.holder.getWorldQuaternion(out).multiply(this.acc.get(name)!)
  }

  set visible(on: boolean) {
    this.root.visible = on
  }
}

/** Shared instanced gear: skis, poles, rifles, race caps, goggles and bibs (front and back). */
export class Equipment {
  readonly group = new Group()
  readonly skis: InstancedMesh
  readonly poles: InstancedMesh
  readonly rifles: InstancedMesh
  readonly hats: InstancedMesh
  readonly goggles: InstancedMesh
  readonly bibs: InstancedMesh
  private readonly m = new Matrix4()

  constructor(capacity: number, rifle: { geometry: BufferGeometry; material: Material } | null = null) {
    const gear = new MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.1 })
    this.skis = new InstancedMesh(skiGeometry(), gear, capacity * 2)
    this.poles = new InstancedMesh(poleGeometry(), gear, capacity * 2)
    this.rifles = rifle ? new InstancedMesh(rifle.geometry, rifle.material, capacity) : new InstancedMesh(rifleGeometry(), gear, capacity)
    this.hats = new InstancedMesh(hatGeometry(), new MeshStandardMaterial({ roughness: 0.8 }), capacity)
    this.goggles = new InstancedMesh(goggleGeometry(), new MeshStandardMaterial({ vertexColors: true, roughness: 0.15, metalness: 0.5 }), capacity)
    this.bibs = new InstancedMesh(bibGeometry(), bibMaterial(), capacity * 2)
    const cells = new Float32Array(capacity * 2)
    for (let i = 0; i < capacity * 2; i++) cells[i] = Math.floor(i / 2) % BIB_CELLS
    this.bibs.geometry.setAttribute('cell', new InstancedBufferAttribute(cells, 1))
    for (const mesh of [this.skis, this.poles, this.rifles, this.hats, this.goggles, this.bibs]) {
      mesh.frustumCulled = false
      mesh.castShadow = mesh !== this.bibs
      this.group.add(mesh)
    }
    for (let i = 0; i < capacity; i++) this.hats.setColorAt(i, new Color('#ffffff'))
  }

  /** The number printed on racer i's bib. */
  setBib(i: number, number: number): void {
    const attr = this.bibs.geometry.getAttribute('cell') as InstancedBufferAttribute
    attr.setX(i * 2, (number - 1) % BIB_CELLS)
    attr.setX(i * 2 + 1, (number - 1) % BIB_CELLS)
    attr.needsUpdate = true
  }

  set(mesh: InstancedMesh, i: number, position: Vector3, rotation: Quaternion, scale: Vector3): void {
    mesh.setMatrixAt(i, this.m.compose(position, rotation, scale))
  }

  hide(mesh: InstancedMesh, i: number): void {
    mesh.setMatrixAt(i, this.m.makeScale(0, 0, 0))
  }

  flush(): void {
    for (const mesh of [this.skis, this.poles, this.rifles, this.hats, this.goggles, this.bibs]) mesh.instanceMatrix.needsUpdate = true
    if (this.hats.instanceColor) this.hats.instanceColor.needsUpdate = true
  }
}

function colourise(geo: BufferGeometry, colour: string): BufferGeometry {
  const c = new Color(colour)
  const n = geo.attributes.position.count
  const out = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) out.set([c.r, c.g, c.b], i * 3)
  geo.setAttribute('color', new BufferAttribute(out, 3))
  const flat = geo.index ? geo.toNonIndexed() : geo
  if (flat.attributes.uv) flat.deleteAttribute('uv')
  return flat
}

/** A skating ski along +z, binding at the origin: tapered, yellow top with a black side wall, tip curled up. */
function skiGeometry(): BufferGeometry {
  // a thin skate ski: black side walls, a white top sheet with a red stripe, a low black binding
  const body = colourise(new BoxGeometry(0.042, 0.016, 1.66).translate(0, 0, 0.05), '#121317')
  const top = colourise(new BoxGeometry(0.036, 0.004, 1.56).translate(0, 0.009, 0.05), '#e8eaee')
  const stripe = colourise(new BoxGeometry(0.012, 0.0045, 1.2).translate(0, 0.0095, 0.1), '#c8102e')
  const tip = colourise(new BoxGeometry(0.04, 0.014, 0.14).rotateX(-0.5).translate(0, 0.034, 0.92), '#121317')
  const tail = colourise(new BoxGeometry(0.04, 0.014, 0.06).rotateX(0.2).translate(0, 0.006, -0.8), '#121317')
  const binding = colourise(new BoxGeometry(0.05, 0.022, 0.16).translate(0, 0.02, 0), '#1c1f26')
  return mergeGeometries([body, top, stripe, tip, tail, binding])
}

/** A pole along +y from the tip (origin) up to the grip at 1: red and black carbon, grip and strap, small basket. */
function poleGeometry(): BufferGeometry {
  const shaft = colourise(new CylinderGeometry(0.011, 0.007, 0.62, 6).translate(0, 0.31, 0), '#141821')
  const upper = colourise(new CylinderGeometry(0.012, 0.011, 0.3, 6).translate(0, 0.77, 0), '#c8102e')
  const grip = colourise(new CylinderGeometry(0.017, 0.015, 0.11, 6).translate(0, 0.96, 0), '#0d0f14')
  const basket = colourise(new CylinderGeometry(0.035, 0.02, 0.025, 6).translate(0, 0.06, 0), '#0d0f14')
  return mergeGeometries([shaft, upper, grip, basket])
}

/**
 * The Meshy rifle laid out like the hand-built one: along +z with the muzzle forward, 1.13 m long from the butt at
 * z −0.48 to the muzzle at +0.65, centred across. The stock end is the end whose cross-section is taller.
 */
function rifleFromModel(gltf: GLTF): { geometry: BufferGeometry; material: Material } {
  gltf.scene.updateMatrixWorld(true)
  const parts: BufferGeometry[] = []
  let map: Texture | null = null
  gltf.scene.traverse((o) => {
    const mesh = o as SkinnedMesh
    if (!(mesh as { isMesh?: boolean }).isMesh) return
    const g = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld)
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name)
    parts.push(g.index ? g.toNonIndexed() : g)
    const m = mesh.material as MeshStandardMaterial
    if (!map && m.map) map = m.map
  })
  const geometry = mergeGeometries(parts)!
  geometry.computeBoundingBox()
  const size = geometry.boundingBox!.getSize(new Vector3())
  // the longest axis becomes z
  if (size.x >= size.y && size.x >= size.z) geometry.rotateY(Math.PI / 2)
  else if (size.y >= size.x && size.y >= size.z) geometry.rotateX(Math.PI / 2)
  geometry.computeBoundingBox()
  const box = geometry.boundingBox!
  // which end is the stock: the taller cross-section in the last tenth
  const pos = geometry.getAttribute('position')
  const len = box.max.z - box.min.z
  const span = (lo: number, hi: number) => {
    let a = Infinity, b = -Infinity
    for (let i = 0; i < pos.count; i++) {
      const z = pos.getZ(i)
      if (z < lo || z > hi) continue
      a = Math.min(a, pos.getY(i))
      b = Math.max(b, pos.getY(i))
    }
    return b - a
  }
  if (span(box.max.z - len * 0.12, box.max.z) > span(box.min.z, box.min.z + len * 0.12)) geometry.rotateY(Math.PI)
  geometry.computeBoundingBox()
  const b2 = geometry.boundingBox!
  const c = b2.getCenter(new Vector3())
  const k = 1.13 / (b2.max.z - b2.min.z)
  geometry.translate(-c.x, -c.y, -b2.min.z).scale(k, k, k).translate(0, 0, -0.48)
  return { geometry, material: new MeshStandardMaterial({ map, roughness: 0.45, metalness: 0.15 }) }
}

/** A small-bore biathlon rifle along +z (muzzle forward): shaped wooden stock, black action and barrel, diopter sight, magazine, carry harness. */
function rifleGeometry(): BufferGeometry {
  const stock = colourise(new BoxGeometry(0.04, 0.08, 0.5).translate(0, -0.02, -0.16), '#4a2c1a')
  const butt = colourise(new BoxGeometry(0.04, 0.16, 0.08).translate(0, -0.05, -0.44), '#3d2416')
  const grip = colourise(new BoxGeometry(0.045, 0.1, 0.05).rotateX(0.4).translate(0, -0.1, -0.08), '#6a3d22')
  const fore = colourise(new BoxGeometry(0.04, 0.05, 0.26).translate(0, -0.005, 0.2), '#4a2c1a')
  const action = colourise(new BoxGeometry(0.04, 0.05, 0.2).translate(0, 0.045, 0.0), '#1d2027')
  const barrel = colourise(new CylinderGeometry(0.011, 0.012, 0.45, 8).rotateX(Math.PI / 2).translate(0, 0.045, 0.42), '#15171c')
  const rear = colourise(new CylinderGeometry(0.018, 0.018, 0.05, 8).rotateX(Math.PI / 2).translate(0, 0.1, -0.06), '#15171c')
  const front = colourise(new CylinderGeometry(0.016, 0.016, 0.06, 8).rotateX(Math.PI / 2).translate(0, 0.075, 0.6), '#15171c')
  const mag = colourise(new BoxGeometry(0.035, 0.07, 0.05).translate(0, -0.06, 0.06), '#15171c')
  const strap = colourise(new BoxGeometry(0.06, 0.008, 0.5).translate(0, -0.075, 0.05), '#111318')
  return mergeGeometries([stock, butt, grip, fore, action, barrel, rear, front, mag, strap])
}

/** A tight race cap; the instance colour paints it. */
function hatGeometry(): BufferGeometry {
  const cap = new SphereGeometry(0.112, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.52)
  const band = new CylinderGeometry(0.114, 0.114, 0.045, 14, 1, true)
  const out = mergeGeometries([cap.toNonIndexed(), band.toNonIndexed()])
  return out
}

/** Goggles: a mirrored amber lens and a strap. */
function goggleGeometry(): BufferGeometry {
  const lens = colourise(new BoxGeometry(0.17, 0.05, 0.03).translate(0, 0, 0.105), '#e89a2c')
  const strap = colourise(new CylinderGeometry(0.113, 0.113, 0.028, 12, 1, true), '#141821')
  return mergeGeometries([lens, strap])
}

const BIB_CELLS = 8

/** A bib panel slightly curved round the chest or back: local +z faces out. */
function bibGeometry(): BufferGeometry {
  const geo = new PlaneGeometry(0.3, 0.34, 6, 1)
  const pos = geo.attributes.position as BufferAttribute
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    pos.setZ(i, -x * x * 1.6)
  }
  geo.computeVertexNormals()
  return geo
}

/** The bib atlas: white vest panels with a red band and a black number, one cell per bib number. */
function bibMaterial(): MeshStandardMaterial {
  const c = document.createElement('canvas')
  c.width = 128 * BIB_CELLS
  c.height = 144
  const g = c.getContext('2d')!
  for (let k = 0; k < BIB_CELLS; k++) {
    const x = k * 128
    g.fillStyle = '#f7f8fb'
    g.fillRect(x, 0, 128, 144)
    g.fillStyle = '#d0102a'
    g.fillRect(x, 0, 128, 30)
    g.fillStyle = '#ffffff'
    g.font = 'italic 800 18px "Barlow Condensed", system-ui, sans-serif'
    g.textAlign = 'center'
    g.fillText('WHITEBEAT', x + 64, 22)
    g.fillStyle = '#111318'
    g.font = 'italic 800 92px "Barlow Condensed", system-ui, sans-serif'
    g.fillText(String(k + 1), x + 64, 122)
  }
  const map = new CanvasTexture(c)
  map.colorSpace = SRGBColorSpace
  map.anisotropy = 4
  const material = new MeshStandardMaterial({ map, roughness: 0.7, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -1 })
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float cell;')
      .replace('#include <uv_vertex>', `#include <uv_vertex>\nvMapUv = vec2((uv.x + cell) / ${BIB_CELLS.toFixed(1)}, uv.y);`)
  }
  return material
}
