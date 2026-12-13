// Phone screen: the mode picker, the two ways to take a picture, the explanation
// itself, the earphone switches, the history list, the keys and the lens preview.

import { getTextWidth } from '@evenrealities/pretext'
import { autoClearLabel, clampAutoClearSec } from './autoclear'
import { bodyGeometry } from './glasses'
import { entryModeLabel, entryTime, entryTitle, type GuideEntry } from './history'
import { pageTag } from './lens'
import { MODES, modeInfo, type GuideMode } from './modes'
import { photoToDataUrl } from './photo'
import { generateToken, normalizeWebhookUrl } from './relay'
import { clampTtsRate, DEFAULT_TTS_RATE, hasRelay, type Settings } from './settings'
import { hasKoreanVoice, speechAvailable, NO_SPEECH_TEXT } from './tts'
import type { GuideProvider } from './vision'

export type StatusKind = 'idle' | 'busy' | 'ok' | 'error'

export interface UiHandlers {
  /** A mode button: changes the docent and is saved. */
  onMode: (mode: GuideMode) => void
  /** A switch that only changes the phone's behaviour (voice, rate, start-up camera). */
  onPrefs: (patch: Partial<Settings>) => void
  /** A picture from the phone's camera app, already downscaled. */
  onPhoto: (dataUrl: string) => void
  /** Turn the live camera (and the temple shutter) on or off. */
  onLive: (on: boolean) => void
  /** The temple/ring tap while the live camera is on, or the on-screen shutter. */
  onShutter: () => void
  onReplay: () => void
  onStop: () => void
  onTtsTest: () => void
  onHistory: (entry: GuideEntry) => void
  onClearHistory: () => void
  /** 🧹 지금 안경 비우기: clears the lens only, never the phone's history. */
  onClearLens: () => void
  /** 📡 잠금없이 사진 받기: true opens the 2-minute relay window, false closes it. */
  onRelay: (on: boolean) => void
  /** 중계 서버 확인: health of the address the wearer typed. */
  onRelayCheck: (url: string, token: string) => void
  /** The settings form: engine, keys, models, relay. */
  onSave: (s: Settings) => void
  onCheckKey: (provider: GuideProvider, key: string) => void
}

/** The 📡 button's resting label (the running label carries a countdown). */
export const RELAY_BUTTON_TEXT = '📡 잠금없이 사진 받기 (2분 대기)'

export const MODE_DESC: Record<GuideMode, string> = {
  auto: '무엇이 찍혔는지 알아서 판단해 가장 알맞은 방식으로 해설합니다. 그림·건물·상품·문서 무엇이든 좋습니다.',
  art: '작가와 시대, 양식, 무엇을 먼저 볼지, 그리고 기억에 남을 이야기까지 도슨트처럼 설명합니다.',
  product: '무엇인지, 성분·영양·규격, 가격, 쓰는 법과 주의할 점, 살 만한지까지 짚어 줍니다.',
  doc: '수학·시험 문제는 답부터 단계별 풀이까지, 문서는 핵심·날짜·금액·해야 할 일을 정리합니다.',
}

const LABEL: Record<GuideProvider, string> = { groq: 'Groq', gemini: 'Gemini' }

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T

let handlers: UiHandlers
let current: Settings
let lastNarration = ''
// True when a MacroDroid webhook can speak for this WebView (which has no
// speech engine of its own).
let webhookVoice = false
// True while a line is being read (by this WebView, or by MacroDroid on its
// behalf — only the app knows which, so the buttons follow this one flag).
let reading = false

/** True when a narration can be made audible at all on this screen. */
function canVoice(): boolean {
  return speechAvailable() || webhookVoice
}

export function mountUi(settings: Settings, isReal: boolean, h: UiHandlers): void {
  handlers = h
  current = settings
  lastNarration = ''
  webhookVoice = !!normalizeWebhookUrl(settings.ttsWebhookUrl)

  if (!isReal) {
    $('#preview-note').hidden = false
    $<HTMLDetailsElement>('#lens-box').open = true
  }
  fillForm(settings)
  syncSettings(settings)

  for (const m of MODES) {
    $(`#mode-${m.id}`).addEventListener('click', () => {
      if (current.mode === m.id) return
      current = { ...current, mode: m.id }
      setModeButtons(current.mode)
      handlers.onMode(current.mode)
    })
  }

  wirePhotoInput('#photo-btn', '#photo-input')
  wirePhotoInput('#album-btn', '#album-input')

  $('#live-btn').addEventListener('click', () => handlers.onLive(true))
  $('#live-off-btn').addEventListener('click', () => handlers.onLive(false))
  $('#shutter-btn').addEventListener('click', () => handlers.onShutter())

  $<HTMLInputElement>('#set-tts').addEventListener('change', (e) => {
    const on = (e.target as HTMLInputElement).checked
    current = { ...current, ttsOn: on }
    showTtsAvailability(current)
    handlers.onPrefs({ ttsOn: on })
    if (!on) handlers.onStop()
  })
  $<HTMLInputElement>('#set-tts-rate').addEventListener('change', (e) => {
    const rate = clampTtsRate(Number((e.target as HTMLInputElement).value))
    current = { ...current, ttsRate: rate }
    handlers.onPrefs({ ttsRate: rate })
  })
  $('#replay-btn').addEventListener('click', () => handlers.onReplay())
  $('#stop-btn').addEventListener('click', () => {
    handlers.onStop()
    setTtsBusy(false)
  })
  $('#tts-test-btn').addEventListener('click', () => handlers.onTtsTest())
  $('#clear-btn').addEventListener('click', () => handlers.onClearHistory())

  $('#clear-lens-btn').addEventListener('click', () => handlers.onClearLens())
  $('#relay-btn').addEventListener('click', () => {
    const btn = $<HTMLButtonElement>('#relay-btn')
    handlers.onRelay(btn.dataset.on !== 'true')
  })
  $('#relay-check-btn').addEventListener('click', () =>
    handlers.onRelayCheck(
      $<HTMLInputElement>('#set-relay-url').value.trim(),
      $<HTMLInputElement>('#set-relay-token').value.trim(),
    ),
  )
  // A made-up token is still a secret: the field holds it, and the phone saves
  // it straight away so the wearer cannot walk off without the room name.
  $('#relay-token-gen').addEventListener('click', () => {
    const token = generateToken()
    $<HTMLInputElement>('#set-relay-token').value = token
    current = { ...current, relayToken: token }
    handlers.onPrefs({ relayToken: token })
    showRelayCheck('토큰을 만들었습니다. MacroDroid에도 같은 값을 넣으세요.', 'ok')
  })

  $<HTMLSelectElement>('#set-auto-clear').addEventListener('change', (e) => {
    const sec = clampAutoClearSec(Number((e.target as HTMLSelectElement).value))
    current = { ...current, autoClearSec: sec }
    handlers.onPrefs({ autoClearSec: sec })
    setAutoClearNote(sec)
  })

  // 먼저 쓸 엔진 (1.0.6): saved as it changes, so the next photo uses it.
  $<HTMLSelectElement>('#set-priority').addEventListener('change', (e) => {
    const priority = (e.target as HTMLSelectElement).value === 'groq' ? 'groq' : 'gemini'
    current = { ...current, priority }
    handlers.onPrefs({ priority })
    setPriorityNote(current)
  })

  document.querySelectorAll<HTMLButtonElement>('.key-toggle').forEach((btn) =>
    btn.addEventListener('click', () => {
      const input = document.getElementById(btn.dataset.for ?? '') as HTMLInputElement
      input.type = input.type === 'password' ? 'text' : 'password'
    }),
  )

  // The check reports the model the account actually offers and the app keeps
  // it, so the saved model box is not sent here.
  $('#groq-check-btn').addEventListener('click', () =>
    handlers.onCheckKey('groq', $<HTMLInputElement>('#set-groq-key').value.trim()),
  )
  $('#check-btn').addEventListener('click', () =>
    handlers.onCheckKey('gemini', $<HTMLInputElement>('#set-key').value.trim()),
  )

  $<HTMLInputElement>('#set-live-default').addEventListener('change', (e) => {
    const capture = (e.target as HTMLInputElement).checked ? 'live' : 'photo'
    current = { ...current, capture }
    handlers.onPrefs({ capture })
  })

  $('#settings-form').addEventListener('submit', (e) => {
    e.preventDefault()
    const next: Settings = {
      ...current,
      engine: $<HTMLSelectElement>('#set-engine').value as Settings['engine'],
      priority: $<HTMLSelectElement>('#set-priority').value === 'groq' ? 'groq' : 'gemini',
      groqKey: $<HTMLInputElement>('#set-groq-key').value.trim(),
      groqModel: modelValue('groq'),
      geminiKey: $<HTMLInputElement>('#set-key').value.trim(),
      geminiModel: modelValue('gemini'),
      capture: $<HTMLInputElement>('#set-live-default').checked ? 'live' : 'photo',
      autoClearSec: clampAutoClearSec($<HTMLSelectElement>('#set-auto-clear').value),
      relayUrl: $<HTMLInputElement>('#set-relay-url').value.trim(),
      relayToken: $<HTMLInputElement>('#set-relay-token').value.trim(),
      ttsWebhookUrl: $<HTMLInputElement>('#set-tts-webhook').value.trim(),
    }
    current = next
    handlers.onSave(next)
    flash('#save-note', '저장했습니다.')
  })

  // The voice controls follow what this screen can do: its own speech engine,
  // or MacroDroid reading through the phone. This runs again on every save, so
  // typing a webhook address into Settings unlocks 해설 자동 읽기, 소리 테스트
  // and 정지 at once — 1.0.3 left them disabled until the app was reopened.
  applyVoiceControls(current)
  // Nothing has been read yet: both voice buttons wait for an explanation.
  setTtsBusy(false)
}

/**
 * One button, one file input, the same shrink-and-explain path for both.
 *
 * The two routes exist because the hosts differ: `📷` carries
 * `capture="environment"`, which opens the phone's camera app (sharpest photo,
 * works in most WebViews), while `🖼️ 앨범에서 고르기` has no `capture` at all, so
 * the system opens the album picker and never leaves this page. The Even
 * Android WebView can drop the camera-app callback — the picked album photo
 * still arrives, which is why this second button is the one that always works.
 */
function wirePhotoInput(buttonSel: string, inputSel: string): void {
  const input = $<HTMLInputElement>(inputSel)
  const button = $(buttonSel)
  if (!input || !button) return
  button.addEventListener('click', () => input.click())
  input.addEventListener('change', () => {
    const file = input.files?.[0]
    // A second pick of the same photo must work too.
    input.value = ''
    if (!file) return
    setCaptureStatus('사진 준비 중…', 'busy')
    photoToDataUrl(file)
      .then((dataUrl) => handlers.onPhoto(dataUrl))
      .catch((e: unknown) => {
        const message = e instanceof Error ? e.message : '사진을 읽지 못했습니다.'
        setCaptureStatus('실패', 'error')
        setCaptureNote(message, 'error')
        setStatus('error', message)
      })
  })
}

function modelValue(provider: GuideProvider): string {
  return provider === 'groq'
    ? $<HTMLInputElement>('#set-groq-model').value.trim() || current.groqModel
    : $<HTMLInputElement>('#set-model').value.trim() || current.geminiModel
}

function fillForm(s: Settings): void {
  $<HTMLSelectElement>('#set-engine').value = s.engine
  $<HTMLSelectElement>('#set-priority').value = s.priority
  setPriorityNote(s)
  $<HTMLInputElement>('#set-groq-key').value = s.groqKey
  $<HTMLInputElement>('#set-groq-model').value = s.groqModel
  $<HTMLInputElement>('#set-key').value = s.geminiKey
  $<HTMLInputElement>('#set-model').value = s.geminiModel
  $<HTMLInputElement>('#set-live-default').checked = s.capture === 'live'
  $<HTMLSelectElement>('#set-auto-clear').value = String(clampAutoClearSec(s.autoClearSec))
  $<HTMLInputElement>('#set-relay-url').value = s.relayUrl
  $<HTMLInputElement>('#set-relay-token').value = s.relayToken
  $<HTMLInputElement>('#set-tts-webhook').value = s.ttsWebhookUrl
}

/** Reflects settings that other parts of the app changed (load, save, migrate). */
export function syncSettings(s: Settings): void {
  current = s
  setModeButtons(s.mode)
  $<HTMLSelectElement>('#set-priority').value = s.priority
  setPriorityNote(s)
  $<HTMLInputElement>('#set-tts-rate').value = String(s.ttsRate)
  $<HTMLInputElement>('#set-live-default').checked = s.capture === 'live'
  $<HTMLSelectElement>('#set-auto-clear').value = String(clampAutoClearSec(s.autoClearSec))
  setAutoClearNote(s.autoClearSec)
  // The relay route only exists once an address and a room name are saved.
  const relay = hasRelay(s)
  $('#relay-btn').hidden = !relay
  if (!relay) setRelayWaiting(false)
  applyVoiceControls(s)
}

/**
 * Matches the voice controls to the saved settings. The switch, 소리 테스트,
 * 다시 듣기 and 정지 exist only where a sound can be made: this WebView's own
 * engine, or a MacroDroid webhook that reads through the phone.
 */
export function applyVoiceControls(s: Settings): void {
  webhookVoice = !!normalizeWebhookUrl(s.ttsWebhookUrl)
  const voice = canVoice()
  const box = $<HTMLInputElement>('#set-tts')
  const test = $<HTMLButtonElement>('#tts-test-btn')
  box.disabled = !voice
  test.disabled = !voice
  // Never a checked switch that cannot read: with no engine and no webhook the
  // box shows off.
  box.checked = voice ? s.ttsOn : false
  syncVoiceButtons()
  showTtsAvailability(s)
}

/** 다시 듣기 and 정지, said in the one place so every path agrees. */
function syncVoiceButtons(): void {
  const voice = canVoice()
  const hasLine = !!lastNarration
  const replay = $<HTMLButtonElement>('#replay-btn')
  const stop = $<HTMLButtonElement>('#stop-btn')
  replay.disabled = reading || !hasLine || !voice
  replay.textContent = reading ? '🔊 읽는 중…' : '🔊 다시 듣기'
  // MacroDroid never reports that it finished, so a line handed to it stays
  // stoppable while the result card holds it: the wearer hears the phone and
  // presses 정지. With the phone's own engine only a line being read here does.
  stop.disabled = !(voice && (reading || (webhookVoice && hasLine)))
}

export function setModeButtons(mode: GuideMode): void {
  for (const m of MODES) $(`#mode-${m.id}`).setAttribute('aria-selected', String(m.id === mode))
  $('#mode-desc').textContent = MODE_DESC[mode]
}

export function setStatus(kind: StatusKind, text: string): void {
  const chip = $('#status')
  chip.dataset.kind = kind
  chip.textContent = text
}

export function setCaptureStatus(text: string, kind: 'idle' | 'busy' | 'ok' | 'error'): void {
  const pill = $('#capture-status')
  pill.textContent = text
  pill.dataset.kind = kind === 'ok' ? 'on' : kind === 'error' ? 'off' : 'idle'
}

export function setCaptureNote(text: string, kind?: 'ok' | 'error'): void {
  const el = $('#capture-note')
  el.textContent = text
  el.dataset.kind = kind ?? ''
}

/** Shows the shot that is being explained (or hides it). */
export function showShot(dataUrl: string | null): void {
  const wrap = $('#shot-wrap')
  const img = $<HTMLImageElement>('#shot-thumb')
  if (!dataUrl) {
    wrap.hidden = true
    img.removeAttribute('src')
    return
  }
  img.src = dataUrl
  wrap.hidden = false
}

/** Opens or closes the live preview and keeps the capture buttons honest. */
export function showLive(on: boolean, note?: string): void {
  $('#live-wrap').hidden = !on
  const liveBtn = $<HTMLButtonElement>('#live-btn')
  liveBtn.textContent = on ? '👓 라이브 카메라 켜짐 · 안경 다리로 셔터' : '👓 안경 다리로 셔터 · 라이브 카메라 켜기'
  liveBtn.dataset.on = String(on)
  if (note) setCaptureNote(note)
}

/** A shutter press is in flight: stop a second one from queueing up. */
export function setShutterBusy(busy: boolean): void {
  const btn = $<HTMLButtonElement>('#shutter-btn')
  btn.disabled = busy
  btn.textContent = busy ? '해설 만드는 중…' : '📸 셔터'
}

export function showResult(entry: GuideEntry): void {
  lastNarration = entry.narration
  const card = $('#result-card')
  card.hidden = false
  $('#result-title').textContent = entryTitle(entry)
  $('#result-meta').textContent = `${entryModeLabel(entry)} · ${LABEL[entry.provider]} · ${entryTime(entry.at)}`
  $('#result-meta').dataset.kind = 'on'
  const list = $('#result-summary')
  list.replaceChildren(
    ...entry.summary.map((line) => {
      const li = document.createElement('li')
      li.textContent = line
      return li
    }),
  )
  list.hidden = !entry.summary.length
  $('#result-detail').textContent = entry.detail
  $<HTMLDetailsElement>('#detail-box').open = true
  $('#result-narration').textContent = entry.narration
  $<HTMLDetailsElement>('#narration-box').hidden = !entry.narration
  $('#result-narration-note').textContent = entry.narration
    ? !speechAvailable()
      ? webhookVoice
        ? current.ttsOn
          ? '이 해설을 MacroDroid 웹훅으로 보내 이어폰으로 읽습니다. 안경에는 위 요약이 떠 있습니다.'
          : '“해설 자동 읽기”를 켜면 이 해설을 MacroDroid 웹훅으로 보내 이어폰으로 들려드립니다.'
        : '이 화면에서는 음성 읽기가 지원되지 않아 이 해설을 글로 보여 드립니다. 안경에는 위 요약이 떠 있습니다.'
      : current.ttsOn
        ? '이 해설을 이어폰으로 읽고 있습니다. 안경에는 위 요약이 떠 있습니다.'
        : '“해설 자동 읽기”를 켜면 이 내용을 이어폰으로 들려드립니다.'
    : ''
  syncVoiceButtons()
  showShot(entry.photo || null)
}

export function clearResult(): void {
  lastNarration = ''
  $('#result-card').hidden = true
  syncVoiceButtons()
}

export function narrationText(): string {
  return lastNarration
}

/** True while the result card holds a narration the replay button can read. */
export function canReplay(): boolean {
  return !!lastNarration
}

/** Running/paused voice state for the replay and stop buttons. */
export function setTtsBusy(speaking: boolean): void {
  reading = speaking
  syncVoiceButtons()
}

/** Tells the wearer whether the voice switch can actually produce sound. */
export function showTtsAvailability(s: Settings): void {
  webhookVoice = !!normalizeWebhookUrl(s.ttsWebhookUrl)
  const el = $('#tts-note')
  if (!speechAvailable()) {
    el.dataset.kind = ''
    if (webhookVoice) {
      // The Even app's WebView has no engine, but the phone still has one and
      // MacroDroid can reach it — say which of the two is reading.
      el.textContent = s.ttsOn
        ? 'Even 앱 화면에는 음성 엔진이 없어, 해설을 MacroDroid 웹훅으로 보내 이어폰으로 읽습니다.'
        : '해설 자동 읽기가 꺼져 있습니다. 켜면 MacroDroid 웹훅으로 이어폰에 읽어 줍니다.'
      return
    }
    // Not an error the wearer caused, and not a red alarm: the Even app's
    // WebView simply has no speech engine, and the lens and the phone text
    // still carry the whole explanation.
    el.textContent = NO_SPEECH_TEXT
    return
  }
  el.dataset.kind = ''
  if (!s.ttsOn) {
    el.textContent = '자동 읽기가 꺼져 있습니다. 안경 요약만 보거나, 위의 “다시 듣기”로 한 번씩 들을 수 있습니다.'
    return
  }
  el.textContent = hasKoreanVoice()
    ? '안경에는 요약이, 이어폰에는 긴 해설이 나옵니다. 블루투스 이어폰을 끼우면 바로 들립니다.'
    : '한국어 음성이 없어 기본 음성으로 읽습니다. 안드로이드 설정 → 언어 및 입력 → 텍스트 음성 변환에서 설치할 수 있습니다.'
}

export function showTtsTest(text: string, ok: boolean): void {
  const el = $('#tts-note')
  el.textContent = text
  el.dataset.kind = ok ? 'ok' : 'error'
}

/** History list; pressing an item brings that explanation back on screen. */
export function renderHistory(list: GuideEntry[]): void {
  const box = $('#history-list')
  if (!list.length) {
    const p = document.createElement('p')
    p.className = 'empty'
    p.textContent = '아직 해설한 것이 없습니다. 무엇이든 찍어 보세요.'
    box.replaceChildren(p)
    return
  }
  const frag = document.createDocumentFragment()
  for (const entry of list) {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'hist-item'
    if (entry.photo) {
      const img = document.createElement('img')
      img.src = entry.photo
      img.alt = ''
      btn.append(img)
    }
    const text = document.createElement('div')
    text.className = 'hist-text'
    const title = document.createElement('div')
    title.className = 'hist-title'
    title.textContent = entryTitle(entry)
    const sub = document.createElement('div')
    sub.className = 'hist-sub'
    sub.textContent = `${entryModeLabel(entry)} · ${entryTime(entry.at)}`
    text.append(title, sub)
    btn.append(text)
    btn.addEventListener('click', () => handlers.onHistory(entry))
    frag.append(btn)
  }
  box.replaceChildren(frag)
}

export function showKeyCheck(provider: GuideProvider, text: string, kind: 'ok' | 'error' | 'busy'): void {
  const el = $(provider === 'groq' ? '#groq-check-note' : '#check-note')
  el.textContent = text
  el.dataset.kind = kind === 'ok' ? 'ok' : kind === 'error' ? 'error' : ''
}

/** The 📡 button while the relay window is open, with its countdown. */
export function setRelayWaiting(on: boolean, remainingMs = 0): void {
  const btn = $<HTMLButtonElement>('#relay-btn')
  btn.dataset.on = String(on)
  if (!on) {
    btn.textContent = RELAY_BUTTON_TEXT
    return
  }
  const total = Math.max(0, Math.ceil(remainingMs / 1000))
  const mm = Math.floor(total / 60)
  const ss = String(total % 60).padStart(2, '0')
  btn.textContent = `⏹ 중계 대기 중 ${mm}:${ss} · 누르면 취소`
}

/** The result of “중계 서버 확인”. */
export function showRelayCheck(text: string, kind: 'ok' | 'error' | 'busy'): void {
  const el = $('#relay-check-note')
  el.textContent = text
  el.dataset.kind = kind === 'ok' ? 'ok' : kind === 'error' ? 'error' : ''
}

/** The one-line reminder beside the “먼저 쓸 엔진” picker. */
export function setPriorityNote(s: Settings): void {
  const el = document.getElementById('priority-note')
  if (!el) return
  if (s.engine === 'gemini' || s.engine === 'groq') {
    el.textContent =
      s.engine === 'gemini'
        ? '지금은 Gemini만 씁니다. “자동”을 고르면 실패할 때 다른 엔진으로 넘어가요.'
        : '지금은 Groq만 씁니다. “자동”을 고르면 실패할 때 다른 엔진으로 넘어가요.'
    el.dataset.kind = ''
    return
  }
  const first = s.priority === 'groq' ? 'Groq' : 'Gemini'
  const other = s.priority === 'groq' ? 'Gemini' : 'Groq'
  el.textContent = `${first}로 먼저 읽고, 한도(429)·지역 차단·오류가 나면 ${other}로 자동으로 넘어가요.`
  el.dataset.kind = ''
}

/** The one-line reminder next to the auto-clear picker. */
export function setAutoClearNote(sec: number): void {
  const el = $('#auto-clear-note')
  const label = autoClearLabel(sec)
  el.textContent = clampAutoClearSec(sec) > 0 ? `${label} 뒤 비움` : '자동으로 비우지 않음'
  el.dataset.kind = ''
}

export function showGroqModel(model: string): void {
  if (!model) return
  current = { ...current, groqModel: model }
  $<HTMLInputElement>('#set-groq-model').value = model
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

export function modeTag(mode: GuideMode): string {
  return modeInfo(mode).tag
}

export function defaultRate(): number {
  return DEFAULT_TTS_RATE
}
