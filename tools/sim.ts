// Kill-criteria simulation (logic only): a human-like thumb races the sprint in each skiing style and each
// shooting style, over several seeds. Prints race time, place, taps per minute, share of time the finger is
// down, heart rate on arrival at each bout, hits, and the push mix.
// Usage: node tools/sim.ts [seeds]
import { STEP } from '../src/game/logic/config.ts'
import { newThumb, thumbInput, type ShootStyle, type SkiStyle } from '../src/game/logic/bot.ts'
import { newRace, player, result, stepRace, type Race } from '../src/game/logic/race.ts'

const seeds = Number(process.argv[2] ?? 12)

interface Row { time: number; place: number; tpm: number; down: number; hr1: number; hr2: number; hits: number; perfect: number; lap: number; skiSec: number; rangeSec: number }

function run(ski: SkiStyle, shoot: ShootStyle, seed: number, sd = 0.045): Row {
  const race: Race = newRace(seed)
  const thumb = newThumb(ski, shoot, seed * 31 + 1, sd)
  const arrive: number[] = []
  let lapStart = 0
  const laps: number[] = []
  let rangeSec = 0
  for (let i = 0; i < 60 * 600 && !race.done; i++) {
    stepRace(race, thumbInput(thumb, race, STEP), STEP)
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
    if (player(race).range) rangeSec += STEP
    race.events.length = 0
  }
  const c = race.control
  const r = result(race)
  const pushes = c.perfect + c.good + c.early + c.autos
  return { time: r.time, place: r.place, tpm: (c.presses / c.skiTime) * 60, down: c.downTime / (c.skiTime + rangeSec), hr1: arrive[0] ?? 0, hr2: arrive[1] ?? 0, hits: r.hits, perfect: pushes ? c.perfect / pushes : 0, lap: laps[0] ?? 0, skiSec: c.skiTime, rangeSec }
}

const avg = (rows: Row[], k: keyof Row) => rows.reduce((a, r) => a + r[k], 0) / rows.length
const fmt = (n: number, d = 1) => n.toFixed(d).padStart(6)
console.log('style            shoot    time  place  taps/min  finger-down  lap1 s  hr@prone hr@stand  hits  perfect%  ski s range s')
for (const ski of ['rhythm', 'hybrid', 'hold', 'masher', 'idle'] as SkiStyle[]) {
  for (const shoot of ['patient', 'naive'] as ShootStyle[]) {
    if (ski !== 'hybrid' && ski !== 'hold' && shoot === 'naive') continue
    const rows = Array.from({ length: seeds }, (_, i) => run(ski, shoot, i + 1))
    console.log(`${ski.padEnd(16)} ${shoot.padEnd(7)} ${fmt(avg(rows, 'time'))} ${fmt(avg(rows, 'place'))} ${fmt(avg(rows, 'tpm'), 0)}     ${fmt(avg(rows, 'down') * 100, 0)} %    ${fmt(avg(rows, 'lap'))}  ${fmt(avg(rows, 'hr1'), 0)}  ${fmt(avg(rows, 'hr2'), 0)}  ${fmt(avg(rows, 'hits'))}  ${fmt(avg(rows, 'perfect') * 100, 0)}  ${fmt(avg(rows, 'skiSec'), 0)} ${fmt(avg(rows, 'rangeSec'), 0)}`)
  }
}
// Timing skill: a sloppier thumb in the rhythm style.
for (const sd of [0.03, 0.06, 0.09]) {
  const rows = Array.from({ length: seeds }, (_, i) => run('rhythm', 'patient', i + 1, sd))
  console.log(`rhythm sd ${String(sd * 1000).padStart(2)}ms   patient ${fmt(avg(rows, 'time'))} ${fmt(avg(rows, 'place'))} ${fmt(avg(rows, 'tpm'), 0)}  perfect ${fmt(avg(rows, 'perfect') * 100, 0)} %`)
}
