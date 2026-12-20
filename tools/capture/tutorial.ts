// First-race coach frames: 1 the start (waiting for the first hold), 2 the first descent with the finger still
// down (release hint), 3 the first prone bout (tap on a target). Usage:
// node tools/capture/tutorial.ts <baseUrl> <outDir> <w> <h> [prefix]
import { chromium } from '@playwright/test'
import { mkdirSync } from 'node:fs'

const [base = 'http://127.0.0.1:49751/', out = '/tmp/tutorial', w = '1672', h = '941', prefix = 'tutorial'] = process.argv.slice(2)
mkdirSync(out, { recursive: true })
const phone = Number(w) < 700
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-background-networking', '--no-first-run'] })
const page = await browser.newPage({ viewport: { width: Number(w), height: Number(h) }, deviceScaleFactor: phone ? 2 : 1, hasTouch: phone, isMobile: phone })
page.on('pageerror', (e) => console.log('pageerror:', e.message))
await page.addInitScript(() => localStorage.clear())
await page.goto(`${base}?manual&test&seed=3&lang=${process.env.LANG_CODE ?? 'cs'}&q=3`)
await page.waitForFunction(() => 'captureFrame' in window, undefined, { timeout: 60000 })
let now = 1000
const step = async (n: number, drawn = 0) => {
  for (let i = 0; i < n; i++) {
    now += 1000 / 30
    await page.evaluate(([t, d]) => (window as any).captureFrame(t, d), [now, i >= n - drawn] as const)
  }
}
const shot = async (name: string) => {
  await page.screenshot({ path: `${out}/${prefix}-${name}.jpg`, type: 'jpeg', quality: 92 })
  console.log(name, await page.evaluate(() => JSON.stringify({ coach: document.querySelector('.coach')?.getAttribute('data-step'), clock: (window as any).whitebeat.race().clock.toFixed(2) })))
}
await step(2)
await page.getByTestId('play').click()
await page.evaluate(() => (window as any).whitebeat.assetsReady())
// 1: the countdown has run out and the race waits for the first hold.
await step(130, 3)
await shot('1')
// 2: skiing, finger down, into the first descent.
await page.evaluate(() => (window as any).whitebeat.autoplay('hold'))
await step(40)
await page.evaluate(() => {
  const me = (window as any).whitebeat.race().racers[0]
  me.s = 112
  me.motion.v = 7
})
await step(34, 3)
await shot('2')
// 3: the first prone bout, the coach's tap on the reticle.
await page.evaluate(() => (window as any).whitebeat.autoplay(null))
await page.evaluate(() => (window as any).whitebeat.toLapEnd(1))
for (let i = 0; i < 600; i++) {
  if (await page.evaluate(() => { const r = (window as any).whitebeat.race().racers[0]; return r.range && r.range.step === 'shoot' })) break
  await page.evaluate(() => (window as any).whitebeat.fastForward(0.05))
}
await step(12, 3)
await shot('3')
await browser.close()
