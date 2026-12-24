import {
  ACESFilmicToneMapping,
  AdditiveBlending,
  BufferGeometry,
  CanvasTexture,
  DoubleSide,
  Float32BufferAttribute,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Color,
  Matrix4,
  PCFShadowMap,
  PerspectiveCamera,
  Quaternion,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
  type Object3D,
} from 'three'
import { PENALTY_METRES, RANGE } from '../logic/config.ts'
import { FINISHED, isLap, isPenalty, isRange, nearestAhead, player, type Race, type RaceEvent, type Racer } from '../logic/race.ts'
import { sightOffset } from '../logic/shooting.ts'
import { curvatureAt, gradeAt, LAP_LENGTH } from '../logic/track.ts'
import type { SceneTextures } from './assets.ts'
import { AthleteKit, LOOKS, type AthleteModels, type ClipName, type Pose, type Rig } from './athlete.ts'
import { BREATH, snowfall, Spray, WHITE } from './effects.ts'
import { BOARD_Y, BOARD_Z, MAT_Z, matX, penaltyPoint, trackPoint, VERT, type Pose2 } from './layout.ts'
import { aimStanding, cheer, prone, skate, stand, tuck } from './poses.ts'
import { Post } from './post.ts'
import { SUN_DIR, type Quality } from './style.ts'
import { buildWorld, RANGE_MARK, rangeWindFlags, SLOTS, type Props, type World } from './world.ts'

/**
 * The race on screen: positions every racer from the logic state, poses their bodies and gear, runs the
 * chase camera, the over-the-shoulder move and the scope on the range, flips targets and spawns the snow.
 * It only reads the race.
 */

const UP = new Vector3(0, 1, 0)
/** Seconds after arriving at the range when the view cuts into the scope. */
const SCOPE_CUT = 0.9
/** The target plate's width (metres). */
const PLATE_WIDTH = 1.45
const EXPOSURE = 1.0
/** Rivals farther than this from the camera switch to the low-poly LOD body. */
const LOD_DISTANCE = 30

interface Visual {
  /** The body shown now: the Mixamo racer near the camera, the low-poly LOD far away. */
  rig: Rig
  hi: Rig
  lo: Rig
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
  readonly camera = new PerspectiveCamera(55, 1, 0.1, 1600)
  readonly quality: Quality
  private readonly post: Post | null
  private readonly bibs: number[] = []
  readonly world: World
  private readonly kit: AthleteKit
  private readonly visuals: Visual[] = []
  private readonly spray = new Spray()
  private readonly snow = snowfall(1)
  private readonly windFlags: Object3D[]
  /** Slipstream wedges on the snow behind rivals near the player (brighter when the player is in one). */
  private readonly cones: InstancedMesh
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

  constructor(canvas: HTMLCanvasElement, models: AthleteModels, racers: number, quality: Quality, textures: SceneTextures, props: Props) {
    this.quality = quality
    // High: MSAA happens in the post chain's scene target; low: the canvas's own antialiasing, no post.
    this.renderer = new WebGLRenderer({ canvas, antialias: quality === 'low', powerPreference: 'high-performance' })
    this.renderer.outputColorSpace = SRGBColorSpace
    this.renderer.toneMapping = ACESFilmicToneMapping
    this.renderer.toneMappingExposure = EXPOSURE
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = PCFShadowMap
    this.renderer.info.autoReset = false
    this.post = quality === 'high' ? new Post() : null
    this.world = buildWorld(quality, textures, props)
    this.kit = new AthleteKit(models, racers, { map: textures.athlete, normal: textures['athlete-nor'] })
    const { group, flags } = rangeWindFlags()
    this.windFlags = flags
    this.world.scene.add(group, this.kit.equipment.group, this.spray.points, this.snow.points)
    this.cones = draftCones(racers)
    this.world.scene.add(this.cones, racingLine())
    for (let i = 0; i < racers; i++) {
      const hi = this.kit.rig(LOOKS[i % LOOKS.length], i, 'racer')
      const lo = this.kit.rig(LOOKS[i % LOOKS.length], i, 'lod')
      lo.visible = false
      this.world.scene.add(hi.root, lo.root)
      // The reference look: white race caps for everyone.
      this.kit.equipment.hats.setColorAt(i, new Color('#ffffff'))
      this.bibs.push(-1)
      this.visuals.push({ rig: hi, hi, lo, slot: i % SLOTS, offset: new Vector3(), last: null, yaw: 0, side: 0, lastStride: 0, stage: 0, breath: i * 0.37, flips: [-1, -1, -1, -1, -1] })
    }
  }

  setReduceMotion(on: boolean): void {
    this.reduceMotion = on
  }

  resize(width: number, height: number, dpr: number): void {
    this.width = width
    this.height = height
    this.dpr = dpr
    const scale = this.level >= 3 ? 1 : this.level >= 1 ? 0.75 : 0.65
    this.renderer.setPixelRatio(dpr * scale)
    this.renderer.setSize(width, height, false)
    this.post?.setSize(width * dpr * scale, height * dpr * scale, EXPOSURE)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
  }

  get portrait(): boolean {
    return this.height > this.width
  }

  /** Reacts to the step's events: spray on pushes, slips, shots, flips. */
  events(race: Race, events: readonly RaceEvent[]): void {
    const me = player(race)
    for (const e of events) {
      if (e.type === 'push' && e.racer === 0) {
        const v = this.visuals[0]
        v.side ^= 1
        this.pushSpray(v, me, 8, 1.1)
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
        visual.rig.fireShot()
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
      // Near: the Mixamo racer; far rivals: the low-poly body (the player always near).
      const want = r.player || pos.distanceTo(this.camPos) < LOD_DISTANCE ? v.hi : v.lo
      let snap = false
      if (want !== v.rig) {
        v.rig.visible = false
        v.rig = want
        v.rig.visible = true
        snap = true
      }
      v.rig.root.position.copy(pos)
      v.rig.root.rotation.y = Math.PI / 2 - v.yaw
      v.breath += dt * (r.motion.hr / 60) * 0.5
      v.rig.play(this.clipOf(r, race, v.rig))
      v.rig.pose(this.poseOf(r, v, race), dt, snap ? Infinity : isRange(r.stage) ? 7 : 14)
      this.gear(r, v, i, race)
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
      // No breath clouds from the player in the scope: they would fog the lens (the camera is at the eye).
      if (Math.floor(v.breath) !== Math.floor(v.breath - dt * (r.motion.hr / 60) * 0.5) && !(r.player && this.scope > 0) && (r.player || pos.distanceTo(this.camPos) < 18)) {
        const head = v.rig.at('Head', new Vector3())
        const fwd = new Vector3(Math.cos(v.yaw), 0, Math.sin(v.yaw))
        head.addScaledVector(fwd, 0.22).add(new Vector3(0, 0.08, 0))
        const strong = Math.min(1, Math.max(0.2, (r.motion.hr - 100) / 80))
        this.spray.emit(head, fwd.multiplyScalar(0.6 + strong).add(new Vector3(0, 0.25, 0)), 3, 0.25, 0.14 + strong * 0.12, 0.9 + strong * 0.5, BREATH, -0.3, 1.6)
      }
    })
    race.racers.forEach((r, i) => {
      if (this.bibs[i] !== r.bib) {
        this.bibs[i] = r.bib
        eq.setBib(i, r.bib)
      }
    })
    eq.flush()
    this.updateCones(race)
    this.updateBoards(race)
    this.spray.update(dt)
    this.updateCamera(race, me, dt)
    // The shadow box follows a point a little ahead of the player, snapped to shadow texels so edges do not crawl.
    const focus = this.visuals[0].rig.root.position.clone().addScaledVector(new Vector3(Math.cos(this.visuals[0].yaw), 0, Math.sin(this.visuals[0].yaw)), 8)
    const texel = (this.world.sun.shadow.camera.right * 2) / this.world.sun.shadow.mapSize.x
    focus.set(Math.round(focus.x / texel) * texel, Math.round(focus.y / texel) * texel, Math.round(focus.z / texel) * texel)
    this.world.sun.position.copy(focus).addScaledVector(SUN_DIR, 80)
    this.world.sun.target.position.copy(focus)
    for (const o of this.world.followCamera) o.position.copy(this.camera.position)
    this.snow.uniforms.time.value = this.time
    this.snow.uniforms.centre.value.copy(this.camera.position)
    const wind = me.range ? me.range.bout.wind : race.standingWind * 0.4
    this.snow.uniforms.wind.value = wind
    this.world.wind.value = wind
    // Range wind flags stream with the wind (shots drift to the shooter's right, world -x, when it is positive) and hang in a calm.
    for (const f of this.windFlags) f.rotation.set(0, (wind >= 0 ? Math.PI : 0) + Math.sin(this.time * 3 + f.position.z) * 0.15, wind === 0 ? -1.3 : -0.25 + 0.15 * Math.min(2, Math.abs(wind)), 'YXZ')
  }

  /** The Mixamo clip for a racer's moment (start line, the mat, the finish), or null for procedural skiing. */
  private clipOf(r: Racer, race: Race, rig: Rig): ClipName | null {
    if (rig.kind !== 'racer') return null
    let clip: ClipName | null = null
    if (race.clock < 0 || race.control.waiting) clip = 'idle'
    else if (r.stage === FINISHED) {
      const ahead = race.racers.filter((o) => o.finishTime !== null && (o.finishTime ?? 0) < (r.finishTime ?? 0)).length
      const since = race.clock - (r.finishTime ?? race.clock)
      clip = r.player && ahead < 3 ? (since < 8 ? 'cheer' : 'victory') : since > 1.5 ? 'idle' : null
    } else if (isRange(r.stage)) {
      const visit = r.range!
      if (visit.step === 'setup' || visit.step === 'shoot') {
        if (visit.bout.posture === 'standing') clip = 'aim'
        else clip = rig.clip === 'proneFire' ? 'proneFire' : 'prone'
      }
    }
    return clip
  }

  private poseOf(r: Racer, v: Visual, race: Race): Pose {
    if (race.clock < 0) return stand(Math.sin(v.breath * Math.PI * 2))
    if (r.stage === FINISHED) return r.player && (race.racers.filter((o) => o.finishTime !== null && (o.finishTime ?? 0) < (r.finishTime ?? 0)).length < 3) ? cheer(0) : stand(0)
    if (isRange(r.stage)) {
      const visit = r.range!
      const breath = Math.sin(v.breath * Math.PI * 2)
      if (visit.step === 'approach') return skate(((v.side + Math.min(1, 1 - visit.timer / RANGE.approach)) / 2) % 1, 0.3, 0)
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
    return skate(cycle % 1, Math.min(1, r.motion.effort + 0.2), Math.max(0, grade) * 3)
  }

  private readonly tmpA = new Vector3()
  private readonly tmpB = new Vector3()
  private readonly qa = new Quaternion()
  private readonly qb = new Quaternion()
  private readonly s1 = new Vector3(1, 1, 1)
  private readonly qc = new Quaternion()

  private gear(r: Racer, v: Visual, i: number, race: Race): void {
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
      else at.y = Math.max(root.y + 0.06, Math.min(at.y - 0.05, root.y + 0.2))
      // Skating: each ski toes out in a V; the tuck and the mat keep them parallel.
      const skating = !lying && !onMat && !r.motion.tuck && race.clock >= 0 && r.stage !== FINISHED
      const vee = skating ? (k === 0 ? 0.26 : -0.26) : 0
      const splay = this.qc.setFromAxisAngle(UP, vee)
      const dir = fwd.clone().applyAxisAngle(UP, -vee)
      eq.set(eq.skis, i * 2 + k, at.addScaledVector(dir, lying ? -0.2 : 0.12), this.qb.copy(heading).multiply(splay).multiply(pitch), this.s1)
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
    // Rifle: in the hands when a shooting clip shows (grip at the right hand, pointing past the left); at the
    // shoulder on the mat for the low-poly body; on the back while skiing.
    const held = rig.shownClip === 'prone' || rig.shownClip === 'proneFire' || rig.shownClip === 'aim'
    if (held) {
      const right = rig.hand('R', this.tmpA)
      const left = rig.hand('L', this.tmpB)
      const along = left.clone().sub(right).normalize()
      const q = new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), along)
      // Keep the rifle upright about its barrel (its +y towards world up).
      const up = new Vector3(0, 1, 0).applyQuaternion(q)
      const want = UP.clone().sub(along.clone().multiplyScalar(UP.dot(along))).normalize()
      const roll = Math.atan2(along.dot(up.clone().cross(want)), up.dot(want))
      q.premultiply(new Quaternion().setFromAxisAngle(along, roll))
      eq.set(eq.rifles, i, right.clone().addScaledVector(along, 0.06).add(new Vector3(0, -0.02, 0)), q, this.s1)
    } else if (onMat) {
      const local = lying ? new Vector3(-0.12, 0.4, 1.5) : new Vector3(-0.11, 1.47, 0.27)
      const at = local.applyQuaternion(heading).add(root)
      eq.set(eq.rifles, i, at, this.qb.copy(heading).multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), lying ? -0.05 : -0.02)), this.s1)
    } else {
      const torso = rig.at('Torso', this.tmpA)
      const frame = rig.frame('Torso', this.qb)
      const back = new Vector3(-0.06, rig.kind !== 'lod' ? 0.02 : 0.1, -0.2).applyQuaternion(frame)
      // Muzzle up over the right shoulder, stock down by the left hip; the action faces out.
      const tilt = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -0.3).multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2)).multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI))
      eq.set(eq.rifles, i, torso.add(back), frame.multiply(tilt), this.s1)
    }
    // Hat and goggles on the head.
    const fit = rig.fit
    const head = rig.at('Head', this.tmpA)
    const hf = rig.frame('Head', this.qb)
    if (rig.kind === 'real') {
      // the real athlete wears her own headband and braid
      eq.hide(eq.hats, i)
      eq.hide(eq.goggles, i)
    } else {
      eq.set(eq.hats, i, head.clone().add(new Vector3(0, fit.headTop - 0.09, -0.005).applyQuaternion(hf)), hf, this.s1)
      eq.set(eq.goggles, i, head.add(new Vector3(0, fit.headTop - 0.165, 0).applyQuaternion(hf)), hf, this.s1)
    }
    // Bibs on the chest and the back, following the torso.
    const chest = rig.at('Torso', this.tmpA)
    const tf = rig.frame('Torso', this.qb)
    const flip = this.qc.copy(tf).multiply(new Quaternion().setFromAxisAngle(UP, Math.PI))
    if (rig.kind === 'real') {
      // her suit carries a printed bib on the chest; only the back gets the race number, lower on the shoulder blades
      eq.hide(eq.bibs, i * 2)
      eq.set(eq.bibs, i * 2 + 1, chest.add(new Vector3(0, fit.bib.y - 0.1, -fit.bib.back).applyQuaternion(tf)), flip, this.s1.clone().multiplyScalar(0.8))
    } else {
      eq.set(eq.bibs, i * 2, chest.clone().add(new Vector3(0, fit.bib.y, fit.bib.front).applyQuaternion(tf)), tf, this.s1)
      eq.set(eq.bibs, i * 2 + 1, chest.add(new Vector3(0, fit.bib.y, -fit.bib.back).applyQuaternion(tf)), flip, this.s1)
    }
  }

  private palm(rig: Rig, side: 'L' | 'R', out: Vector3): Vector3 {
    return rig.hand(side, out)
  }

  private readonly m = new Matrix4()
  private readonly q = new Quaternion()

  private updateCones(race: Race): void {
    const me = player(race)
    const c = new Color()
    race.racers.forEach((r, i) => {
      const v = this.visuals[i]
      const gap = r.s - me.s
      const show = !r.player && isLap(r.stage) && r.stage === me.stage && gap > 0 && gap < 16
      if (!show) {
        this.cones.setMatrixAt(i, this.m.makeScale(0, 0, 0))
        return
      }
      const inIt = me.drafting && nearestAhead(race, me, me.motion.laneX)?.racer === r
      const at = v.rig.root.position.clone().add(new Vector3(0, 0.07, 0))
      this.cones.setMatrixAt(i, this.m.compose(at, this.q.setFromAxisAngle(UP, Math.PI / 2 - v.yaw), this.s1))
      this.cones.setColorAt(i, c.set(inIt ? '#3fe4ff' : '#1a6f8a'))
    })
    this.cones.instanceMatrix.needsUpdate = true
    if (this.cones.instanceColor) this.cones.instanceColor.needsUpdate = true
  }

  private updateBoards(race: Race): void {
    const { discs, covers, zones } = this.world.boards
    const black = RANGE.standingRadius
    race.racers.forEach((r, i) => {
      const v = this.visuals[i]
      const bout = r.range?.bout
      const posture = bout?.posture ?? (r.stage < 3 ? 'prone' : 'standing')
      for (let j = 0; j < 5; j++) {
        const k = v.slot * 5 + j
        const at = this.targetWorld(v.slot, j)
        this.q.setFromAxisAngle(UP, Math.PI)
        // The classic plate: every disc is the 115 mm black; prone hits must land inside the 45 mm ring.
        discs.setMatrixAt(k, this.m.compose(at, this.q, new Vector3(black, black, 1)))
        const hit = bout ? bout.hits[j] : false
        if (posture === 'prone' && !hit) zones.setMatrixAt(k, this.m.compose(at.clone().add(new Vector3(0, 0, -0.004)), this.q, new Vector3(RANGE.proneRadius, RANGE.proneRadius, 1)))
        else zones.setMatrixAt(k, this.m.makeScale(0, 0, 0))
        const since = this.time - v.flips[j]
        if (!bout) v.flips[j] = -1
        if (hit) {
          // The white flap swings down over the disc with a little overshoot.
          const t = Math.min(1, since / 0.18)
          const swing = (1 - t) * (Math.PI / 2) - Math.sin(t * Math.PI) * 0.25
          const flap = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), swing)
          const c = at.clone().add(new Vector3(0, 0, -0.012))
          covers.setMatrixAt(k, this.m.compose(c, this.q.clone().multiply(flap), new Vector3(black * 1.08, black * 1.08, 1)))
        } else covers.setMatrixAt(k, this.m.makeScale(0, 0, 0))
      }
    })
    discs.instanceMatrix.needsUpdate = true
    covers.instanceMatrix.needsUpdate = true
    zones.instanceMatrix.needsUpdate = true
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
      // Results: the skier celebrating, framed off-centre so the results card sits beside them.
      pos = root.clone().addScaledVector(fwd, 4.2).addScaledVector(right, -0.6).add(new Vector3(0, 1.5, 0))
      look = root.clone().addScaledVector(right, portrait ? 0 : -1.5).add(new Vector3(0, portrait ? 1.6 : 1.05, 0))
      rate = 4
    } else if (visit && (visit.step === 'setup' || visit.step === 'shoot' || (visit.step === 'approach' && visit.timer < RANGE.approach - SCOPE_CUT))) {
      // On the mat: straight into the target view (a cut, so the five targets are up within a second).
      const proneBout = visit.bout.posture === 'prone'
      pos = root.clone().add(proneBout ? new Vector3(1.25, 0.95, -1.5) : new Vector3(1.2, 1.8, -2.2))
      look = root.clone().add(proneBout ? new Vector3(-0.4, 0.35, 5) : new Vector3(-0.3, 1.3, 6))
      fov = portrait ? 58 : 44
      scopeWant = 1
      rate = 5
    } else if (visit && visit.step === 'approach') {
      // Gliding onto the mat: low behind the shooter's shoulder, down the range.
      pos = root.clone().addScaledVector(fwd, -2.6).addScaledVector(right, 1.2).add(new Vector3(0, 1.5, 0))
      look = root.clone().addScaledVector(fwd, 8).add(new Vector3(0, 0.6, 0))
      fov = portrait ? 60 : 48
      rate = 5
    } else {
      // Low and close behind the skier, the skier a little right of centre and about half the frame tall, the
      // course running on ahead between the trees (the reference frame); a gentle bob with the stride.
      const speed = me.motion.v
      const back = portrait ? 3.1 : 1.95
      const up = portrait ? 1.8 : 1.1
      const ahead = isLap(me.stage) ? trackPoint(me.s + 10, 0) : null
      const straight = root.clone().addScaledVector(fwd, 10)
      const aim = ahead ? new Vector3(ahead.x, ahead.y, ahead.z).lerp(straight, portrait ? 0.75 : 0.35) : straight
      const bob = this.reduceMotion ? 0 : Math.sin(me.stride * Math.PI * 2) * 0.025 * Math.min(1, speed / 6)
      pos = root.clone().addScaledVector(fwd, -back).addScaledVector(right, portrait ? 0.1 : 0.45).add(new Vector3(0, up + bob, 0))
      look = aim.add(new Vector3(0, portrait ? 0.95 : 0.7, 0)).addScaledVector(right, portrait ? 0 : 0.9)
      fov = (portrait ? 62 : 56) + Math.max(0, speed - 7) * 0.9
      rate = 8
    }
    const k = this.snapCamera ? 1 : 1 - Math.exp(-dt * rate)
    this.snapCamera = false
    this.camPos.lerp(pos, k)
    this.camLook.lerp(look, k)
    this.camFov += (fov - this.camFov) * k
    if (this.forceShoulder) scopeWant = 0
    // Into the scope with a cut; out of it with a quick fade.
    if (scopeWant) this.scope = 1
    else this.scope += (0 - this.scope) * (1 - Math.exp(-dt * 10))
    if (this.scope < 0.01) this.scope = 0
    this.camera.position.copy(this.camPos)
    this.camera.fov = this.camFov
    this.camera.up.set(0, 1, 0)
    this.camera.lookAt(this.camLook)
    if (this.scope > 0 && visit) this.applyScope(me, v)
    this.kick = Math.max(0, this.kick - dt)
    this.camera.updateProjectionMatrix()
    // The HUD projects points (reticle, targets, markers) before the next render: keep the matrices current.
    this.camera.updateMatrixWorld()
  }

  /** The scope: the camera at the shooter's eye, still, the whole plate of five targets filling the lens. */
  private applyScope(me: Racer, v: Visual): void {
    const bout = me.range!.bout
    const eye = new Vector3(matX(v.slot), bout.posture === 'prone' ? 0.45 : 1.5, MAT_Z + 0.3)
    const centre = this.targetWorld(v.slot, 2)
    const recoil = this.reduceMotion ? 0 : this.kick * 0.25
    const dist = centre.z - eye.z
    // Pixels per metre at the board so the plate (1.45 m) spans most of the lens.
    const ppm = (this.lensRadius() * 2 * 0.94) / PLATE_WIDTH
    const vFov = (2 * Math.atan(this.height / ppm / 2 / dist) * 180) / Math.PI
    const s = this.scope
    const e = s * s * (3 - 2 * s)
    this.camera.position.lerp(eye, e)
    this.camera.fov = this.camFov + (vFov - this.camFov) * e
    this.camera.lookAt(this.camLook.clone().lerp(centre.clone().add(new Vector3(0, recoil, 0)), e))
  }

  /** Radius of the scope's lens on screen in CSS pixels (the HUD draws the lens at the same size). */
  lensRadius(): number {
    return this.portrait ? Math.min(this.width * 0.49, this.height * 0.4) : Math.min(this.width * 0.46, this.height * 0.45)
  }

  /** The sight and targets on screen while in the scope: where a shot would aim, and pixels per board metre. */
  scopeView(race: Race): { aim: Projected; targets: Projected[]; ppm: number } | null {
    const me = player(race)
    if (!me.range || this.scope <= 0) return null
    const v = this.visuals[0]
    const bout = me.range.bout
    const target = this.targetWorld(v.slot, Math.min(4, bout.target))
    const sight = sightOffset(bout, me.motion.hr)
    // Board x is the shooter's right, which is world -x.
    const aim = this.toScreen(new Vector3(target.x - sight.x, target.y + sight.y, target.z))
    const edge = this.toScreen(target.clone().add(new Vector3(-0.5, 0, 0)))
    const mid = this.toScreen(target)
    return { aim, targets: [0, 1, 2, 3, 4].map((j) => this.toScreen(this.targetWorld(v.slot, j))), ppm: Math.abs(edge.x - mid.x) * 2 }
  }

  /** World point on the board for a shot (for the miss marker). */
  shotScreen(target: number, x: number, y: number): Projected {
    const t = this.targetWorld(this.visuals[0].slot, target)
    return this.toScreen(new Vector3(t.x - x, t.y + y, t.z))
  }

  /** Captures after a logic fast-forward: drop the glide-in smoothing so everyone stands where the logic puts them. */
  snapVisuals(): void {
    this.snapCamera = true
    for (const v of this.visuals) {
      v.offset.set(0, 0, 0)
      v.last = null
    }
  }

  private snapCamera = false

  /** Captures: hold the over-the-shoulder view on the mat instead of the scope. */
  forceShoulder = false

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
    this.renderer.info.reset()
    // In the scope the camera sits at the player's eye: the player's own body would fill the lens.
    const me = this.visuals[0]
    if (me) me.rig.visible = this.scope < 0.5
    this.kit.equipment.group.visible = this.scope < 0.5
    if (this.post && this.level >= 1) {
      this.post.scope = this.scope
      this.post.bloom = this.level >= 3
      this.post.render(this.renderer, this.world.scene, this.camera)
    } else this.renderer.render(this.world.scene, this.camera)
  }

  /**
   * Adaptive quality, 3 = best. 3: post chain with bloom, 2048 shadows, tree cards cast shadows, full crowd, full
   * pixel ratio. 2: pixel ratio x 0.75, no bloom. 1: 1024 shadows, trees cast no shadows, 70 % of the crowd.
   * 0: no post chain (plain ACES output, no MSAA), pixel ratio x 0.65, 45 % of the crowd.
   */
  level = 3
  private dpr = 1
  private crowdTotal = -1

  setLevel(level: number): void {
    this.level = Math.max(0, Math.min(3, level))
    const map = this.level >= 2 ? 2048 : 1024
    const sun = this.world.sun
    if (sun.shadow.mapSize.x !== map) {
      sun.shadow.mapSize.set(map, map)
      sun.shadow.map?.dispose()
      sun.shadow.map = null
    }
    sun.shadow.radius = this.level >= 2 ? 2.5 : 1.2
    this.world.forest.setShadows(this.level >= 2)
    if (this.crowdTotal < 0) this.crowdTotal = this.world.crowd.count
    this.world.crowd.count = Math.round(this.crowdTotal * (this.level >= 2 ? 1 : this.level === 1 ? 0.7 : 0.45))
    this.resize(this.width, this.height, this.dpr)
  }

  /** The range marker on screen: where the range entry is and how far it is along the course (metres), while the next lap end is a range. */
  rangeMarker(race: Race): (Projected & { metres: number }) | null {
    const me = player(race)
    if (!isLap(me.stage) || me.stage >= 6 || race.clock < 0) return null
    const metres = LAP_LENGTH - me.s
    const p = this.toScreen(RANGE_MARK)
    const inFront = RANGE_MARK.clone().sub(this.camera.position).dot(this.camera.getWorldDirection(new Vector3())) > 0
    return { ...p, visible: p.visible && inFront, metres }
  }

  info(): { calls: number; triangles: number } {
    return { calls: this.renderer.info.render.calls, triangles: this.renderer.info.render.triangles }
  }
}

/** Slipstream wedges: a soft additive gradient on the snow, 7 m long behind a skier, narrowing away. */
function draftCones(count: number): InstancedMesh {
  const c = document.createElement('canvas')
  c.width = 64
  c.height = 256
  const g = c.getContext('2d')!
  const grad = g.createLinearGradient(0, 0, 0, 256)
  grad.addColorStop(0, 'rgba(255,255,255,0.9)')
  grad.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = grad
  g.beginPath()
  g.moveTo(8, 0)
  g.lineTo(56, 0)
  g.lineTo(38, 256)
  g.lineTo(26, 256)
  g.closePath()
  g.fill()
  const geo = new PlaneGeometry(1.4, 7).rotateX(-Math.PI / 2).translate(0, 0, -3.6)
  const mesh = new InstancedMesh(geo, new MeshBasicMaterial({ map: new CanvasTexture(c), transparent: true, blending: AdditiveBlending, depthWrite: false, side: DoubleSide }), count)
  mesh.frustumCulled = false
  mesh.renderOrder = 2
  for (let i = 0; i < count; i++) mesh.setColorAt(i, new Color('#000000'))
  return mesh
}

/** The racing line: a faint dashed cyan line that takes the inside of each curve (shorter, so faster). */
function racingLine(): Mesh {
  const N = 600
  const raw = Array.from({ length: N }, (_, i) => curvatureAt((i / N) * LAP_LENGTH + 5))
  const offs = raw.map((_, i) => {
    let sum = 0
    for (let k = -8; k <= 8; k++) sum += raw[(i + k + N) % N]
    return Math.max(-1.15, Math.min(1.15, (sum / 17) * 70))
  })
  const pos: number[] = []
  const col: number[] = []
  const idx: number[] = []
  for (let i = 0; i <= N; i++) {
    const s = (i / N) * LAP_LENGTH
    const p = trackPoint(s, offs[i % N])
    const rx = -Math.sin(p.yaw) * 0.05
    const rz = Math.cos(p.yaw) * 0.05
    pos.push(p.x - rx, p.y + 0.075, p.z - rz, p.x + rx, p.y + 0.075, p.z + rz)
    // Dashes: 1.2 m on, 1.2 m off; nothing on the stadium straight.
    const on = Math.floor(s / 1.2) % 2 === 0 && Math.abs(offs[i % N]) > 0.15 ? 1 : 0
    col.push(on, on, on, on, on, on)
    if (i > 0) idx.push((i - 1) * 2, (i - 1) * 2 + 1, i * 2, (i - 1) * 2 + 1, i * 2 + 1, i * 2)
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3))
  geo.setAttribute('color', new Float32BufferAttribute(col, 3))
  geo.setIndex(idx)
  const mesh = new Mesh(geo, new MeshBasicMaterial({ color: '#7fe9ff', vertexColors: true, transparent: true, opacity: 0.2, blending: AdditiveBlending, depthWrite: false }))
  mesh.renderOrder = 1
  return mesh
}
