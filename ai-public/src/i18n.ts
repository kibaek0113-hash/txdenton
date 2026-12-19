// 한국어 / English — the public build's two languages.
//
// The app starts in Korean for every existing module (so the core logic and its
// tests keep one default), and `main.ts` calls `initLangFromBrowser()` on boot:
// a language the user picked by hand (saved in localStorage) wins; otherwise the
// phone's own language decides — `ko…` is Korean, every other language is English.
//
// `L(ko, en)` is the one switch every new screen, lens line and guide uses.
// The legacy phone screen is translated through `i18n-dom.ts` on the rendered DOM.

export type Lang = 'ko' | 'en'

export const LANG_KEY = 'even-ai-public.lang.v1'

let lang: Lang = 'ko'
const listeners = new Set<(l: Lang) => void>()

/** Phone language → app language: Korean phone = Korean, anything else = English. */
export function detectLang(navigatorLanguage: string | null | undefined): Lang {
  return String(navigatorLanguage ?? '').trim().toLowerCase().startsWith('ko') ? 'ko' : 'en'
}

/** Reads a stored choice first; with none, follows the phone's language. */
export function initLang(stored: string | null | undefined, navigatorLanguage: string | null | undefined): Lang {
  lang = stored === 'ko' || stored === 'en' ? stored : detectLang(navigatorLanguage)
  return lang
}

/** Boot helper: localStorage choice, else navigator.language. Safe outside a browser. */
export function initLangFromBrowser(): Lang {
  let stored: string | null = null
  try {
    stored = typeof localStorage !== 'undefined' ? localStorage.getItem(LANG_KEY) : null
  } catch {
    stored = null
  }
  const nav = typeof navigator !== 'undefined' ? navigator.language : ''
  const found = initLang(stored, nav)
  saveLang(found)
  return found
}

export function saveLang(l: Lang): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(LANG_KEY, l)
  } catch {
    /* private mode */
  }
}

export function getLang(): Lang {
  return lang
}

export function isEn(): boolean {
  return lang === 'en'
}

export function setLang(next: Lang): void {
  if (next !== 'ko' && next !== 'en') return
  const changed = next !== lang
  lang = next
  saveLang(lang)
  if (changed) for (const cb of [...listeners]) cb(lang)
}

export function toggleLang(): Lang {
  setLang(lang === 'ko' ? 'en' : 'ko')
  return lang
}

/** The one switch: Korean when the app is Korean, English when it is English. */
export function L(ko: string, en: string): string {
  return lang === 'en' ? en : ko
}

/** Subscribe to a language change (returns an unsubscribe). */
export function onLangChange(cb: (l: Lang) => void): () => void {
  listeners.add(cb)
  return () => listeners.delete(cb)
}
