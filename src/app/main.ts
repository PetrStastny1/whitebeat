import '../styles/app.css'
import { newThumb, thumbInput, type ShootStyle, type SkiStyle, type Thumb } from '../game/logic/bot.ts'
import { COUNTDOWN, STEP } from '../game/logic/config.ts'
import { FINISHED, isLap, NO_INPUT, newRace, player, result, stepRace, type Input, type Race } from '../game/logic/race.ts'
import { LAP_LENGTH } from '../game/logic/track.ts'
import { Sound } from '../game/feedback/audio.ts'
import { loadAthlete } from '../game/render3d/athlete.ts'
import { loadSceneTextures, upgradeSceneTextures } from '../game/render3d/assets.ts'
import { RaceView } from '../game/render3d/view.ts'
import { loadProps } from '../game/render3d/world.ts'
import { loadSave, writeSave, type Save } from '../game/storage/save.ts'
import { pickLocale, setLocale, t } from '../i18n/i18n.ts'
import { Hud } from '../ui/hud.ts'
import { showPause, showResults, showTitle } from '../ui/screens.ts'

/**
 * The browser layer: one fixed 60 Hz logic step per frame (catching up after slow frames), input from touch,
 * mouse and keys turned into per-step edges, the view and HUD driven from the race state.
 * Test hooks: `?test` exposes window.whitebeat; `?manual` stops the frame loop so a capture tool can step the
 * clock with window.captureFrame(ms).
 */

type Mode = 'title' | 'race' | 'paused' | 'results'

const params = new URLSearchParams(location.search)
const save: Save = loadSave()
setLocale(pickLocale(save.locale))
document.title = 'Whitebeat'

const canvas = document.getElementById('world') as HTMLCanvasElement
canvas.setAttribute('aria-label', t('aria.stage'))
const hudRoot = document.getElementById('hud')!
const screen = document.getElementById('screen')!
const sound = new Sound()
sound.enabled = save.sound

// The HUD and the stadium's boards, bibs and screen are drawn in the bundled condensed type: load it first.
await Promise.all([document.fonts.load('italic 800 32px "Barlow Condensed"'), document.fonts.load('600 16px "Barlow Condensed"')]).catch(() => undefined)
const [gltf, textures, props] = await Promise.all([loadAthlete(import.meta.env.BASE_URL), loadSceneTextures(import.meta.env.BASE_URL), loadProps(import.meta.env.BASE_URL)])
let race: Race = newRace(seedOf())
const view = new RaceView(canvas, gltf, race.racers.length, 'high', textures, props)
// The full-size pictures follow in the background once the scene is up.
const assetsReady = upgradeSceneTextures(import.meta.env.BASE_URL, textures)
// Quality: ?q=0…3 (or high/low) pins a level for captures; otherwise start at the level this device settled on
// (best at first) and step down while a race cannot hold ~55 fps.
const pinned = ((q) => (q === 'high' ? 3 : q === 'low' ? 0 : q !== null && /^[0-3]$/.test(q) ? Number(q) : null))(params.get('q'))
view.setLevel(pinned ?? save.quality ?? 3)
document.documentElement.dataset.quality = String(view.level)
const adapt = { time: 0, frames: 0 }
function adaptQuality(dt: number): void {
  if (pinned !== null || mode !== 'race' || race.clock < 1.5 || view.level === 0) return
  adapt.time += dt
  adapt.frames++
  if (adapt.time < 2.5) return
  const fps = adapt.frames / adapt.time
  adapt.time = adapt.frames = 0
  if (fps < 52) {
    view.setLevel(view.level - 1)
    document.documentElement.dataset.quality = String(view.level)
    save.quality = view.level
    writeSave(save)
  } else if (save.quality === null) {
    save.quality = view.level
    writeSave(save)
  }
}
view.setReduceMotion(matchMedia('(prefers-reduced-motion: reduce)').matches)
let hud = new Hud(hudRoot)
let mode: Mode = 'title'
let thumb: Thumb | null = null
let resultsAt = 0

function seedOf(): number {
  return Number(params.get('seed') ?? 0) || 1 + Math.floor(Math.random() * 1e6)
}

// ---------- Input ----------
const input = { down: false, pressedQueued: false, releasedQueued: false, swipe: 0 as -1 | 0 | 1, dx: 0, dy: 0 }
let gesture: { x: number; y: number; t: number; swiped: boolean; id: number } | null = null
const stage = document.getElementById('stage')!

function press(): void {
  sound.unlock()
  if (!input.down) input.pressedQueued = true
  input.down = true
}
function release(): void {
  if (input.down) input.releasedQueued = true
  input.down = false
}
stage.addEventListener('pointerdown', (e) => {
  if (mode !== 'race') return
  gesture = { x: e.clientX, y: e.clientY, t: performance.now(), swiped: false, id: e.pointerId }
  stage.setPointerCapture(e.pointerId)
  press()
})
stage.addEventListener('pointermove', (e) => {
  if (!gesture || e.pointerId !== gesture.id || !input.down) return
  input.dx += e.movementX || 0
  input.dy += e.movementY || 0
  const dx = e.clientX - gesture.x
  const dy = e.clientY - gesture.y
  if (!gesture.swiped && Math.abs(dx) > 46 && Math.abs(dx) > Math.abs(dy) * 2 && performance.now() - gesture.t < 320 && isLap(player(race).stage)) {
    gesture.swiped = true
    input.swipe = dx > 0 ? 1 : -1
  }
})
const end = (e: PointerEvent) => {
  if (gesture && e.pointerId === gesture.id) gesture = null
  release()
}
stage.addEventListener('pointerup', end)
stage.addEventListener('pointercancel', end)
const HOLD_KEYS = new Set(['Space', 'ArrowUp', 'KeyW', 'ArrowDown', 'KeyS'])
addEventListener('keydown', (e) => {
  if (e.code === 'KeyP' && (mode === 'race' || mode === 'paused')) {
    togglePause()
    return
  }
  if (mode === 'results' && e.code === 'Enter') return startRace()
  if (mode !== 'race') return
  if (HOLD_KEYS.has(e.code)) {
    e.preventDefault()
    if (!e.repeat) press()
  } else if (e.code === 'ArrowLeft' || e.code === 'KeyA' || e.code === 'ArrowRight' || e.code === 'KeyD') {
    const dir = e.code === 'ArrowLeft' || e.code === 'KeyA' ? -1 : 1
    // On the track a lane change (the skier's left is the screen's left); on the range a sight nudge.
    if (isLap(player(race).stage)) input.swipe = dir
    else input.dx += dir * 8
  }
})
addEventListener('keyup', (e) => {
  if (HOLD_KEYS.has(e.code)) release()
})

/** The input for one logic step: edges are delivered once; a tap shorter than a step still presses and releases. */
function takeInput(): Input {
  const out: Input = { down: input.down || (input.pressedQueued && input.releasedQueued), pressed: input.pressedQueued, released: input.releasedQueued, swipe: input.swipe, aimDx: input.dx, aimDy: input.dy }
  input.pressedQueued = input.releasedQueued = false
  input.swipe = 0
  input.dx = input.dy = 0
  return out
}

// ---------- Flow ----------
/** The first race coaches (and waits on the line for the first hold); ?tutorial forces it, ?notutorial skips it. */
const tutorialRace = (): boolean => !params.has('notutorial') && (params.has('tutorial') || save.races === 0)

function startRace(): void {
  const tutorial = tutorialRace()
  race = newRace(seedOf(), { waitForHold: tutorial })
  hud.reset()
  hud.tutorial = tutorial
  mode = 'race'
  hudRoot.hidden = false
  screen.innerHTML = ''
  resultsAt = 0
  input.down = false
  input.pressedQueued = input.releasedQueued = false
}

function toTitle(): void {
  mode = 'title'
  race = newRace(seedOf())
  hudRoot.hidden = true
  showTitle(
    screen,
    { best: save.best, coins: save.coins, sound: save.sound },
    {
      play: () => {
        sound.unlock()
        startRace()
      },
      language: (l) => {
        save.locale = l
        writeSave(save)
        setLocale(l)
        hud = new Hud(hudRoot)
        hud.pauseButton.addEventListener('click', togglePause)
        toTitle()
      },
      sound: (on) => {
        save.sound = on
        sound.enabled = on
        writeSave(save)
        toTitle()
      },
    },
  )
}

function togglePause(): void {
  if (mode === 'race') {
    mode = 'paused'
    release()
    showPause(screen, togglePause, () => toTitle())
  } else if (mode === 'paused') {
    mode = 'race'
    screen.innerHTML = ''
  }
}
hud.pauseButton.addEventListener('click', togglePause)

function finish(): void {
  mode = 'results'
  const r = result(race)
  const newBest = save.best === null || r.time < save.best
  save.coins += r.coins
  save.races += 1
  if (newBest) save.best = r.time
  writeSave(save)
  showResults(screen, r, race.racers.length, player(race).bouts, newBest, startRace, toTitle)
}

// ---------- Loop ----------
const cost = { ms: 0, frames: 0, logicMs: 0, steps: 0, viewMs: 0, renderMs: 0, hudMs: 0 }
let acc = 0
let last = performance.now()
let titleSpin = 0

function stepOnce(): void {
  const before = performance.now()
  const control = thumb && mode === 'race' ? thumbInput(thumb, race) : mode === 'race' ? takeInput() : NO_INPUT
  stepRace(race, control, STEP)
  for (const e of race.events) {
    if (e.type === 'shot' && e.racer === 0) {
      sound.shot()
      if (e.hit) setTimeout(() => sound.hit(), 90)
    } else if (e.type === 'beat') sound.beat()
    else if (e.type === 'push' && e.racer === 0) sound.push()
    else if (e.type === 'clean' && e.racer === 0) sound.clean()
    else if (e.type === 'go') sound.beep(true)
  }
  view.events(race, race.events)
  hud.events(race.events, view)
  race.events.length = 0
  cost.logicMs += performance.now() - before
  cost.steps++
}

let lastCount = 99
function frame(dt: number, draw = true): void {
  const start = performance.now()
  if (mode === 'race') {
    acc = Math.min(acc + dt, 0.25)
    while (acc >= STEP) {
      stepOnce()
      acc -= STEP
    }
    if (race.clock < 0) {
      const n = Math.ceil(-race.clock)
      if (n !== lastCount) {
        lastCount = n
        sound.beep(false)
      }
    } else lastCount = 99
    if (player(race).stage === FINISHED) {
      resultsAt += dt
      if (resultsAt > 2.4) finish()
    }
  } else if (mode === 'results') {
    // The rivals finish behind the results card.
    acc = Math.min(acc + dt, 0.25)
    while (acc >= STEP) {
      stepRace(race, NO_INPUT, STEP)
      race.events.length = 0
      acc -= STEP
    }
  } else if (mode === 'title') {
    // The start line before the gun: the countdown clock held, the camera drifting round.
    titleSpin += dt
    race.clock = -COUNTDOWN + Math.min(0.4, Math.sin(titleSpin * 0.2) * 0.2 + 0.2)
  }
  const v0 = performance.now()
  view.title = mode === 'title'
  view.update(race, mode === 'paused' ? 0 : dt)
  const v1 = performance.now()
  if (mode !== 'title') hud.update(race, view, mode === 'paused' ? 0 : dt)
  const v2 = performance.now()
  if (draw) view.render()
  const v3 = performance.now()
  cost.viewMs += v1 - v0
  cost.hudMs += v2 - v1
  cost.renderMs += v3 - v2
  cost.ms += v3 - start
  cost.frames++
}

function resize(): void {
  const w = innerWidth
  const h = innerHeight
  const mobile = Math.min(w, h) < 600
  view.resize(w, h, Math.min(devicePixelRatio || 1, mobile ? 1.5 : 2))
}
addEventListener('resize', resize)
resize()
toTitle()

if (params.has('manual')) {
  // Stepped clock for captures: each call advances by the given milliseconds; draw = false skips the GPU work.
  ;(window as unknown as { captureFrame: (ms: number, draw?: boolean) => void }).captureFrame = (ms: number, draw = true) => {
    const now = ms / 1000
    const dt = Math.min(0.1, Math.max(0, now - last / 1000))
    last = ms
    frame(dt, draw)
  }
  last = 0
} else {
  const loop = (now: number) => {
    const raw = (now - last) / 1000
    const dt = Math.min(0.1, raw)
    last = now
    frame(dt)
    adaptQuality(raw)
    requestAnimationFrame(loop)
  }
  requestAnimationFrame(loop)
}

if (params.has('test')) {
  Object.assign(window, {
    whitebeat: {
      race: () => race,
      mode: () => mode,
      info: () => view.info(),
      /** Resolves once the full-size scene pictures are in. */
      assetsReady: () => assetsReady,
      frameCost: cost,
      resetCost: () => Object.assign(cost, { ms: 0, frames: 0, logicMs: 0, steps: 0, viewMs: 0, renderMs: 0, hudMs: 0 }),
      autoplay: (ski: SkiStyle | null, shoot: ShootStyle = 'patient') => {
        thumb = ski ? newThumb(ski, shoot, 11) : null
      },
      /** Puts the player just before the end of a lap (1 → prone range, 2 → standing range, 3 → the finish). */
      toLapEnd: (lap: number) => {
        const me = player(race)
        me.stage = (lap - 1) * 3
        me.s = LAP_LENGTH - 6
        me.motion.v = Math.max(me.motion.v, 6)
      },
      start: () => startRace(),
      /** Runs the race logic (with the autoplay thumb) for some seconds without drawing, for captures. */
      fastForward: (seconds: number) => {
        for (let i = 0; i < Math.round(seconds / STEP); i++) stepOnce()
      },
      scope: () => view.scopeAmount,
      /** Triangles per visible object (instances counted), largest first: for budgeting. */
      breakdown: () => {
        const out: [string, number][] = []
        view.world.scene.traverseVisible((o) => {
          const m = o as unknown as { isMesh?: boolean; geometry?: { index: { count: number } | null; attributes: { position: { count: number } } }; count?: number; isInstancedMesh?: boolean }
          if (!m.isMesh || !m.geometry) return
          const tris = (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3
          out.push([`${o.type}:${o.parent?.type ?? ''}`, Math.round(tris * (m.isInstancedMesh ? (m.count ?? 1) : 1))])
        })
        return out.sort((a, b) => b[1] - a[1]).slice(0, 25)
      },
      view,
    },
  })
}
