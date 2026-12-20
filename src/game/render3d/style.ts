import { Color, Vector3 } from 'three'

/**
 * The look of the 3D scene in one place: a clear, cold sunny day in a mountain stadium (Petr's reference, LOG
 * 2026-12-20 "Look: the reference frame"). Colours here are scene colours (linear-lit materials); the DOM HUD's
 * colours live in tokens.css.
 */

/** Direction towards the sun: south-east and fairly high, so shadows fall back towards a camera heading east. */
export const SUN_DIR = new Vector3(0.48, 0.64, 0.6).normalize()
export const SUN_COLOUR = new Color('#fff1dc')
export const SUN_INTENSITY = 2.7
export const HEMI_SKY = new Color('#bcd2f6')
export const HEMI_GROUND = new Color('#eef2fa')
export const HEMI_INTENSITY = 1.65

export const SKY = {
  zenith: new Color('#0f45b8'),
  mid: new Color('#3d80dc'),
  horizon: new Color('#d6e6fa'),
}
/** Fog / far haze colour: the sky at the horizon. */
export const HAZE = new Color('#cfe0f6')

export const NEEDLE = new Color('#1b3a2c')
export const TRUNK = new Color('#4a3428')

/** Render quality: `high` on desktop and landscape, `low` on phones in portrait (or forced with ?q=low|high). */
export type Quality = 'high' | 'low'

export function pickQuality(search: string, width: number, height: number): Quality {
  const asked = new URLSearchParams(search).get('q')
  if (asked === 'low' || asked === 'high') return asked
  return Math.min(width, height) < 600 ? 'low' : 'high'
}
