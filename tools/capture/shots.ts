// Phone (or desktop) screenshots of the key moments, on a stepped clock with the thumb bot playing.
// Usage: node tools/capture/shots.ts <baseUrl> <outDir> [w h] [lang]
// Writes title, start, climb, tuck, approach, scope, hit, standing, penalty, finish, results (.jpg).
import { chromium } from '@playwright/test'
import { mkdirSync } from 'node:fs'

const [base = 'http://127.0.0.1:49700/', out = '/tmp/shots', w = '390', h = '844', lang = 'en'] = process.argv.slice(2)
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
const phone = Number(w) < 700
const page = await browser.newPage({ viewport: { width: Number(w), height: Number(h) }, deviceScaleFactor: phone ? 2 : 1, hasTouch: phone, isMobile: phone })
page.on('pageerror', (e) => console.log('pageerror:', e.message))
await page.addInitScript(() => localStorage.clear())
await page.goto(`${base}?manual&test&seed=3&lang=${lang}`)
await page.waitForFunction(() => 'captureFrame' in window, undefined, { timeout: 30000 })
let now = 1000
const step = async (n: number) => {
  for (let i = 0; i < n; i++) {
    now += 1000 / 30
    await page.evaluate((t) => (window as any).captureFrame(t), now)
  }
}
const snap = async (name: string) => {
  await page.screenshot({ path: `${out}/${name}.jpg`, type: 'jpeg', quality: 88 })
  console.log(name, await page.evaluate(() => {
    const r = (window as any).whitebeat.race()
    const me = r.racers[0]
    return `clock ${r.clock.toFixed(1)} stage ${me.stage} s ${me.s.toFixed(0)} hr ${me.motion.hr.toFixed(0)} ${JSON.stringify((window as any).whitebeat.info())}`
  }))
}
/** Fast-forwards the logic (no drawing) in quarter seconds until the test holds, then draws a few frames to settle. */
const until = async (test: string, settle = 24, max = 2000, draw = false) => {
  for (let i = 0; i < max; i++) {
    if (await page.evaluate(test)) return step(settle)
    if (draw) await step(1)
    else await page.evaluate(() => (window as any).whitebeat.fastForward(0.1))
  }
  console.log('timeout waiting for', test)
}
const race = '(window).whitebeat.race()'
await step(20)
await snap('title')
await page.getByTestId('play').click()
await page.evaluate(() => (window as any).whitebeat.autoplay('hybrid'))
if (process.env.RANGE_ONLY) {
  // Just the range: prone setup and scope, standing setup and scope.
  await step(100)
  for (const lap of [1, 2]) {
    await page.evaluate((l) => (window as any).whitebeat.toLapEnd(l), lap)
    await until(`${race}.racers[0].range && ${race}.racers[0].range.step === 'setup'`, 32, 400, true)
    await snap(`setup-${lap}`)
    console.log(await page.evaluate(() => { const v = (window as any).whitebeat.view; const r = v.visuals[0].rig.root.position; const c = v.camera.position; const h = v.visuals[0].rig.at('Head'); return JSON.stringify({ root: [r.x, r.y, r.z].map((n: number) => n.toFixed(2)), head: [h.x, h.y, h.z].map((n: number) => n.toFixed(2)), cam: [c.x, c.y, c.z].map((n: number) => n.toFixed(2)) }) }))
    await until(`${race}.racers[0].range && ${race}.racers[0].range.step === 'shoot'`)
    await snap(`scope-${lap}`)
    await until(`${race}.racers[0].stage >= ${lap * 3 - 1}`, 2)
  }
  await browser.close()
  process.exit(0)
}
await step(45)
await snap('countdown')
await step(150)
await snap('start')
await until(`${race}.racers[0].s > 62`)
await snap('climb')
await until(`${race}.racers[0].motion.tuck && ${race}.racers[0].s > 135`)
await step(15)
await snap('tuck')
await until(`${race}.racers[0].s > 280`)
await until(`${race}.racers[0].stage === 1`, 20, 400, true)
await snap('approach')
await until(`${race}.racers[0].range && ${race}.racers[0].range.step === 'setup'`, 30, 400, true)
await snap('setup')
await until(`${race}.racers[0].range && ${race}.racers[0].range.step === 'shoot'`)
await snap('scope')
await until(`${race}.racers[0].range && ${race}.racers[0].range.bout.shots.length >= 3`)
await step(6)
await snap('hit')
await until(`${race}.racers[0].stage === 3`)
await page.evaluate(() => (window as any).whitebeat.toLapEnd(2))
await until(`${race}.racers[0].range && ${race}.racers[0].range.step === 'setup'`, 30, 400, true)
await snap('standing-setup')
await until(`${race}.racers[0].range && ${race}.racers[0].range.step === 'shoot'`)
await snap('standing')
// Miss the rest on purpose so the penalty loop shows.
await page.evaluate(() => (window as any).whitebeat.autoplay('hybrid', 'naive'))
await page.evaluate(() => { (window as any).whitebeat.race().racers[0].range.bout.aimX = 0.12 })
await until(`${race}.racers[0].stage === 5 || ${race}.racers[0].stage === 6`)
await step(40)
await snap('penalty')
await until(`${race}.racers[0].stage === 6`)
await page.evaluate(() => (window as any).whitebeat.toLapEnd(3))
await until(`${race}.racers[0].stage === 7`)
await step(20)
await snap('finish')
await step(70)
await snap('results')
await browser.close()
