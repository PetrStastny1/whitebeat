// Look frames: the player placed at chosen points of the course, the race running with the thumb bot on a stepped
// clock, then a screenshot. Usage: node tools/capture/look.ts <baseUrl> <outDir> <w> <h> [q] [shots...]
// A shot is name:s (lap metres on lap 1, e.g. ski:236), name:range (first range, scope view), name:finish (results).
import { chromium } from '@playwright/test'
import { mkdirSync } from 'node:fs'

const [base = 'http://127.0.0.1:49751/', out = '/tmp/look', w = '1672', h = '941', q = '3', ...shots] = process.argv.slice(2)
mkdirSync(out, { recursive: true })
const phone = Number(w) < 700
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-background-networking', '--disable-sync', '--disable-component-update', '--no-first-run'] })
for (const shot of shots.length ? shots : ['ski:236']) {
  const [name, where] = shot.split(':')
  const page = await browser.newPage({ viewport: { width: Number(w), height: Number(h) }, deviceScaleFactor: phone ? 2 : 1, hasTouch: phone, isMobile: phone })
  page.on('pageerror', (e) => console.log('pageerror:', e.message))
  page.on('console', (m) => m.type() === 'error' && console.log('console:', m.text()))
  await page.addInitScript(() => localStorage.clear())
  await page.goto(`${base}?manual&test&seed=3&lang=${process.env.LANG_CODE ?? "cs"}&q=${q}${process.env.URL_EXTRA ?? ""}`)
  await page.waitForFunction(() => 'captureFrame' in window, undefined, { timeout: 60000 })
  let now = 1000
  // Only the last few frames of a run are drawn (software GL is slow); the scene still updates every step.
  const step = async (n: number, drawn = 0) => {
    for (let i = 0; i < n; i++) {
      now += 1000 / 30
      await page.evaluate(([t, d]) => (window as any).captureFrame(t, d), [now, i >= n - drawn] as const)
    }
  }
  await step(2)
  // EVAL: a snippet run once the game is up (experiments, e.g. "whitebeat.view.world.forest.near = 0").
  if (process.env.EVAL) await page.evaluate(`(() => { const whitebeat = window.whitebeat; ${process.env.EVAL} })()`)
  await page.getByTestId('play').click()
  await page.evaluate(() => (window as any).whitebeat.autoplay('smart'))
  await step(100)
  if (where === 'range' || where === 'range2') {
    await page.evaluate((l) => (window as any).whitebeat.toLapEnd(l), where === 'range' ? 1 : 2)
    const want = name.startsWith('setup') ? "r.range && r.range.step === 'setup'" : "r.range && r.range.step === 'shoot' && r.range.bout.shots.length >= 1"
    for (let i = 0; i < 600; i++) {
      if (await page.evaluate(`(() => { const r = window.whitebeat.race().racers[0]; return ${want} })()`)) break
      await page.evaluate(() => (window as any).whitebeat.fastForward(0.05))
    }
    await page.evaluate(() => (window as any).whitebeat.assetsReady())
    await page.evaluate(() => (window as any).whitebeat.view.snapVisuals())
    await step(name.startsWith('setup') ? 31 : 40, 3)
  } else if (where === 'finish') {
    // The finish: the last lap's end, then the results card over the cheering skier.
    await page.evaluate(() => (window as any).whitebeat.toLapEnd(3))
    for (let i = 0; i < 400 && (await page.evaluate(() => (window as any).whitebeat.mode())) !== 'results'; i++) await step(1)
    await page.evaluate(() => (window as any).whitebeat.assetsReady())
    await step(Number(process.env.FINISH_STEPS ?? 30), 3)
  } else {
    const s = Number(where)
    await page.evaluate((s) => {
      const race = (window as any).whitebeat.race()
      // Lap 2 after a first bout with one miss: the shooting row and the clock look like mid-race.
      race.clock = 74.3
      race.racers.forEach((r: any, i: number) => {
        r.stage = 3
        r.s = i === 0 ? s : s + 6 + i * 4.5
        r.motion.v = 6
        r.bouts = [[true, true, true, false, true]]
      })
    }, s)
    await page.evaluate(() => (window as any).whitebeat.assetsReady())
    await step(45, 3)
  }
  await page.screenshot({ path: `${out}/${name}.jpg`, type: 'jpeg', quality: 92 })
  console.log(name, await page.evaluate(() => JSON.stringify((window as any).whitebeat.info())))
  if (process.env.BREAKDOWN) console.log(await page.evaluate(() => JSON.stringify((window as any).whitebeat.breakdown())))
  await page.close()
}
await browser.close()
