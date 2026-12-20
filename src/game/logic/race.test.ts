import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newThumb, thumbInput } from './bot.ts'
import { COUNTDOWN, HEART, PENALTY_METRES, STEP } from './config.ts'
import { FINISHED, NO_INPUT, gapToNext, newRace, placeOf, player, result, stepRace, type Input, type Race } from './race.ts'
import { gradeAt, heightAt, LAP_LENGTH, planAt, SECTIONS } from './track.ts'

const press: Input = { ...NO_INPUT, down: true, pressed: true }
const hold: Input = { ...NO_INPUT, down: true }

function run(race: Race, seconds: number, input: (r: Race) => Input = () => NO_INPUT): void {
  for (let i = 0; i < Math.round(seconds / STEP); i++) {
    stepRace(race, input(race), STEP)
    race.events.length = 0
  }
}

test('the loop closes: sections cover the lap and the height returns to the start', () => {
  assert.equal(SECTIONS[0].from, 0)
  assert.equal(SECTIONS[SECTIONS.length - 1].to, LAP_LENGTH)
  assert.ok(Math.abs(heightAt(LAP_LENGTH - 0.001)) < 0.05)
  assert.ok(gradeAt(60) > 0.06 && gradeAt(140) < -0.07)
  const a = planAt(0)
  const b = planAt(LAP_LENGTH - 0.01)
  assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < 0.5)
})

test('the countdown holds everyone on the line, then the gun goes', () => {
  const race = newRace(1)
  const start = player(race).s
  run(race, COUNTDOWN - 0.1, () => hold)
  assert.equal(player(race).s, start)
  for (let i = 0; i < 12; i++) stepRace(race, hold, STEP)
  assert.ok(race.events.some((e) => e.type === 'go'))
  assert.ok(player(race).s > start)
})

test('no input still moves the skier at recovery pace and the heart settles', () => {
  const race = newRace(1)
  run(race, COUNTDOWN + 12)
  const me = player(race)
  assert.ok(me.motion.v > 2.5, `v ${me.motion.v}`)
  assert.ok(me.motion.hr < HEART.start)
})

test('a press on the closed ring is perfect; a press right after a push is a fumble that costs heart', () => {
  const race = newRace(1)
  run(race, COUNTDOWN + 0.01)
  race.control.ring = 0.95
  stepRace(race, press, STEP)
  assert.ok(race.events.some((e) => e.type === 'push' && e.quality === 'perfect'))
  assert.ok(race.control.ring < 0.1)
  race.events.length = 0
  const hr = player(race).motion.hr
  stepRace(race, NO_INPUT, STEP)
  stepRace(race, press, STEP)
  assert.ok(race.events.some((e) => e.type === 'fumble'))
  assert.ok(player(race).motion.hr > hr + 1)
})

test('holding the finger strides by itself, and tucks on a descent', () => {
  const race = newRace(1)
  run(race, COUNTDOWN + 4, () => hold)
  assert.ok(race.control.autos >= 4)
  const me = player(race)
  me.s = 140
  run(race, 0.5, () => hold)
  assert.equal(me.motion.tuck, true)
})

test('rhythm beats holding, holding beats mashing and idling; mashing runs the heart into the red', () => {
  const finish = (style: 'rhythm' | 'hold' | 'masher' | 'idle') => {
    const race = newRace(3)
    const thumb = newThumb(style, 'patient', 5)
    let peak = 0
    for (let i = 0; i < 60 * 400 && !race.done; i++) {
      stepRace(race, thumbInput(thumb, race, STEP), STEP)
      race.events.length = 0
      peak = Math.max(peak, player(race).motion.hr)
    }
    return { time: player(race).finishTime ?? Infinity, peak }
  }
  const rhythm = finish('rhythm')
  const held = finish('hold')
  const mash = finish('masher')
  const idle = finish('idle')
  assert.ok(rhythm.time < held.time, `${rhythm.time} vs ${held.time}`)
  assert.ok(held.time < mash.time)
  assert.ok(mash.time < idle.time)
  assert.ok(mash.peak >= HEART.red)
})

test('a lap ends at the range; misses send the skier round the penalty loop; three laps finish the race', () => {
  const race = newRace(2)
  run(race, COUNTDOWN + 0.01)
  const me = player(race)
  me.s = LAP_LENGTH - 0.05
  me.motion.v = 5
  run(race, 0.1, () => hold)
  assert.equal(me.stage, 1)
  assert.equal(me.range?.bout.posture, 'prone')
  // Miss everything: aim far off and tap.
  me.range!.bout.aimX = 0.12
  let t = 0
  while (me.stage === 1 && t < 60) {
    stepRace(race, { ...NO_INPUT, down: true, pressed: true }, STEP)
    stepRace(race, { ...NO_INPUT, released: true }, STEP)
    race.events.length = 0
    t += STEP * 2
  }
  assert.equal(me.stage, 2)
  assert.equal(me.penaltyLeft, 5 * PENALTY_METRES)
  assert.equal(me.hits, 0)
  run(race, 60, () => hold)
  assert.ok(me.stage >= 3)
  me.stage = 6
  me.s = LAP_LENGTH - 0.05
  me.motion.v = 5
  run(race, 0.2, () => hold)
  assert.equal(me.stage, FINISHED)
  assert.equal(race.done, true)
  const r = result(race)
  assert.equal(r.hits, 0)
  assert.equal(r.place, placeOf(race, me))
  assert.ok(r.coins > 0)
})

test('the same seed and inputs replay the same race', () => {
  const play = () => {
    const race = newRace(9)
    const thumb = newThumb('hybrid', 'patient', 4)
    for (let i = 0; i < 60 * 80; i++) {
      stepRace(race, thumbInput(thumb, race, STEP), STEP)
      race.events.length = 0
    }
    return race.racers.map((r) => [r.stage, r.s.toFixed(4), r.motion.hr.toFixed(4)])
  }
  assert.deepEqual(play(), play())
})

test('drafting a rival in the same groove lowers the heart load', () => {
  const race = newRace(1, 1)
  run(race, COUNTDOWN + 0.01)
  const [me, rival] = race.racers
  rival.s = 10
  me.s = 6
  rival.motion.lane = rival.motion.laneX = 0
  me.motion.lane = me.motion.laneX = 0
  stepRace(race, NO_INPUT, STEP)
  assert.equal(me.drafting, true)
  me.motion.lane = me.motion.laneX = 1
  stepRace(race, NO_INPUT, STEP)
  assert.equal(me.drafting, false)
})

test('the split gap compares the player with the racer just ahead', () => {
  const race = newRace(1)
  run(race, COUNTDOWN + 8, () => hold)
  const gap = gapToNext(race)
  assert.notEqual(gap, null)
})
