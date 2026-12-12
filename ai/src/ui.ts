// Phone screen: the big talk button, the question box, the answer, the earphone
// switches, the conversation so far, the keys and the lens preview.

import { getTextWidth } from '@evenrealities/pretext'
import type { Turn } from './conversation'
import { bodyGeometry } from './glasses'
import { pageTag } from './lens'
import { clampTtsRate, hasKoreanVoice, speechAvailable, NO_TTS_TEXT, type TtsTestResult } from './tts'
import { DEFAULT_SETTINGS, type Settings } from './settings'

export type StatusKind = 'idle' | 'busy' | 'ok' | 'error'
export type Phase = 'idle' | 'listening' | 'thinking' | 'answer' | 'error'
export type KeyProvider = 'groq' | 'deepgram' | 'gemini'

export interface UiAnswer {
  headline: string
  lines: string[]
  detail: string
}

export interface UiHandlers {
  /** The big button: start listening, or send what has been said. */
  onMic: () => void
  /** A typed question. */
  onAsk: (text: string) => void
  /** A switch that only changes the phone's behaviour (voice, auto-send, rate). */
  onPrefs: (patch: Partial<Settings>) => void
  /** The settings form: engines, keys, models, mic. */
  onSave: (s: Settings) => void
  onCheckKey: (provider: KeyProvider, key: string) => void
  onReplay: () => void
  onStop: () => void
  onTtsTest: () => void
  onClear: () => void
}

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T

let handlers: UiHandlers
let current: Settings = DEFAULT_SETTINGS

export function mountUi(settings: Settings, isReal: boolean, h: UiHandlers): void {
  handlers = h
  current = settings

  if (!isReal) {
    $('#preview-note').hidden = false
    $<HTMLDetailsElement>('#lens-box').open = true
  }
  fillForm(settings)
  syncSettings(settings)

  $('#mic-btn').addEventListener('click', () => handlers.onMic())

  const form = $<HTMLFormElement>('#ask-form')
  form.addEventListener('submit', (e) => {
    e.preventDefault()
    const input = $<HTMLInputElement>('#ask-input')
    const text = input.value.trim()
    if (!text) return
    input.value = ''
    handlers.onAsk(text)
  })

  $<HTMLInputElement>('#set-tts').addEventListener('change', (e) => {
    const on = (e.target as HTMLInputElement).checked
    current = { ...current, ttsOn: on }
    handlers.onPrefs({ ttsOn: on })
    if (!on) handlers.onStop()
    showTtsAvailability(current)
  })
  $<HTMLInputElement>('#set-tts-rate').addEventListener('change', (e) => {
    const rate = clampTtsRate(Number((e.target as HTMLInputElement).value))
    current = { ...current, ttsRate: rate }
    handlers.onPrefs({ ttsRate: rate })
  })
  $<HTMLInputElement>('#set-autostop').addEventListener('change', (e) => {
    const autoStop = (e.target as HTMLInputElement).checked
    current = { ...current, autoStop }
    handlers.onPrefs({ autoStop })
  })
  $<HTMLInputElement>('#set-silence').addEventListener('input', (e) => {
    const ms = Number((e.target as HTMLInputElement).value)
    $('#silence-label').textContent = silenceLabel(ms)
  })
  $<HTMLInputElement>('#set-silence').addEventListener('change', (e) => {
    const silenceMs = Number((e.target as HTMLInputElement).value)
    current = { ...current, silenceMs }
    handlers.onPrefs({ silenceMs })
  })
  $<HTMLSelectElement>('#set-mic').addEventListener('change', (e) => {
    const micSource = (e.target as HTMLSelectElement).value as Settings['micSource']
    current = { ...current, micSource }
    handlers.onPrefs({ micSource })
  })
  $<HTMLInputElement>('#set-web').addEventListener('change', (e) => {
    const web = (e.target as HTMLInputElement).checked
    current = { ...current, web }
    handlers.onPrefs({ web })
  })

  $('#replay-btn').addEventListener('click', () => handlers.onReplay())
  $('#stop-btn').addEventListener('click', () => {
    handlers.onStop()
    setTtsBusy(false)
  })
  $('#tts-test-btn').addEventListener('click', () => handlers.onTtsTest())
  $('#clear-btn').addEventListener('click', () => handlers.onClear())

  document.querySelectorAll<HTMLButtonElement>('.key-toggle').forEach((btn) =>
    btn.addEventListener('click', () => {
      const input = document.getElementById(btn.dataset.for ?? '') as HTMLInputElement | null
      if (!input) return
      input.type = input.type === 'password' ? 'text' : 'password'
    }),
  )

  $('#groq-check-btn').addEventListener('click', () =>
    handlers.onCheckKey('groq', $<HTMLInputElement>('#set-groq-key').value.trim()),
  )
  $('#deepgram-check-btn').addEventListener('click', () =>
    handlers.onCheckKey('deepgram', $<HTMLInputElement>('#set-deepgram-key').value.trim()),
  )
  $('#check-btn').addEventListener('click', () =>
    handlers.onCheckKey('gemini', $<HTMLInputElement>('#set-key').value.trim()),
  )

  $<HTMLFormElement>('#settings-form').addEventListener('submit', (e) => {
    e.preventDefault()
    const next: Settings = {
      ...current,
      stt: $<HTMLSelectElement>('#set-stt').value as Settings['stt'],
      llm: $<HTMLSelectElement>('#set-llm').value as Settings['llm'],
      groqKey: $<HTMLInputElement>('#set-groq-key').value.trim(),
      groqSttModel: $<HTMLInputElement>('#set-groq-stt').value.trim() || DEFAULT_SETTINGS.groqSttModel,
      groqChatModel: $<HTMLInputElement>('#set-groq-chat').value.trim() || DEFAULT_SETTINGS.groqChatModel,
      deepgramKey: $<HTMLInputElement>('#set-deepgram-key').value.trim(),
      deepgramModel: $<HTMLInputElement>('#set-deepgram-model').value.trim() || DEFAULT_SETTINGS.deepgramModel,
      geminiKey: $<HTMLInputElement>('#set-key').value.trim(),
      geminiModel: $<HTMLInputElement>('#set-model').value.trim() || DEFAULT_SETTINGS.geminiModel,
      micSource: $<HTMLSelectElement>('#set-mic').value as Settings['micSource'],
      web: $<HTMLInputElement>('#set-web').checked,
      autoStop: $<HTMLInputElement>('#set-autostop').checked,
      silenceMs: Number($<HTMLInputElement>('#set-silence').value),
      ttsOn: $<HTMLInputElement>('#set-tts').checked,
      ttsRate: clampTtsRate(Number($<HTMLInputElement>('#set-tts-rate').value)),
    }
    current = next
    handlers.onSave(next)
    flash('#save-note', '저장했어요.')
  })

  if (!speechAvailable()) {
    const box = $<HTMLInputElement>('#set-tts')
    box.checked = false
    box.disabled = true
    // Do not let the app act as if it will read what this screen cannot read.
    current = { ...current, ttsOn: false }
    $('#replay-btn').setAttribute('disabled', '')
    $('#tts-test-btn').setAttribute('disabled', '')
  }
  showTtsAvailability(current)
  setTtsBusy(false)
  setPhase('idle')
  setMicLevel(0)
  setHeard(null)
}

function silenceLabel(ms: number): string {
  const s = (ms / 1000).toFixed(1).replace('.0', '')
  return `말이 끝난 뒤 ${s}초 쉬면 보내기`
}

function fillForm(s: Settings): void {
  $<HTMLSelectElement>('#set-stt').value = s.stt
  $<HTMLSelectElement>('#set-llm').value = s.llm
  $<HTMLInputElement>('#set-groq-key').value = s.groqKey
  $<HTMLInputElement>('#set-groq-stt').value = s.groqSttModel
  $<HTMLInputElement>('#set-groq-chat').value = s.groqChatModel
  $<HTMLInputElement>('#set-deepgram-key').value = s.deepgramKey
  $<HTMLInputElement>('#set-deepgram-model').value = s.deepgramModel
  $<HTMLInputElement>('#set-key').value = s.geminiKey
  $<HTMLInputElement>('#set-model').value = s.geminiModel
  $<HTMLSelectElement>('#set-mic').value = s.micSource
  $<HTMLInputElement>('#set-web').checked = s.web
  $<HTMLInputElement>('#set-autostop').checked = s.autoStop
  $<HTMLInputElement>('#set-silence').value = String(s.silenceMs)
  $('#silence-label').textContent = silenceLabel(s.silenceMs)
  $<HTMLInputElement>('#set-tts').checked = s.ttsOn
  $<HTMLInputElement>('#set-tts-rate').value = String(s.ttsRate)
}

/** Reflects settings that another part of the app changed (load, save, model swap). */
export function syncSettings(s: Settings): void {
  current = s
  fillForm(s)
  showTtsAvailability(s)
}

export function setStatus(kind: StatusKind, text: string): void {
  const chip = $('#status')
  chip.dataset.kind = kind
  chip.textContent = text
}

export function setPhase(phase: Phase): void {
  const btn = $('#mic-btn')
  btn.dataset.phase = phase
  const label = $('#mic-label')
  const sub = $('#mic-sub')
  if (phase === 'listening') {
    label.textContent = '듣고 있어요'
    sub.textContent = current.autoStop
      ? '잠깐 멈추면 알아서 보내요 · 다시 누르면 바로'
      : '다 말했으면 다시 눌러 주세요'
  } else if (phase === 'thinking') {
    label.textContent = '생각하는 중…'
    sub.textContent = '잠시만요'
  } else if (phase === 'answer') {
    label.textContent = '또 물어보기'
    sub.textContent = '안경 다리를 톡 누르면 다음 장'
  } else if (phase === 'error') {
    label.textContent = '다시 말해 보기'
    sub.textContent = '문제는 위에 적어 뒀어요'
  } else {
    label.textContent = '눌러서 말하기'
    sub.textContent = '안경 다리를 톡 눌러도 돼요'
  }
  const askBtn = $<HTMLButtonElement>('#ask-btn')
  askBtn.disabled = phase === 'thinking'
}

export function setMicLevel(level: number): void {
  const pct = Math.max(0, Math.min(1, level)) * 100
  $('#meter-fill').style.width = `${pct.toFixed(1)}%`
}

/** The words being recognised, or null to hide the line. */
export function setHeard(text: string | null): void {
  const el = $('#heard')
  if (!text) {
    el.hidden = true
    el.textContent = ''
    return
  }
  el.hidden = false
  el.textContent = `“${text}”`
}

export function setAskNote(text: string, kind?: 'ok' | 'error'): void {
  const el = $('#ask-note')
  el.textContent = text
  el.dataset.kind = kind ?? ''
}

export function showAnswer(answer: UiAnswer, meta: string): void {
  const card = $('#answer-card')
  card.hidden = false
  $('#answer-title').textContent = answer.headline
  $('#answer-meta').textContent = meta
  $('#answer-meta').dataset.kind = 'on'
  const list = $('#answer-lines')
  list.replaceChildren(
    ...answer.lines.map((line) => {
      const li = document.createElement('li')
      li.textContent = line
      return li
    }),
  )
  list.hidden = !answer.lines.length
  $('#answer-detail').textContent = answer.detail
  const replay = $<HTMLButtonElement>('#replay-btn')
  replay.disabled = !speechAvailable()
  $<HTMLButtonElement>('#stop-btn').disabled = true
  $('#answer-note').textContent = !speechAvailable()
    ? '이 화면은 음성 읽기를 지원하지 않아 답변을 안경과 이 화면 글자로 보여 드립니다.'
    : current.ttsOn
      ? '이어폰으로 읽고 있어요. 안경에는 요약이 떠 있어요.'
      : '“답변을 이어폰으로 읽어 주기”를 켜면 소리로도 들을 수 있어요.'
}

export function clearAnswer(): void {
  $('#answer-card').hidden = true
  $('#answer-title').textContent = ''
  $('#answer-lines').replaceChildren()
  $('#answer-detail').textContent = ''
  $('#answer-meta').textContent = ''
  $<HTMLButtonElement>('#replay-btn').disabled = true
  $<HTMLButtonElement>('#stop-btn').disabled = true
}

/** Running/stopped voice state for the replay and stop buttons. */
export function setTtsBusy(speaking: boolean): void {
  const replay = $<HTMLButtonElement>('#replay-btn')
  const stop = $<HTMLButtonElement>('#stop-btn')
  const hasAnswer = !$('#answer-card').hidden
  replay.disabled = speaking || !hasAnswer || !speechAvailable()
  stop.disabled = !speaking || !speechAvailable()
  replay.textContent = speaking ? '🔊 읽는 중…' : '🔊 다시 듣기'
}

export function showTtsAvailability(s: Settings): void {
  const el = $('#tts-note')
  if (!speechAvailable()) {
    // A limit of the screen, said without a red alarm and without blaming the
    // wearer for being in the Even app when they already are.
    el.textContent = NO_TTS_TEXT
    el.dataset.kind = ''
    return
  }
  el.dataset.kind = ''
  if (!s.ttsOn) {
    el.textContent = '지금은 답변을 소리로 읽지 않아요. 위의 “다시 듣기”로 한 번씩 들을 수 있어요.'
    return
  }
  el.textContent = hasKoreanVoice()
    ? '안경에는 짧은 답, 이어폰에는 말하듯이 읽어 드려요. 블루투스 이어폰을 끼우면 바로 들립니다.'
    : '한국어 음성이 없어 기본 음성으로 읽어요. 안드로이드 설정 → 언어 및 입력 → 텍스트 음성 변환에서 한국어 음성을 설치할 수 있어요.'
}

export function showTtsTest(result: TtsTestResult): void {
  const el = $('#tts-note')
  el.textContent = result.message
  el.dataset.kind = result.ok ? 'ok' : 'error'
}

/** The conversation so far, oldest first. */
export function renderLog(turns: readonly Turn[]): void {
  const box = $('#log')
  if (!turns.length) {
    const p = document.createElement('p')
    p.className = 'empty'
    p.textContent = '아직 대화가 없어요. 안경 다리를 톡 누르고 말해 보세요.'
    box.replaceChildren(p)
    return
  }
  const frag = document.createDocumentFragment()
  for (const turn of turns) {
    const div = document.createElement('div')
    div.className = `turn ${turn.role}`
    div.textContent = turn.text
    if (turn.role === 'assistant' && turn.meta) {
      const meta = document.createElement('span')
      meta.className = 'turn-meta'
      meta.textContent = turn.meta
      div.append(meta)
    }
    frag.append(div)
  }
  box.replaceChildren(frag)
  box.scrollTop = box.scrollHeight
}

export function showKeyCheck(provider: KeyProvider, text: string, kind: 'ok' | 'error' | 'busy'): void {
  const el = $(
    provider === 'groq' ? '#groq-check-note' : provider === 'deepgram' ? '#deepgram-check-note' : '#check-note',
  )
  el.textContent = text
  el.dataset.kind = kind === 'ok' ? 'ok' : kind === 'error' ? 'error' : ''
}

/** Keeps the settings box honest when the key check found a better model. */
export function showGroqChatModel(model: string): void {
  if (!model) return
  current = { ...current, groqChatModel: model }
  $<HTMLInputElement>('#set-groq-chat').value = model
}

function flash(sel: string, text: string): void {
  const el = $(sel)
  el.textContent = text
  setTimeout(() => {
    if (el.textContent === text) el.textContent = ''
  }, 3000)
}

/** Draws the current lens page in the preview box (browser/mirror view). */
export function previewLens(status: string, body: string): void {
  const s = document.querySelector('#lens-preview .lens-status')
  const b = document.querySelector('#lens-preview .lens-body')
  if (s) s.textContent = status
  if (b) b.textContent = body
}

/** Lens geometry the page builder needs (same numbers the glasses use). */
export function lensGeometry() {
  const g = bodyGeometry()
  return { maxWidth: g.maxWidth, maxLines: g.maxLines, measure: getTextWidth }
}

/** The page indicator the status bar shows, e.g. "2/3". */
export function lensPageTag(index: number, count: number): string {
  return pageTag(index, count)
}

/** Opens the settings box (used when a key is missing). */
export function openSettings(): void {
  const box = $<HTMLDetailsElement>('#settings-box')
  if (box) box.open = true
}
