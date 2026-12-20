// Kill-criteria simulation (logic only): a human-like player races the sprint in each skiing style (auto-run,
// steering, sprint) and each shooting style, over many seeds. Prints race time, place, win share, the share of
// time sprinting, bumps, heart rate on arrival at each bout, seconds in the red, hits.
// Usage: node tools/sim.ts [seeds]
import { HEART, STEP } from '../src/game/logic/config.ts'
import { newThumb, thumbInput, type ShootStyle, type SkiStyle } from '../src/game/logic/bot.ts'
import { newRace, player, result, stepRace, type Race } from '../src/game/logic/race.ts'

const seeds = Number(process.argv[2] ?? 40)

interface Row { time: number; place: number; win: number; podium: number; down: number; bumps: number; hr1: number; hr2: number; red: number; hits: number; lap: number }

export function run(ski: SkiStyle, shoot: ShootStyle, seed: number): Row {
  const race: Race = newRace(seed)
  const thumb = newThumb(ski, shoot, seed * 31 + 1)
  const arrive: number[] = []
  let lapStart = 0
  const laps: number[] = []
  let red = 0
  for (let i = 0; i < 60 * 600 && !race.done; i++) {
    stepRace(race, thumbInput(thumb, race), STEP)
    if (player(race).motion.hr >= HEART.red) red += STEP
    for (const e of race.events) {
      if (e.type === 'stage' && e.racer === 0) {
        const me = player(race)
        if (me.stage === 1 || me.stage === 4) {
          arrive.push(me.range!.arriveHr)
          laps.push(race.clock - lapStart)
        }
        if (me.stage === 3 || me.stage === 6) lapStart = race.clock
      }
    }
    race.events.length = 0
  }
  const c = race.control
  const r = result(race)
  return { time: r.time, place: r.place, win: r.place === 1 ? 1 : 0, podium: r.place <= 3 ? 1 : 0, down: c.sprintTime / Math.max(1, c.skiTime), bumps: c.bumps, hr1: arrive[0] ?? 0, hr2: arrive[1] ?? 0, red, hits: r.hits, lap: laps[0] ?? 0 }
}

const avg = (rows: Row[], k: keyof Row) => rows.reduce((a, r) => a + r[k], 0) / rows.length
const fmt = (n: number, d = 1) => n.toFixed(d).padStart(6)
console.log(`${seeds} seeds`)
console.log('style    shoot      time  place   win%  podium%  sprint  bumps  lap1 s  hr@prone hr@stand  red s  hits')
for (const ski of ['smart', 'cruise', 'sprinter', 'idle'] as SkiStyle[]) {
  for (const shoot of ['patient', 'naive'] as ShootStyle[]) {
    if (ski === 'idle' && shoot === 'naive') continue
    const rows = Array.from({ length: seeds }, (_, i) => run(ski, shoot, i + 1))
    console.log(`${ski.padEnd(8)} ${shoot.padEnd(7)} ${fmt(avg(rows, 'time'))} ${fmt(avg(rows, 'place'))} ${fmt(avg(rows, 'win') * 100, 0)}   ${fmt(avg(rows, 'podium') * 100, 0)}   ${fmt(avg(rows, 'down') * 100, 0)} % ${fmt(avg(rows, 'bumps'), 1)}    ${fmt(avg(rows, 'lap'))}  ${fmt(avg(rows, 'hr1'), 0)}  ${fmt(avg(rows, 'hr2'), 0)}  ${fmt(avg(rows, 'red'), 0)} ${fmt(avg(rows, 'hits'))}`)
  }
}

// Shooting legibility proxy: how often does a first-timer who just taps (0.25–0.5 s after the rifle settles, no
// breath hold, no wind correction) hit, against a patient shooter (holds ~1 s, releases between beats)?
import { RANGE } from '../src/game/logic/config.ts'
import { seeded } from '../src/game/logic/rng.ts'
import { fire, newBout, stepBout, type Posture } from '../src/game/logic/shooting.ts'

function boutRate(posture: Posture, wind: number, hr: number, patient: boolean, trials = 400): number {
  const rng = seeded(99)
  let hits = 0
  for (let k = 0; k < trials; k++) {
    const b = newBout(posture, wind)
    b.breath = rng() * 10
    b.beat = rng()
    const wait = patient ? 0 : 0.25 + rng() * 0.25
    let t = 0
    for (;;) {
      t += STEP
      if (patient && t > 0.2) b.holding = true
      stepBout(b, hr, STEP, rng)
      if (!patient && t >= wait) break
      if (patient && b.held > RANGE.breath.settle && b.sinceBeat > 0.3 && b.sinceBeat < 60 / hr - 0.08) break
      if (patient && b.held > RANGE.breath.hold) break
    }
    if (patient) b.aimX = -wind * RANGE.click * RANGE[posture].wind
    if (fire(b, hr).hit) hits++
  }
  return hits / trials
}
console.log('\nfirst-shot hit rate     naive tap   patient')
for (const [posture, wind] of [['prone', 0], ['standing', 1], ['standing', 2]] as [Posture, number][]) {
  for (const hr of [130, 150, 170]) console.log(`${posture.padEnd(8)} wind ${wind} hr ${hr}    ${(boutRate(posture, wind, hr, false) * 100).toFixed(0).padStart(4)} %    ${(boutRate(posture, wind, hr, true) * 100).toFixed(0).padStart(4)} %`)
}
