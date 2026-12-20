// CPU cost per frame in the heaviest moment (the start: all six racers, the crowd, the stadium in view).
// Usage: node tools/capture/perf.ts <devOrPreviewUrl> [cpuThrottle]
// Without a GPU Chrome rasterises WebGL in software, so fps here says nothing about a phone. The figures that
// carry over are the game's own JS per frame (logic + scene update + HUD), the draw calls and the triangles.
import { chromium } from '@playwright/test'

const [base = 'http://127.0.0.1:49700/', throttle = '1'] = process.argv.slice(2)
for (const [name, viewport, dpr, touch] of [
  ['phone 390x844', { width: 390, height: 844 }, 2, true],
  ['desktop 1366x768', { width: 1366, height: 768 }, 1, false],
] as const) {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
  const page = await (await browser.newContext({ viewport, deviceScaleFactor: dpr, hasTouch: touch, isMobile: touch })).newPage()
  await page.goto(`${base}?test&seed=3&lang=en`)
  await page.getByTestId('play').click()
  await page.evaluate(() => (window as any).whitebeat.autoplay('hybrid'))
  await page.waitForFunction(() => (window as any).whitebeat.race().clock > 0.5, undefined, { timeout: 30000 })
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(throttle) })
  await page.evaluate(() => (window as any).whitebeat.resetCost())
  await page.waitForTimeout(5000)
  const own = await page.evaluate(() => {
    const h = (window as any).whitebeat
    const c = h.frameCost
    return { frames: c.frames, step: c.logicMs / Math.max(1, c.steps), view: c.viewMs / c.frames, hud: c.hudMs / c.frames, render: c.renderMs / c.frames, info: h.info() }
  })
  const budget = own.step + own.view + own.hud
  console.log(`${name} cpu x${throttle}: game JS per 60 fps frame = ${budget.toFixed(2)} ms (logic step ${own.step.toFixed(2)} + scene update ${own.view.toFixed(2)} + HUD ${own.hud.toFixed(2)}); renderer.render ${own.render.toFixed(1)} ms (software GL, not a phone figure); ${own.info.calls} draw calls, ${own.info.triangles} triangles (incl. shadow pass); ${own.frames} frames in 5 s`)
  await browser.close()
}
