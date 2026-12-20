// First-race coach and control frames: start (touch to start), steer (a rival blocks the line), sprint (the first
// climb), shoot (the first bout); and the joystick scheme with the stick under the thumb.
// Usage: node tools/capture/tutorial.ts <baseUrl> <outDir> <w> <h> [prefix]
import { chromium, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'

const [base = 'http://127.0.0.1:49751/', out = '/tmp/tutorial', w = '1672', h = '941', prefix = 'tutorial'] = process.argv.slice(2)
mkdirSync(out, { recursive: true })
const phone = Number(w) < 700
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-background-networking', '--no-first-run'] })

async function open(extra: string, storage: string | null): Promise<{ page: Page; step: (n: number, drawn?: number) => Promise<void> }> {
  const page = await browser.newPage({ viewport: { width: Number(w), height: Number(h) }, deviceScaleFactor: phone ? 2 : 1, hasTouch: phone, isMobile: phone })
  page.on('pageerror', (e) => console.log('pageerror:', e.message))
  await page.addInitScript((s) => {
    localStorage.clear()
    if (s) localStorage.setItem('whitebeat.v1', s)
  }, storage)
  await page.goto(`${base}?manual&test&seed=3&lang=${process.env.LANG_CODE ?? 'cs'}&q=3${extra}`)
  await page.waitForFunction(() => 'captureFrame' in window, undefined, { timeout: 60000 })
  let now = 1000
  const step = async (n: number, drawn = 0) => {
    for (let i = 0; i < n; i++) {
      now += 1000 / 30
      await page.evaluate(([t, d]) => (window as any).captureFrame(t, d), [now, i >= n - drawn] as const)
    }
  }
  return { page, step }
}
const shot = async (page: Page, name: string) => {
  await page.screenshot({ path: `${out}/${prefix}-${name}.jpg`, type: 'jpeg', quality: 92 })
  console.log(name, await page.evaluate(() => JSON.stringify({ coach: document.querySelector('.coach')?.getAttribute('data-step'), clock: (window as any).whitebeat.race().clock.toFixed(2) })))
}

{
  const { page, step } = await open('', null)
  await step(2)
  await page.getByTestId('play').click()
  await page.evaluate(() => (window as any).whitebeat.assetsReady())
  // 1: the countdown has run out and the race waits for the first touch.
  await step(130, 3)
  await shot(page, '1')
  // 2: a rival right ahead on the player's line: swipe to steer round.
  await page.evaluate(() => {
    const race = (window as any).whitebeat.race()
    race.control.waiting = false
  })
  await step(20)
  await page.evaluate(() => {
    const race = (window as any).whitebeat.race()
    const [me, rival] = race.racers
    me.s = 100
    rival.s = 103
    me.motion.v = rival.motion.v = 6
    race.control.laneTarget = me.motion.lane = me.motion.laneX = 0
    rival.motion.lane = rival.motion.laneX = 0
    race.racers.slice(2).forEach((r: any, i: number) => (r.s = 130 + i * 6))
    ;(window as any).whitebeat.view.snapVisuals()
  })
  await step(12, 3)
  await shot(page, '2')
  // 3: the first climb: hold SPRINT.
  await page.evaluate(() => {
    const race = (window as any).whitebeat.race()
    const [me, rival] = race.racers
    me.s = 40
    rival.s = 70
    race.control.laneTarget = me.motion.lane = me.motion.laneX = 0.5
    ;(window as any).whitebeat.view.snapVisuals()
  })
  await step(14, 3)
  await shot(page, '3')
  await page.close()
}
{
  // Joystick scheme: the stick under the left thumb, pushed up-right (steer right and sprint).
  const save = JSON.stringify({ version: 1, races: 3, controls: 'joystick', hints: false })
  const { page, step } = await open('', save)
  await step(2)
  await page.getByTestId('play').click()
  await page.evaluate(() => (window as any).whitebeat.assetsReady())
  await step(140)
  await page.evaluate(() => {
    const race = (window as any).whitebeat.race()
    race.racers.forEach((r: any, i: number) => (r.s = i === 0 ? 228 : 236 + i * 4))
    ;(window as any).whitebeat.view.snapVisuals()
  })
  const x = Number(w) * 0.22
  const y = Number(h) * 0.72
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 30, y - 45, { steps: 4 })
  await step(20, 3)
  await page.screenshot({ path: `${out}/${prefix}-joystick.jpg`, type: 'jpeg', quality: 92 })
  console.log('joystick')
  await page.mouse.up()
  await page.close()
}
await browser.close()
