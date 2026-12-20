// Dev-only page (rig.html): the athlete in each procedural pose, for checking bone directions.
import { AmbientLight, Color, DirectionalLight, GridHelper, PerspectiveCamera, Scene, WebGLRenderer } from 'three'
import { AthleteKit, LOOKS, loadAthlete } from '../src/game/render3d/athlete.ts'
import { aimStanding, cheer, prone, stand, stride, tuck } from '../src/game/render3d/poses.ts'

const canvas = document.getElementById('c') as HTMLCanvasElement
const renderer = new WebGLRenderer({ canvas, antialias: true })
const scene = new Scene()
scene.background = new Color('#9fbbe6')
scene.add(new AmbientLight('#ffffff', 1.2))
const sun = new DirectionalLight('#ffffff', 2)
sun.position.set(3, 5, 4)
scene.add(sun, new GridHelper(20, 20))
const view = new URLSearchParams(location.search).get('view') ?? 'side'
const camera = new PerspectiveCamera(30, 900 / 600, 0.1, 100)
if (view === 'side') camera.position.set(13, 2.2, 0)
else camera.position.set(2, 2.5, 13)
camera.lookAt(0, 0.9, 0)
const kit = new AthleteKit(await loadAthlete('/'), 8)
const poses = [stand(0), stride(0.25, 1, 0), stride(0.75, 1, 0), tuck(0), prone(0), aimStanding(0), cheer(0)]
poses.forEach((p, i) => {
  const rig = kit.rig(LOOKS[i % LOOKS.length], i)
  rig.root.position.set(0, 0, (i - 3) * 1.6)
  if (view !== 'side') rig.root.position.set((i - 3) * 1.6, 0, 0)
  scene.add(rig.root)
  rig.pose(p, 0, Infinity)
})
renderer.render(scene, camera)
;(window as unknown as { ready: boolean }).ready = true
