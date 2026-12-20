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
import { GRAPHICS_LEVEL, loadSave, resetProgress, writeSave, type Save } from '../game/storage/save.ts'
import { pickLocale, setLocale, t } from '../i18n/i18n.ts'
import { Hud } from '../ui/hud.ts'
import { showConfirm, showPause, showResults, showSettings, showTitle } from '../ui/screens.ts'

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
sound.configure(save.sound, save.music, save.effects, save.vibration)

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
// Settings: Auto adapts from the level this device settled on; Low / Medium / High pin a level.
view.setLevel(pinned ?? (save.graphics === 'auto' ? (save.quality ?? 3) : GRAPHICS_LEVEL[save.graphics]))
document.documentElement.dataset.quality = String(view.level)
const adapt = { time: 0, frames: 0 }
function adaptQuality(dt: number): void {
  if (pinned !== null || save.graphics !== 'auto' || mode !== 'race' || race.clock < 1.5 || view.level === 0) return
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
// Skiing: the skier runs by itself. Swipe scheme: a thumb dragged anywhere moves the line across the track, the
// SPRINT button (bottom right) held = sprint. Joystick scheme: a floating stick under the left thumb (x steers,
// up = sprint intensity) plus the same button. Keys: A/D or arrows steer, Space/W/Up sprint. Gamepad: left stick,
// A or RT. On the range every touch, Space or A is the trigger (hold = breath, release = fire).
const input = { down: false, pressedQueued: false, releasedQueued: false, dx: 0, dy: 0, steerBy: 0, keySteer: 0, keySprint: false, buttonSprint: false, stickX: 0, stickY: 0 }
const keys = new Set<string>()
let steerPointer: { id: number; x: number; y: number } | null = null
const stage = document.getElementById('stage')!

function press(): void {
  sound.unlock()
  if (!input.down) input.pressedQueued = true
  input.down = true
}
function release(): void {
  if (input.down) input.releasedQueued = true
  input.down = false
  input.buttonSprint = false
  input.stickX = input.stickY = 0
  steerPointer = null
  hud.stick(null)
}
/** A full track width (2.7 groove units) is about 60 % of the screen width under the thumb. */
const steerScale = (): number => 2.7 / (innerWidth * 0.6)
stage.addEventListener('pointerdown', (e) => {
  if (mode !== 'race') return
  stage.setPointerCapture(e.pointerId)
  press()
  if (!steerPointer) {
    steerPointer = { id: e.pointerId, x: e.clientX, y: e.clientY }
    if (save.controls === 'joystick' && isLap(player(race).stage)) hud.stick({ x: e.clientX, y: e.clientY, kx: 0, ky: 0 })
  }
})
stage.addEventListener('pointermove', (e) => {
  if (!steerPointer || e.pointerId !== steerPointer.id) return
  input.dx += e.movementX || 0
  input.dy += e.movementY || 0
  if (!isLap(player(race).stage)) return
  if (save.controls === 'joystick') {
    const r = 60
    const kx = Math.max(-1, Math.min(1, (e.clientX - steerPointer.x) / r))
    const ky = Math.max(-1, Math.min(1, (e.clientY - steerPointer.y) / r))
    input.stickX = Math.abs(kx) < 0.12 ? 0 : kx
    input.stickY = ky < -0.2 ? Math.min(1, (-ky - 0.2) / 0.7) : 0
    hud.stick({ x: steerPointer.x, y: steerPointer.y, kx, ky })
  } else input.steerBy += (e.movementX || 0) * steerScale()
})
const end = (e: PointerEvent) => {
  if (steerPointer && e.pointerId === steerPointer.id) {
    steerPointer = null
    input.stickX = input.stickY = 0
    hud.stick(null)
  }
  if (!steerPointer && !input.buttonSprint) {
    if (input.down) input.releasedQueued = true
    input.down = false
  }
}
stage.addEventListener('pointerup', end)
stage.addEventListener('pointercancel', end)
/** The SPRINT button: its own pointer, so it works together with the steering thumb. */
function wireSprint(): void {
  const b = hud.sprintButton
  b.addEventListener('pointerdown', (e) => {
    e.stopPropagation()
    b.setPointerCapture(e.pointerId)
    sound.unlock()
    input.buttonSprint = true
    press()
  })
  const up = () => {
    input.buttonSprint = false
    if (!steerPointer) {
      if (input.down) input.releasedQueued = true
      input.down = false
    }
  }
  b.addEventListener('pointerup', up)
  b.addEventListener('pointercancel', up)
}
const STEER_KEYS: Record<string, number> = { ArrowLeft: -1, KeyA: -1, ArrowRight: 1, KeyD: 1 }
const SPRINT_KEYS = new Set(['Space', 'ArrowUp', 'KeyW'])
addEventListener('keydown', (e) => {
  if (e.code === 'Escape' && escape) {
    e.preventDefault()
    escape()
    return
  }
  if (e.code === 'KeyP' && (mode === 'race' || mode === 'paused')) {
    if (mode === 'race') pause()
    else resume()
    return
  }
  if (mode !== 'race') return
  if (SPRINT_KEYS.has(e.code) || e.code in STEER_KEYS) e.preventDefault()
  if (e.repeat) return
  keys.add(e.code)
  if (SPRINT_KEYS.has(e.code)) press()
  // On the range the arrow keys nudge the sight.
  if (e.code in STEER_KEYS && !isLap(player(race).stage)) input.dx += STEER_KEYS[e.code] * 8
})
addEventListener('keyup', (e) => {
  keys.delete(e.code)
  if (SPRINT_KEYS.has(e.code) && ![...SPRINT_KEYS].some((k) => keys.has(k)) && !steerPointer && !input.buttonSprint) {
    if (input.down) input.releasedQueued = true
    input.down = false
  }
})

/** Gamepad (polled each step): left stick steers, A or RT sprints (and fires on the range). */
const pad = { was: false }
function gamepad(): { steer: number; sprint: number; button: boolean } {
  const gp = navigator.getGamepads?.().find((g) => g)
  if (!gp) return { steer: 0, sprint: 0, button: false }
  const x = gp.axes[0] ?? 0
  const rt = gp.buttons[7]?.value ?? 0
  const a = gp.buttons[0]?.pressed ?? false
  return { steer: Math.abs(x) < 0.15 ? 0 : x, sprint: Math.max(rt, a ? 1 : 0), button: a || rt > 0.5 }
}

/** The input for one logic step: edges are delivered once; a tap shorter than a step still presses and releases. */
function takeInput(): Input {
  const gp = gamepad()
  if (gp.button && !pad.was) press()
  if (!gp.button && pad.was && !steerPointer && !input.buttonSprint && ![...SPRINT_KEYS].some((k) => keys.has(k))) {
    if (input.down) input.releasedQueued = true
    input.down = false
  }
  pad.was = gp.button
  const keySteer = Object.entries(STEER_KEYS).reduce((sum, [k, d]) => sum + (keys.has(k) ? d : 0), 0)
  const keySprint = [...SPRINT_KEYS].some((k) => keys.has(k))
  const sprint = Math.max(input.buttonSprint || keySprint ? 1 : 0, input.stickY, gp.sprint)
  const out: Input = {
    down: input.down || (input.pressedQueued && input.releasedQueued),
    pressed: input.pressedQueued,
    released: input.releasedQueued,
    steer: Math.max(-1, Math.min(1, keySteer + input.stickX + gp.steer)),
    steerBy: input.steerBy,
    sprint,
    aimDx: input.dx,
    aimDy: input.dy,
  }
  input.pressedQueued = input.releasedQueued = false
  input.steerBy = 0
  input.dx = input.dy = 0
  return out
}

// ---------- Flow ----------
/** The first race coaches (and waits on the line for the first hold); ?tutorial forces it, ?notutorial skips it. */
const tutorialRace = (): boolean => !params.has('notutorial') && save.hints && (params.has('tutorial') || save.races === 0)
let lastSeed = race.seed
/** What Esc / the browser's back arrow does on the current screen (null: nothing). */
let escape: (() => void) | null = null

function startRace(options: { seed?: number; tutorial?: boolean } = {}): void {
  const tutorial = options.tutorial ?? tutorialRace()
  lastSeed = options.seed ?? seedOf()
  race = newRace(lastSeed, { waitForHold: tutorial })
  hud.reset()
  hud.tutorial = tutorial
  mode = 'race'
  hudRoot.hidden = false
  menuOver(false)
  screen.innerHTML = ''
  escape = pause
  resultsAt = 0
  input.down = false
  input.pressedQueued = input.releasedQueued = false
}

function toTitle(): void {
  mode = 'title'
  race = newRace(seedOf())
  hudRoot.hidden = true
  escape = null
  showTitle(
    screen,
    { best: save.best, coins: save.coins },
    {
      play: () => {
        sound.unlock()
        startRace()
      },
      howTo: () => {
        sound.unlock()
        startRace({ tutorial: true })
      },
      settings: () => openSettings(toTitle),
      language: (l) => {
        applySettings({ locale: l })
        toTitle()
      },
    },
  )
}

/** Saves a settings change and applies it at once (sound, quality, language). */
function applySettings(patch: Partial<Save>): void {
  Object.assign(save, patch)
  writeSave(save)
  sound.configure(save.sound, save.music, save.effects, save.vibration)
  if ('graphics' in patch && pinned === null) {
    view.setLevel(save.graphics === 'auto' ? (save.quality ?? 3) : GRAPHICS_LEVEL[save.graphics])
    document.documentElement.dataset.quality = String(view.level)
  }
  if (patch.locale) {
    setLocale(patch.locale)
    const tutorial = hud.tutorial
    hud = new Hud(hudRoot)
    hud.pauseButton.addEventListener('click', pause)
    wireSprint()
    hud.tutorial = tutorial
  }
}

function openSettings(back: () => void): void {
  escape = back
  showSettings(screen, save, {
    change: (patch) => {
      applySettings(patch)
      if (patch.locale) openSettings(back)
    },
    reset: () => {
      escape = () => openSettings(back)
      showConfirm(screen, t('settings.resetConfirm'), t('settings.resetYes'), {
        yes: () => {
          Object.assign(save, resetProgress(save))
          writeSave(save)
          openSettings(back)
        },
        no: () => openSettings(back),
      })
    },
    back,
  })
}

/** While a menu is open over a race (pause, settings, confirm, results) the HUD steps back. */
function menuOver(on: boolean): void {
  hudRoot.toggleAttribute('data-menu', on)
}

function pause(): void {
  if (mode !== 'race' && mode !== 'paused') return
  menuOver(true)
  mode = 'paused'
  release()
  escape = resume
  showPause(screen, {
    resume,
    restart: () => startRace({ seed: lastSeed, tutorial: hud.tutorial }),
    settings: () => openSettings(pause),
    quit: () => {
      escape = pause
      showConfirm(screen, t('pause.quitConfirm'), t('pause.quitYes'), { yes: toTitle, no: pause })
    },
  })
}

function resume(): void {
  if (mode !== 'paused') return
  mode = 'race'
  screen.innerHTML = ''
  menuOver(false)
  escape = pause
}
hud.pauseButton.addEventListener('click', pause)
wireSprint()
// Leaving the tab pauses the race.
document.addEventListener('visibilitychange', () => {
  if (document.hidden && mode === 'race') pause()
})

let showLastResults: () => void = () => undefined

function finish(): void {
  mode = 'results'
  menuOver(true)
  const r = result(race)
  const newBest = save.best === null || r.time < save.best
  save.coins += r.coins
  save.races += 1
  if (newBest) save.best = r.time
  writeSave(save)
  const bouts = player(race).bouts
  const racers = race.racers.length
  showLastResults = () => {
    escape = toTitle
    showResults(screen, r, racers, bouts, newBest, {
      again: () => startRace({ seed: lastSeed }),
      next: () => startRace(),
      menu: toTitle,
      settings: () => openSettings(showLastResults),
    })
  }
  showLastResults()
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
      sound.buzz(e.hit ? 40 : 15)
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
