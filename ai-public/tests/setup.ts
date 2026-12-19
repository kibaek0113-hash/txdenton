// tests run with the phone language pinned to Korean (the app default), so the
// existing suites keep asserting the Korean behavior. English-mode tests set
// localStorage 'even-ai-public.lang.v1' = 'en' explicitly before importing main.
try {
  Object.defineProperty(globalThis.navigator, 'language', { value: 'ko-KR', configurable: true })
} catch {
  /* node env has no navigator to patch */
}
try {
  if (typeof localStorage !== 'undefined' && !localStorage.getItem('even-ai-public.lang.v1')) {
    localStorage.setItem('even-ai-public.lang.v1', 'ko')
  }
} catch {
  /* ignore */
}
