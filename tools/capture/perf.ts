// CPU cost per frame in the heaviest view (lap 2 approaching the stadium: forest, stands with the crowd,
// all six racers, mountains). Usage: node tools/capture/perf.ts <devOrPreviewUrl> [cpuThrottle] [quality 0-3]
// Without a GPU Chrome rasterises WebGL in software, so fps here says nothing about a phone. The figures that
// carry over are the game's own JS per frame (logic + scene update + HUD), the draw calls and the triangles.
import { chromium } from '@playwright/test'

const [base = 'http://127.0.0.1:49751/', throttle = '1', q = '3'] = process.argv.slice(2)
for (const [name, viewport, dpr, touch] of [
  ['landscape 1672x941', { width: 1672, height: 941 }, 1, false],
  ['phone 390x844', { width: 390, height: 844 }, 2, true],
] as const) {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-background-networking', '--disable-sync', '--no-first-run'] })
  const page = await (await browser.newContext({ viewport, deviceScaleFactor: dpr, hasTouch: touch, isMobile: touch })).newPage()
  await page.goto(`${base}?test&seed=3&lang=en&q=${q}&notutorial`)
  await page.getByTestId('play').click()
  await page.evaluate(() => (window as any).whitebeat.autoplay('smart'))
  await page.waitForFunction(() => (window as any).whitebeat.race().clock > 0.5, undefined, { timeout: 240000 })
  await page.evaluate(() => {
    const race = (window as any).whitebeat.race()
    race.racers.forEach((r: any, i: number) => {
      r.stage = 3
      r.s = i === 0 ? 232 : 238 + i * 4.5
    })
  })
  await page.waitForTimeout(1500)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(throttle) })
  await page.evaluate(() => (window as any).whitebeat.resetCost())
  await page.waitForTimeout(6000)
  const own = await page.evaluate(() => {
    const h = (window as any).whitebeat
    const c = h.frameCost
    return { frames: c.frames, step: c.logicMs / Math.max(1, c.steps), view: c.viewMs / c.frames, hud: c.hudMs / c.frames, render: c.renderMs / c.frames, info: h.info(), s: h.race().racers[0].s }
  })
  const budget = own.step + own.view + own.hud
  console.log(`${name} q${q} cpu x${throttle}: game JS per 60 fps frame = ${budget.toFixed(2)} ms (logic step ${own.step.toFixed(2)} + scene update ${own.view.toFixed(2)} + HUD ${own.hud.toFixed(2)}); render submit ${own.render.toFixed(1)} ms (software GL); ${own.info.calls} draw calls, ${own.info.triangles} triangles (all passes); ${own.frames} frames; player s ${own.s.toFixed(0)}`)
  await browser.close()
}
