// Quick look: phone view, autoplay for the given race seconds, then a screenshot. Optional jump to a lap end.
// Usage: node tools/capture/peek.ts <baseUrl> <out.png> <seconds> [lapEnd] [w h]
import { chromium } from '@playwright/test'

const [base = 'http://127.0.0.1:49700/', out = '/tmp/peek.png', secs = '6', lapEnd = '0', w = '390', h = '844'] = process.argv.slice(2)
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ viewport: { width: Number(w), height: Number(h) }, deviceScaleFactor: 2, hasTouch: true, isMobile: Number(w) < 600 })
page.on('pageerror', (e) => console.log('pageerror:', e.message))
page.on('console', (m) => m.type() === 'error' && console.log('console:', m.text()))
await page.goto(`${base}?manual&test&seed=3&lang=${process.env.LANG_CODE ?? 'en'}`)
await page.waitForFunction(() => 'captureFrame' in window, undefined, { timeout: 30000 })
let now = 1000
const step = async (n: number) => {
  for (let i = 0; i < n; i++) {
    now += 1000 / 30
    await page.evaluate((t) => (window as any).captureFrame(t), now)
  }
}
await step(3)
if (Number(secs) < 0) {
  await page.screenshot({ path: out })
  await browser.close()
  process.exit(0)
}
await page.getByTestId('play').click()
await page.evaluate(() => (window as any).whitebeat.autoplay('hybrid'))
if (Number(lapEnd) > 0) {
  await step(100)
  await page.evaluate((l) => (window as any).whitebeat.toLapEnd(l), Number(lapEnd))
}
await step(Math.round(Number(secs) * 30))
await page.screenshot({ path: out })
console.log(await page.evaluate(() => JSON.stringify({ info: (window as any).whitebeat.info(), stage: (window as any).whitebeat.race().racers[0].stage, clock: (window as any).whitebeat.race().clock.toFixed(1) })))
await browser.close()
