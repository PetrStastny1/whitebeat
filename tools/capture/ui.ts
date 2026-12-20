// Menu screens for review: title, settings, race (pause button), pause, quit confirm, results.
// Usage: node tools/capture/ui.ts <baseUrl> <outDir> <w> <h> <prefix>
import { chromium } from '@playwright/test'
import { mkdirSync } from 'node:fs'

const [base = 'http://127.0.0.1:49751/', out = '/tmp/ui', w = '1672', h = '941', prefix = 'desktop'] = process.argv.slice(2)
mkdirSync(out, { recursive: true })
const phone = Number(w) < 700
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run'] })
const page = await browser.newPage({ viewport: { width: Number(w), height: Number(h) }, deviceScaleFactor: phone ? 2 : 1, hasTouch: phone, isMobile: phone })
page.on('pageerror', (e) => console.log('pageerror:', e.message))
await page.addInitScript(() => localStorage.clear())
await page.goto(`${base}?manual&test&seed=3&lang=${process.env.LANG_CODE ?? 'cs'}&q=3&notutorial`)
await page.waitForFunction(() => 'captureFrame' in window, undefined, { timeout: 60000 })
let now = 1000
const step = async (n: number, drawn = 2) => {
  for (let i = 0; i < n; i++) {
    now += 1000 / 30
    await page.evaluate(([t, d]) => (window as any).captureFrame(t, d), [now, i >= n - drawn] as const)
  }
}
const shot = async (name: string) => {
  await page.screenshot({ path: `${out}/whitebeat-ui-${prefix}-${name}.jpg`, type: 'jpeg', quality: 88 })
  console.log(name)
}
await page.evaluate(() => (window as any).whitebeat.assetsReady())
await step(6)
await shot('1-title')
await page.getByTestId('settings-gear').click()
await step(3)
await shot('2-settings')
await page.getByTestId('back').click()
await page.getByTestId('play').click()
await page.evaluate(() => (window as any).whitebeat.autoplay('smart'))
await step(150)
await shot('3-race')
await page.getByTestId('pause-button').click()
await step(3)
await shot('4-pause')
await page.getByTestId('quit').click()
await step(3)
await shot('5-confirm')
await page.getByTestId('confirm-no').click()
await page.getByTestId('resume').click()
await page.evaluate(() => (window as any).whitebeat.toLapEnd(3))
for (let i = 0; i < 400 && (await page.evaluate(() => (window as any).whitebeat.mode())) !== 'results'; i++) await step(1, 0)
await step(40)
await shot('6-results')
await browser.close()
