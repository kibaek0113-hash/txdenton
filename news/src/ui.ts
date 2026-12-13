// 폰 화면: 카테고리, 기사 목록, 안경에 띄운 기사, 이어폰, 설정, 안경 미리보기.

import { getTextWidth } from '@evenrealities/pretext'
import { bodyGeometry } from './glasses'
import { formatWhen, summaryLines, type NewsCat } from './news'
import type { NewsItem } from './rss'
import { CATS } from './news'
import { clampTtsRate, DEFAULT_TTS_RATE, type Settings } from './settings'
import { NO_SPEECH_TEXT, koreanVoice, speechAvailable } from './tts'
import type { AiProvider, KeyCheck } from './summary'
import type { PostResult } from './webhook'

export type StatusKind = 'idle' | 'busy' | 'ok' | 'error'

export interface UiHandlers {
  /** 카테고리 버튼. */
  onCat: (cat: NewsCat) => void
  /** 🔄 새로고침 (캐시 무시). */
  onRefresh: () => void
  /** 기사 카드 → 안경에 띄우기. */
  onOpen: (index: number) => void
  /** 🔊 듣기. index 가 없으면 지금 안경의 기사. */
  onRead: (index?: number) => void
  onStop: () => void
  onTtsTest: () => void
  onPrefs: (patch: Partial<Settings>) => void
  onSave: (next: Settings) => void
  onCheckRelay: (url: string) => void
  onCheckAi: (provider: AiProvider, key: string, model: string) => void
}

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T

let handlers: UiHandlers
let current: Settings
let items: NewsItem[] = []
/** 안경에 떠 있는 기사 링크(카드 강조용). */
let shownLink = ''
let reading = false

/** 지금 읽는 중인가(버튼 상태가 이 값을 따른다). */
export function isReadingUi(): boolean {
  return reading
}

export function mountUi(settings: Settings, isReal: boolean, h: UiHandlers): void {
  handlers = h
  current = settings

  if (!isReal) {
    $('#preview-note').hidden = false
    $<HTMLDetailsElement>('#lens-box').open = true
  }
  fillForm(settings)
  syncSettings(settings)

  for (const btn of Array.from(document.querySelectorAll<HTMLButtonElement>('.cat-btn'))) {
    btn.addEventListener('click', () => {
      const cat = btn.dataset.cat as NewsCat | undefined
      if (!cat || cat === current.cat) return
      current = { ...current, cat }
      setCatButtons(current.cat)
      handlers.onCat(cat)
    })
  }

  $('#refresh-btn').addEventListener('click', () => handlers.onRefresh())
  $('#read-btn').addEventListener('click', () => handlers.onRead())
  $('#stop-btn').addEventListener('click', () => handlers.onStop())
  $('#tts-stop-btn').addEventListener('click', () => handlers.onStop())
  $('#tts-test-btn').addEventListener('click', () => handlers.onTtsTest())

  const rate = $<HTMLInputElement>('#set-tts-rate')
  rate.addEventListener('change', () => {
    const value = clampTtsRate(Number(rate.value))
    current = { ...current, ttsRate: value }
    handlers.onPrefs({ ttsRate: value })
  })

  for (const toggle of Array.from(document.querySelectorAll<HTMLButtonElement>('.key-toggle'))) {
    toggle.addEventListener('click', () => {
      const id = toggle.dataset.for
      if (!id) return
      const input = document.getElementById(id) as HTMLInputElement | null
      if (!input) return
      const secret = input.type === 'password'
      input.type = secret ? 'text' : 'password'
      toggle.textContent = secret ? '숨기기' : '보기'
    })
  }

  $('#relay-check-btn').addEventListener('click', () => {
    handlers.onCheckRelay($<HTMLInputElement>('#set-relay-url').value.trim())
  })
  $('#groq-check-btn').addEventListener('click', () => {
    handlers.onCheckAi('groq', $<HTMLInputElement>('#set-groq-key').value.trim(), current.groqModel)
  })
  $('#gemini-check-btn').addEventListener('click', () => {
    handlers.onCheckAi('gemini', $<HTMLInputElement>('#set-gemini-key').value.trim(), current.geminiModel)
  })

  $('#settings-form').addEventListener('submit', (e) => {
    e.preventDefault()
    handlers.onSave({
      ...current,
      cat: current.cat,
      relayUrl: $<HTMLInputElement>('#set-relay-url').value.trim(),
      ttsWebhookUrl: $<HTMLInputElement>('#set-tts-webhook').value.trim(),
      aiEngine: $<HTMLSelectElement>('#set-ai-engine').value as Settings['aiEngine'],
      groqKey: $<HTMLInputElement>('#set-groq-key').value.trim(),
      geminiKey: $<HTMLInputElement>('#set-gemini-key').value.trim(),
      ttsRate: clampTtsRate(Number($<HTMLInputElement>('#set-tts-rate').value)),
    })
  })

  setReading(false)
}

function fillForm(s: Settings): void {
  $<HTMLInputElement>('#set-relay-url').value = s.relayUrl
  $<HTMLInputElement>('#set-tts-webhook').value = s.ttsWebhookUrl
  $<HTMLSelectElement>('#set-ai-engine').value = s.aiEngine
  $<HTMLInputElement>('#set-groq-key').value = s.groqKey
  $<HTMLInputElement>('#set-gemini-key').value = s.geminiKey
  $<HTMLInputElement>('#set-tts-rate').value = String(s.ttsRate)
}

/** 저장된 설정이 바뀌면 폼과 스위치를 맞춘다. */
export function syncSettings(s: Settings): void {
  current = s
  setCatButtons(s.cat)
  $<HTMLInputElement>('#set-tts-rate').value = String(s.ttsRate)
  $<HTMLSelectElement>('#set-ai-engine').value = s.aiEngine
  $<HTMLInputElement>('#set-groq-key').value = s.groqKey
  $<HTMLInputElement>('#set-gemini-key').value = s.geminiKey
  showTtsAvailability(s)
}

function showTtsAvailability(s: Settings): void {
  const node = $('#tts-note')
  if (speechAvailable()) {
    node.textContent = koreanVoice()
      ? '이 화면은 폰 음성으로 읽습니다. 안경 두 번 톡과 같은 읽기입니다.'
      : '한국어 음성이 기기에 없어 기본 음성으로 읽습니다(안드로이드 설정 → 텍스트 음성 변환).'
    return
  }
  node.textContent = s.ttsWebhookUrl
    ? 'Even 앱 화면에는 음성 엔진이 없어, 아래 설정의 MacroDroid 웹훅이 이어폰으로 읽습니다.'
    : NO_SPEECH_TEXT
}

export function setStatus(kind: StatusKind, text: string): void {
  const node = $('#status')
  node.dataset.kind = kind
  node.textContent = text
}

export function setCount(text: string): void {
  $('#count').textContent = text
}

export function setCatButtons(cat: NewsCat): void {
  for (const btn of Array.from(document.querySelectorAll<HTMLButtonElement>('.cat-btn'))) {
    btn.setAttribute('aria-pressed', btn.dataset.cat === cat ? 'true' : 'false')
  }
  const info = CATS.find((c) => c.id === cat)
  $('#list-title').textContent = info ? info.label : '헤드라인'
}

export function setFetchedNote(text: string, kind?: 'ok' | 'error'): void {
  const node = $('#fetched-note')
  node.textContent = text
  if (kind) node.dataset.kind = kind
  else delete node.dataset.kind
}

export function setVia(text: string, kind?: 'on' | 'warn'): void {
  const node = $('#via-note')
  node.textContent = text
  if (kind) node.dataset.kind = kind
  else delete node.dataset.kind
}

/** 기사 목록 카드. 누르면 안경에 뜨고, 🔊 은 그 기사를 읽는다. */
export function renderList(next: NewsItem[], selected: number, link = ''): void {
  items = next.slice()
  shownLink = link || shownLink
  const box = $('#news-list')
  box.textContent = ''
  if (!items.length) {
    const p = document.createElement('p')
    p.className = 'empty'
    p.textContent = '아직 기사가 없습니다. “🔄 새로고침”을 눌러 주세요.'
    box.appendChild(p)
    setCount('0건')
    return
  }
  items.forEach((item, i) => {
    const card = document.createElement('div')
    card.className = 'news-item'
    card.setAttribute('role', 'button')
    card.tabIndex = 0
    if (item.link === shownLink) card.setAttribute('aria-current', 'true')

    const head = document.createElement('div')
    head.className = 'head'
    const num = document.createElement('span')
    num.className = 'num'
    num.textContent = i < 5 ? `${i + 1}.` : `${i + 1}`
    const title = document.createElement('span')
    title.className = 'title'
    title.textContent = item.title
    head.append(num, title)

    const meta = document.createElement('div')
    meta.className = 'meta'
    meta.textContent = [item.source, formatWhen(item.publishedAt), summaryLines(item).length ? `핵심 ${summaryLines(item).length}줄` : '한 곳 보도']
      .filter(Boolean)
      .join(' · ')

    const actions = document.createElement('div')
    actions.className = 'actions'
    const read = document.createElement('button')
    read.type = 'button'
    read.className = 'ghost'
    read.textContent = '🔊 듣기'
    read.addEventListener('click', (e) => {
      e.stopPropagation()
      handlers.onRead(i)
    })
    const open = document.createElement('a')
    open.className = 'btn ghost'
    open.href = item.link
    open.target = '_blank'
    open.rel = 'noopener noreferrer'
    open.textContent = '원문 보기'
    open.addEventListener('click', (e) => e.stopPropagation())
    actions.append(read, open)

    const openIt = () => handlers.onOpen(i)
    card.addEventListener('click', openIt)
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        openIt()
      }
    })

    card.append(head, meta, actions)
    box.appendChild(card)
  })
  setCount(`${items.length}건`)
  const at = Math.min(items.length, Math.max(1, selected + 1))
  setStatus('ok', `준비됨 · ${items.length}건 · 안경 ${at}번째`)
}

/** 안경에 띄운 기사 카드. lines 는 화면에 보여 줄 3줄(또는 AI 요약). */
export function showArticle(
  item: NewsItem,
  lines: string[],
  opts: { ai: boolean; note?: string; meta?: string; index?: number } = { ai: false },
): void {
  const card = $('#article-card')
  card.hidden = false
  shownLink = item.link
  $('#article-title').textContent = item.title
  $('#article-meta').textContent = opts.meta ?? [item.source, formatWhen(item.publishedAt)].filter(Boolean).join(' · ')
  const list = $('#article-lines')
  list.textContent = ''
  const shown = lines.length ? lines : ['이 기사는 아직 한 곳만 보도했습니다. 원문을 열어 보세요.']
  shown.forEach((line) => {
    const li = document.createElement('li')
    if (opts.ai) li.className = 'ai'
    li.textContent = line
    list.appendChild(li)
  })
  const note = $('#article-note')
  note.textContent = opts.note ?? ''
  if (opts.note) note.dataset.kind = 'ok'
  else delete note.dataset.kind
  const link = $('#article-link') as HTMLAnchorElement
  link.href = item.link
  renderList(items, opts.index ?? 0, item.link)
}

export function clearArticle(): void {
  const card = $('#article-card')
  card.hidden = true
  shownLink = ''
  renderList(items, 0, '')
}

export function setReading(on: boolean): void {
  reading = on
  for (const id of ['#read-btn', '#tts-test-btn', '#stop-btn', '#tts-stop-btn']) {
    const btn = document.querySelector(id) as HTMLButtonElement | null
    if (!btn) continue
    const isStop = id === '#stop-btn' || id === '#tts-stop-btn'
    btn.disabled = on ? !isStop : isStop
  }
}

export function showTtsNote(text: string, ok: boolean): void {
  const node = $('#tts-note')
  node.textContent = text
  node.dataset.kind = ok ? 'ok' : 'error'
}

export function showRelayCheck(result: PostResult): void {
  const node = $('#relay-check-note')
  node.textContent = result.message ?? (result.ok ? '연결됨' : '연결하지 못했습니다.')
  node.dataset.kind = result.ok ? 'ok' : 'error'
}

export function showRelayCheckText(text: string, kind: 'ok' | 'error' | 'busy'): void {
  const node = $('#relay-check-note')
  node.textContent = text
  node.dataset.kind = kind === 'busy' ? '' : kind
}

export function showKeyCheck(provider: AiProvider, check: KeyCheck): void {
  const node = provider === 'groq' ? $('#groq-check-note') : $('#gemini-check-note')
  node.textContent = check.message
  node.dataset.kind = check.ok ? 'ok' : 'error'
}

export function showKeyCheckText(provider: AiProvider, text: string, kind: 'ok' | 'error' | 'busy'): void {
  const node = provider === 'groq' ? $('#groq-check-note') : $('#gemini-check-note')
  node.textContent = text
  node.dataset.kind = kind === 'busy' ? '' : kind
}

export function showSaveNote(text: string, kind?: 'ok' | 'error'): void {
  const node = $('#save-note')
  node.textContent = text
  if (kind) node.dataset.kind = kind
  else delete node.dataset.kind
}

/** 설정 폼이 지금 들고 있는 값(키 확인 버튼이 저장 전 값으로 확인한다). */
export function formSettings(): Settings {
  return {
    ...current,
    relayUrl: $<HTMLInputElement>('#set-relay-url').value.trim(),
    ttsWebhookUrl: $<HTMLInputElement>('#set-tts-webhook').value.trim(),
    aiEngine: $<HTMLSelectElement>('#set-ai-engine').value as Settings['aiEngine'],
    groqKey: $<HTMLInputElement>('#set-groq-key').value.trim(),
    geminiKey: $<HTMLInputElement>('#set-gemini-key').value.trim(),
  }
}

/** 안경을 그릴 때 쓰는 폭 계산(안경 폰트 기준). */
export function lensGeometry() {
  const g = bodyGeometry()
  return { maxWidth: g.maxWidth, maxLines: g.maxLines, measure: getTextWidth }
}

export function defaultRate(): number {
  return DEFAULT_TTS_RATE
}

export function openSettings(): void {
  const box = document.querySelector('#settings-box') as HTMLDetailsElement | null
  if (box) box.open = true
}
