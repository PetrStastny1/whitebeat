// Phone video on a stepped clock (30 fps): the title, the start, skiing (sped up), a tuck, the prone bout in the
// scope, the standing bout, the finish and the results. The thumb bot plays (its inputs go through the same
// logic as a touch); long stretches are skipped with cuts. Frames as JPEGs, then ffmpeg.
// Usage: node tools/capture/video.ts <baseUrl> <outDir>   (prints the ffmpeg line at the end)
import { chromium } from '@playwright/test'
import { mkdirSync, rmSync } from 'node:fs'

const [base = 'http://127.0.0.1:49700/', out = '/tmp/wb-video'] = process.argv.slice(2)
rmSync(`${out}/frames`, { recursive: true, force: true })
mkdirSync(`${out}/frames`, { recursive: true })
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1.5, hasTouch: true, isMobile: true })
page.on('pageerror', (e) => console.log('pageerror:', e.message))
await page.addInitScript(() => localStorage.clear())
await page.goto(`${base}?manual&test&seed=3&lang=${process.env.LANG_CODE ?? 'cs'}`)
await page.waitForFunction(() => 'captureFrame' in window, undefined, { timeout: 30000 })
let now = 1000
let frame = 0
/** One video frame: advance the game clock by `speed` × 1/30 s (in steps of at most 0.1 s), draw, grab. */
const shoot = async (frames: number, speed = 1) => {
  for (let i = 0; i < frames; i++) {
    let left = (1000 / 30) * speed
    while (left > 0) {
      const d = Math.min(left, 90)
      now += d
      left -= d
      await page.evaluate((t) => (window as any).captureFrame(t), now)
    }
    await page.screenshot({ path: `${out}/frames/${String(frame++).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 82 })
  }
}
const race = () => page.evaluate(() => {
  const r = (window as any).whitebeat.race()
  const me = r.racers[0]
  return { stage: me.stage, s: me.s, step: me.range?.step ?? '', shots: me.range?.bout.shots.length ?? 0, clock: r.clock }
})
/** Plays on (drawing) until the test holds. */
const until = async (test: (r: Awaited<ReturnType<typeof race>>) => boolean, speed = 1, max = 900) => {
  for (let i = 0; i < max; i++) {
    if (test(await race())) return
    await shoot(1, speed)
  }
}
/** A cut: run the logic without drawing until the test holds. */
const skip = async (test: (r: Awaited<ReturnType<typeof race>>) => boolean) => {
  for (let i = 0; i < 4000 && !test(await race()); i++) await page.evaluate(() => (window as any).whitebeat.fastForward(0.1))
}
await shoot(50)
await page.getByTestId('play').click()
await page.evaluate(() => (window as any).whitebeat.autoplay('hybrid'))
await shoot(95)
await shoot(150, 1)
await until((r) => r.s > 40, 2)
await shoot(60, 1)
await skip((r) => r.s > 118)
await shoot(70, 1.4)
await skip((r) => r.s > 270)
await until((r) => r.stage === 1 && r.step === 'shoot', 1)
await until((r) => r.shots >= 2, 1)
await until((r) => r.stage !== 1, 1.6)
await shoot(30, 1.5)
await skip((r) => r.stage === 3 && r.s > 280)
await until((r) => r.stage === 4 && r.step === 'shoot', 1)
await until((r) => r.shots >= 5, 1.2)
await until((r) => r.stage !== 4, 1.2)
await shoot(60, 1.5)
await skip((r) => r.stage === 6 && r.s > 284)
await until((r) => r.stage === 7, 1)
await shoot(130, 1)
await browser.close()
console.log(`${frame} frames; ffmpeg -y -framerate 30 -i ${out}/frames/%05d.jpg -c:v libx264 -pix_fmt yuv420p -crf 24 -vf scale=trunc(iw/2)*2:trunc(ih/2)*2 -movflags +faststart whitebeat.mp4`)
