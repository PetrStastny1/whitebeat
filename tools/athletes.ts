// Builds public/models/racer.glb from the Mixamo sources (run: npm run athletes). Sources are outside the repo
// (Adobe Mixamo licence: usable inside the game, the raw files must not be redistributed), default
// /home/claude/assets-mixamo/ (env WB_MIXAMO):
//   Remy.fbx        the character (skinned, T-pose bind)
//   kaya.fbx        the skeleton the clips were made on (its bind pose is the clips' reference)
//   <clip>.fbx      animations rigged on the Kaya skeleton, in place, no skin
// Steps: FBX2glTF converts each file to glTF; every clip is retargeted from the Kaya skeleton to Remy's in world
// space (each bone's rotation away from its T-pose is carried over, the hips' translation is scaled by the hip
// heights); Remy's casual clothes, eyes and lashes are dropped (the race suit is painted on the body mesh in the
// game); textures are taken out (the body's colour and normal maps go to tools/assets.py, which writes the
// lo/hi WebP pair) and the rest is quantised and compressed with EXT_meshopt_compression.
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { NodeIO, type Accessor, type Document, type Node } from '@gltf-transform/core'
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions'
import { dedup, meshopt, prune, simplifyPrimitive, weld } from '@gltf-transform/functions'
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer'
import { Matrix4, Quaternion, Vector3 } from 'three'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const SRC = process.env.WB_MIXAMO ?? '/home/claude/assets-mixamo'
const TMP = join(tmpdir(), 'whitebeat-athletes')
const FBX2GLTF = join(ROOT, 'node_modules', 'fbx2gltf', 'bin', process.platform === 'darwin' ? 'Darwin' : 'Linux', 'FBX2glTF')
/** Game clip name ← Mixamo file. */
const CLIPS: Record<string, string> = {
  idle: 'Breathing Idle',
  prone: 'Lying Down Prone With Rifle',
  proneFire: 'Prone Fire Rifle Upper Body',
  aim: 'Rifle Standing Aiming Idle',
  cheer: 'Male Cheering With Two Fists Pump',
  victory: 'Aj Victory Idle',
}
const DROP_MESHES = ['Eyes', 'Eyelashes']
/** Triangle budget: share of each part's triangles kept by the simplifier and the error allowed (≈ 10 k triangles per racer in all). */
const KEEP: Record<string, [number, number]> = { Body: [0.3, 0.01], Hair: [0.15, 0.06], Shoes: [0.15, 0.03], Tops: [0.4, 0.01], Bottoms: [0.4, 0.01] }
/** Remy's T-shirt and shorts become the race suit's torso and pants: pulled in towards the bones (skin-tight). */
const SHRINK: Record<string, number> = { Tops: 0.78, Bottoms: 0.64 }
/** Each bone's axis runs to this child (bones not listed: the first child). */
const AXIS_CHILD: Record<string, string> = { Hips: 'Spine', Spine2: 'Neck', LeftShoulder: 'LeftArm', RightShoulder: 'RightArm' }
const FPS = 30

mkdirSync(TMP, { recursive: true })
await MeshoptEncoder.ready
const io = new NodeIO().registerExtensions([EXTMeshoptCompression, KHRMeshQuantization]).registerDependencies({ 'meshopt.encoder': MeshoptEncoder })

async function convert(name: string): Promise<Document> {
  const out = join(TMP, name.replace(/\s+/g, '_'))
  execFileSync(FBX2GLTF, ['--binary', '-i', join(SRC, `${name}.fbx`), '-o', out], { stdio: 'ignore' })
  return io.read(`${out}.glb`)
}

const bare = (n: Node): string => n.getName().replace(/^mixamorig:/, '')

/** Bind-pose world matrices of a document's joints (from the inverse bind matrices), by bare bone name. */
function bindPose(doc: Document): Map<string, Matrix4> {
  const out = new Map<string, Matrix4>()
  for (const skin of doc.getRoot().listSkins()) {
    const ibm = skin.getInverseBindMatrices()!
    skin.listJoints().forEach((j, i) => {
      if (!out.has(bare(j))) out.set(bare(j), new Matrix4().fromArray(ibm.getElement(i, [])).invert())
    })
  }
  return out
}

function rotationOf(m: Matrix4): Quaternion {
  const q = new Quaternion()
  m.decompose(new Vector3(), q, new Vector3())
  return q
}

/** Samples an animation channel at time t (linear / slerp between keys). */
function sample(input: Accessor, output: Accessor, t: number, rotation: boolean): number[] {
  const n = input.getCount()
  let i = 0
  while (i < n - 1 && input.getScalar(i + 1) <= t) i++
  const a = output.getElement(i, [])
  if (i >= n - 1) return a
  const t0 = input.getScalar(i)
  const t1 = input.getScalar(i + 1)
  const k = t1 > t0 ? Math.min(1, Math.max(0, (t - t0) / (t1 - t0))) : 0
  const b = output.getElement(i + 1, [])
  if (rotation) return new Quaternion().fromArray(a).slerp(new Quaternion().fromArray(b), k).toArray() as number[]
  return a.map((v, c) => v + (b[c] - v) * k)
}

/** The skin joints, parents first. */
function hierarchy(doc: Document): Node[] {
  const joints = new Set(doc.getRoot().listSkins().flatMap((s) => s.listJoints()))
  const out: Node[] = []
  const walk = (n: Node): void => {
    if (joints.has(n)) out.push(n)
    for (const c of n.listChildren()) walk(c)
  }
  for (const n of doc.getRoot().listScenes()[0].listChildren()) walk(n)
  return out
}

const target = await convert('Remy')
const targetBind = bindPose(target)
const targetJoints = hierarchy(target)
const kaya = await convert('kaya')
const sourceBind = bindPose(kaya)
const srcJoints = hierarchy(kaya)
const hipsScale = targetBind.get('Hips')!.elements[13] / sourceBind.get('Hips')!.elements[13]
const buffer = target.getRoot().listBuffers()[0]

for (const [clipName, file] of Object.entries(CLIPS)) {
  const src = await convert(file)
  const anim = src.getRoot().listAnimations()[0]
  const rot = new Map<string, { input: Accessor; output: Accessor }>()
  let hipsT: { input: Accessor; output: Accessor } | null = null
  let duration = 0
  for (const ch of anim.listChannels()) {
    const s = ch.getSampler()!
    const name = bare(ch.getTargetNode()!)
    duration = Math.max(duration, s.getInput()!.getMax([])[0])
    if (ch.getTargetPath() === 'rotation') rot.set(name, { input: s.getInput()!, output: s.getOutput()! })
    if (ch.getTargetPath() === 'translation' && name === 'Hips') hipsT = { input: s.getInput()!, output: s.getOutput()! }
  }
  const frames = Math.max(2, Math.round(duration * FPS) + 1)
  const times = new Float32Array(frames)
  const outRot = new Map<Node, Float32Array<ArrayBuffer>>()
  for (const j of targetJoints) if (sourceBind.has(bare(j))) outRot.set(j, new Float32Array(frames * 4))
  const outHips = new Float32Array(frames * 3)
  const srcHipsBind = new Vector3().setFromMatrixPosition(sourceBind.get('Hips')!)
  const tgtHipsBind = new Vector3().setFromMatrixPosition(targetBind.get('Hips')!)
  for (let f = 0; f < frames; f++) {
    const t = Math.min(duration, f / FPS)
    times[f] = t
    // Source world rotations at t (bones without a channel keep their rest rotation).
    const srcWorld = new Map<string, Quaternion>()
    for (const j of srcJoints) {
      const ch = rot.get(bare(j))
      const local = ch ? new Quaternion().fromArray(sample(ch.input, ch.output, t, true)) : new Quaternion().fromArray(j.getRotation())
      const parent = j.getParentNode()
      const pw = parent ? srcWorld.get(bare(parent)) : undefined
      srcWorld.set(bare(j), pw ? pw.clone().multiply(local) : local)
    }
    // Target world rotation = (source world · source bind⁻¹) · target bind; then back to local.
    const tgtWorld = new Map<Node, Quaternion>()
    for (const j of targetJoints) {
      const name = bare(j)
      const parent = j.getParentNode()
      const pw = parent ? tgtWorld.get(parent) : undefined
      let world: Quaternion
      if (srcWorld.has(name) && sourceBind.has(name)) world = srcWorld.get(name)!.clone().multiply(rotationOf(sourceBind.get(name)!).invert()).multiply(rotationOf(targetBind.get(name)!))
      else world = (pw ? pw.clone() : new Quaternion()).multiply(new Quaternion().fromArray(j.getRotation()))
      tgtWorld.set(j, world)
      const out = outRot.get(j)
      if (out) out.set((pw ? pw.clone().invert() : new Quaternion()).multiply(world).normalize().toArray(), f * 4)
    }
    const h = hipsT ? new Vector3().fromArray(sample(hipsT.input, hipsT.output, t, false)) : srcHipsBind.clone()
    h.sub(srcHipsBind).multiplyScalar(hipsScale).add(tgtHipsBind)
    outHips.set(h.toArray(), f * 3)
  }
  const animation = target.createAnimation(clipName)
  const input = target.createAccessor().setType('SCALAR').setArray(times).setBuffer(buffer)
  for (const [node, data] of outRot) {
    const sampler = target.createAnimationSampler().setInput(input).setOutput(target.createAccessor().setType('VEC4').setArray(data).setBuffer(buffer)).setInterpolation('LINEAR')
    animation.addSampler(sampler).addChannel(target.createAnimationChannel().setTargetNode(node).setTargetPath('rotation').setSampler(sampler))
  }
  const hipsNode = targetJoints.find((j) => bare(j) === 'Hips')!
  const hs = target.createAnimationSampler().setInput(input).setOutput(target.createAccessor().setType('VEC3').setArray(outHips).setBuffer(buffer)).setInterpolation('LINEAR')
  animation.addSampler(hs).addChannel(target.createAnimationChannel().setTargetNode(hipsNode).setTargetPath('translation').setSampler(hs))
  console.log(clipName, `${duration.toFixed(2)} s`, frames, 'frames')
}

// Shrink-wrap the clothes onto the body: each vertex moves towards the axis of its main bone (bind pose).
const jointPos = (name: string): Vector3 => new Vector3().setFromMatrixPosition(targetBind.get(name)!)
for (const node of target.getRoot().listNodes()) {
  const mesh = node.getMesh()
  const k = mesh ? SHRINK[mesh.getName()] : undefined
  if (!mesh || k === undefined) continue
  const joints = node.getSkin()!.listJoints()
  for (const prim of mesh.listPrimitives()) {
    const pos = prim.getAttribute('POSITION')!
    const ji = prim.getAttribute('JOINTS_0')!
    const wt = prim.getAttribute('WEIGHTS_0')!
    const p = new Vector3()
    const out = new Vector3()
    for (let i = 0; i < pos.getCount(); i++) {
      const w = wt.getElement(i, [])
      const j = ji.getElement(i, [])
      // Blend the pulled-in positions of the vertex's bones by weight, so seams between bones stay smooth.
      p.fromArray(pos.getElement(i, []))
      out.set(0, 0, 0)
      let total = 0
      for (let c = 0; c < 4; c++) {
        if (w[c] <= 0) continue
        const bone = joints[j[c]]
        const name = bare(bone)
        const childName = AXIS_CHILD[name] ?? (bone.listChildren()[0] ? bare(bone.listChildren()[0]) : null)
        const a = jointPos(name)
        const b = childName && targetBind.has(childName) ? jointPos(childName) : a.clone().add(new Vector3(0, 0.1, 0))
        const ab = b.clone().sub(a)
        const t = Math.max(0, Math.min(1, p.clone().sub(a).dot(ab) / ab.lengthSq()))
        const axis = a.clone().addScaledVector(ab, t)
        out.addScaledVector(axis.add(p.clone().sub(axis).multiplyScalar(k)), w[c])
        total += w[c]
      }
      if (total > 0) pos.setElement(i, out.divideScalar(total).toArray())
    }
  }
}

// The FBX's own one-frame animation goes; casual clothes, eyes and lashes go.
for (const a of target.getRoot().listAnimations()) if (!(a.getName() in CLIPS)) a.dispose()
for (const node of target.getRoot().listNodes()) {
  const mesh = node.getMesh()
  if (mesh && DROP_MESHES.includes(mesh.getName())) {
    mesh.dispose()
    node.dispose()
  }
}
// Textures out: the body's colour and normal maps are written for tools/assets.py; the game sets its own maps.
for (const tex of target.getRoot().listTextures()) {
  const name = tex.getName()
  if (/Body_Diffuse/.test(name)) writeFileSync(join(TMP, 'remy_body_diffuse.png'), tex.getImage()!)
  if (/Body_Normal/.test(name)) writeFileSync(join(TMP, 'remy_body_normal.png'), tex.getImage()!)
  tex.dispose()
}
for (const mesh of target.getRoot().listMeshes()) {
  for (const prim of mesh.listPrimitives()) {
    for (const sem of ['TANGENT', 'TEXCOORD_1']) prim.getAttribute(sem)?.dispose()
    if (mesh.getName() !== 'Body') prim.getAttribute('TEXCOORD_0')?.dispose()
  }
}
await MeshoptSimplifier.ready
await target.transform(weld())
for (const mesh of target.getRoot().listMeshes()) {
  const budget = KEEP[mesh.getName()]
  if (budget === undefined) continue
  const [keep, error] = budget
  for (const prim of mesh.listPrimitives()) {
    const before = prim.getIndices()!.getCount() / 3
    simplifyPrimitive(prim, { simplifier: MeshoptSimplifier, ratio: keep, error, lockBorder: false })
    console.log(mesh.getName(), Math.round(before), '→', prim.getIndices()!.getCount() / 3, 'triangles')
  }
}
await target.transform(prune(), dedup(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }))
const outFile = join(ROOT, 'public', 'models', 'racer.glb')
await io.write(outFile, target)
console.log('wrote', outFile)
execFileSync('python3', ['-I', join(ROOT, 'tools', 'assets.py'), '--athlete', TMP], { stdio: 'inherit' })
