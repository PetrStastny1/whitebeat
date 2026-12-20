import cs from './cs.json'
import en from './en.json'

export type Locale = 'en' | 'cs'
export type Key = keyof typeof en

const TABLES: Record<Locale, Record<Key, string>> = { en, cs }
let current: Locale = 'en'

export function setLocale(locale: Locale): void {
  current = locale
  document.documentElement.lang = locale
}

export const locale = (): Locale => current

export function t(key: Key, vars: Record<string, string | number> = {}): string {
  return TABLES[current][key].replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? ''))
}

/** ?lang=… wins, then a saved choice, then the browser; English by default. */
export function pickLocale(saved: Locale | null): Locale {
  const asked = new URLSearchParams(location.search).get('lang')
  if (asked === 'en' || asked === 'cs') return asked
  if (saved) return saved
  return navigator.language.toLowerCase().startsWith('cs') ? 'cs' : 'en'
}
