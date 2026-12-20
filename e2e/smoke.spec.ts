import { expect, test, type Page } from '@playwright/test'

type Hooks = {
  whitebeat: {
    race: () => {
      clock: number
      control: { presses: number; laneTarget: number; energy: number }
      racers: { stage: number; s: number; hits: number; motion: { v: number; hr: number; tuck: boolean }; range: { step: string; bout: { shots: { hit: boolean }[]; hits: boolean[]; posture: string; held: number } } | null }[]
    }
    mode: () => string
    toLapEnd: (lap: number) => void
    fastForward: (s: number) => void
  }
}
const hooks = (page: Page) => page.evaluate(() => (window as unknown as Hooks).whitebeat.race())

function watchErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  return errors
}

test('first race: the coach waits for a touch; the skier runs by itself, steers and sprints; the heart dial shows', async ({ page }) => {
  const errors = watchErrors(page)
  await page.addInitScript(() => localStorage.clear())
  await page.goto('/?test&lang=en&seed=5&q=0')
  await expect(page.getByTestId('title')).toBeVisible({ timeout: 30_000 })
  await page.getByTestId('play').click()
  await expect(page.getByTestId('clock')).toBeVisible()
  // After the 3-2-1 the first race waits on the line, the ghost hand showing a touch.
  await expect(page.getByTestId('coach')).toHaveAttribute('data-step', 'start', { timeout: 15_000 })
  await expect.poll(async () => (await hooks(page)).clock, { timeout: 15_000 }).toBe(0)
  await page.mouse.click(400, 500)
  await expect.poll(async () => (await hooks(page)).clock, { timeout: 10_000 }).toBeGreaterThan(0.5)
  // It skis by itself.
  await expect.poll(async () => (await hooks(page)).racers[0].motion.v, { timeout: 10_000 }).toBeGreaterThan(2)
  // Steering: D moves the line right; A back left.
  await page.keyboard.down('KeyD')
  await page.waitForTimeout(700)
  await page.keyboard.up('KeyD')
  expect((await hooks(page)).control.laneTarget).toBeGreaterThan(0.3)
  // SPRINT: the button lights while held and spends energy.
  const sprint = page.getByTestId('sprint')
  await expect(sprint).toBeVisible()
  const box = (await sprint.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await expect(sprint).toHaveAttribute('data-on', '')
  await page.waitForTimeout(1500)
  await page.mouse.up()
  expect((await hooks(page)).control.energy).toBeLessThan(1)
  const bpm = Number(await page.getByTestId('bpm').textContent())
  expect(bpm).toBeGreaterThan(60)
  await expect(page.getByTestId('heart')).toHaveAttribute('data-zone', /calm|race|red/)
  // Pause and resume.
  await page.keyboard.press('KeyP')
  await expect(page.getByTestId('pause')).toBeVisible()
  await page.getByTestId('resume').click()
  await expect(page.getByTestId('pause')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('the range: the scope shows the five targets, tap or hold-and-release shoots, hits turn targets white, misses send to the penalty loop, then the results', async ({ page }) => {
  const errors = watchErrors(page)
  await page.addInitScript(() => localStorage.clear())
  await page.goto('/?test&lang=cs&seed=5&q=0&notutorial')
  await page.getByTestId('play').click()
  await expect.poll(async () => (await hooks(page)).clock, { timeout: 25_000 }).toBeGreaterThan(0.1)
  await page.evaluate(() => (window as unknown as Hooks).whitebeat.toLapEnd(1))
  await expect.poll(async () => (await hooks(page)).racers[0].range?.step ?? '', { timeout: 25_000 }).toBe('shoot')
  await expect(page.getByTestId('scope')).toHaveAttribute('data-on', '', { timeout: 5000 })
  await expect(page.getByTestId('targets').locator('i')).toHaveCount(5)
  // The reticle is live over the plate.
  await expect(page.locator('.scope .reticle')).toHaveAttribute('data-live', '')
  await expect(page.getByTestId('wind')).toContainText('Vítr')
  // Five shots: hold the breath a moment, release.
  for (let i = 0; i < 5; i++) {
    await page.keyboard.down('Space')
    await page.waitForTimeout(1100)
    await page.keyboard.up('Space')
    await page.waitForTimeout(550)
  }
  await expect.poll(async () => (await hooks(page)).racers[0].stage, { timeout: 30_000 }).toBeGreaterThanOrEqual(2)
  const after = await hooks(page)
  const hits = after.racers[0].hits
  expect(hits).toBeGreaterThanOrEqual(0)
  expect(hits).toBeLessThanOrEqual(5)
  // Misses mean a penalty loop with its flags; a clean bout skips it.
  if (hits < 5) await expect(page.getByTestId('penalty')).toBeVisible()
  // Jump to the end of the race: the results show time, place, hits and coins.
  await page.evaluate(() => {
    const w = (window as unknown as Hooks).whitebeat
    w.fastForward(20)
    w.toLapEnd(3)
  })
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('result-time')).toHaveText(/^\d+:\d\d\.\d$/)
  await expect(page.getByTestId('result-place')).toContainText('z 6')
  await expect(page.getByTestId('result-hits')).toHaveText(/\/10$/)
  await expect(page.getByTestId('result-coins')).toHaveText(/^\+\d+$/)
  await page.getByTestId('again').click()
  await expect(page.getByTestId('results')).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as Hooks).whitebeat.mode())).toBe('race')
  expect(errors).toEqual([])
})

test('pause → settings → back → continue; settings are saved; quit to menu asks first', async ({ page }) => {
  const errors = watchErrors(page)
  await page.addInitScript(() => localStorage.clear())
  await page.goto('/?test&lang=en&seed=5&q=0&notutorial')
  await page.getByTestId('play').click()
  await expect.poll(async () => (await hooks(page)).clock, { timeout: 25_000 }).toBeGreaterThan(0.2)
  // The round pause button opens the pause menu; the race stops.
  await page.getByTestId('pause-button').click()
  await expect(page.getByTestId('pause')).toBeVisible()
  const frozen = (await hooks(page)).clock
  await page.waitForTimeout(400)
  expect((await hooks(page)).clock).toBe(frozen)
  // Settings from the pause menu, a change, then back to the pause menu.
  await page.getByTestId('pause-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await page.getByTestId('set-graphics-low').click()
  await expect(page.getByTestId('set-graphics-low')).toHaveAttribute('aria-checked', 'true')
  await page.getByTestId('set-hints').click()
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('whitebeat.v1') ?? '{}'))
  expect(saved.graphics).toBe('low')
  expect(saved.hints).toBe(false)
  await page.getByTestId('back').click()
  await expect(page.getByTestId('pause')).toBeVisible()
  await page.getByTestId('resume').click()
  await expect(page.getByTestId('pause')).toHaveCount(0)
  await expect.poll(async () => (await hooks(page)).clock, { timeout: 10_000 }).toBeGreaterThan(frozen)
  // Esc pauses; quitting asks first: Cancel returns to the pause menu, Quit goes to the title.
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause')).toBeVisible()
  await page.getByTestId('quit').click()
  await expect(page.getByTestId('confirm')).toBeVisible()
  await page.getByTestId('confirm-no').click()
  await expect(page.getByTestId('pause')).toBeVisible()
  await page.getByTestId('quit').click()
  await page.getByTestId('confirm-yes').click()
  await expect(page.getByTestId('title')).toBeVisible()
  expect(await page.evaluate(() => (window as unknown as Hooks).whitebeat.mode())).toBe('title')
  // The title's gear opens settings; back returns to the title.
  await page.getByTestId('settings-gear').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await page.getByTestId('back').click()
  await expect(page.getByTestId('title')).toBeVisible()
  expect(errors).toEqual([])
})
