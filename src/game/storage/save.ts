import type { Locale } from '../../i18n/i18n.ts'

/** Versioned save in localStorage: coins, best time, settings. */

export interface Save {
  version: 1
  coins: number
  best: number | null
  races: number
  locale: Locale | null
  sound: boolean
  /** Adaptive render quality the device settled on (3 best … 0), null until measured. */
  quality: number | null
}

const KEY = 'whitebeat.v1'
export const NEW_SAVE: Save = { version: 1, coins: 0, best: null, races: 0, locale: null, sound: true, quality: null }

export function loadSave(): Save {
  const raw = localStorage.getItem(KEY)
  if (!raw) return { ...NEW_SAVE }
  const parsed = JSON.parse(raw) as Partial<Save>
  if (parsed.version !== 1) return { ...NEW_SAVE }
  return { ...NEW_SAVE, ...parsed }
}

export function writeSave(save: Save): void {
  localStorage.setItem(KEY, JSON.stringify(save))
}
