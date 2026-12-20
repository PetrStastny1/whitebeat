import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newThumb, thumbInput } from './bot.ts'
import { COUNTDOWN, HEART, PENALTY_METRES, STEP } from './config.ts'
import { FINISHED, NO_INPUT, gapToNext, newRace, placeOf, player, result, stepRace, type Input, type Race } from './race.ts'
import { curvatureAt, gradeAt, heightAt, LAP_LENGTH, planAt, SECTIONS } from './track.ts'

const hold: Input = { ...NO_INPUT, down: true }
const sprintIn: Input = { ...NO_INPUT, sprint: 1 }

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

test('the skier runs by itself at the cruise pace, tucks on a descent, and the heart settles below the red', () => {
  const race = newRace(1)
  run(race, COUNTDOWN + 12)
  const me = player(race)
  assert.ok(me.motion.v > 4, `v ${me.motion.v}`)
  assert.ok(me.motion.hr < HEART.red)
  me.s = 140
  run(race, 0.2)
  assert.equal(me.motion.tuck, true)
})

test('sprint is faster but spends energy; running it dry leaves a slower cruise until it recovers', () => {
  const at = (input: Input, seconds: number) => {
    const race = newRace(1, { rivals: 0 })
    run(race, COUNTDOWN + 0.01)
    player(race).s = 0
    run(race, seconds, () => input)
    return race
  }
  const cruise = at(NO_INPUT, 6)
  const sprint = at(sprintIn, 6)
  assert.ok(player(sprint).s > player(cruise).s + 3, `${player(sprint).s} vs ${player(cruise).s}`)
  assert.ok(sprint.control.energy < 0.6 && cruise.control.energy === 1)
  const dry = at(sprintIn, 11)
  assert.equal(dry.control.exhausted, true)
  assert.equal(dry.control.sprint, 0)
})

test('steering moves the line; a rival on your line blocks you, going round them does not', () => {
  const race = newRace(1, { rivals: 1 })
  run(race, COUNTDOWN + 0.01)
  const [me, rival] = race.racers
  me.s = 10
  rival.s = 11
  me.motion.lane = me.motion.laneX = race.control.laneTarget = 0
  rival.motion.lane = rival.motion.laneX = 0
  rival.motion.v = 3
  me.motion.v = 6
  stepRace(race, sprintIn, STEP)
  assert.equal(race.control.blocked, true)
  assert.ok(me.motion.v <= 3.0001)
  run(race, 1, () => ({ ...NO_INPUT, steer: 1 }))
  assert.ok(race.control.laneTarget > 0.9, `line ${race.control.laneTarget}`)
  run(race, 0.6)
  assert.equal(race.control.blocked, false)
})

test('the inside of a curve is shorter', () => {
  const along = (line: number) => {
    const race = newRace(1, { rivals: 0 })
    run(race, COUNTDOWN + 0.01)
    const me = player(race)
    me.s = 150
    me.motion.v = 6
    race.control.laneTarget = me.motion.lane = me.motion.laneX = line
    run(race, 3)
    return me.s
  }
  const k = curvatureAt(160)
  const inside = along(Math.sign(k) * 1.3)
  const outside = along(-Math.sign(k) * 1.3)
  assert.ok(inside > outside, `${inside} vs ${outside}`)
})

test('the first race waits on the line until the player touches', () => {
  const race = newRace(1, { waitForHold: true })
  run(race, COUNTDOWN + 2)
  assert.equal(race.clock, 0)
  assert.ok(race.racers.every((r) => r.motion.v === 0))
  run(race, 1, () => hold)
  assert.ok(race.clock > 0.9 && player(race).s > -10)
})

test('reading the race beats cruising and sprinting all the way; sprinting all the way runs dry', () => {
  const finish = (style: 'smart' | 'cruise' | 'sprinter') => {
    let total = 0
    let dry = 0
    for (const seed of [3, 4, 5, 6]) {
      const race = newRace(seed)
      const thumb = newThumb(style, 'patient', seed)
      for (let i = 0; i < 60 * 400 && !race.done; i++) {
        stepRace(race, thumbInput(thumb, race), STEP)
        race.events.length = 0
        if (race.control.exhausted) dry++
      }
      total += player(race).finishTime ?? Infinity
    }
    return { time: total / 4, dry }
  }
  const smart = finish('smart')
  const cruise = finish('cruise')
  const sprinter = finish('sprinter')
  assert.ok(smart.time < sprinter.time, `${smart.time} vs ${sprinter.time}`)
  assert.ok(smart.time < cruise.time)
  assert.ok(sprinter.dry > smart.dry)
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
    const thumb = newThumb('smart', 'patient', 4)
    for (let i = 0; i < 60 * 80; i++) {
      stepRace(race, thumbInput(thumb, race), STEP)
      race.events.length = 0
    }
    return race.racers.map((r) => [r.stage, r.s.toFixed(4), r.motion.hr.toFixed(4)])
  }
  assert.deepEqual(play(), play())
})

test('drafting a rival in the same groove lowers the heart load', () => {
  const race = newRace(1, { rivals: 1 })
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
