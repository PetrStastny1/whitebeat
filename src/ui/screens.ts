import type { Result } from '../game/logic/race.ts'
import type { GraphicsSetting, Save } from '../game/storage/save.ts'
import { locale, t, type Locale } from '../i18n/i18n.ts'
import { formatTime } from './hud.ts'

/**
 * The menus over the live 3D stadium (DOM): title, settings, pause, confirm and results, in the HUD's broadcast
 * style (navy glass panels, white bold italic, cyan accents). Every screen has the same back arrow top-left where
 * going back applies, and the settings gear top-right; touch targets are at least 48 px, keyboard focus is
 * visible, and the first button takes the focus when a screen opens.
 */

const ICON_BACK = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 4l-8 8 8 8" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`
const ICON_GEAR = `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M19.4 13a7.6 7.6 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7.7 7.7 0 0 0-1.7-1L15 3h-4l-.4 2.7a7.7 7.7 0 0 0-1.7 1l-2.5-1-2 3.5L6.6 11a7.6 7.6 0 0 0 0 2l-2.1 1.6 2 3.5 2.5-1a7.7 7.7 0 0 0 1.7 1L11 21h4l.4-2.7a7.7 7.7 0 0 0 1.7-1l2.5 1 2-3.5zM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z" transform="translate(-1 0)"/></svg>`
const ICON_GLOBE = `<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.2 3 14.8 0 18M12 3c-3 3.2-3 14.8 0 18"/></g></svg>`
const PULSE = '0,17 60,17 72,17 80,4 90,31 100,10 108,17 140,17 152,17 160,6 170,28 178,17 340,17'

function topBar(back: (() => void) | null, gear: (() => void) | null, extra = ''): string {
  return `<div class="nav">
    ${back ? `<button class="nav-btn back" data-testid="back" aria-label="${t('nav.back')}">${ICON_BACK}</button>` : '<span></span>'}
    <div class="nav-right">${extra}${gear ? `<button class="nav-btn gear" data-testid="settings-gear" aria-label="${t('nav.settings')}">${ICON_GEAR}</button>` : ''}</div>
  </div>`
}

function wireTopBar(root: HTMLElement, back: (() => void) | null, gear: (() => void) | null): void {
  if (back) root.querySelector('[data-testid="back"]')!.addEventListener('click', back)
  if (gear) root.querySelector('[data-testid="settings-gear"]')!.addEventListener('click', gear)
}

function on(root: HTMLElement, id: string, fn: () => void): void {
  root.querySelector(`[data-testid="${id}"]`)?.addEventListener('click', fn)
}

function focusFirst(root: HTMLElement): void {
  ;(root.querySelector('.panel button, .title .menu button') as HTMLElement | null)?.focus({ preventScroll: true })
}

export interface TitleActions {
  play(): void
  howTo(): void
  settings(): void
  language(l: Locale): void
}

export function showTitle(root: HTMLElement, info: { best: number | null; coins: number }, actions: TitleActions): void {
  const other: Locale = locale() === 'cs' ? 'en' : 'cs'
  const lang = `<button class="nav-btn lang" data-testid="language" aria-label="${t('settings.language')}: ${other === 'cs' ? 'Čeština' : 'English'}">${ICON_GLOBE}<b>${locale().toUpperCase()}</b></button>`
  root.innerHTML = `
    <div class="title" data-testid="title">
      ${topBar(null, actions.settings, lang)}
      <div class="logo">
        <h1>WHITEBEAT</h1>
        <svg viewBox="0 0 340 34" aria-hidden="true"><polyline points="${PULSE}"/></svg>
        <p>${t('title.tagline')}</p>
      </div>
      <div class="menu">
        <button class="btn primary" data-testid="play">${t('title.play')}</button>
        <button class="btn" data-testid="howto">${t('title.howto')}</button>
        <button class="btn" data-testid="settings">${t('nav.settings')}</button>
        <div class="stats">${[info.best !== null ? t('title.best', { time: formatTime(info.best) }) : '', info.coins > 0 ? t('title.coins', { coins: info.coins }) : ''].filter(Boolean).join(' · ')}</div>
      </div>
    </div>`
  wireTopBar(root, null, actions.settings)
  on(root, 'play', actions.play)
  on(root, 'howto', actions.howTo)
  on(root, 'settings', actions.settings)
  on(root, 'language', () => actions.language(other))
  focusFirst(root)
}

export interface SettingsActions {
  /** A setting changed: the caller saves and applies it, then calls showSettings again if it needs a redraw. */
  change(patch: Partial<Save>): void
  reset(): void
  back(): void
}

const GRAPHICS: GraphicsSetting[] = ['auto', 'low', 'medium', 'high']

export function showSettings(root: HTMLElement, save: Save, actions: SettingsActions): void {
  const toggle = (id: string, label: string, value: boolean) =>
    `<div class="set-row"><span>${label}</span><button class="switch" role="switch" data-testid="${id}" aria-checked="${value}" aria-label="${label}"><i></i></button></div>`
  const slider = (id: string, label: string, value: number, disabled: boolean) =>
    `<label class="set-row"><span>${label}</span><input type="range" min="0" max="100" step="5" value="${Math.round(value * 100)}" data-testid="${id}" ${disabled ? 'disabled' : ''}/></label>`
  const segments = (id: string, label: string, options: [string, string][], value: string) =>
    `<div class="set-row column"><span>${label}</span><div class="seg" role="radiogroup" aria-label="${label}">${options.map(([v, text]) => `<button role="radio" data-testid="${id}-${v}" data-value="${v}" aria-checked="${v === value}">${text}</button>`).join('')}</div></div>`
  const canVibrate = typeof navigator.vibrate === 'function'
  root.innerHTML = `
    <div class="screen-wrap">
      ${topBar(actions.back, null)}
      <div class="panel settings" data-testid="settings-screen" role="dialog" aria-label="${t('nav.settings')}">
        <h2>${t('nav.settings')}</h2>
        <div class="set-list">
          ${toggle('set-sound', t('settings.sound'), save.sound)}
          ${slider('set-music', t('settings.music'), save.music, !save.sound)}
          ${slider('set-effects', t('settings.effects'), save.effects, !save.sound)}
          ${segments('set-graphics', t('settings.graphics'), GRAPHICS.map((g) => [g, t(`settings.graphics.${g}`)]), save.graphics)}
          ${segments('set-controls', t('settings.controls'), [['swipe', t('settings.controls.swipe')], ['joystick', t('settings.controls.joystick')]], save.controls)}
          ${segments('set-lang', t('settings.language'), [['cs', 'Čeština'], ['en', 'English']], locale())}
          ${canVibrate ? toggle('set-vibration', t('settings.vibration'), save.vibration) : ''}
          ${toggle('set-hints', t('settings.hints'), save.hints)}
        </div>
        <button class="btn danger" data-testid="set-reset">${t('settings.reset')}</button>
      </div>
    </div>`
  wireTopBar(root, actions.back, null)
  const sw = (id: string, key: 'sound' | 'vibration' | 'hints') =>
    root.querySelector(`[data-testid="${id}"]`)?.addEventListener('click', (e) => {
      const b = e.currentTarget as HTMLElement
      const value = b.getAttribute('aria-checked') !== 'true'
      b.setAttribute('aria-checked', String(value))
      actions.change({ [key]: value })
      if (key === 'sound') root.querySelectorAll<HTMLInputElement>('input[type=range]').forEach((r) => (r.disabled = !value))
    })
  sw('set-sound', 'sound')
  sw('set-vibration', 'vibration')
  sw('set-hints', 'hints')
  for (const [id, key] of [
    ['set-music', 'music'],
    ['set-effects', 'effects'],
  ] as const)
    root.querySelector(`[data-testid="${id}"]`)!.addEventListener('input', (e) => actions.change({ [key]: Number((e.target as HTMLInputElement).value) / 100 }))
  root.querySelectorAll<HTMLButtonElement>('[data-testid^="set-graphics-"]').forEach((b) =>
    b.addEventListener('click', () => {
      root.querySelectorAll('[data-testid^="set-graphics-"]').forEach((o) => o.setAttribute('aria-checked', String(o === b)))
      actions.change({ graphics: b.dataset.value as GraphicsSetting })
    }),
  )
  root.querySelectorAll<HTMLButtonElement>('[data-testid^="set-controls-"]').forEach((b) =>
    b.addEventListener('click', () => {
      root.querySelectorAll('[data-testid^="set-controls-"]').forEach((o) => o.setAttribute('aria-checked', String(o === b)))
      actions.change({ controls: b.dataset.value as 'swipe' | 'joystick' })
    }),
  )
  root.querySelectorAll<HTMLButtonElement>('[data-testid^="set-lang-"]').forEach((b) => b.addEventListener('click', () => actions.change({ locale: b.dataset.value as Locale })))
  on(root, 'set-reset', actions.reset)
  focusFirst(root)
}

export interface PauseActions {
  resume(): void
  restart(): void
  settings(): void
  quit(): void
}

export function showPause(root: HTMLElement, actions: PauseActions): void {
  root.innerHTML = `
    <div class="screen-wrap dim">
      ${topBar(actions.resume, actions.settings)}
      <div class="panel pause" data-testid="pause" role="dialog" aria-label="${t('pause.title')}">
        <h2>${t('pause.title')}</h2>
        <div class="menu">
          <button class="btn primary" data-testid="resume">${t('pause.resume')}</button>
          <button class="btn" data-testid="restart">${t('pause.restart')}</button>
          <button class="btn" data-testid="pause-settings">${t('nav.settings')}</button>
          <button class="btn danger" data-testid="quit">${t('pause.quit')}</button>
        </div>
      </div>
    </div>`
  wireTopBar(root, actions.resume, actions.settings)
  on(root, 'resume', actions.resume)
  on(root, 'restart', actions.restart)
  on(root, 'pause-settings', actions.settings)
  on(root, 'quit', actions.quit)
  focusFirst(root)
}

/** A yes/no question (quitting mid-race, resetting progress). No is the default focus. */
export function showConfirm(root: HTMLElement, text: string, yes: string, actions: { yes(): void; no(): void }): void {
  root.innerHTML = `
    <div class="screen-wrap dim">
      ${topBar(actions.no, null)}
      <div class="panel confirm" data-testid="confirm" role="alertdialog" aria-label="${text}">
        <h2>${text}</h2>
        <div class="menu">
          <button class="btn primary" data-testid="confirm-no">${t('confirm.no')}</button>
          <button class="btn danger" data-testid="confirm-yes">${yes}</button>
        </div>
      </div>
    </div>`
  wireTopBar(root, actions.no, null)
  on(root, 'confirm-no', actions.no)
  on(root, 'confirm-yes', actions.yes)
  focusFirst(root)
}

export interface ResultActions {
  again(): void
  menu(): void
  /** Placeholder for the career: the next race (a new course seed). */
  next(): void
  settings(): void
}

export function showResults(root: HTMLElement, result: Result, racers: number, bouts: boolean[][], newBest: boolean, actions: ResultActions): void {
  const pips = bouts.map((b) => b.map((hit) => `<i${hit ? ' data-hit' : ''}></i>`).join('')).join('<span class="gap"></span>')
  root.innerHTML = `
    <div class="screen-wrap">
      ${topBar(actions.menu, actions.settings)}
      <div class="panel results" data-testid="results">
        <div class="medal" data-medal="${result.medal ?? 'none'}">${result.place}</div>
        <h2>${t('results.title')}</h2>
        <div class="rows">
          <div class="row"><span>${t('results.time')}</span><b class="num" data-testid="result-time">${formatTime(result.time)}</b></div>
          <div class="row"><span>${t('results.place')}</span><b class="num" data-testid="result-place">${result.place} <small>${t('results.of', { n: racers })}</small></b></div>
          <div class="row"><span>${t('results.hits')} <b class="num" data-testid="result-hits">${result.hits}/10</b></span><span class="pips">${pips}</span></div>
          <div class="row"><span>${t('results.coins')}</span><b class="num coins" data-testid="result-coins">+${result.coins}</b></div>
        </div>
        ${newBest ? `<div class="best">${t('results.best')}</div>` : ''}
        <div class="menu">
          <button class="btn primary" data-testid="next">${t('results.next')}</button>
          <div class="pair">
            <button class="btn" data-testid="again">${t('results.again')}</button>
            <button class="btn" data-testid="menu">${t('results.menu')}</button>
          </div>
        </div>
      </div>
    </div>`
  wireTopBar(root, actions.menu, actions.settings)
  on(root, 'again', actions.again)
  on(root, 'menu', actions.menu)
  on(root, 'next', actions.next)
  focusFirst(root)
}
