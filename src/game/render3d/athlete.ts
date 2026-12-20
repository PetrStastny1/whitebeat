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
  InstancedMesh,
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

/** Per racer: suit, stripe and hat colours (invented team colours, no national flags). */
export const LOOKS: Look[] = [
  { suit: '#e0313b', trim: '#ffffff', hat: '#ffffff' },
  { suit: '#2f6fe0', trim: '#f2b705', hat: '#2f6fe0' },
  { suit: '#f2b705', trim: '#1d2b44', hat: '#1d2b44' },
  { suit: '#1fa37a', trim: '#ffffff', hat: '#1fa37a' },
  { suit: '#8a4fd8', trim: '#ffffff', hat: '#f2711c' },
  { suit: '#f2711c', trim: '#1d2b44', hat: '#ffffff' },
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
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0 })
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `outgoingLight += vec3(1.0, 0.82, 0.62) * 0.3 * pow(1.0 - clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0), 3.0);
#include <opaque_fragment>`,
    )
  }
  return material
}

/** Merges the file's primitives into one geometry with vertex colours for the look. */
function mergedGeometry(meshes: SkinnedMesh[], look: Look, skin: string): BufferGeometry {
  const colourOf: Record<string, string> = { Skin: skin, Eyes: '#1b1f2a', Hair: '#3a2a20', Shirt: look.suit, Pants: look.suit }
  const parts = meshes.map((mesh) => {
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
    const name = (mesh.material as Material).name
    const c = new Color(colourOf[name] ?? '#cccccc')
    // Tights a shade darker than the top: a two-tone race suit.
    if (name === 'Pants') c.multiplyScalar(0.62)
    const colours = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) colours.set([c.r, c.g, c.b], i * 3)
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

/** Shared instanced gear: skis, poles, rifles, hats with pom-poms and goggles. */
export class Equipment {
  readonly group = new Group()
  readonly skis: InstancedMesh
  readonly poles: InstancedMesh
  readonly rifles: InstancedMesh
  readonly hats: InstancedMesh
  readonly goggles: InstancedMesh
  private readonly m = new Matrix4()

  constructor(capacity: number) {
    const gear = new MeshStandardMaterial({ vertexColors: true, roughness: 0.5 })
    this.skis = new InstancedMesh(skiGeometry(), gear, capacity * 2)
    this.poles = new InstancedMesh(poleGeometry(), gear, capacity * 2)
    this.rifles = new InstancedMesh(rifleGeometry(), gear, capacity)
    this.hats = new InstancedMesh(hatGeometry(), new MeshStandardMaterial({ roughness: 0.9 }), capacity)
    this.goggles = new InstancedMesh(goggleGeometry(), new MeshStandardMaterial({ vertexColors: true, roughness: 0.2, metalness: 0.3 }), capacity)
    for (const mesh of [this.skis, this.poles, this.rifles, this.hats, this.goggles]) {
      mesh.frustumCulled = false
      mesh.castShadow = true
      this.group.add(mesh)
    }
    for (let i = 0; i < capacity; i++) this.hats.setColorAt(i, new Color('#ffffff'))
  }

  set(mesh: InstancedMesh, i: number, position: Vector3, rotation: Quaternion, scale: Vector3): void {
    mesh.setMatrixAt(i, this.m.compose(position, rotation, scale))
  }

  hide(mesh: InstancedMesh, i: number): void {
    mesh.setMatrixAt(i, this.m.makeScale(0, 0, 0))
  }

  flush(): void {
    for (const mesh of [this.skis, this.poles, this.rifles, this.hats, this.goggles]) mesh.instanceMatrix.needsUpdate = true
    if (this.hats.instanceColor) this.hats.instanceColor.needsUpdate = true
  }
}

function colourise(geo: BufferGeometry, colour: string): BufferGeometry {
  const c = new Color(colour)
  const n = geo.attributes.position.count
  const out = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) out.set([c.r, c.g, c.b], i * 3)
  geo.setAttribute('color', new BufferAttribute(out, 3))
  return geo.index ? geo.toNonIndexed() : geo
}

/** A ski along +z, binding at the origin, tip curled up. */
function skiGeometry(): BufferGeometry {
  const body = colourise(new BoxGeometry(0.07, 0.025, 1.9), '#1d2b44')
  const stripe = colourise(new BoxGeometry(0.072, 0.027, 0.5).translate(0, 0, 0.55), '#e8ecf4')
  const tip = colourise(new BoxGeometry(0.07, 0.025, 0.18).rotateX(-0.6).translate(0, 0.05, 1.0), '#1d2b44')
  const binding = colourise(new BoxGeometry(0.08, 0.05, 0.16).translate(0, 0.03, 0), '#c0352f')
  return mergeGeometries([body, stripe, tip, binding])
}

/** A pole along +y from the tip (origin) up to the grip at 1. */
function poleGeometry(): BufferGeometry {
  const shaft = colourise(new CylinderGeometry(0.012, 0.008, 1, 5).translate(0, 0.5, 0), '#2a3346')
  const grip = colourise(new CylinderGeometry(0.02, 0.02, 0.12, 6).translate(0, 0.95, 0), '#141821')
  const basket = colourise(new CylinderGeometry(0.045, 0.045, 0.01, 8).translate(0, 0.07, 0), '#141821')
  return mergeGeometries([shaft, grip, basket])
}

/** A small-bore sport rifle along +z (muzzle forward): wooden stock, dark barrel, aperture sight. */
function rifleGeometry(): BufferGeometry {
  const stock = colourise(new BoxGeometry(0.05, 0.12, 0.55).translate(0, -0.02, -0.12), '#8a5a35')
  const butt = colourise(new BoxGeometry(0.05, 0.17, 0.12).translate(0, -0.03, -0.38), '#6f4529')
  const barrel = colourise(new CylinderGeometry(0.012, 0.012, 0.5, 6).rotateX(Math.PI / 2).translate(0, 0.03, 0.38), '#23272f')
  const sight = colourise(new BoxGeometry(0.03, 0.05, 0.04).translate(0, 0.08, -0.05), '#23272f')
  const front = colourise(new BoxGeometry(0.02, 0.04, 0.03).translate(0, 0.06, 0.6), '#23272f')
  const mag = colourise(new BoxGeometry(0.04, 0.06, 0.06).translate(0, -0.1, 0.02), '#23272f')
  return mergeGeometries([stock, butt, barrel, sight, front, mag])
}

/** A knitted hat with a pom-pom; the instance colour paints it. */
function hatGeometry(): BufferGeometry {
  const cap = new SphereGeometry(0.115, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55)
  const band = new CylinderGeometry(0.118, 0.118, 0.05, 12).translate(0, 0.0, 0)
  const pom = new SphereGeometry(0.045, 8, 6).translate(0, 0.125, 0)
  return mergeGeometries([cap.toNonIndexed(), band.toNonIndexed(), pom.toNonIndexed()])
}

/** Goggles: a dark lens with an orange sheen and a strap. */
function goggleGeometry(): BufferGeometry {
  const lens = colourise(new BoxGeometry(0.17, 0.055, 0.03).translate(0, 0, 0.105), '#f29a1f')
  const strap = colourise(new CylinderGeometry(0.112, 0.112, 0.03, 12, 1, true), '#141821')
  return mergeGeometries([lens, strap])
}
