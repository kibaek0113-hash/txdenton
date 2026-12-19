// DOM 번역기 — 폰 화면의 정적·동적 문구를 한국어 ↔ English 로 즉시 바꾼다.
//
// 기존 Even AI Voice의 화면 함수(ui.ts)는 한국어 문자열을 그대로 만들고, 이 모듈이
// 화면에 그려진 텍스트 노드와 속성(placeholder·title·aria-label·alt)을 사전
// (`i18n-dict.ts`)으로 바꾼다. 처음 English 로 바꿀 때 원래 한국어를 기억해 두어
// 다시 한국어로 되돌릴 수 있고, English 인 동안 새로 그려지는 문구는
// MutationObserver 가 같은 사전으로 따라가며 바꾼다.

import { getLang, type Lang } from './i18n'
import { EN_RULES, EN_TEXT } from './i18n-dict'

const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'CODE'])

/** 속성(placeholder·title·aria-label·alt) 번역. */
export const EN_ATTR: Record<string, string> = {
  'Language: 한국어 / English': 'Language: 한국어 / English',
  '안경(Even Hub) 연결 상태': 'Even Hub glasses connection',
  '모드와 설정': 'Modes and settings',
  'API 키 · 모델 · 목소리 설정으로 바로 가기': 'Go to API keys · models · voice settings',
  '질문 말하기': 'Ask a question',
  '말하기 어려우면 여기에 적어도 돼요': 'Or type your question here',
  '질문 입력': 'Question input',
  '치과 서류': 'Dentist papers',
  '베트남': 'Vietnam',
  '자동 (현재 위치)': 'Auto (current location)',
  '다낭 · DAD · 도쿄 · BKK · Seoul': 'Da Nang · DAD · Tokyo · BKK · Seoul',
  '해설한 사진': 'Explained photo',
  '뉴스 분류': 'News categories',
  'Deepgram 키 (console.deepgram.com)': 'Deepgram key (console.deepgram.com)',
  '비우면 알림 토큰을 써요': 'Empty uses the notify token',
  '클릭: 항목 선택·들어가기(안경 다리 톡) · 더블클릭: 두 번 톡(뒤로·답 접기) · 휠: 위아래 고르기':
    'Click: pick a row / open it (temple tap) · Double-click: double tap (back / fold answer) · Wheel: move up and down',
  '위로 고르기': 'Move the highlight up',
  '아래로 고르기': 'Move the highlight down',
  '선택 실행': 'Run the highlighted row',
  'AIza… (aistudio.google.com/apikey)': 'AIza… (aistudio.google.com/apikey)',
  'gsk_… (console.groq.com/keys)': 'gsk_… (console.groq.com/keys)',
  'https://trigger.macrodroid.com/…': 'https://trigger.macrodroid.com/…',
  'https://txdenton.vercel.app/api/relay': 'https://txdenton.vercel.app/api/relay',
  'AIza…': 'AIza…',
}

function norm(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

let reverse: Map<string, string> | null = null

function reverseMap(): Map<string, string> {
  if (reverse) return reverse
  const counts = new Map<string, number>()
  for (const v of Object.values(EN_TEXT)) counts.set(v, (counts.get(v) ?? 0) + 1)
  const map = new Map<string, string>()
  for (const [ko, en] of Object.entries(EN_TEXT)) {
    if (counts.get(en) === 1 && en !== ko && !map.has(en)) map.set(en, ko)
  }
  reverse = map
  return map
}

/** 한국어 한 문장 → English (사전에 없으면 null). */
export function translateString(ko: string): string | null {
  const key = norm(ko)
  if (!key) return null
  if (Object.prototype.hasOwnProperty.call(EN_TEXT, key)) return EN_TEXT[key]
  for (const [re, rep] of EN_RULES) {
    if (re.test(key)) return key.replace(re, rep)
  }
  return null
}

const ORIG_TEXT = new WeakMap<Text, string>()
const ORIG_ATTR = new WeakMap<Element, Record<string, string>>()

function replaceKeepingSpace(node: Text, next: string): void {
  const raw = node.data
  const lead = (raw.match(/^\s*/) ?? [''])[0]
  const tail = (raw.match(/\s*$/) ?? [''])[0]
  const value = `${lead}${next}${tail}`
  if (value !== raw) node.data = value
}

function applyTextNode(node: Text, lang: Lang): void {
  const value = node.data
  if (!value || !value.trim()) return
  if (lang === 'en') {
    if (ORIG_TEXT.has(node)) return
    // Already English (e.g. from a previous pass): leave it.
    if (!/[가-힣]/.test(value)) return
    const out = translateString(value)
    if (out === null) return
    ORIG_TEXT.set(node, value)
    replaceKeepingSpace(node, out)
    return
  }
  // Korean: restore a remembered original, or reverse a dictionary translation.
  const orig = ORIG_TEXT.get(node)
  if (orig !== undefined) {
    if (node.data !== orig) replaceKeepingSpace(node, orig) // whitespace-normalised original harness
    ORIG_TEXT.delete(node)
    return
  }
  const key = norm(value)
  if (!/[가-힣]/.test(key)) {
    const ko = reverseMap().get(key)
    if (ko) replaceKeepingSpace(node, ko)
  }
}

function applyAttrs(el: Element, lang: Lang): void {
  const names = ['placeholder', 'title', 'aria-label', 'alt'] as const
  if (lang === 'en') {
    let saved = ORIG_ATTR.get(el)
    for (const name of names) {
      const value = el.getAttribute(name)
      if (!value || !/[가-힣]/.test(value)) continue
      const out = EN_ATTR[norm(value)] ?? translateString(value)
      if (out === null) continue
      if (!saved) {
        saved = {}
        ORIG_ATTR.set(el, saved)
      }
      if (!(name in saved)) saved[name] = value
      if (el.getAttribute(name) !== out) el.setAttribute(name, out)
    }
    return
  }
  const saved = ORIG_ATTR.get(el)
  if (!saved) {
    // Reverse for nodes rendered while in English.
    for (const name of names) {
      const value = el.getAttribute(name)
      if (!value || /[가-힣]/.test(value)) continue
      const ko = reverseMap().get(norm(value))
      if (ko) el.setAttribute(name, ko)
    }
    return
  }
  for (const [name, value] of Object.entries(saved)) {
    if (el.getAttribute(name) !== value) el.setAttribute(name, value)
  }
  ORIG_ATTR.delete(el)
}

function walk(node: Node, lang: Lang): void {
  if (node.nodeType === 3) {
    applyTextNode(node as Text, lang)
    return
  }
  if (node.nodeType !== 1) return
  const el = node as Element
  if (SKIP_TAGS.has(el.tagName)) return
  applyAttrs(el, lang)
  for (const child of Array.from(el.childNodes)) walk(child, lang)
}

let observer: MutationObserver | null = null

function ensureObserver(): void {
  if (observer || typeof MutationObserver === 'undefined' || typeof document === 'undefined' || !document.body) return
  observer = new MutationObserver((muts) => {
    if (getLang() !== 'en') return
    let attrs: Element[] = []
    for (const m of muts) {
      if (m.type === 'childList') {
        for (const n of Array.from(m.addedNodes)) walk(n, 'en')
      } else if (m.type === 'characterData') {
        applyTextNode(m.target as Text, 'en')
      } else if (m.type === 'attributes' && m.target.nodeType === 1) {
        attrs.push(m.target as Element)
      }
    }
    attrs = Array.from(new Set(attrs))
    for (const el of attrs) applyAttrs(el, 'en')
  })
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['placeholder', 'title', 'aria-label', 'alt'],
  })
}

/** 지금 언어로 화면 전체를 맞춘다 (언어를 바꿀 때마다 호출). */
export function applyI18n(): void {
  if (typeof document === 'undefined' || !document.body) return
  ensureObserver()
  walk(document.body, getLang())
}
