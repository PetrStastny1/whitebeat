import type { Result } from '../game/logic/race.ts'
import { locale, t, type Locale } from '../i18n/i18n.ts'
import { formatTime } from './hud.ts'

/** Title, pause and results screens (DOM, over the live 3D stadium). */

export interface TitleActions {
  play(): void
  language(l: Locale): void
  sound(on: boolean): void
}

const PULSE = '0,17 60,17 72,17 80,4 90,31 100,10 108,17 140,17 152,17 160,6 170,28 178,17 340,17'

export function showTitle(root: HTMLElement, info: { best: number | null; coins: number; sound: boolean }, actions: TitleActions): void {
  root.innerHTML = `
    <div class="title" data-testid="title">
      <div class="logo">
        <h1>WHITEBEAT</h1>
        <svg viewBox="0 0 340 34" aria-hidden="true"><polyline points="${PULSE}"/></svg>
        <p>${t('title.tagline')}</p>
      </div>
      <div class="menu">
        <button class="big" data-testid="play">${t('title.play')}</button>
        <div class="stats">${[info.best !== null ? t('title.best', { time: formatTime(info.best) }) : '', info.coins > 0 ? t('title.coins', { coins: info.coins }) : ''].filter(Boolean).join(' · ')}</div>
        <div class="chips">
          <button class="chip" data-testid="lang-en" aria-pressed="${locale() === 'en'}">English</button>
          <button class="chip" data-testid="lang-cs" aria-pressed="${locale() === 'cs'}">Čeština</button>
          <button class="chip" data-testid="sound" aria-pressed="${info.sound}">${t('settings.sound')}: ${info.sound ? t('on') : t('off')}</button>
        </div>
      </div>
    </div>`
  root.querySelector('[data-testid="play"]')!.addEventListener('click', () => actions.play())
  root.querySelector('[data-testid="lang-en"]')!.addEventListener('click', () => actions.language('en'))
  root.querySelector('[data-testid="lang-cs"]')!.addEventListener('click', () => actions.language('cs'))
  root.querySelector('[data-testid="sound"]')!.addEventListener('click', () => actions.sound(!info.sound))
}

export function showPause(root: HTMLElement, resume: () => void, quit: () => void): void {
  root.innerHTML = `
    <div class="card pause" data-testid="pause" role="dialog" aria-label="${t('pause.title')}">
      <h2>${t('pause.title')}</h2>
      <div class="menu">
        <button class="big" data-testid="resume">${t('pause.resume')}</button>
        <button class="big quiet" data-testid="quit">${t('pause.quit')}</button>
      </div>
    </div>`
  root.querySelector('[data-testid="resume"]')!.addEventListener('click', resume)
  root.querySelector('[data-testid="quit"]')!.addEventListener('click', quit)
}

export function showResults(root: HTMLElement, result: Result, racers: number, bouts: boolean[][], newBest: boolean, again: () => void, menu: () => void): void {
  const pips = bouts.map((b) => b.map((hit) => `<i${hit ? ' data-hit' : ''}></i>`).join('')).join('<span class="gap"></span>')
  root.innerHTML = `
    <div class="card results" data-testid="results">
      <div class="medal" data-medal="${result.medal ?? 'none'}">${result.place}</div>
      <h2>${t('results.title')}</h2>
      <div class="rows">
        <div class="row"><span>${t('results.time')}</span><b class="num" data-testid="result-time">${formatTime(result.time)}</b></div>
        <div class="row"><span>${t('results.place')}</span><b class="num" data-testid="result-place">${result.place} <small>${t('results.of', { n: racers })}</small></b></div>
        <div class="row"><span>${t('results.hits')} <b class="num" data-testid="result-hits">${result.hits}/10</b></span><span class="pips">${pips}</span></div>
        <div class="row"><span>${t('results.coins')}</span><b class="num coins" data-testid="result-coins">+${result.coins}</b></div>
      </div>
      ${newBest ? `<div class="best">${t('results.best')}</div>` : ''}
      <div class="menu" style="margin: 0 auto">
        <button class="big" data-testid="again">${t('results.again')}</button>
        <button class="big quiet" data-testid="menu">${t('results.menu')}</button>
      </div>
    </div>`
  root.querySelector('[data-testid="again"]')!.addEventListener('click', again)
  root.querySelector('[data-testid="menu"]')!.addEventListener('click', menu)
}
