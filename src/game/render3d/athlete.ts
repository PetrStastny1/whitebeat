import {
  AnimationMixer,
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
 * The athlete: a CC0 humanoid (Quaternius, see THIRD_PARTY_NOTICES.md) driven by procedural poses, since no
 * CC0 skiing or shooting animation exists. Each bone is turned by a rotation given in the character's own
 * frame (x = its left, y = up, z = forward), relative to its parent, so a pose reads like a body: "thigh
 * forward 0.5, knee bent 0.4, torso leaning 0.3". The five materials of the file are merged into one mesh
 * with vertex colours (one draw call per athlete); skis, poles, rifle, hat and goggles are shared instanced
 * meshes posed from the bones every frame.
 */

export const ATHLETE_HEIGHT = 1.78

export async function loadAthlete(base: string): Promise<GLTF> {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  return loader.loadAsync(`${base}models/athlete.glb`)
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

/** Prepared once from the glTF: the material, the scale to athlete height and the shared gear. */
export class AthleteKit {
  readonly material: MeshStandardMaterial
  readonly equipment: Equipment
  readonly scale: number
  /** Height of the top of the head above the head bone's pivot, in metres. */
  readonly headTop: number
  private readonly gltf: GLTF

  constructor(gltf: GLTF, capacity: number) {
    this.gltf = gltf
    this.material = athleteMaterial()
    const probe = new Rig(gltf, LOOKS[0], SKIN[0], this.material, 1)
    const box = new Box3().setFromObject(probe.model, true)
    this.scale = ATHLETE_HEIGHT / (box.max.y - box.min.y)
    this.headTop = (box.max.y - probe.at('Head').y) * this.scale
    this.equipment = new Equipment(capacity)
  }

  /** A skinned copy in a look. */
  rig(look: Look, skinIndex: number): Rig {
    return new Rig(this.gltf, look, SKIN[skinIndex % SKIN.length], this.material, this.scale)
  }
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

/** One athlete's skinned body and its pose state. */
export class Rig {
  readonly root = new Group()
  readonly model: Object3D
  readonly holder = new Group()
  readonly mesh: SkinnedMesh
  readonly bones = new Map<BoneName, Bone>()
  private readonly restLocal = new Map<BoneName, Quaternion>()
  private readonly restWorld = new Map<BoneName, Quaternion>()
  private readonly restWorldInv = new Map<BoneName, Quaternion>()
  /** Accumulated body-frame rotation of each bone after the last pose. */
  readonly acc = new Map<BoneName, Quaternion>()
  private readonly current: Pose = { bones: {}, lie: 0, turn: 0 }
  private readonly parentOf = new Map<BoneName, BoneName | null>()
  readonly scale: number

  constructor(gltf: GLTF, look: Look, skin: string, material: Material, scale: number) {
    this.scale = scale
    const model = cloneSkinned(gltf.scene)
    this.model = model
    const skinned: SkinnedMesh[] = []
    model.traverse((o) => {
      if (o instanceof SkinnedMesh) skinned.push(o)
    })
    const first = skinned[0]
    this.mesh = new SkinnedMesh(mergedGeometry(skinned, look, skin), material)
    this.mesh.position.copy(first.position)
    this.mesh.quaternion.copy(first.quaternion)
    this.mesh.scale.copy(first.scale)
    first.parent!.add(this.mesh)
    this.mesh.bind(first.skeleton, first.bindMatrix)
    for (const s of skinned) s.removeFromParent()
    this.mesh.frustumCulled = false
    this.mesh.castShadow = true
    // Rest = the idle clip's first frame (arms down, relaxed).
    const idle = gltf.animations.find((a) => a.name === 'idle')
    if (idle) {
      const mixer = new AnimationMixer(model)
      mixer.clipAction(idle).play()
      mixer.update(0)
      mixer.stopAllAction()
    }
    model.updateMatrixWorld(true)
    const modelInv = new Quaternion()
    model.getWorldQuaternion(modelInv).invert()
    for (const name of BONES) {
      const bone = model.getObjectByName(name) as Bone
      this.bones.set(name, bone)
      this.restLocal.set(name, bone.quaternion.clone())
      const w = bone.getWorldQuaternion(new Quaternion()).premultiply(modelInv)
      this.restWorld.set(name, w)
      this.restWorldInv.set(name, w.clone().invert())
      this.acc.set(name, new Quaternion())
    }
    for (const name of BONES) {
      let p = this.bones.get(name)!.parent
      let found: BoneName | null = null
      while (p && !found) {
        if (BONES.includes(p.name as BoneName)) found = p.name as BoneName
        p = p.parent
      }
      this.parentOf.set(name, found)
    }
    // The feet are IK targets parented to the root bone, not to the shins: they are placed at the ankles by hand.
    const modelInvM = model.matrixWorld.clone().invert()
    for (const side of ['L', 'R'] as const) {
      const shin = this.at(`LowerLeg${side}`).applyMatrix4(modelInvM)
      const foot = this.at(`Foot${side}`).applyMatrix4(modelInvM)
      this.ankle[side] = foot.sub(shin)
    }
    this.holder.add(model)
    this.holder.scale.setScalar(scale)
    this.root.add(this.holder)
  }

  /** Eases the current pose towards a target pose (rate per second; Infinity snaps). */
  pose(target: Pose, dt: number, rate = 12): void {
    const k = rate === Infinity ? 1 : 1 - Math.exp(-dt * rate)
    for (const name of BONES) {
      const want = target.bones[name] ?? [0, 0, 0]
      const have = (this.current.bones[name] ??= [0, 0, 0])
      for (let i = 0; i < 3; i++) have[i] += (want[i] - have[i]) * k
    }
    this.current.lie += (target.lie - this.current.lie) * k
    this.current.turn += (target.turn - this.current.turn) * k
    this.apply()
  }

  private readonly euler = new Euler()
  private readonly q = new Quaternion()

  private apply(): void {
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
    // Lying down pivots round the hips; turning round the vertical.
    this.holder.rotation.set(this.current.lie, this.current.turn, 0, 'YXZ')
    this.holder.position.set(0, 0, 0)
    this.root.updateMatrixWorld(true)
    const modelInv = this.tmpM.copy(this.model.matrixWorld).invert()
    for (const side of ['L', 'R'] as const) {
      const shin = this.at(`LowerLeg${side}`, this.tmpA).applyMatrix4(modelInv)
      const ankle = this.tmpB.copy(this.ankle[side]).applyQuaternion(this.acc.get(`LowerLeg${side}`)!).add(shin).applyMatrix4(this.model.matrixWorld)
      const foot = this.bones.get(`Foot${side}`)!
      foot.position.copy(foot.parent!.worldToLocal(ankle))
    }
    this.root.updateMatrixWorld(true)
    // Ground contact: standing, the lower ankle sits just above the snow; lying, the hips rest on the mat.
    const rootY = this.root.getWorldPosition(this.tmp).y
    if (this.current.lie < 0.6) {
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
  /** Rest offset from each shin pivot to its ankle, in the model frame. */
  private readonly ankle = { L: new Vector3(), R: new Vector3() }
  private readonly tmpA = new Vector3()
  private readonly tmpB = new Vector3()

  /** World position of a bone's pivot. */
  at(name: BoneName, out = new Vector3()): Vector3 {
    return this.bones.get(name)!.getWorldPosition(out)
  }

  /** World orientation of a bone's body frame (character frame turned with the bone). */
  frame(name: BoneName, out = new Quaternion()): Quaternion {
    return this.holder.getWorldQuaternion(out).multiply(this.acc.get(name)!)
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

  constructor(capacity: number) {
    const gear = new MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.1 })
    this.skis = new InstancedMesh(skiGeometry(), gear, capacity * 2)
    this.poles = new InstancedMesh(poleGeometry(), gear, capacity * 2)
    this.rifles = new InstancedMesh(rifleGeometry(), gear, capacity)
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
  const body = colourise(new BoxGeometry(0.046, 0.02, 1.62).translate(0, 0, 0.05), '#1a1c22')
  const top = colourise(new BoxGeometry(0.04, 0.006, 1.5).translate(0, 0.012, 0.05), '#f0d000')
  const tip = colourise(new BoxGeometry(0.044, 0.018, 0.16).rotateX(-0.55).translate(0, 0.04, 0.9), '#1a1c22')
  const tail = colourise(new BoxGeometry(0.044, 0.018, 0.06).rotateX(0.25).translate(0, 0.008, -0.79), '#1a1c22')
  const binding = colourise(new BoxGeometry(0.06, 0.035, 0.2).translate(0, 0.03, 0), '#2b2f38')
  return mergeGeometries([body, top, tip, tail, binding])
}

/** A pole along +y from the tip (origin) up to the grip at 1: red and black carbon, grip and strap, small basket. */
function poleGeometry(): BufferGeometry {
  const shaft = colourise(new CylinderGeometry(0.011, 0.007, 0.62, 6).translate(0, 0.31, 0), '#141821')
  const upper = colourise(new CylinderGeometry(0.012, 0.011, 0.3, 6).translate(0, 0.77, 0), '#c8102e')
  const grip = colourise(new CylinderGeometry(0.017, 0.015, 0.11, 6).translate(0, 0.96, 0), '#0d0f14')
  const basket = colourise(new CylinderGeometry(0.035, 0.02, 0.025, 6).translate(0, 0.06, 0), '#0d0f14')
  return mergeGeometries([shaft, upper, grip, basket])
}

/** A small-bore biathlon rifle along +z (muzzle forward): shaped wooden stock, black action and barrel, diopter sight, magazine, carry harness. */
function rifleGeometry(): BufferGeometry {
  const stock = colourise(new BoxGeometry(0.05, 0.1, 0.5).translate(0, -0.02, -0.16), '#7a4a2a')
  const butt = colourise(new BoxGeometry(0.048, 0.2, 0.1).translate(0, -0.05, -0.44), '#6a3d22')
  const grip = colourise(new BoxGeometry(0.045, 0.1, 0.05).rotateX(0.4).translate(0, -0.1, -0.08), '#6a3d22')
  const fore = colourise(new BoxGeometry(0.052, 0.06, 0.26).translate(0, -0.005, 0.2), '#7a4a2a')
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
