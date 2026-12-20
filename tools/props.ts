// Builds public/models/props.glb from Poly Haven CC0 models (run: npm run props). Sources outside the repo,
// default /home/claude/assets-polyhaven/models/ (env WB_POLYHAVEN):
//   boulder_01   66 k triangles → ~460, positions only: normals are rebuilt in the game, which textures it with
//                rock_face (triplanar) and a snow cap that follows world up
// Quantised and compressed with EXT_meshopt_compression.
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Document, NodeIO, type Primitive } from '@gltf-transform/core'
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions'
import { compactPrimitive, meshopt, prune, simplifyPrimitive, weld } from '@gltf-transform/functions'
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const SRC = join(process.env.WB_POLYHAVEN ?? '/home/claude/assets-polyhaven', 'models')
await Promise.all([MeshoptEncoder.ready, MeshoptSimplifier.ready])
const io = new NodeIO().registerExtensions([EXTMeshoptCompression, KHRMeshQuantization]).registerDependencies({ 'meshopt.encoder': MeshoptEncoder })

const out = new Document()
const buffer = out.createBuffer()
const scene = out.createScene()
const budgets = new Map<Primitive, [number, number]>()

/** Copies a primitive's positions, normals (and UVs remapped into [u0, u0 + du]) into flat arrays. */
function read(prim: Primitive, half: number) {
  const pos = prim.getAttribute('POSITION')!
  const nor = prim.getAttribute('NORMAL')!
  const uv = prim.getAttribute('TEXCOORD_0')
  const idx = prim.getIndices()!
  const n = pos.getCount()
  const p = new Float32Array(n * 3)
  const q = new Float32Array(n * 3)
  const t = new Float32Array(n * 2)
  for (let i = 0; i < n; i++) {
    p.set(pos.getElement(i, []), i * 3)
    q.set(nor.getElement(i, []), i * 3)
    if (uv) t.set(uv.getElement(i, []), i * 2)
  }
  return { p, q, t, h: new Float32Array(n).fill(half), i: Array.from(idx.getArray()!) }
}

function add(name: string, parts: ReturnType<typeof read>[], ratio: number, error: number, uvs: boolean): void {
  const p: number[] = []
  const q: number[] = []
  const t: number[] = []
  const h: number[] = []
  const ix: number[] = []
  for (const part of parts) {
    const base = p.length / 3
    for (const v of part.p) p.push(v)
    for (const v of part.q) q.push(v)
    for (const v of part.t) t.push(v)
    for (const v of part.h) h.push(v)
    for (const i of part.i) ix.push(i + base)
  }
  const prim = out
    .createPrimitive()
    .setAttribute('POSITION', out.createAccessor().setType('VEC3').setArray(new Float32Array(p)).setBuffer(buffer))
    .setIndices(out.createAccessor().setType('SCALAR').setArray(new Uint32Array(ix)).setBuffer(buffer))
  // The boulder's normals are rebuilt in the game (dropping them lets the seams weld and simplify).
  if (uvs) prim.setAttribute('NORMAL', out.createAccessor().setType('VEC3').setArray(new Float32Array(q)).setBuffer(buffer))
  if (uvs) {
    prim.setAttribute('TEXCOORD_0', out.createAccessor().setType('VEC2').setArray(new Float32Array(t)).setBuffer(buffer))
    // Which half of the fir atlas (0 branches, 1 twigs): the shader wraps the UVs inside it.
    prim.setAttribute('_HALF', out.createAccessor().setType('SCALAR').setArray(new Float32Array(h)).setBuffer(buffer))
  }
  budgets.set(prim, [ratio, error])
  scene.addChild(out.createNode(name).setMesh(out.createMesh(name).addPrimitive(prim)))
}

const boulder = await io.read(join(SRC, 'boulder_01', 'boulder_01_2k.gltf'))
add('boulder', [read(boulder.getRoot().listMeshes()[0].listPrimitives()[0], 0)], 0.007, 0.08, false)
// Weld first (the sources split vertices at UV seams), then simplify each to its budget.
await out.transform(weld())
for (const [prim, [ratio, error]] of budgets) {
  const before = prim.getIndices()!.getCount() / 3
  simplifyPrimitive(prim, { simplifier: MeshoptSimplifier, ratio, error, lockBorder: false })
  compactPrimitive(prim)
  console.log(before, '→', prim.getIndices()!.getCount() / 3, 'triangles')
}
await out.transform(prune(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }))
await io.write(join(ROOT, 'public', 'models', 'props.glb'), out)
console.log('wrote public/models/props.glb')
