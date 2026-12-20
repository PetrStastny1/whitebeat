import { Color, LightProbe, SphericalHarmonics3, Vector3 } from 'three'
import ENV from './environment.json'

/**
 * The look of the 3D scene in one place: a clear, cold sunny day in a mountain stadium (Petr's reference, LOG
 * 2026-12-20 "Look: the reference frame"). Colours here are scene colours (linear-lit materials); the DOM HUD's
 * colours live in tokens.css.
 */

/**
 * Direction towards the sun: from the HDRI (Poly Haven "Horn-Koppe snow", tools/assets.py), a low winter sun at
 * 28°, turned to the south-east so shadows fall back across the course towards a camera heading east.
 */
export const SUN_DIR = new Vector3(...(ENV.sunDir as [number, number, number])).normalize()
export const SUN_COLOUR = new Color('#fff3e2')
export const SUN_INTENSITY = 3.4

/** Sky light: the HDRI's irradiance (sun taken out) as a light probe. Shade on snow comes out blue from it. */
export const SKY_LIGHT = 2.0
/** How much of the HDRI sky's blue is kept in the shade (1 = all of it; the deep winter sky reads too violet). */
const SKY_SATURATION = 0.75
export function skyProbe(): LightProbe {
  const sh = new SphericalHarmonics3()
  ENV.sh.forEach((c, i) => {
    const l = c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722
    sh.coefficients[i].set(l + (c[0] - l) * SKY_SATURATION, l + (c[1] - l) * SKY_SATURATION, l + (c[2] - l) * SKY_SATURATION)
  })
  return new LightProbe(sh, SKY_LIGHT)
}

export const SKY = {
  zenith: new Color('#0f45b8'),
  mid: new Color('#3d80dc'),
  horizon: new Color('#d6e6fa'),
}
/** Fog / far haze colour: the valley haze at the foot of the mountain panorama. */
export const HAZE = new Color('#c6d3e6')
/** Linear depth haze (m): the forest walls stay crisp, the far treeline rings go soft and blue. */
export const FOG = { near: 45, far: 520 }

export const NEEDLE = new Color('#1b3a2c')
export const TRUNK = new Color('#4a3428')

/** Render quality: `high` on desktop and landscape, `low` on phones in portrait (or forced with ?q=low|high). */
export type Quality = 'high' | 'low'

export function pickQuality(search: string, width: number, height: number): Quality {
  const asked = new URLSearchParams(search).get('q')
  if (asked === 'low' || asked === 'high') return asked
  return Math.min(width, height) < 600 ? 'low' : 'high'
}
