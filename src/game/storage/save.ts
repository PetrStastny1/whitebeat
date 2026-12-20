import type { Locale } from '../../i18n/i18n.ts'

/** Versioned save in localStorage: coins, best time, settings. New fields fill from defaults on load. */

/** Graphics: Auto adapts (best first, steps down while slow); the others pin a level. */
export type GraphicsSetting = 'auto' | 'low' | 'medium' | 'high'
export const GRAPHICS_LEVEL: Record<Exclude<GraphicsSetting, 'auto'>, number> = { low: 0, medium: 2, high: 3 }

export interface Save {
  version: 1
  coins: number
  best: number | null
  races: number
  locale: Locale | null
  sound: boolean
  /** 0 … 1. */
  music: number
  effects: number
  vibration: boolean
  /** Coach hints (the ghost hand) in the first race and in "How to play". */
  hints: boolean
  graphics: GraphicsSetting
  /** Steering: drag anywhere (swipe) or a floating joystick under the left thumb. */
  controls: 'swipe' | 'joystick'
  /** Adaptive render quality the device settled on (3 best … 0), null until measured. */
  quality: number | null
}

const KEY = 'whitebeat.v1'
export const NEW_SAVE: Save = { version: 1, coins: 0, best: null, races: 0, locale: null, sound: true, music: 0.5, effects: 0.8, vibration: true, hints: true, graphics: 'auto', controls: 'swipe', quality: null }

export function loadSave(): Save {
  const raw = localStorage.getItem(KEY)
  if (!raw) return { ...NEW_SAVE }
  try {
    const parsed = JSON.parse(raw) as Partial<Save>
    if (parsed.version !== 1) return { ...NEW_SAVE }
    return { ...NEW_SAVE, ...parsed }
  } catch {
    return { ...NEW_SAVE }
  }
}

export function writeSave(save: Save): void {
  localStorage.setItem(KEY, JSON.stringify(save))
}

/** Reset progress: coins, best, races and the tuned quality go; language and settings stay. */
export function resetProgress(save: Save): Save {
  return { ...NEW_SAVE, locale: save.locale, sound: save.sound, music: save.music, effects: save.effects, vibration: save.vibration, hints: save.hints, graphics: save.graphics, controls: save.controls }
}
