import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HEART, RANGE, STEP } from './config.ts'
import { seeded } from './rng.ts'
import { breathFactor, fire, heartSway, hitRadius, newBout, shotPoint, sightOffset, stepBout } from './shooting.ts'
import { heartTarget, newMotion, stepMotion, stepRest } from './skier.ts'

test('holding the breath calms the sight, then it grows again when held too long', () => {
  assert.equal(breathFactor(0), 1)
  assert.ok(breathFactor(RANGE.breath.settle) < 0.5)
  assert.equal(breathFactor(2), RANGE.breath.low)
  assert.ok(breathFactor(RANGE.breath.burst) > 1.5)
})

test('a higher heart rate sways more; standing sways more than prone', () => {
  assert.ok(heartSway(175) > heartSway(140))
  const prone = newBout('prone', 0)
  const standing = newBout('standing', 0)
  prone.breath = standing.breath = 1.2
  const p = sightOffset(prone, 160)
  const s = sightOffset(standing, 160)
  assert.ok(Math.hypot(s.x, s.y) > Math.hypot(p.x, p.y) * 2)
  assert.ok(hitRadius('standing') > hitRadius('prone'))
})

test('every heartbeat kicks the sight, and the kick settles before the next beat', () => {
  const b = newBout('standing', 0)
  b.holding = true
  const rng = seeded(1)
  let beat = false
  for (let i = 0; i < 120 && !beat; i++) beat = stepBout(b, 150, STEP, rng)
  assert.ok(beat)
  const atBeat = Math.hypot(...Object.values(sightOffset(b, 150)))
  for (let i = 0; i < 20; i++) stepBout(b, 150, STEP, rng)
  const later = Math.hypot(...Object.values(sightOffset(b, 150)))
  assert.ok(later < atBeat, `${later} < ${atBeat}`)
})

test('wind moves the shot; correcting against it brings it back', () => {
  const b = newBout('standing', 2)
  b.breath = 0
  b.held = 2
  b.sinceBeat = 5
  const off = shotPoint(b, 120)
  assert.ok(off.x > 0.02)
  b.aimX = -2 * RANGE.click * RANGE.standing.wind
  assert.ok(Math.abs(shotPoint(b, 120).x) < 0.005)
})

test('a hit flips its target white, the rifle moves on, five shots end the bout', () => {
  const b = newBout('prone', 0)
  b.held = 2
  b.sinceBeat = 5
  const first = fire(b, 100)
  assert.equal(first.hit, true)
  assert.deepEqual(b.hits, [true, false, false, false, false])
  assert.equal(b.target, 1)
  assert.ok(b.recoil > 0)
  b.aimX = 0.1
  for (let i = 0; i < 4; i++) fire(b, 100)
  assert.equal(b.shots.length, 5)
  assert.deepEqual(b.hits, [true, false, false, false, false])
})

test('the heart rises with effort, more uphill, falls when tucking and recovers on the mat', () => {
  assert.ok(heartTarget(0.07, 1, false, 1) > heartTarget(0, 1, false, 1))
  assert.ok(heartTarget(-0.08, 1, true, 1) < 100)
  const m = newMotion()
  m.effort = 1
  for (let i = 0; i < 600; i++) {
    m.effort = 1
    stepMotion(m, 0.07, STEP, 1, 1)
  }
  assert.ok(m.hr > HEART.red, `${m.hr}`)
  assert.ok(m.red > HEART.acidAfter)
  const before = m.hr
  for (let i = 0; i < 300; i++) stepRest(m, STEP)
  assert.ok(m.hr < before - 20)
})
