import {
  ACESFilmicToneMapping,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshLambertMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  Quaternion,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
  type Object3D,
} from 'three'
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js'
import { PENALTY_METRES, RANGE } from '../logic/config.ts'
import { FINISHED, isLap, isPenalty, isRange, player, type Race, type RaceEvent, type Racer } from '../logic/race.ts'
import { sightOffset } from '../logic/shooting.ts'
import { gradeAt, LAP_LENGTH } from '../logic/track.ts'
import { AthleteKit, LOOKS, type Pose, type Rig } from './athlete.ts'
import { BREATH, snowfall, Spray, WHITE } from './effects.ts'
import { BOARD_Y, BOARD_Z, MAT_Z, matX, penaltyPoint, trackPoint, VERT, type Pose2 } from './layout.ts'
import { aimStanding, cheer, prone, stand, stride, tuck } from './poses.ts'
import { buildWorld, crowdSeats, rangeWindFlags, SLOTS, type World } from './world.ts'

/**
 * The race on screen: positions every racer from the logic state, poses their bodies and gear, runs the
 * chase camera, the over-the-shoulder move and the scope on the range, flips targets and spawns the snow.
 * It only reads the race.
 */

const UP = new Vector3(0, 1, 0)

interface Visual {
  rig: Rig
  slot: number
  /** Smoothing of jumps in the logic path (lap end → mat, penalty → lap): decays to zero. */
  offset: Vector3
  last: Vector3 | null
  yaw: number
  side: number
  lastStride: number
  stage: number
  breath: number
  flips: number[]
}

export interface Projected {
  x: number
  y: number
  visible: boolean
}

export class RaceView {
  readonly renderer: WebGLRenderer
  readonly camera = new PerspectiveCamera(55, 1, 0.1, 900)
  readonly world: World
  private readonly kit: AthleteKit
  private readonly visuals: Visual[] = []
  private readonly spray = new Spray()
  private readonly snow = snowfall(1400)
  private readonly windFlags: Object3D[]
  private readonly camPos = new Vector3(-20, 6, 8)
  private readonly camLook = new Vector3()
  private camFov = 55
  /** 0 = chase, 1 = scope (blends through the over-the-shoulder view). */
  private scope = 0
  private time = 0
  private width = 1
  private height = 1
  private reduceMotion = false
  /** Seconds left of a camera kick (shot recoil). */
  private kick = 0
  /** Title screen: the camera orbits the start grid. */
  title = false

  constructor(canvas: HTMLCanvasElement, gltf: GLTF, racers: number) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
    this.renderer.outputColorSpace = SRGBColorSpace
    this.renderer.toneMapping = ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.12
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = PCFShadowMap
    this.world = buildWorld()
    this.kit = new AthleteKit(gltf, racers)
    const { group, flags } = rangeWindFlags()
    this.windFlags = flags
    this.world.scene.add(group, this.kit.equipment.group, this.spray.points, this.snow.points)
    for (let i = 0; i < racers; i++) {
      const rig = this.kit.rig(LOOKS[i % LOOKS.length], i)
      this.world.scene.add(rig.root)
      this.kit.equipment.hats.setColorAt(i, new Color(LOOKS[i % LOOKS.length].hat))
      this.visuals.push({ rig, slot: i % SLOTS, offset: new Vector3(), last: null, yaw: 0, side: 0, lastStride: 0, stage: 0, breath: i * 0.37, flips: [-1, -1, -1, -1, -1] })
    }
    this.buildCrowd()
  }

  setReduceMotion(on: boolean): void {
    this.reduceMotion = on
  }

  resize(width: number, height: number, dpr: number): void {
    this.width = width
    this.height = height
    this.renderer.setPixelRatio(dpr)
    this.renderer.setSize(width, height, false)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
  }

  get portrait(): boolean {
    return this.height > this.width
  }

  /** Spectators: posed copies of the athlete baked into static meshes, three looks, instanced on the stands. */
  private buildCrowd(): void {
    const seats = crowdSeats()
    const jackets = ['#e2384b', '#1d3f8f', '#f2b705', '#0f8f86', '#ffffff', '#8a4fd8']
    const variants = [0, 1, 2]
    const material = new MeshLambertMaterial({ vertexColors: true })
    for (const v of variants) {
      const rig = this.kit.rig({ suit: jackets[(v * 2 + 1) % jackets.length], trim: '#ffffff', hat: '#ffffff' }, v + 1)
      rig.pose(cheer(v), 0, Infinity)
      const mine = seats.filter((_, i) => i % 3 === v)
      const mesh = new InstancedMesh(bake(rig), material, mine.length)
      const base: Matrix4[] = []
      const q = new Quaternion()
      mine.forEach(([x, y, z], i) => {
        const m = new Matrix4().compose(new Vector3(x, y, z), q.setFromAxisAngle(UP, (Math.sin(i * 3.1) * 0.4)), new Vector3(1, 1, 1).multiplyScalar(0.92 + ((i * 7) % 5) * 0.03))
        base.push(m)
        mesh.setMatrixAt(i, m)
      })
      this.world.crowd.push(mesh)
      this.world.crowdBase.push(base)
      this.world.scene.add(mesh)
    }
  }

  /** Reacts to the step's events: spray on pushes, slips, shots, flips. */
  events(race: Race, events: readonly RaceEvent[]): void {
    const me = player(race)
    for (const e of events) {
      if (e.type === 'push' && e.racer === 0) {
        const v = this.visuals[0]
        v.side ^= 1
        const big = e.quality === 'perfect'
        this.pushSpray(v, me, big ? 14 : e.quality === 'auto' ? 6 : 8, big ? 1.5 : 1)
      } else if (e.type === 'fumble') {
        const v = this.visuals[0]
        const foot = v.rig.at(v.side ? 'FootR' : 'FootL', new Vector3())
        const side = new Vector3(-Math.sin(v.yaw), 0, Math.cos(v.yaw)).multiplyScalar(v.side ? -2 : 2)
        this.spray.emit(foot, side.add(new Vector3(0, 1.2, 0)), 10, 1.2, 0.09, 0.5)
      } else if (e.type === 'shot') {
        const visual = this.visuals[e.racer]
        const target = this.targetWorld(visual.slot, e.target)
        if (e.hit) {
          visual.flips[e.target] = this.time
          this.spray.emit(target.clone().add(new Vector3(0, 0, -0.05)), new Vector3(0, 0.4, -0.6), e.racer === 0 ? 12 : 4, 0.8, 0.05, 0.6, WHITE, 1)
        } else {
          // A puff of snow from the berm behind where the shot went.
          const at = new Vector3(target.x - e.x, target.y + e.y, BOARD_Z + 0.8)
          this.spray.emit(at, new Vector3(0, 1.2, -0.4), e.racer === 0 ? 16 : 5, 1.1, 0.08, 0.9, WHITE, 3)
        }
        if (e.racer === 0) this.kick = 0.16
      } else if (e.type === 'clean' && e.racer === 0) {
        const t = this.targetWorld(this.visuals[0].slot, 2)
        for (const c of ['#f2b705', '#e2384b', '#ffffff', '#2f6fe0']) this.spray.emit(t, new Vector3(0, 2.2, -1), 10, 2.6, 0.05, 1.3, new Color(c), 2)
      } else if (e.type === 'finish' && e.racer === 0) {
        const p = this.visuals[0].rig.root.position
        for (const c of ['#f2b705', '#e2384b', '#ffffff', '#2f6fe0', '#1fa37a']) this.spray.emit(p.clone().add(new Vector3(2, 3, 0)), new Vector3(0, 3, 0), 24, 5, 0.08, 2.2, new Color(c), 3, 1.2)
      }
    }
  }

  private pushSpray(v: Visual, r: Racer, n: number, power: number): void {
    const foot = v.rig.at(v.side ? 'FootL' : 'FootR', new Vector3())
    foot.y = v.rig.root.position.y + 0.05
    const back = new Vector3(-Math.cos(v.yaw), 0, -Math.sin(v.yaw)).multiplyScalar(1.4 * power + r.motion.v * 0.1)
    this.spray.emit(foot, back.add(new Vector3(0, 0.9 * power, 0)), n, 1.1, 0.07, 0.55)
  }

  /** World position of target j on the board of a slot (target 0 is leftmost as the shooter sees it). */
  targetWorld(slot: number, j: number): Vector3 {
    return new Vector3(matX(slot) + (2 - j) * RANGE.spacing, BOARD_Y, BOARD_Z - 0.01)
  }

  /** Where a racer is in the world (before the smoothing offset). */
  private place(r: Racer, v: Visual, race: Race): Pose2 {
    if (isLap(r.stage)) return trackPoint(r.s, r.motion.laneX)
    if (isPenalty(r.stage)) return penaltyPoint(r.s, PENALTY_METRES)
    if (r.stage === FINISHED) {
      const after = race.clock - (r.finishTime ?? race.clock)
      const p = trackPoint(LAP_LENGTH + (9 + r.id * 3.5) * (1 - Math.exp(-after / 1.5)), r.motion.laneX)
      return p
    }
    // On the range: ski from the lap end onto the mat, lie or stand there, then off again.
    const visit = r.range!
    const mat = { x: matX(v.slot), y: 0, z: MAT_Z - (visit.bout.posture === 'prone' ? 0.6 : 0), yaw: Math.PI / 2 }
    if (visit.step === 'approach') {
      const t = 1 - Math.max(0, visit.timer) / RANGE.approach
      const e = t * t * (3 - 2 * t)
      const start = trackPoint(LAP_LENGTH, 0)
      // A quarter-turn off the track onto the mat.
      const cx = mat.x
      const x = (1 - e) * (1 - e) * start.x + 2 * (1 - e) * e * cx + e * e * mat.x
      const z = (1 - e) * (1 - e) * start.z + 2 * (1 - e) * e * start.z + e * e * mat.z
      const dx = 2 * (1 - e) * (cx - start.x) + 2 * e * (mat.x - cx)
      const dz = 2 * e * (mat.z - start.z)
      return { x, y: 0, z, yaw: Math.atan2(dz, dx) }
    }
    if (visit.step === 'leave') {
      const t = 1 - Math.max(0, visit.timer) / RANGE.leave
      return { x: mat.x - t * 1.5, y: 0, z: mat.z - t * 3, yaw: Math.PI / 2 + t * 2.2 }
    }
    return mat
  }

  /** Per frame: racers, gear, boards, camera, effects. */
  update(race: Race, dt: number): void {
    this.time += dt
    this.world.time.value = this.time
    const me = player(race)
    const eq = this.kit.equipment
    race.racers.forEach((r, i) => {
      const v = this.visuals[i]
      const p = this.place(r, v, race)
      const target = new Vector3(p.x, p.y, p.z)
      // Smooth over jumps in the logic path (stage changes) so nobody teleports.
      if (v.last && v.stage !== r.stage) {
        const jump = target.distanceTo(v.last)
        // Short jumps glide; a long one (a capture's fast-forward) snaps.
        if (jump > 1.2 && jump < 25) v.offset.copy(v.last).sub(target)
        else v.offset.set(0, 0, 0)
      }
      v.stage = r.stage
      v.offset.multiplyScalar(Math.exp(-dt / 0.45))
      if (v.offset.lengthSq() < 1e-4) v.offset.set(0, 0, 0)
      const pos = target.add(v.offset)
      v.last = pos.clone()
      const turn = ((p.yaw - v.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI
      v.yaw += turn * (1 - Math.exp(-dt * 9))
      v.rig.root.position.copy(pos)
      v.rig.root.rotation.y = Math.PI / 2 - v.yaw
      v.breath += dt * (r.motion.hr / 60) * 0.5
      v.rig.pose(this.poseOf(r, v, race), dt, isRange(r.stage) ? 7 : 14)
      this.gear(r, v, i)
      // Rivals: a puff of snow on each stride; everyone: breath clouds in the cold air.
      if (!r.player && isLap(r.stage) && !r.motion.tuck) {
        if (r.stride < v.lastStride && pos.distanceTo(this.camPos) < 40) {
          v.side ^= 1
          this.pushSpray(v, r, 3, 0.8)
        }
      }
      v.lastStride = r.stride
      if (r.motion.tuck && r.motion.v > 8 && (r.player || pos.distanceTo(this.camPos) < 30)) {
        const foot = v.rig.at('FootL', new Vector3())
        foot.y = pos.y + 0.05
        this.spray.emit(foot, new Vector3(-Math.cos(v.yaw) * 2, 0.6, -Math.sin(v.yaw) * 2), 1, 1, 0.06, 0.4)
      }
      if (Math.floor(v.breath) !== Math.floor(v.breath - dt * (r.motion.hr / 60) * 0.5) && (r.player || pos.distanceTo(this.camPos) < 18)) {
        const head = v.rig.at('Head', new Vector3())
        const fwd = new Vector3(Math.cos(v.yaw), 0, Math.sin(v.yaw))
        head.addScaledVector(fwd, 0.22).add(new Vector3(0, 0.08, 0))
        const strong = Math.min(1, Math.max(0.2, (r.motion.hr - 100) / 80))
        this.spray.emit(head, fwd.multiplyScalar(0.6 + strong).add(new Vector3(0, 0.25, 0)), 3, 0.25, 0.14 + strong * 0.12, 0.9 + strong * 0.5, BREATH, -0.3, 1.6)
      }
    })
    eq.flush()
    this.updateBoards(race)
    this.updateCrowd(race)
    this.spray.update(dt)
    this.updateCamera(race, me, dt)
    this.world.sun.position.copy(this.visuals[0].rig.root.position).add(new Vector3(0.55, 0.2, -0.81).normalize().multiplyScalar(60))
    this.world.sun.target.position.copy(this.visuals[0].rig.root.position)
    for (const o of this.world.followCamera) o.position.copy(this.camera.position)
    this.snow.uniforms.time.value = this.time
    this.snow.uniforms.centre.value.copy(this.camera.position)
    const wind = me.range ? me.range.bout.wind : race.standingWind * 0.4
    this.snow.uniforms.wind.value = wind
    this.world.wind.value = wind
    // Range wind flags stream with the wind (shots drift to the shooter's right, world -x, when it is positive) and hang in a calm.
    for (const f of this.windFlags) f.rotation.set(0, (wind >= 0 ? Math.PI : 0) + Math.sin(this.time * 3 + f.position.z) * 0.15, wind === 0 ? -1.3 : -0.25 + 0.15 * Math.min(2, Math.abs(wind)), 'YXZ')
  }

  private poseOf(r: Racer, v: Visual, race: Race): Pose {
    if (race.clock < 0) return stand(Math.sin(v.breath * Math.PI * 2))
    if (r.stage === FINISHED) return r.player && (race.racers.filter((o) => o.finishTime !== null && (o.finishTime ?? 0) < (r.finishTime ?? 0)).length < 3) ? cheer(0) : stand(0)
    if (isRange(r.stage)) {
      const visit = r.range!
      const breath = Math.sin(v.breath * Math.PI * 2)
      if (visit.step === 'approach') return stride(((v.side + Math.min(1, 1 - visit.timer / RANGE.approach)) / 2) % 1, 0.3, 0)
      if (visit.step === 'leave') return stand(breath)
      return visit.bout.posture === 'prone' ? prone(breath) : aimStanding(breath)
    }
    if (r.motion.tuck) return tuck(Math.sin(this.time * 9 + r.id) * 0.03)
    const grade = isPenalty(r.stage) ? 0 : gradeAt(r.s)
    let cycle: number
    if (r.player) cycle = (v.side + Math.min(1, r.stride)) / 2
    else {
      if (r.stride < v.lastStride) v.side ^= 1
      cycle = (v.side + r.stride) / 2
    }
    return stride(cycle % 1, Math.min(1, r.motion.effort + 0.2), Math.max(0, grade) * 3)
  }

  private readonly tmpA = new Vector3()
  private readonly tmpB = new Vector3()
  private readonly qa = new Quaternion()
  private readonly qb = new Quaternion()
  private readonly s1 = new Vector3(1, 1, 1)

  private gear(r: Racer, v: Visual, i: number): void {
    const eq = this.kit.equipment
    const rig = v.rig
    const root = rig.root.position
    const heading = this.qa.setFromAxisAngle(UP, Math.PI / 2 - v.yaw)
    const fwd = new Vector3(Math.cos(v.yaw), 0, Math.sin(v.yaw))
    const onMat = isRange(r.stage) && r.range!.step !== 'approach' && r.range!.step !== 'leave'
    const lying = onMat && r.range!.bout.posture === 'prone'
    // Skis under the feet, flat on the snow (pitched with the slope), or behind the body when lying.
    const grade = isLap(r.stage) ? gradeAt(r.s) * VERT : 0
    const pitch = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.atan(grade))
    for (const [k, foot] of [
      [0, 'FootL'],
      [1, 'FootR'],
    ] as const) {
      const at = rig.at(foot, this.tmpA)
      if (lying) at.y = root.y + 0.06
      else at.y = Math.max(root.y + 0.085, Math.min(at.y - 0.04, root.y + 0.16))
      eq.set(eq.skis, i * 2 + k, at.addScaledVector(fwd, lying ? -0.2 : 0.18), this.qb.copy(heading).multiply(pitch), this.s1)
    }
    // Poles: from the hand to a tip planted behind (skiing), tucked under the arms (tuck), in the snow by the mat.
    for (const [k, hand] of [
      [0, 'LowerArmL'],
      [1, 'LowerArmR'],
    ] as const) {
      const grip = this.palm(rig, hand === 'LowerArmL' ? 'L' : 'R', this.tmpA)
      let tip: Vector3
      if (onMat) {
        // Poles lie beside the mat while shooting.
        tip = new Vector3(matX(v.slot) + (k ? -0.75 : 0.75), 0.04, MAT_Z - 1.1)
        grip.copy(tip).add(new Vector3(0, 0.02, 1.45))
      } else if (r.motion.tuck) tip = grip.clone().addScaledVector(fwd, -1.25).add(new Vector3(0, 0.35, 0))
      else {
        tip = grip.clone().addScaledVector(fwd, -0.55)
        tip.y = root.y + 0.02
      }
      const dir = this.tmpB.copy(grip).sub(tip)
      const len = dir.length()
      eq.set(eq.poles, i * 2 + k, tip, this.qb.setFromUnitVectors(UP, dir.normalize()), new Vector3(1, len, 1))
    }
    // Rifle: on the back while skiing, at the shoulder on the mat.
    if (onMat) {
      const local = lying ? new Vector3(-0.12, 0.4, 1.5) : new Vector3(-0.11, 1.47, 0.27)
      const at = local.applyQuaternion(heading).add(root)
      eq.set(eq.rifles, i, at, this.qb.copy(heading).multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), lying ? -0.05 : -0.02)), this.s1)
    } else {
      const torso = rig.at('Torso', this.tmpA)
      const frame = rig.frame('Torso', this.qb)
      const back = new Vector3(0, 0.16, -0.2).applyQuaternion(frame)
      const tilt = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2 + 0.1).premultiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 0.5))
      eq.set(eq.rifles, i, torso.add(back), frame.multiply(tilt), this.s1)
    }
    // Hat and goggles on the head.
    const head = rig.at('Head', this.tmpA)
    const hf = rig.frame('Head', this.qb)
    eq.set(eq.hats, i, head.clone().add(new Vector3(0, this.kit.headTop - 0.09, -0.005).applyQuaternion(hf)), hf, this.s1)
    eq.set(eq.goggles, i, head.add(new Vector3(0, this.kit.headTop - 0.165, 0).applyQuaternion(hf)), hf, this.s1)
  }

  private palm(rig: Rig, side: 'L' | 'R', out: Vector3): Vector3 {
    return rig.bones.get(side === 'L' ? 'LowerArmL' : 'LowerArmR')!.children[0].getWorldPosition(out)
  }

  private readonly m = new Matrix4()
  private readonly q = new Quaternion()

  private updateBoards(race: Race): void {
    const { discs, covers } = this.world.boards
    race.racers.forEach((r, i) => {
      const v = this.visuals[i]
      const bout = r.range?.bout
      const posture = bout?.posture ?? (r.stage < 3 ? 'prone' : 'standing')
      const radius = posture === 'prone' ? RANGE.proneRadius : RANGE.standingRadius
      for (let j = 0; j < 5; j++) {
        const k = v.slot * 5 + j
        const at = this.targetWorld(v.slot, j)
        this.q.setFromAxisAngle(UP, Math.PI)
        discs.setMatrixAt(k, this.m.compose(at, this.q, new Vector3(radius, radius, 1)))
        const hit = bout ? bout.hits[j] : false
        const since = this.time - v.flips[j]
        if (!bout) v.flips[j] = -1
        if (hit) {
          // The white flap swings down over the disc with a little overshoot.
          const t = Math.min(1, since / 0.22)
          const swing = (1 - t) * (Math.PI / 2) - Math.sin(t * Math.PI) * 0.25
          const flap = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), swing)
          const c = at.clone().add(new Vector3(0, 0, -0.012))
          covers.setMatrixAt(k, this.m.compose(c, this.q.clone().multiply(flap), new Vector3(radius * 1.12, radius * 1.12, 1)))
        } else covers.setMatrixAt(k, this.m.makeScale(0, 0, 0))
      }
    })
    discs.instanceMatrix.needsUpdate = true
    covers.instanceMatrix.needsUpdate = true
  }

  private updateCrowd(race: Race): void {
    const excited = race.clock < 0 ? 0.4 : 1
    this.world.crowd.forEach((mesh, g) => {
      this.world.crowdBase[g].forEach((base, i) => {
        const hop = Math.max(0, Math.sin(this.time * (6 + (i % 3)) + i * 1.7)) * 0.12 * excited
        this.m.copy(base)
        this.m.elements[13] += hop
        mesh.setMatrixAt(i, this.m)
      })
      mesh.instanceMatrix.needsUpdate = true
    })
  }

  private updateCamera(race: Race, me: Racer, dt: number): void {
    const v = this.visuals[0]
    const root = v.rig.root.position
    const fwd = new Vector3(Math.cos(v.yaw), 0, Math.sin(v.yaw))
    const right = new Vector3(-fwd.z, 0, fwd.x)
    const portrait = this.portrait
    let pos: Vector3
    let look: Vector3
    let fov = portrait ? 64 : 52
    let rate = 4
    const visit = me.range
    let scopeWant = 0
    if (this.title) {
      // Title: a slow orbit round the start grid.
      const a = this.time * 0.08 + 2.4
      const centre = root.clone().addScaledVector(fwd, 5)
      pos = centre.clone().add(new Vector3(Math.cos(a) * 13, 4.2, Math.sin(a) * 13))
      look = centre.add(new Vector3(0, 0.8, 0))
      rate = 2
    } else if (race.clock < 0) {
      // On the line: high behind the grid, settling into the chase view as the countdown runs out.
      const t = Math.max(0, Math.min(1, (race.clock + 3) / 3))
      pos = root.clone().addScaledVector(fwd, -9 + t * 2.5).addScaledVector(right, 3 - t * 2).add(new Vector3(0, 5.5 - t * 2.3, 0))
      look = root.clone().addScaledVector(fwd, 7).add(new Vector3(0, 0.4, 0))
      rate = 3
    } else if (me.stage === FINISHED) {
      pos = root.clone().addScaledVector(fwd, 5).addScaledVector(right, -1.2).add(new Vector3(0, 2.1, 0))
      look = root.clone().add(new Vector3(0, 1.1, 0))
      rate = 4
    } else if (visit && visit.step !== 'approach' && visit.step !== 'leave') {
      // On the mat: a three-quarter view from behind the shooter's right shoulder, then into the scope.
      const proneBout = visit.bout.posture === 'prone'
      pos = root.clone().add(proneBout ? new Vector3(-2.2, 2.0, -1.0) : new Vector3(-1.7, 2.1, -2.5))
      look = root.clone().add(proneBout ? new Vector3(0, 0.25, 1.1) : new Vector3(0, 1.3, 0.6))
      fov = portrait ? 56 : 46
      if (visit.step === 'shoot') scopeWant = 1
      rate = 5
    } else {
      const speed = me.motion.v
      const back = portrait ? 6.6 : 5.6
      const up = portrait ? 3.3 : 2.5
      pos = root.clone().addScaledVector(fwd, -back).addScaledVector(right, portrait ? 0.6 : 1.4).add(new Vector3(0, up, 0))
      look = root.clone().addScaledVector(fwd, 5).add(new Vector3(0, 0.6, 0))
      fov += Math.max(0, speed - 8) * 1.4
      rate = 9
    }
    const k = 1 - Math.exp(-dt * rate)
    this.camPos.lerp(pos, k)
    this.camLook.lerp(look, k)
    this.camFov += (fov - this.camFov) * k
    this.scope += (scopeWant - this.scope) * (1 - Math.exp(-dt * (scopeWant ? 7 : 10)))
    if (this.scope > 0.98 && scopeWant) this.scope = 1
    if (this.scope < 0.01) this.scope = 0
    this.camera.position.copy(this.camPos)
    this.camera.fov = this.camFov
    this.camera.up.set(0, 1, 0)
    this.camera.lookAt(this.camLook)
    if (this.scope > 0 && visit) this.applyScope(me, v)
    this.kick = Math.max(0, this.kick - dt)
    this.camera.updateProjectionMatrix()
  }

  /** The scope: the camera at the shooter's eye, zoomed on the current target, moved by the sway. */
  private applyScope(me: Racer, v: Visual): void {
    const bout = me.range!.bout
    const mat = new Vector3(matX(v.slot), 0, MAT_Z)
    const eye = mat.clone().add(new Vector3(0, bout.posture === 'prone' ? 0.45 : 1.5, 0.3))
    const target = this.targetWorld(v.slot, Math.min(4, bout.target))
    const sight = sightOffset(bout, me.motion.hr)
    const recoil = this.reduceMotion ? 0 : this.kick * 0.25
    // Board x is the shooter's right, which is world -x.
    const aim = new Vector3(target.x - sight.x, target.y + sight.y + recoil, target.z)
    // Field of view: about 0.75 m of board across the narrower side.
    const span = 0.75
    const narrow = Math.min(this.width, this.height)
    const vSpan = (span * this.height) / narrow
    const scopeFov = (2 * Math.atan(vSpan / 2 / (BOARD_Z - MAT_Z - 0.3)) * 180) / Math.PI
    const s = this.scope
    const e = s * s * (3 - 2 * s)
    this.camera.position.lerp(eye, e)
    const look = this.camLook.clone().lerp(aim, e)
    this.camera.fov = this.camFov + (scopeFov - this.camFov) * e
    this.camera.lookAt(look)
  }

  get scopeAmount(): number {
    return this.scope
  }

  /** CSS pixel position of a world point. */
  toScreen(p: Vector3): Projected {
    const v = p.clone().project(this.camera)
    return { x: ((v.x + 1) / 2) * this.width, y: ((1 - v.y) / 2) * this.height, visible: v.z < 1 }
  }

  /** The player's feet and head on screen, for the HUD ring. */
  playerAnchor(): { feet: Projected; head: Projected } {
    const rig = this.visuals[0].rig
    return { feet: this.toScreen(rig.root.position.clone().add(new Vector3(0, 0.1, 0))), head: this.toScreen(rig.at('Head', new Vector3()).add(new Vector3(0, 0.35, 0))) }
  }

  render(): void {
    this.renderer.render(this.world.scene, this.camera)
  }

  info(): { calls: number; triangles: number } {
    return { calls: this.renderer.info.render.calls, triangles: this.renderer.info.render.triangles }
  }
}

/** Bakes a posed skinned rig into a static geometry with vertex colours, in the rig root's frame. */
function bake(rig: Rig): BufferGeometry {
  rig.root.updateMatrixWorld(true)
  const mesh = rig.mesh
  const src = mesh.geometry
  const n = src.attributes.position.count
  const out = new Float32Array(n * 3)
  const p = new Vector3()
  const toRoot = new Matrix4().copy(rig.root.matrixWorld).invert().multiply(mesh.matrixWorld)
  for (let i = 0; i < n; i++) {
    p.fromBufferAttribute(src.attributes.position, i)
    mesh.applyBoneTransform(i, p)
    p.applyMatrix4(toRoot)
    out.set([p.x, p.y, p.z], i * 3)
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(out, 3))
  geo.setAttribute('color', src.attributes.color.clone())
  if (src.index) geo.setIndex(src.index.clone())
  geo.computeVertexNormals()
  return geo
}
