import { BackSide, BufferGeometry, Float32BufferAttribute, Mesh, ShaderMaterial, SphereGeometry, Vector3 } from 'three'
import { fbm, GLSL_NOISE, ridged } from './noise.ts'
import { HAZE, SKY, SUN_COLOUR, SUN_DIR } from './style.ts'

/**
 * The backdrop: a clear blue sky with a few wisps of cloud, and a ring of snowy mountains round the valley. The
 * mountains are a polar height field (ridged noise, tallest to the east where the camera looks on the approach)
 * with sun shadows marched on the CPU at load and baked into a vertex attribute; snow, rock and snowy forest are
 * decided per pixel from slope, height and noise, then hazed with distance.
 */

const FINISH = `#include <tonemapping_fragment>
#include <colorspace_fragment>`

export function sky(): Mesh {
  const material = new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      sunDir: { value: SUN_DIR },
      zenith: { value: SKY.zenith },
      mid: { value: SKY.mid },
      horizon: { value: SKY.horizon },
    },
    vertexShader: `varying vec3 vDir; void main() { vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`,
    fragmentShader: `uniform vec3 sunDir; uniform vec3 zenith; uniform vec3 mid; uniform vec3 horizon; varying vec3 vDir;
      ${GLSL_NOISE}
      void main() {
        vec3 d = normalize(vDir);
        float h = max(d.y, 0.0);
        vec3 col = mix(horizon, mid, smoothstep(0.0, 0.18, h));
        col = mix(col, zenith, smoothstep(0.12, 0.75, h));
        float s = max(dot(d, sunDir), 0.0);
        col += vec3(1.0, 0.95, 0.85) * (pow(s, 8.0) * 0.35 + pow(s, 64.0) * 0.6);
        col += vec3(4.0, 3.8, 3.4) * smoothstep(0.9993, 0.9997, s);
        // Wisps of high cloud, stretched along the wind.
        vec2 uv = d.xz / (d.y + 0.12);
        float n = nFbm(vec2(uv.x * 0.9 + 3.0, uv.y * 2.6) * 1.3) * 0.75 + nNoise(uv * 5.0) * 0.25;
        float cloud = smoothstep(0.5, 0.78, n) * smoothstep(0.02, 0.12, h) * (1.0 - smoothstep(0.55, 0.9, h)) * 0.8;
        col = mix(col, vec3(1.02, 1.03, 1.06) + pow(s, 6.0) * 0.4, cloud);
        col = mix(col, horizon, smoothstep(0.0, -0.08, d.y));
        gl_FragColor = vec4(col, 1.0);
        ${FINISH}
      }`,
  })
  const mesh = new Mesh(new SphereGeometry(900, 32, 16), material)
  mesh.renderOrder = -10
  mesh.frustumCulled = false
  return mesh
}

/** Centre of the mountain ring (round the stadium loop). */
const CX = 0
const CZ = -30

/** Height of the mountain ring at a world point. */
function mountainHeight(x: number, z: number): number {
  const dx = x - CX
  const dz = z - CZ
  const r = Math.hypot(dx, dz)
  const a = Math.atan2(dz, dx)
  // Foothills with forest close in, then the big range further out; tallest towards the east (+x).
  const east = 0.62 + 0.5 * Math.max(0, Math.cos(a - 0.15)) + 0.18 * Math.max(0, Math.cos(a + 1.6))
  const foot = smooth(215, 300, r) * (12 + fbm(x * 0.01, z * 0.01, 4) * 40)
  const range = smooth(380, 620, r) * east * (25 + ridged(x * 0.0042 + 7.1, z * 0.0042 + 3.3, 7) * 175)
  return foot + range - 6
}

function smooth(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

export function mountains(quality: 'high' | 'low'): Mesh {
  const segs = quality === 'high' ? 540 : 300
  const radii: number[] = []
  for (let r = 205; r < 900; ) {
    radii.push(r)
    r += 6 + (r - 205) * 0.05
  }
  const rings = radii.length
  const pos = new Float32Array((segs + 1) * rings * 3)
  const light = new Float32Array((segs + 1) * rings)
  const nrm = new Float32Array((segs + 1) * rings * 3)
  const sunFlat = new Vector3(SUN_DIR.x, 0, SUN_DIR.z).normalize()
  const tanSun = SUN_DIR.y / Math.hypot(SUN_DIR.x, SUN_DIR.z)
  const n = new Vector3()
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2
      const x = CX + Math.cos(a) * radii[j]
      const z = CZ + Math.sin(a) * radii[j]
      const h = mountainHeight(x, z)
      const k = j * (segs + 1) + i
      pos.set([x, h, z], k * 3)
      const e = 2.5
      n.set(mountainHeight(x - e, z) - mountainHeight(x + e, z), 2 * e, mountainHeight(x, z - e) - mountainHeight(x, z + e)).normalize()
      nrm.set([n.x, n.y, n.z], k * 3)
      // Shadow: march towards the sun over the height field.
      let lit = 1
      for (let t = 6; t < 420; t *= 1.18) {
        const hh = mountainHeight(x + sunFlat.x * t, z + sunFlat.z * t)
        const over = hh - (h + t * tanSun)
        if (over > 0) {
          lit = Math.max(0, lit - over / 6)
          if (lit <= 0) break
        }
      }
      light[k] = lit
    }
  }
  const idx: number[] = []
  for (let j = 0; j < rings - 1; j++) {
    for (let i = 0; i < segs; i++) {
      const a = j * (segs + 1) + i
      const b = a + segs + 1
      idx.push(a, b, a + 1, a + 1, b, b + 1)
    }
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3))
  geo.setAttribute('normal', new Float32BufferAttribute(nrm, 3))
  geo.setAttribute('light', new Float32BufferAttribute(light, 1))
  geo.setIndex(idx)
  const material = new ShaderMaterial({
    fog: false,
    uniforms: { sunDir: { value: SUN_DIR }, sunColour: { value: SUN_COLOUR }, haze: { value: HAZE } },
    vertexShader: `attribute float light; varying float vLight; varying vec3 vWorld; varying vec3 vNormal;
      void main() { vLight = light; vNormal = normal; vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform vec3 sunDir; uniform vec3 sunColour; uniform vec3 haze; varying float vLight; varying vec3 vWorld; varying vec3 vNormal;
      ${GLSL_NOISE}
      void main() {
        vec3 nrm = normalize(vNormal);
        vec2 p = vWorld.xz;
        float big = nFbm(p * 0.02);
        float fine = nNoise(p * 0.35) * 0.6 + nNoise(p * 1.1) * 0.4;
        // Gullies: streaks down the fall line break the snow on steep faces.
        vec2 fall = normalize(nrm.xz + 1e-4);
        float gully = nNoise(vec2(dot(p, vec2(-fall.y, fall.x)) * 0.25, dot(p, fall) * 0.03));
        float h = vWorld.y;
        float snowLine = 0.74 - smoothstep(40.0, 160.0, h) * 0.16 + (big - 0.5) * 0.35 + (gully - 0.5) * 0.12 + (fine - 0.5) * 0.12;
        float snow = smoothstep(snowLine - 0.04, snowLine + 0.04, nrm.y);
        vec3 rock = mix(vec3(0.08, 0.09, 0.11), vec3(0.22, 0.22, 0.24), fine) * (0.75 + big * 0.5);
        // Snowy forest on the foothills: dark spruce with white speckle.
        float forest = (1.0 - smoothstep(38.0, 62.0, h + (big - 0.5) * 30.0)) * smoothstep(0.55, 0.7, nrm.y);
        float speck = step(0.55, nNoise(p * 1.9));
        vec3 trees = mix(vec3(0.03, 0.07, 0.06), vec3(0.62, 0.68, 0.75), speck * 0.75);
        vec3 albedo = mix(rock, vec3(0.92, 0.95, 1.0), snow);
        albedo = mix(albedo, trees, forest);
        float sun = max(dot(nrm, sunDir), 0.0) * vLight;
        vec3 sky = vec3(0.42, 0.55, 0.85) * (0.55 + 0.35 * nrm.y);
        vec3 col = albedo * (sunColour * sun * 1.75 + sky);
        float dist = length(vWorld - cameraPosition);
        float fogAmt = 1.0 - exp(-dist * 0.0013);
        fogAmt *= mix(1.0, 0.55, smoothstep(0.0, 160.0, h));
        col = mix(col, haze * 1.05, clamp(fogAmt, 0.0, 0.85));
        gl_FragColor = vec4(col, 1.0);
        ${FINISH}
      }`,
  })
  const mesh = new Mesh(geo, material)
  mesh.frustumCulled = false
  mesh.renderOrder = -5
  return mesh
}
