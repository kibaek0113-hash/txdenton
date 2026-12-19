// Phone screen: the big talk button, the question box, the answer, the earphone
// switches, the conversation so far, the keys and the lens preview.

import { getTextWidth } from '@evenrealities/pretext'
import { autoClearLabel, clampAutoClearSec } from './autoclear'
import type { Turn } from './conversation'
import type { QuoteSnapshot } from './dashboard'
import {
  LENS_W,
  LEFT_ID,
  bodyGeometry,
  boxGeometry,
  lensContainers,
  type LensContainer,
  type LensLayout,
} from './glasses'
import {
  LEFT_ITEMS,
  LEFT_ITEM_LABELS,
  isLeftItem,
  leftItemLines,
  leftItemsValue,
  parseLeftItems,
  WORLD_ZONES,
  type LeftItem,
} from './dashleft'
import { pageTag } from './lens'
import { locationLine, macroLocationUrl, type GeoFix } from './location'
import { directionsUrl, navButtonLabel, navPlaces, type NavHere, type NavPlace } from './navigation'
import {
  DOUBLE_TAP_ACTIONS,
  TAP_ACTIONS,
  isDoubleTapAction,
  isTapAction,
  type DoubleTapAction,
  type TapAction,
} from './gestures'
import { LIVE_VOICES } from './live'
import { isMode, modeInfo, type Mode } from './modes'
import { formatWhen, itemLines, isNewsCat, newsCats, type NewsCat, type NewsItem } from './news'
import { photoTokenOf, pollUrl as photoPollUrl } from './photo'
import { firstLine, notifySummary, notifyUrl, type NotifyItem } from './notify'
import {
  DASHBOARD_MODES,
  DASHBOARD_MODE_LABELS,
  KNOWN_LABELS,
  MAX_STOCKS,
  formatPercent,
  formatPrice,
  fxLine,
  isDashboardMode,
  parseStocks,
  profitPercent,
  resolveSymbol,
  serializeStocks,
  type DashboardMode,
  type StockEntry,
} from './stocks'
import { clampTtsRate, hasKoreanVoice, speechAvailable, NO_TTS_TEXT, type TtsTestResult } from './tts'
import { DEFAULT_SETTINGS, normalizeRelayUrl, type Settings } from './settings'
import { LANGUAGE_GROUPS, LANGUAGES } from './trans/languages'
import { isTransEngine } from './trans/settings'
import type { TransLine } from './trans/session'
import { normalizeWebhookUrl } from './webhook'

export type StatusKind = 'idle' | 'busy' | 'ok' | 'error'
export type Phase = 'idle' | 'listening' | 'thinking' | 'answer' | 'error'
export type KeyProvider = 'groq' | 'deepgram' | 'gemini'

export interface UiAnswer {
  headline: string
  lines: string[]
  detail: string
  /** Places the answer named: one 길찾기 button each (1.1.3). */
  places?: NavPlace[]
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
  /** 🧹 지금 안경 비우기: empty the lens now, keeping the answer on the phone. */
  onClearLens: () => void
  /** 🔄 대쉬보드 지금 새로고침 (시세와 날씨). */
  onDashRefresh: () => void
  /** 🔑 새 알림 토큰 (a leaked URL stops working). */
  onNewNotifyToken: () => void
  /** 📍 지금 위치 확인: ask the phone's GPS and the relay once, now. */
  onLocRefresh: () => void
  /** 🗂️ A tab pressed on the phone. */
  onMode: (mode: Mode) => void
  /** 📷 사진 대기 켜기 (and 끄기). */
  onPhotoWait: () => void
  onPhotoCancel: () => void
  /** 📷 방금 찍은 사진 확인 (1.4.5): one immediate look at the relay room. */
  onPhotoCheck: () => void
  /** 📷 A photo chosen from the album. */
  onPhotoFile: (file: File) => void
  /** 📰 A category chosen, a headline tapped, the list shown, or read aloud. */
  onNews: (cat: NewsCat, opts?: { nocache?: boolean }) => void
  onNewsShow: () => void
  /** Read the list aloud, or one headline when an index is given. */
  onNewsRead: (index?: number) => void
  onNewsPick: (index: number) => void
  /** 🎵 Listen to the room for six seconds. */
  onSound: () => void
  /** 🌐 통역 시작 / 그만. */
  onTransToggle: () => void
  /** ⏸ 멈춤 / ▶ 다시 (the same as one temple tap in 통역). */
  onTransPause: () => void
  /** 🧹 통역 기록 지우기 (the phone's list only). */
  onTransClear: () => void
}

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T

let handlers: UiHandlers
let current: Settings = DEFAULT_SETTINGS
// True when a MacroDroid webhook can speak for this WebView, which has no
// speech engine of its own (the Even app's Android WebView).
let webhookVoice = false
// True while a line is being read — here, or by MacroDroid on this app's behalf.
let reading = false

/** True when the answer can be made audible at all on this screen. */
function canVoice(): boolean {
  return speechAvailable() || webhookVoice
}

export function mountUi(settings: Settings, isReal: boolean, h: UiHandlers): void {
  handlers = h
  current = settings

  if (!isReal) {
    $('#preview-note').hidden = false
    $<HTMLDetailsElement>('#lens-box').open = true
  }
  // The picker's options come from the same table the lens uses, before the form
  // is filled (a value with no option would silently become the first one).
  fillModeOptions()
  fillGestureOptions()
  fillNewsCats()
  fillWorldZones()
  fillForm(settings)
  syncSettings(settings)
  // The two new cards have something to say before the first refresh.
  showDashQuotes(parseStocks(settings.dashStocks), null)
  showNotifyList([])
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
  $<HTMLSelectElement>('#set-auto-clear').addEventListener('change', (e) => {
    const autoClearSec = clampAutoClearSec((e.target as HTMLSelectElement).value)
    current = { ...current, autoClearSec }
    setAutoClearNote(autoClearSec)
    handlers.onPrefs({ autoClearSec })
  })
  $('#clear-lens-btn').addEventListener('click', () => handlers.onClearLens())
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
  // 1.4.4: 연속 대화 — the mic opens by itself after each answer.
  $<HTMLInputElement>('#set-handsfree').addEventListener('change', (e) => {
    const handsFree = (e.target as HTMLInputElement).checked
    current = { ...current, handsFree }
    handlers.onPrefs({ handsFree })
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

  // 📈 대쉬보드: the shape, the stock rows and the city save as they are edited
  // (the list is typed on a phone, so there is no save button to forget).
  const modeSelect = $<HTMLSelectElement>('#set-dash-mode')
  modeSelect.addEventListener('change', (e) => {
    const value = (e.target as HTMLSelectElement).value
    const dashMode: DashboardMode = isDashboardMode(value) ? value : 'cols2'
    current = { ...current, dashMode }
    setDashNote(dashMode === 'off' ? '대기 화면을 비워 둬요.' : '대기 화면에 시세를 띄워요.')
    handlers.onPrefs({ dashMode })
  })
  $('#stock-add-btn').addEventListener('click', () => addStockRow())
  $<HTMLInputElement>('#set-dash-city').addEventListener('change', (e) => {
    const dashCity = (e.target as HTMLInputElement).value.trim()
    current = { ...current, dashCity }
    handlers.onPrefs({ dashCity })
  })
  // 🧩 왼쪽 칸 (1.4.6): every checkbox, the city, the memo and the D-Day save as
  // they are touched, and the lens preview above redraws from the same answer.
  $<HTMLDivElement>('#left-items').addEventListener('change', (e) => {
    const box = e.target as HTMLInputElement
    const id = box.dataset.left
    if (!isLeftItem(id)) return
    const on = parseLeftItems(current.leftItems)
    const next = box.checked ? [...on, id] : on.filter((item) => item !== id)
    const leftItems = leftItemsValue(next)
    current = { ...current, leftItems }
    syncLeftExtras(current)
    handlers.onPrefs({ leftItems })
  })
  $<HTMLSelectElement>('#set-left-world-zone').addEventListener('change', (e) => {
    const leftWorld = (e.target as HTMLSelectElement).value
    current = { ...current, leftWorld }
    handlers.onPrefs({ leftWorld })
  })
  $<HTMLInputElement>('#set-left-memo-text').addEventListener('change', (e) => {
    const leftMemo = (e.target as HTMLInputElement).value.trim()
    current = { ...current, leftMemo }
    handlers.onPrefs({ leftMemo })
  })
  $<HTMLInputElement>('#set-left-dday-label').addEventListener('change', (e) => {
    const leftDdayLabel = (e.target as HTMLInputElement).value.trim()
    current = { ...current, leftDdayLabel }
    handlers.onPrefs({ leftDdayLabel })
  })
  $<HTMLInputElement>('#set-left-dday-date').addEventListener('change', (e) => {
    const leftDdayDate = (e.target as HTMLInputElement).value.trim()
    current = { ...current, leftDdayDate }
    handlers.onPrefs({ leftDdayDate })
  })
  $('#dash-refresh-btn').addEventListener('click', () => handlers.onDashRefresh())

  // 💬 알림: the switch, how long it stays, and the secret MacroDroid posts with.
  $<HTMLInputElement>('#set-notify').addEventListener('change', (e) => {
    const notifyOn = (e.target as HTMLInputElement).checked
    current = { ...current, notifyOn }
    setNotifyNote(notifyOn ? '이 화면이 켜져 있는 동안 알림을 확인해요.' : '알림 확인을 꿨어요.')
    handlers.onPrefs({ notifyOn })
  })
  $<HTMLSelectElement>('#set-notify-sec').addEventListener('change', (e) => {
    const notifySec = Number((e.target as HTMLSelectElement).value)
    current = { ...current, notifySec }
    handlers.onPrefs({ notifySec })
  })
  $('#notify-copy-btn').addEventListener('click', () => void copyNotifyUrl())
  $('#notify-new-token-btn').addEventListener('click', () => handlers.onNewNotifyToken())

  // 📍 지금 있는 곳: the status line is filled by the app, the URL by the token.
  $('#loc-copy-btn').addEventListener('click', () => void copyLocationUrl())
  $('#loc-refresh-btn').addEventListener('click', () => handlers.onLocRefresh())

  $('#replay-btn').addEventListener('click', () => handlers.onReplay())
  $('#stop-btn').addEventListener('click', () => {
    handlers.onStop()
    setTtsBusy(false)
  })
  $('#tts-test-btn').addEventListener('click', () => handlers.onTtsTest())
  $('#clear-btn').addEventListener('click', () => handlers.onClear())

  // ── 🗂️ 네 모드 탭 (1.2.0) ─────────────────────────────────────────────
  document.querySelectorAll<HTMLButtonElement>('#mode-tabs .tab').forEach((btn) =>
    btn.addEventListener('click', () => {
      const mode = btn.dataset.mode
      if (isMode(mode)) {
        // 1.5.0: a mode tab pressed from the settings folds the box away, so the
        // highlight and what is on screen are the same thing again.
        const box = document.getElementById('settings-box') as HTMLDetailsElement | null
        if (box?.open) box.open = false
        handlers.onMode(mode)
      }
    }),
  )
  // ⚙️ 설정 탭 (1.5.0): the settings box lives under every panel, so this tab
  // jumps to it instead of making the wearer scroll past all the cards.
  document.getElementById('tab-settings')?.addEventListener('click', () => showSettings())
  const settingsBox = document.getElementById('settings-box')
  settingsBox?.addEventListener('toggle', () => {
    // Closed by hand: the highlight goes back to the tab the glasses are in.
    if (!(settingsBox as HTMLDetailsElement).open) restoreModeTab(restoredMode(current.mode))
  })

  // 📷 사진
  $('#photo-wait-btn').addEventListener('click', () => handlers.onPhotoWait())
  $('#photo-cancel-btn').addEventListener('click', () => handlers.onPhotoCancel())
  $('#photo-check-btn').addEventListener('click', () => handlers.onPhotoCheck())
  // 1.2.4: the same two, from the buttons that stay on screen however far the
  // page is scrolled — the way out when the settings and the lens preview have
  // pushed the card's own buttons off the screen.
  const quickStop = document.getElementById('photo-stop-btn')
  if (quickStop) quickStop.addEventListener('click', () => handlers.onPhotoCancel())
  const quickTop = document.getElementById('scroll-top-btn')
  if (quickTop) {
    quickTop.addEventListener('click', () => {
      if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
        window.scrollTo({ top: 0, behavior: 'smooth' })
      }
    })
  }
  if (typeof window !== 'undefined') window.addEventListener('scroll', () => syncQuickTop(), { passive: true })
  syncQuickTop()
  $('#photo-file').addEventListener('change', (e) => {
    const input = e.target as HTMLInputElement
    const file = input.files?.[0]
    input.value = ''
    if (file) handlers.onPhotoFile(file)
  })
  $('#photo-copy-btn').addEventListener('click', () => void copyInput('#photo-url', setPhotoNote))

  // 📰 뉴스
  document.querySelectorAll<HTMLButtonElement>('#news-cats button').forEach((btn) =>
    btn.addEventListener('click', () => {
      const cat = btn.dataset.cat
      if (isNewsCat(cat)) {
        setNewsCat(cat)
        handlers.onNews(cat)
      }
    }),
  )
  $('#news-lens-btn').addEventListener('click', () => handlers.onNewsShow())
  $('#news-read-btn').addEventListener('click', () => handlers.onNewsRead())
  $('#news-refresh-btn').addEventListener('click', () => {
    const cat = current.newsCat
    handlers.onNews(cat, { nocache: true })
  })

  // 🎵 소리
  $('#sound-btn').addEventListener('click', () => handlers.onSound())

  // 🌐 통역 (1.3.0): the button starts or ends the session, the selects are the
  // wearer's own choices and save as they change (a phone is typed on, not
  // saved from).
  fillTransLangs()
  $('#trans-btn').addEventListener('click', () => handlers.onTransToggle())
  $('#trans-pause-btn').addEventListener('click', () => handlers.onTransPause())
  $('#trans-clear-btn').addEventListener('click', () => handlers.onTransClear())
  $<HTMLSelectElement>('#set-trans-lang').addEventListener('change', (e) => {
    const transLang = (e.target as HTMLSelectElement).value
    current = { ...current, transLang }
    handlers.onPrefs({ transLang })
  })
  $<HTMLSelectElement>('#set-trans-engine').addEventListener('change', (e) => {
    const value = (e.target as HTMLSelectElement).value
    const transEngine = isTransEngine(value) ? value : 'groq'
    current = { ...current, transEngine }
    handlers.onPrefs({ transEngine })
  })
  $<HTMLSelectElement>('#set-trans-scene').addEventListener('change', (e) => {
    const transScene = (e.target as HTMLSelectElement).value === 'broadcast' ? 'broadcast' : 'conversation'
    current = { ...current, transScene }
    handlers.onPrefs({ transScene })
  })
  ;[
    ['#set-trans-bilingual', 'transBilingual'],
    ['#set-trans-krw', 'transKrw'],
    ['#set-trans-both', 'transBoth'],
    ['#set-trans-tts', 'transTts'],
  ].forEach(([sel, key]) => {
    const box = document.querySelector<HTMLInputElement>(sel)
    if (!box) return
    box.addEventListener('change', () => {
      const on = box.checked
      current = { ...current, [key]: on }
      handlers.onPrefs({ [key]: on } as Partial<Settings>)
    })
  })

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
    const ttsBox = $<HTMLInputElement>('#set-tts')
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
      liveVoice: $<HTMLSelectElement>('#set-live-voice').value || DEFAULT_SETTINGS.liveVoice,
      micSource: $<HTMLSelectElement>('#set-mic').value as Settings['micSource'],
      web: $<HTMLInputElement>('#set-web').checked,
      autoStop: $<HTMLInputElement>('#set-autostop').checked,
      handsFree: $<HTMLInputElement>('#set-handsfree').checked,
      silenceMs: Number($<HTMLInputElement>('#set-silence').value),
      // A switch that is disabled (no engine yet) must not save the “off” it
      // shows: the wearer's own choice is what is kept until it can be used.
      ttsOn: ttsBox.disabled ? current.ttsOn : ttsBox.checked,
      ttsRate: clampTtsRate(Number($<HTMLInputElement>('#set-tts-rate').value)),
      autoClearSec: clampAutoClearSec($<HTMLSelectElement>('#set-auto-clear').value),
      // An address that cannot be a trigger is not saved as if it were.
      ttsWebhookUrl: normalizeWebhookUrl($<HTMLInputElement>('#set-tts-webhook').value),
      relayUrl: normalizeRelayUrl($<HTMLInputElement>('#set-relay').value) || DEFAULT_SETTINGS.relayUrl,
      // 1.2.0: the gestures the wearer chose, and the photo room's own token.
      tap: (isTapAction($<HTMLSelectElement>('#set-tap').value)
        ? $<HTMLSelectElement>('#set-tap').value
        : DEFAULT_SETTINGS.tap) as TapAction,
      doubleTap: (isDoubleTapAction($<HTMLSelectElement>('#set-double-tap').value)
        ? $<HTMLSelectElement>('#set-double-tap').value
        : DEFAULT_SETTINGS.doubleTap) as DoubleTapAction,
      photoToken: $<HTMLInputElement>('#set-photo-token').value.trim(),
    }
    current = next
    handlers.onSave(next)
    flash('#save-note', '저장했어요.')
  })

  // The voice controls follow what this screen can do: its own speech engine,
  // or MacroDroid reading through the phone. This runs again on every save, so
  // typing a webhook address into Settings unlocks the switch, 소리 테스트 and
  // 정지 at once instead of waiting for the app to be reopened.
  applyVoiceControls(current)
  setTtsBusy(false)
  setPhase('idle')
  setMicLevel(0)
  setHeard(null)
  // 1.2.0: the camera room starts closed, the sound button ready, and no photo
  // from the last session is left on screen.
  setPhotoWaiting(false)
  showPhotoPreview(null)
  setSoundState('idle')
}

/** The dashboard shapes, in the order the wearer reads them. */
function fillGestureOptions(): void {
  const tap = document.getElementById('set-tap') as HTMLSelectElement | null
  if (tap) {
    tap.replaceChildren(
      ...TAP_ACTIONS.map((a) => {
        const option = document.createElement('option')
        option.value = a.id
        option.textContent = a.label
        option.title = a.hint
        return option
      }),
    )
  }
  const double = document.getElementById('set-double-tap') as HTMLSelectElement | null
  if (double) {
    double.replaceChildren(
      ...DOUBLE_TAP_ACTIONS.map((a) => {
        const option = document.createElement('option')
        option.value = a.id
        option.textContent = a.label
        option.title = a.hint
        return option
      }),
    )
  }
}

/** The four news categories, once, from the same table the lens uses. */
function fillNewsCats(): void {
  const box = document.getElementById('news-cats')
  if (!box) return
  box.replaceChildren(
    ...newsCats().map((cat) => {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.dataset.cat = cat.id
      btn.setAttribute('aria-pressed', 'false')
      btn.title = cat.hint
      btn.textContent = cat.label
      return btn
    }),
  )
}

function fillModeOptions(): void {
  const select = document.getElementById('set-dash-mode') as HTMLSelectElement | null
  if (!select) return
  select.replaceChildren(
    ...DASHBOARD_MODES.map((mode) => {
      const option = document.createElement('option')
      option.value = mode
      option.textContent = DASHBOARD_MODE_LABELS[mode]
      return option
    }),
  )
}

function silenceLabel(ms: number): string {
  const s = (ms / 1000).toFixed(1).replace('.0', '')
  return `말이 끝난 뒤 ${s}초 쉬면 보내기`
}

// ── 🧩 왼쪽 칸 편집기 (1.4.6) ──────────────────────────────────────────────
// The checkboxes are built from LEFT_ITEMS, so the phone's list and the lens's
// lines can never drift apart. Each change saves at once, and the lens preview
// above redraws from the new setting — the wearer sees the card they are editing.

function renderLeftItems(items: readonly LeftItem[]): void {
  const box = document.getElementById('left-items')
  if (!box) return
  box.replaceChildren(
    ...LEFT_ITEMS.map((id) => {
      const label = document.createElement('label')
      label.className = 'check'
      const input = document.createElement('input')
      input.type = 'checkbox'
      input.id = `set-left-${id}`
      input.dataset.left = id
      input.checked = items.includes(id)
      const span = document.createElement('span')
      span.textContent = LEFT_ITEM_LABELS[id]
      label.append(input, span)
      return label
    }),
  )
}

function fillWorldZones(): void {
  const sel = document.getElementById('set-left-world-zone') as HTMLSelectElement | null
  if (!sel) return
  sel.replaceChildren(
    ...Object.entries(WORLD_ZONES).map(([id, zone]) => {
      const option = document.createElement('option')
      option.value = id
      option.textContent = zone.label
      return option
    }),
  )
}

/** 1.4.7: the Gemini Live voices, with a saved name from an older install kept as its own choice. */
function fillLiveVoices(saved = ''): void {
  const sel = document.getElementById('set-live-voice') as HTMLSelectElement | null
  if (!sel) return
  const choices: { id: string; label: string }[] = [...LIVE_VOICES]
  const value = saved.trim()
  if (value && !choices.some((v) => v.id === value)) {
    choices.push({ id: value, label: `${value} · 직접 정한 목소리` })
  }
  sel.replaceChildren(
    ...choices.map((v) => {
      const option = document.createElement('option')
      option.value = v.id
      option.textContent = v.label
      return option
    }),
  )
}

/** How many lines the left card holds — the same geometry the glasses get. */
function leftCapacity(): number {
  const box = lensContainers('cols2').find((c) => c.id === LEFT_ID)
  return box ? boxGeometry(box).maxLines : 8
}

function setLeftNote(text: string, kind?: 'ok' | 'error'): void {
  const el = document.getElementById('left-note')
  if (!el) return
  el.textContent = text
  el.dataset.kind = kind ?? ''
}

/** The line the wearer sees under the checkboxes: what fits, and what will not. */
function leftNote(items: readonly LeftItem[]): string {
  if (!items.length) return '왼쪽 칸을 비웠어요 — 오른쪽 종목 칸만 떠요.'
  const capacity = leftCapacity()
  const need = leftItemLines(items)
  if (need > capacity) {
    return `고른 것이 ${need}줄이라 ${need - capacity}줄은 안경에 안 떠요 (아래 환율부터 빠져요). 카드는 ${capacity}줄까지예요.`
  }
  return `고른 것 = ${need}줄 · 카드는 ${capacity}줄까지 들어가요.`
}

/** The city, the memo and the D-Day rows appear with their own checkbox. */
function syncLeftExtras(s: Settings): void {
  const items = parseLeftItems(s.leftItems)
  const row = (id: string, visible: boolean) => {
    const el = document.getElementById(id)
    if (el) el.hidden = !visible
  }
  row('left-world-row', items.includes('world'))
  row('left-memo-row', items.includes('memo'))
  row('left-dday-row', items.includes('dday'))
  setLeftNote(leftNote(items), leftItemLines(items) > leftCapacity() ? 'error' : undefined)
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
  $<HTMLSelectElement>('#set-model').value = s.geminiModel
  fillLiveVoices(s.liveVoice)
  $<HTMLSelectElement>('#set-live-voice').value = s.liveVoice
  $<HTMLSelectElement>('#set-mic').value = s.micSource
  $<HTMLInputElement>('#set-web').checked = s.web
  $<HTMLInputElement>('#set-autostop').checked = s.autoStop
  $<HTMLInputElement>('#set-handsfree').checked = s.handsFree
  $<HTMLInputElement>('#set-silence').value = String(s.silenceMs)
  $('#silence-label').textContent = silenceLabel(s.silenceMs)
  $<HTMLInputElement>('#set-tts').checked = s.ttsOn
  $<HTMLInputElement>('#set-tts-rate').value = String(s.ttsRate)
  $<HTMLInputElement>('#set-tts-webhook').value = s.ttsWebhookUrl
  $<HTMLSelectElement>('#set-auto-clear').value = String(clampAutoClearSec(s.autoClearSec))
  setAutoClearNote(s.autoClearSec)
  $<HTMLSelectElement>('#set-dash-mode').value = s.dashMode
  renderStockRows(parseStocks(s.dashStocks))
  $<HTMLInputElement>('#set-dash-city').value = s.dashCity
  renderLeftItems(parseLeftItems(s.leftItems))
  $<HTMLSelectElement>('#set-left-world-zone').value = s.leftWorld
  $<HTMLInputElement>('#set-left-memo-text').value = s.leftMemo
  $<HTMLInputElement>('#set-left-dday-label').value = s.leftDdayLabel
  $<HTMLInputElement>('#set-left-dday-date').value = s.leftDdayDate
  syncLeftExtras(s)
  $<HTMLInputElement>('#set-notify').checked = s.notifyOn
  $<HTMLSelectElement>('#set-notify-sec').value = String(s.notifySec)
  $<HTMLInputElement>('#set-relay').value = s.relayUrl
  syncNotifySecret(s)
  syncLocationSecret(s)
  $<HTMLSelectElement>('#set-tap').value = s.tap
  $<HTMLSelectElement>('#set-double-tap').value = s.doubleTap
  $<HTMLInputElement>('#set-photo-token').value = s.photoToken
  syncPhotoSecret(s)
  setNewsCat(s.newsCat)
  setDashNote(s.dashMode === 'off' ? '대기 화면을 비워 둬요.' : '')
  syncTransControls(s)
}

/** Reflects settings that another part of the app changed (load, save, model swap). */
export function syncSettings(s: Settings): void {
  current = s
  fillForm(s)
  applyVoiceControls(s)
}

/**
 * Matches the voice controls to the saved settings. The switch, 다시 듣기, 정지
 * and 소리 테스트 exist only where a sound can be made: this WebView's engine,
 * or a MacroDroid webhook that reads through the phone.
 */
export function applyVoiceControls(s: Settings): void {
  webhookVoice = !!normalizeWebhookUrl(s.ttsWebhookUrl)
  const voice = canVoice()
  const box = $<HTMLInputElement>('#set-tts')
  const test = $<HTMLButtonElement>('#tts-test-btn')
  box.disabled = !voice
  test.disabled = !voice
  // Never a checked switch that cannot read.
  box.checked = voice ? s.ttsOn : false
  syncVoiceButtons()
  showTtsAvailability(s)
}

/** 다시 듣기 and 정지, said in one place so every path agrees. */
function syncVoiceButtons(): void {
  const voice = canVoice()
  const hasAnswer = !$('#answer-card').hidden
  const replay = $<HTMLButtonElement>('#replay-btn')
  const stop = $<HTMLButtonElement>('#stop-btn')
  replay.disabled = reading || !hasAnswer || !voice
  replay.textContent = reading ? '🔊 읽는 중…' : '🔊 다시 듣기'
  // MacroDroid never reports that it finished, so a line handed to it stays
  // stoppable while the answer card holds it: the wearer hears the phone and
  // presses 정지 (or double-taps the temple). With the phone's own engine only a
  // line being read here counts.
  stop.disabled = !(voice && (reading || (webhookVoice && hasAnswer)))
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
    sub.textContent = '톡: 또 묻기 · 쓸기: 위아래 스크롤 · 두 번: 접기'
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

export function showAnswer(answer: UiAnswer, meta: string, here?: NavHere | null): void {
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
  showPlaceLinks(answer.places, here)
  syncVoiceButtons()
  $('#answer-note').textContent = !speechAvailable()
    ? webhookVoice
      ? current.ttsOn
        ? '이 답변을 MacroDroid 웹훅으로 보내 이어폰으로 읽어요. 안경에는 요약이 떠 있어요.'
        : '“답변을 이어폰으로 읽어 주기”를 켜면 MacroDroid 웹훅으로 이어폰에 읽어 드려요.'
      : '이 화면은 음성 읽기를 지원하지 않아 답변을 안경과 이 화면 글자로 보여 드립니다.'
    : current.ttsOn
      ? '이어폰으로 읽고 있어요. 안경에는 요약이 떠 있어요.'
      : '“답변을 이어폰으로 읽어 주기”를 켜면 소리로도 들을 수 있어요.'
}

/**
 * 🗺️ One 길찾기 link per place (1.1.3). The link opens Google Maps in the
 * phone's own app, in walking mode, from where the wearer is standing to the
 * shop's name. No place means the row is hidden, not an empty box.
 */
export function showPlaceLinks(places?: readonly NavPlace[], here?: NavHere | null): void {
  const row = document.getElementById('answer-nav')
  if (!row) return
  const list = navPlaces(places ?? [])
  const links: HTMLAnchorElement[] = []
  for (const place of list) {
    const href = directionsUrl(place, here ?? null)
    if (!href) continue
    const a = document.createElement('a')
    a.className = 'ghost nav-btn'
    a.href = href
    a.target = '_blank'
    a.rel = 'noopener noreferrer'
    a.textContent = navButtonLabel(place)
    a.setAttribute('aria-label', `${place.name} 구글맵 도보 길찾기`)
    links.push(a)
  }
  row.replaceChildren(...links)
  row.hidden = !links.length
}

export function clearAnswer(): void {
  $('#answer-card').hidden = true
  $('#answer-title').textContent = ''
  $('#answer-lines').replaceChildren()
  $('#answer-detail').textContent = ''
  $('#answer-meta').textContent = ''
  showPlaceLinks([])
  syncVoiceButtons()
}

/**
 * The answer card's note after the lens was emptied (1.0.6): the answer is
 * still here. With the idle dashboard on (1.1.1) a double tap belongs to
 * folding it, so the note must not promise the answer back.
 */
export function noteLensEmpty(hasDashboard = false): void {
  const el = $('#answer-note')
  if (!el) return
  el.textContent = hasDashboard
    ? '안경 화면은 비웠어요. 이 답은 폰에 그대로 있고, 안경 대기 화면에서 두 번 톡 하면 대쉬보드가 접히거나 펼쳐져요.'
    : '안경 화면은 비웠어요. 이 답은 폰에 그대로 있고, 안경 다리를 두 번 톡 하면 다시 떠요.'
}

/** Running/stopped voice state for the replay and stop buttons. */
export function setTtsBusy(speaking: boolean): void {
  reading = speaking
  syncVoiceButtons()
}

export function showTtsAvailability(s: Settings): void {
  webhookVoice = !!normalizeWebhookUrl(s.ttsWebhookUrl)
  const el = $('#tts-note')
  if (!speechAvailable()) {
    el.dataset.kind = ''
    if (webhookVoice) {
      // The Even app has no engine, but the phone has one and MacroDroid can
      // reach it — say which of the two is reading.
      el.textContent = s.ttsOn
        ? 'Even 앱 화면에는 음성 엔진이 없어, 답변을 MacroDroid 웹훅으로 보내 이어폰으로 읽어요.'
        : '지금은 답변을 소리로 읽지 않아요. 켜면 MacroDroid 웹훅으로 이어폰에 읽어 드려요.'
      return
    }
    // A limit of the screen, said without a red alarm and without blaming the
    // wearer for being in the Even app when they already are.
    el.textContent = NO_TTS_TEXT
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

/** The one-line reminder next to the auto-clear picker. */
export function setAutoClearNote(sec: number): void {
  const el = $('#auto-clear-note')
  const seconds = clampAutoClearSec(sec)
  el.textContent = seconds > 0 ? `${autoClearLabel(seconds)} 뒤 비움` : '자동으로 비우지 않음'
  el.dataset.kind = ''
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

/** Draws the current page in the preview box (browser/mirror view). */
export function previewLens(layout: LensLayout, texts: Record<number, string>, cursor?: number): void {
  const canvas = lensCanvas()
  if (!canvas) return
  const lens = canvas.parentElement as HTMLElement
  lens.dataset.layout = layout
  const selected = cursor ?? Number(lens.dataset.listIndex ?? 0)
  canvas.replaceChildren(
    ...lensContainers(layout).map((box) => {
      // The native list (`menu` layout): one row per item, the focused row
      // highlighted the way the firmware draws its selection border.
      if (box.kind === 'list') return previewListBox(box, texts[box.id] ?? '', selected)
      const el = document.createElement('div')
      el.className = 'lens-box'
      el.dataset.id = String(box.id)
      if (box.borderWidth) {
        el.classList.add('bordered')
        el.style.borderWidth = `${box.borderWidth}px`
        el.style.borderRadius = `${box.borderRadius ?? 0}px`
      }
      if (box.textColor !== undefined && box.textColor <= 2) el.classList.add('dim')
      el.style.left = `${box.x}px`
      el.style.top = `${box.y}px`
      el.style.width = `${box.width}px`
      el.style.height = `${box.height}px`
      el.style.padding = `${box.padding}px`
      el.textContent = texts[box.id] ?? ''
      return el
    }),
  )
}

/** One ListContainerProperty drawn in the preview: rows + highlighted row. */
function previewListBox(box: LensContainer, text: string, selected: number): HTMLElement {
  const el = document.createElement('div')
  el.className = 'lens-box lens-list'
  el.dataset.id = String(box.id)
  el.style.left = `${box.x}px`
  el.style.top = `${box.y}px`
  el.style.width = `${box.width}px`
  el.style.height = `${box.height}px`
  el.style.padding = `${box.padding}px`
  const rows = String(text ?? '')
    .split('\n')
    .map((row) => row.trim())
    .filter(Boolean)
  rows.forEach((row, i) => {
    const item = document.createElement('div')
    item.className = `lens-list-item${i === selected ? ' selected' : ''}`
    item.dataset.index = String(i)
    item.textContent = row
    el.append(item)
  })
  return el
}

/**
 * The 576×288 lens drawn at its own size inside the phone's preview box and
 * scaled down to fit it, so a box's position and width in the preview are the
 * position and width the wearer sees.
 */
function lensCanvas(): HTMLElement | null {
  const lens = document.getElementById('lens-preview')
  if (!lens) return null
  let canvas = lens.querySelector<HTMLElement>('.lens-canvas')
  if (!canvas) {
    canvas = document.createElement('div')
    canvas.className = 'lens-canvas'
    lens.append(canvas)
    const fit = () => {
      // While the preview box is closed it has no width; keep the lens at 1:1
      // and fit it once it is opened (the details toggle, or a resize).
      if (!lens.clientWidth) return
      canvas!.style.transform = `scale(${lens.clientWidth / LENS_W})`
    }
    fit()
    if (typeof ResizeObserver === 'function') new ResizeObserver(fit).observe(lens)
    else window.addEventListener('resize', fit)
    lens.closest('details')?.addEventListener('toggle', fit)
  }
  return canvas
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

/** The line under the row while the settings are open (1.5.0). */
const SETTINGS_HINT = '설정 · 목소리 인식과 AI — 키·모델·목소리를 여기서 바꿔요'

/**
 * The ⚙️ 설정 tab of the phone's top row (1.5.0): the settings box sits under the
 * five panels, so changing a model meant scrolling past every card first. The tab
 * opens the box and brings it to the top of the screen. It does not change the
 * mode — the glasses stay in the tab behind it — but it does take the highlight,
 * because the settings are what the screen is showing.
 */
export function showSettings(): void {
  const box = $<HTMLDetailsElement>('#settings-box')
  if (!box) return
  openSettings()
  markModeTab(null)
  document.getElementById('tab-settings')?.setAttribute('aria-selected', 'true')
  const hint = document.getElementById('mode-hint')
  if (hint) hint.textContent = SETTINGS_HINT
  if (typeof box.scrollIntoView === 'function') box.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

/** Puts the highlight (and the line under the row) back on one tab. */
function restoreModeTab(mode: Mode): void {
  markModeTab(mode)
  const hint = document.getElementById('mode-hint')
  if (hint) hint.textContent = modeInfo(mode).hint
}

/** `null` lights no mode tab — the settings tab is the one in front. */
function markModeTab(mode: Mode | null): void {
  document.querySelectorAll<HTMLButtonElement>('#mode-tabs .tab').forEach((btn) => {
    btn.setAttribute('aria-selected', btn.dataset.mode === mode ? 'true' : 'false')
  })
}

// ── 📈 대쉬보드 카드 ────────────────────────────────────────────────────────

/** The line beside the dashboard's title: what is saved, or what is missing. */
export function setDashNote(text: string, kind?: 'ok' | 'error'): void {
  const el = $('#dash-note')
  el.textContent = text
  el.dataset.kind = kind ?? ''
}

// ── 📈 종목 줄 편집기 (1.1.1) ──────────────────────────────────────────────
// One row per stock: a name or code, an optional 평단, and a delete button. The
// name is resolved as it is typed (`삼성전자` · `005930` · `NVDA`), so nobody has
// to know about `.KS`/`.KQ` or parentheses. What is saved is still the same
// `이름(심볼)@평단` text 1.1.0 stored, so an existing list opens unchanged.

/** The name a row shows: the lens's own Korean name when there is one. */
function rowName(entry: StockEntry): string {
  return KNOWN_LABELS[entry.symbol] || entry.label
}

function stockRowEl(entry: StockEntry): HTMLElement {
  const row = document.createElement('div')
  row.className = 'stock-row'
  if (entry.symbol) row.dataset.symbol = entry.symbol

  const name = document.createElement('input')
  name.className = 'stock-name'
  name.type = 'text'
  name.autocomplete = 'off'
  name.spellcheck = false
  name.placeholder = '삼성전자 · NVDA · 005930'
  name.setAttribute('aria-label', '종목 이름 또는 코드')
  name.value = rowName(entry)

  const sym = document.createElement('span')
  sym.className = 'stock-sym'

  const avg = document.createElement('input')
  avg.className = 'stock-avg'
  avg.type = 'number'
  avg.inputMode = 'decimal'
  avg.min = '0'
  avg.step = 'any'
  avg.placeholder = '평단 (선택)'
  avg.setAttribute('aria-label', '평단가 (선택)')
  avg.value = entry.avgPrice > 0 ? String(entry.avgPrice) : ''

  const del = document.createElement('button')
  del.type = 'button'
  del.className = 'stock-del'
  del.textContent = '✕'
  del.setAttribute('aria-label', `${rowName(entry) || '종목'} 삭제`)

  row.append(name, sym, avg, del)

  const showSymbol = () => {
    const typed = name.value.trim()
    const symbol = resolveSymbol(typed)
    sym.dataset.kind = !symbol && typed ? 'error' : ''
    sym.textContent = !typed ? '' : symbol ? (symbol === typed.toUpperCase() ? '' : symbol) : '찾지 못함'
  }
  showSymbol()
  name.addEventListener('input', showSymbol)
  name.addEventListener('change', () => saveStockRows())
  avg.addEventListener('change', () => saveStockRows())
  del.addEventListener('click', () => {
    row.remove()
    saveStockRows()
  })
  return row
}

/** The editor's contents, as saved entries plus the rows that could not resolve. */
export function stockEntriesFromRows(rows: readonly { name: string; avg: string }[]): {
  entries: StockEntry[]
  unresolved: number
} {
  const entries: StockEntry[] = []
  const seen = new Set<string>()
  let unresolved = 0
  for (const row of rows) {
    const typed = row.name.trim()
    if (!typed) continue
    const symbol = resolveSymbol(typed)
    if (!symbol) {
      unresolved += 1
      continue
    }
    if (seen.has(symbol)) continue
    seen.add(symbol)
    const price = Number(String(row.avg).replace(/[,\s원$]/g, ''))
    const avgPrice = Number.isFinite(price) && price > 0 ? price : 0
    entries.push({ symbol, label: KNOWN_LABELS[symbol] || typed.toUpperCase(), avgPrice })
    if (entries.length >= MAX_STOCKS) break
  }
  return { entries, unresolved }
}

function readStockRowInputs(): { name: string; avg: string }[] {
  return [...document.querySelectorAll<HTMLElement>('#stock-rows .stock-row')].map((row) => ({
    name: row.querySelector<HTMLInputElement>('.stock-name')?.value ?? '',
    avg: row.querySelector<HTMLInputElement>('.stock-avg')?.value ?? '',
  }))
}

/** Saves what the rows say; a name it cannot resolve stops the save and says so. */
function saveStockRows(): void {
  const { entries, unresolved } = stockEntriesFromRows(readStockRowInputs())
  updateStockAdd()
  if (unresolved) {
    setDashNote('종목을 찾지 못했어요. 코드(005930)나 티커(NVDA)로 넣어 주세요.', 'error')
    return
  }
  const dashStocks = serializeStocks(entries)
  current = { ...current, dashStocks }
  setDashNote(
    entries.length ? `${entries.length}종목 · 저장했어요` : '종목을 넣으면 대쉬보드에 떠요.',
    entries.length ? 'ok' : undefined,
  )
  handlers.onPrefs({ dashStocks })
  if (current.dashMode === 'off' && entries.length) {
    setDashNote(`${entries.length}종목 · 저장했어요. 대쉬보드를 켜면 안경에 떠요.`, 'ok')
  }
}

/** Fills the editor from saved settings (load, save, 새 대화). */
export function renderStockRows(entries: readonly StockEntry[]): void {
  const box = $('#stock-rows')
  if (!box) return
  box.replaceChildren(...entries.map((entry) => stockRowEl(entry)))
  updateStockAdd()
}

function addStockRow(): void {
  const box = $('#stock-rows')
  if (!box || box.children.length >= MAX_STOCKS) return
  const row = stockRowEl({ symbol: '', label: '', avgPrice: 0 })
  box.append(row)
  updateStockAdd()
  row.querySelector<HTMLInputElement>('.stock-name')?.focus()
}

function updateStockAdd(): void {
  const box = $('#stock-rows')
  const btn = document.getElementById('stock-add-btn') as HTMLButtonElement | null
  if (!box || !btn) return
  btn.disabled = box.children.length >= MAX_STOCKS
  btn.textContent = '＋ 종목 추가'
}

/** The line beside the notification card's title. */
export function setNotifyNote(text: string, kind?: 'ok' | 'error'): void {
  const el = $('#notify-note')
  el.textContent = text
  el.dataset.kind = kind ?? ''
}

function paragraph(text: string, className = 'empty'): HTMLParagraphElement {
  const el = document.createElement('p')
  el.className = className
  el.textContent = text
  return el
}

/** An ISO timestamp as the phone's clock shows it, or '' when unreadable. */function clockOf(iso: string): string {
  const at = Date.parse(iso)
  if (!Number.isFinite(at)) return ''
  const d = new Date(at)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/**
 * The phone's copy of the dashboard: the same numbers the lens shows, with the
 * average price spelled out so a typo in the list is easy to spot.
 */
export function showDashQuotes(entries: readonly StockEntry[], snapshot: QuoteSnapshot | null): void {
  const box = $('#dash-list')
  if (!box) return
  if (!snapshot) {
    box.replaceChildren(paragraph('아직 시세를 못 받았어요. 중계 서버 주소와 인터넷을 확인해 주세요.'))
    return
  }
  const bySymbol = new Map(snapshot.quotes.map((quote) => [quote.symbol, quote]))
  const frag = document.createDocumentFragment()
  for (const entry of entries) {
    const quote = bySymbol.get(entry.symbol)
    const row = document.createElement('div')
    row.className = 'dash-row'
    const name = document.createElement('b')
    name.textContent = entry.label
    const price = document.createElement('span')
    price.textContent = quote ? formatPrice(quote.price, quote.currency, entry.symbol) : '—'
    const dayText = formatPercent(quote?.changePercent)
    const day = document.createElement('span')
    day.textContent = dayText
    day.dataset.kind = dayText.startsWith('+') ? 'up' : dayText.startsWith('-') ? 'down' : ''
    row.append(name, price, day)
    if (quote && entry.avgPrice > 0 && !entry.symbol.startsWith('^')) {
      const mine = profitPercent(quote.price, entry.avgPrice)
      const mineEl = document.createElement('span')
      mineEl.className = 'dash-mine'
      const avg = formatPrice(entry.avgPrice, quote.currency, entry.symbol)
      mineEl.textContent = mine === null ? `평단 ${avg}` : `내 ${formatPercent(mine)} · 평단 ${avg}`
      mineEl.dataset.kind = mine !== null && mine > 0 ? 'up' : mine !== null && mine < 0 ? 'down' : ''
      row.append(mineEl)
    }
    if (quote && quote.ok === false) row.append(paragraph('시세를 못 받았어요', 'note'))
    frag.append(row)
  }
  const fx = fxLine(snapshot.fx)
  const basis = clockOf(snapshot.updatedAt)
  if (fx || basis) {
    frag.append(
      paragraph([fx, basis ? `기준 ${basis}` : ''].filter(Boolean).join(' · '), 'note'),
    )
  }
  box.replaceChildren(frag)
}

/** The notifications this screen has seen, newest first. */
export function showNotifyList(items: readonly NotifyItem[]): void {
  const box = $('#notify-list')
  if (!box) return
  if (!items.length) {
    box.replaceChildren(paragraph('아직 받은 알림이 없어요. 아래 주소를 MacroDroid에 넣으면 여기와 안경에 와요.'))
    return
  }
  const frag = document.createDocumentFragment()
  for (const item of items) {
    const row = document.createElement('div')
    row.className = 'notify-row'
    const head = document.createElement('b')
    head.textContent = notifySummary(item)
    const when = document.createElement('small')
    when.textContent = clockOf(item.at)
    row.append(head, when)
    const line = firstLine(item.text)
    if (line && line !== item.title) row.append(paragraph(line, 'notify-text'))
    frag.append(row)
  }
  box.replaceChildren(frag)
}

/** Shows the token and the URL MacroDroid posts to. */
function syncNotifySecret(s: Settings): void {
  $<HTMLInputElement>('#notify-token').value = s.notifyToken
  $<HTMLInputElement>('#notify-url').value = notifyUrl(s.relayUrl, s.notifyToken)
  $<HTMLButtonElement>('#notify-copy-btn').disabled = !s.notifyToken || !s.relayUrl
}

/** Copies the MacroDroid URL; a WebView without a clipboard gets a selection. */
async function copyNotifyUrl(): Promise<void> {
  const url = notifyUrl(current.relayUrl, current.notifyToken)
  if (!url) {
    setNotifyNote('중계 서버 주소와 토큰이 있어야 해요.', 'error')
    return
  }
  try {
    await navigator.clipboard.writeText(url)
    setNotifyNote('복사했어요. MacroDroid HTTP 요청에 붙이고 &title=&text=&app=를 더하세요.', 'ok')
  } catch {
    const input = document.getElementById('notify-url') as HTMLInputElement | null
    input?.focus()
    input?.select()
    setNotifyNote('주소를 길게 눌러 복사해 주세요.', 'error')
  }
}

// ── 📍 지금 있는 곳 (1.1.2) ─────────────────────────────────────────────────
// Two things sit in this card: where the app thinks the wearer is (the phone's
// GPS, or the coordinate MacroDroid last pushed to the relay), and the one-line
// MacroDroid URL that keeps that coordinate fresh. Neither is required — without
// it the assistant simply asks which neighbourhood they are in.

/** The line beside the location card's title. */
export function setLocationNote(text: string, kind?: 'ok' | 'error'): void {
  const el = $('#loc-note')
  if (!el) return
  el.textContent = text
  el.dataset.kind = kind ?? ''
}

/** Shows where the wearer is, or what is missing, in one short line. */
export function showLocationHere(fix: GeoFix | null, now: number = Date.now()): void {
  setLocationNote(locationLine(fix, now), fix ? 'ok' : undefined)
}

/** Fills the copyable MacroDroid GPS URL from the relay address and token. */
export function syncLocationSecret(s: Settings): void {
  const input = document.getElementById('loc-url') as HTMLInputElement | null
  const button = document.getElementById('loc-copy-btn') as HTMLButtonElement | null
  const url = macroLocationUrl(s.relayUrl, s.notifyToken)
  if (input) input.value = url
  if (button) button.disabled = !url
}

/** Copies the GPS URL; a WebView without a clipboard gets a selection. */
async function copyLocationUrl(): Promise<void> {
  const url = macroLocationUrl(current.relayUrl, current.notifyToken)
  if (!url) {
    setLocationNote('중계 서버 주소와 토큰이 있어야 해요.', 'error')
    return
  }
  try {
    await navigator.clipboard.writeText(url)
    setLocationNote('복사했어요. MacroDroid HTTP 요청에 붙이고 [last_loc_lat]·[last_loc_long]을 확인해 주세요.', 'ok')
  } catch {
    const input = document.getElementById('loc-url') as HTMLInputElement | null
    input?.focus()
    input?.select()
    setLocationNote('주소를 길게 눌러 복사해 주세요.', 'error')
  }
}

// ── 🗂️ 네 모드 탭 (1.2.0) ──────────────────────────────────────────────────

/**
 * Brings one tab to the front: its panel is shown, the others are hidden, and
 * the line under the row says what the tab is for. The glasses keep their own
 * screen — the tab decides what an idle lens shows and what a tap means.
 */
export function setMode(mode: Mode): void {
  const info = modeInfo(mode)
  markModeTab(mode)
  document.querySelectorAll<HTMLButtonElement>('#mode-tabs .tab[data-mode]').forEach((btn) => {
    const m = btn.dataset.mode
    if (isMode(m)) btn.textContent = modeInfo(m).tab
  })
  document.querySelectorAll<HTMLElement>('.panel').forEach((panel) => {
    panel.hidden = panel.dataset.mode !== mode
  })
  const hint = document.getElementById('mode-hint')
  if (hint) hint.textContent = info.hint
  // 1.5.0: the tab bar sits above the panels, so a tab pressed from the settings
  // box (which lives at the bottom of the page) would otherwise leave the newly
  // opened panel off screen.
  if (typeof window !== 'undefined' && typeof window.scrollTo === 'function' && (window.scrollY || 0) > 0) {
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  current = { ...current, mode }
}

/** The tab a settings value names, for a restored session. */
export function restoredMode(value: unknown): Mode {
  return isMode(value) ? value : 'assistant'
}

/**
 * 🌐 Language switched (한국어 ↔ English): every label this module fills in from
 * a table is redrawn in the new language. Static HTML text is handled by
 * i18n-dom's DOM pass; this covers the pieces that come from code.
 */
export function refreshLanguage(): void {
  fillModeOptions()
  fillGestureOptions()
  fillNewsCats()
  fillTransLangs()
  fillLiveVoices(current.liveVoice)
  const cur = restoredMode(current.mode)
  setMode(cur)
  syncSettings(current)
  showTtsAvailability(current)
  restoreModeTab(cur)
}

// ── 📷 사진 ─────────────────────────────────────────────────────────────────

/** The line beside the photo card's title. */
export function setPhotoNote(text: string, kind?: 'ok' | 'error'): void {
  const el = document.getElementById('photo-note')
  if (!el) return
  el.textContent = text
  el.dataset.kind = kind ?? ''
}

/** The buttons and the hint while the room is open (or closed). */
export function setPhotoWaiting(on: boolean, note?: string): void {
  const wait = document.getElementById('photo-wait-btn') as HTMLButtonElement | null
  const cancel = document.getElementById('photo-cancel-btn') as HTMLButtonElement | null
  if (wait) wait.disabled = on
  if (cancel) cancel.disabled = !on
  // 1.4.5: the button that pulls a photo in now is there exactly while a wait is
  // open — the Even app freezes the WebView while the Camera app is in front, so
  // the wearer comes back to a lens that says “(대기 중)” and needs one tap that
  // looks, without closing and opening the app.
  const check = document.getElementById('photo-check-btn') as HTMLButtonElement | null
  if (check) {
    check.hidden = !on
    check.disabled = !on
  }
  // The same cancel, reachable however far the page is scrolled (1.2.4).
  showQuick('photo-stop-btn', on)
  setPhotoNote(note ?? (on ? '대기 중…' : '대기 꺼짐'))
}

/** A fixed button at the bottom of the screen, or nothing when it is not needed. */
function showQuick(id: string, on: boolean): void {
  const el = document.getElementById(id)
  if (el) el.hidden = !on
}

/** How far down the page has to be before “맨 위로” is worth a button. */
export const QUICK_TOP_AFTER_PX = 240

/** Shows “맨 위로” once the page is scrolled past a screenful (1.2.4). */
export function syncQuickTop(): void {
  const y = typeof window === 'undefined' ? 0 : window.scrollY || 0
  showQuick('scroll-top-btn', y >= QUICK_TOP_AFTER_PX)
}

/** Shows the photo that was explained (or clears it). */
export function showPhotoPreview(dataUrl: string | null): void {
  const box = document.getElementById('photo-preview-box')
  const img = document.getElementById('photo-preview') as HTMLImageElement | null
  if (!box || !img) return
  if (dataUrl) {
    img.src = dataUrl
    box.hidden = false
  } else {
    img.removeAttribute('src')
    box.hidden = true
  }
}

/** Fills the copyable MacroDroid poll URL from the relay address and token. */
export function syncPhotoSecret(s: Settings): void {
  const input = document.getElementById('photo-url') as HTMLInputElement | null
  const button = document.getElementById('photo-copy-btn') as HTMLButtonElement | null
  const url = photoPollUrl(s.relayUrl, photoTokenOf(s))
  if (input) input.value = url
  if (button) button.disabled = !url
  const help = document.getElementById('photo-help')
  if (help) {
    help.textContent = s.photoToken
      ? '사진 토큰을 직접 정했어요. MacroDroid 매크로의 poll·photo 주소에도 같은 토큰을 써 주세요.'
      : '토큰을 비워 두어 이 기기의 알림 토큰을 씁니다. MacroDroid에 위 주소를 그대로 넣으면 돼요.'
  }
}

// ── 📰 뉴스 ─────────────────────────────────────────────────────────────────

/** Marks the category that is showing. */
export function setNewsCat(cat: NewsCat): void {
  current = { ...current, newsCat: cat }
  document.querySelectorAll<HTMLButtonElement>('#news-cats button').forEach((btn) => {
    btn.setAttribute('aria-pressed', btn.dataset.cat === cat ? 'true' : 'false')
  })
}

/** The line beside the news card's title. */
export function setNewsNote(text: string, kind?: 'ok' | 'error'): void {
  const el = document.getElementById('news-note')
  if (!el) return
  el.textContent = text
  el.dataset.kind = kind ?? ''
}

/**
 * The five headlines, each a real link with the time it was published and two
 * buttons: put it on the lens, or read it in the earphones. A headline with no
 * link is not drawn — the lens and the phone stay in step.
 */
export function showNewsList(items: readonly NewsItem[], opts: { now?: Date; busy?: boolean } = {}): void {
  const box = document.getElementById('news-list')
  if (!box) return
  if (!items.length) {
    box.replaceChildren(paragraph(opts.busy ? '뉴스를 불러오는 중…' : '뉴스가 아직 없어요. “🔄 새로고침”을 눌러 주세요.'))
    return
  }
  const now = opts.now ?? new Date()
  const frag = document.createDocumentFragment()
  items.forEach((item, i) => {
    const row = document.createElement('div')
    row.className = 'news-row'
    const a = document.createElement('a')
    a.href = item.link
    a.target = '_blank'
    a.rel = 'noopener noreferrer'
    a.textContent = `${i + 1}. ${item.title}`
    const meta = document.createElement('small')
    meta.textContent = [item.source, formatWhen(item.publishedAt, now)].filter(Boolean).join(' · ')
    const line = itemLines(item, 1)[0]
    const actions = document.createElement('div')
    actions.className = 'news-actions'
    const show = document.createElement('button')
    show.type = 'button'
    show.className = 'ghost'
    show.textContent = '👓 안경에'
    show.addEventListener('click', () => handlers.onNewsPick(i))
    const read = document.createElement('button')
    read.type = 'button'
    read.className = 'ghost'
    read.textContent = '🔊 읽기'
    read.addEventListener('click', () => handlers.onNewsRead(i))
    actions.append(show, read)
    row.append(a, meta)
    if (line && line !== item.title) {
      const summary = document.createElement('small')
      summary.textContent = line
      row.append(summary)
    }
    row.append(actions)
    frag.append(row)
  })
  box.replaceChildren(frag)
}

// ── 🎵 소리 ─────────────────────────────────────────────────────────────────

/** The line beside the sound card's title. */
export function setSoundNote(text: string, kind?: 'ok' | 'error'): void {
  const el = document.getElementById('sound-note')
  if (!el) return
  el.textContent = text
  el.dataset.kind = kind ?? ''
}

/** The big button's three states: ready, hearing, and thinking it over. */
export function setSoundState(state: 'idle' | 'listening' | 'thinking', seconds?: number): void {
  const btn = document.getElementById('sound-btn') as HTMLButtonElement | null
  const label = document.getElementById('sound-label')
  const sub = document.getElementById('sound-sub')
  if (!btn || !label || !sub) return
  btn.dataset.state = state
  btn.disabled = state === 'thinking'
  if (state === 'listening') {
    label.textContent = seconds ? `듣는 중… ${seconds}초` : '듣는 중…'
    sub.textContent = '주변 소리 쪽으로 향해 주세요 · 다시 누르면 바로'
  } else if (state === 'thinking') {
    label.textContent = '무엇인지 알아보는 중…'
    sub.textContent = '잠시만요'
  } else {
    label.textContent = '6초 듣기'
    sub.textContent = '지금 나오는 노래·외국어를 알아봐요'
  }
}

/** The recognised sound on the button's card, kept after the answer appears. */
export function setSoundResult(text: string): void {
  const el = document.getElementById('sound-result')
  if (el) el.textContent = text
}

/** Copies a read-only field, and says so in the card's own note. */
async function copyInput(selector: string, note: (text: string, kind?: 'ok' | 'error') => void): Promise<void> {
  const input = document.querySelector(selector) as HTMLInputElement | null
  if (!input || !input.value) {
    note('중계 서버 주소와 토큰이 있어야 해요.', 'error')
    return
  }
  try {
    await navigator.clipboard.writeText(input.value)
    note('복사했어요. MacroDroid HTTP 요청에 붙여 주세요.', 'ok')
  } catch {
    input.focus()
    input.select()
    note('주소를 길게 눌러 복사해 주세요.', 'error')
  }
}

/** The hint after a tab switch, for the note under the answer. */
export function modeHint(mode: Mode): string {
  const info = modeInfo(mode)
  return `${info.tab} · ${info.hint}`
}

// ── 🌐 통역 (1.3.0) ─────────────────────────────────────────────────────────

/** The languages the interpreter can listen to, grouped as the catalog has them. */
function fillTransLangs(): void {
  const select = document.getElementById('set-trans-lang') as HTMLSelectElement | null
  if (!select) return
  const frag = document.createDocumentFragment()
  for (const group of LANGUAGE_GROUPS) {
    const box = document.createElement('optgroup')
    box.label = group.label
    for (const code of group.codes) {
      const entry = LANGUAGES.find((l) => l.code === code)
      if (!entry) continue
      const option = document.createElement('option')
      option.value = entry.code
      option.textContent = entry.nameKo
      box.append(option)
    }
    frag.append(box)
  }
  select.replaceChildren(frag)
}

/** Keeps the 통역 card's switches in step with the saved settings. */
export function syncTransControls(s: Settings): void {
  const lang = document.getElementById('set-trans-lang') as HTMLSelectElement | null
  if (lang) lang.value = s.transLang
  const engine = document.getElementById('set-trans-engine') as HTMLSelectElement | null
  if (engine) engine.value = s.transEngine
  const scene = document.getElementById('set-trans-scene') as HTMLSelectElement | null
  if (scene) scene.value = s.transScene
  const boxes: [string, boolean][] = [
    ['#set-trans-bilingual', s.transBilingual],
    ['#set-trans-krw', s.transKrw],
    ['#set-trans-both', s.transBoth],
    ['#set-trans-tts', s.transTts],
  ]
  for (const [sel, on] of boxes) {
    const box = document.querySelector<HTMLInputElement>(sel)
    if (box) box.checked = on
  }
}

/** The big button and the two under it, in one place. */
export function setTransState(state: 'idle' | 'listening' | 'paused', sub?: string): void {
  const btn = document.getElementById('trans-btn') as HTMLButtonElement | null
  const label = document.getElementById('trans-label')
  const small = document.getElementById('trans-sub')
  const stateTag = document.getElementById('trans-state')
  const pause = document.getElementById('trans-pause-btn') as HTMLButtonElement | null
  if (!btn || !label || !small) return
  btn.dataset.state = state
  if (pause) {
    pause.disabled = state === 'idle'
    pause.textContent = state === 'paused' ? '▶ 다시' : '⏸ 멈춤'
  }
  if (state === 'listening') {
    label.textContent = '통역 그만'
    small.textContent = sub ?? '듣고 있어요 · 톡: 말하기 · 두 번 톡: 나가기'
  } else if (state === 'paused') {
    label.textContent = '통역 그만'
    small.textContent = sub ?? '잠깐 멈췄어요 · 톡: 다시'
  } else {
    label.textContent = '통역 시작'
    small.textContent = sub ?? '상대가 말하면 안경에 한국어로 떠요'
  }
  if (stateTag) {
    stateTag.textContent = state === 'listening' ? '듣는 중' : state === 'paused' ? '멈춤' : '꺼짐'
    stateTag.dataset.kind = state === 'listening' ? 'ok' : ''
  }
}

/** The line under the 통역 card's buttons. */
export function setTransNote(text: string, kind?: 'ok' | 'error'): void {
  const el = document.getElementById('trans-note')
  if (!el) return
  el.textContent = text
  el.dataset.kind = kind ?? ''
}

/**
 * The conversation as the phone shows it, newest last: who said it, what was
 * said in its own script, and the Korean under it (with the won note when the
 * wearer keeps that switch on).
 */
export function showTransLines(lines: readonly TransLine[]): void {
  const box = document.getElementById('trans-list')
  if (!box) return
  if (!lines.length) {
    box.replaceChildren(paragraph('아직 들은 말이 없어요. “통역 시작”을 누르고 상대에게 말을 걸어 보세요.'))
    return
  }
  const frag = document.createDocumentFragment()
  for (const line of lines.slice(-40)) {
    const row = document.createElement('div')
    row.className = 'trans-row'
    row.dataset.lang = line.lang
    if (line.live) row.dataset.live = 'true'
    const who = document.createElement('small')
    who.className = 'trans-who'
    who.textContent = line.who
    const original = document.createElement('p')
    original.className = 'trans-original'
    original.textContent = line.original
    const ko = document.createElement('p')
    ko.className = 'trans-ko'
    ko.textContent = line.translation ? (line.krw || line.translation) : '…'
    row.append(who, original, ko)
    // 1.5.2: the Korean-script reading the wearer reads out loud.
    if (line.pronunciation) {
      const pron = document.createElement('p')
      pron.className = 'trans-pron'
      pron.textContent = `▶ ${line.pronunciation}`
      row.append(pron)
    }
    frag.append(row)
  }
  box.replaceChildren(frag)
  box.scrollTop = box.scrollHeight
}

// ── 🔗 안경 연결 표시 (1.3.0) ──────────────────────────────────────────────
export type GlassesLink = 'connecting' | 'connected' | 'disconnected' | 'preview'

const LINK_TEXT: Record<GlassesLink, string> = {
  connecting: '연결 중…',
  connected: '안경 연결됨',
  disconnected: '안경 끊김',
  preview: '미리보기',
}

/**
 * The small badge in the header: whether the Even app's bridge is answering.
 * It is the first thing the wearer looks at when the lens stays dark — the app
 * itself cannot see the glasses, only the bridge's answers.
 */
export function setGlassesLink(state: GlassesLink): void {
  const badge = document.getElementById('glasses-link')
  const text = document.getElementById('glasses-link-text')
  if (!badge) return
  badge.dataset.state = state
  if (text) text.textContent = LINK_TEXT[state]
  badge.title =
    state === 'connected'
      ? '안경(Even Hub)이 연결돼 있어요.'
      : state === 'connecting'
        ? '안경 연결을 확인하는 중이에요.'
        : state === 'preview'
          ? '브라우저 미리보기예요 — 실제 안경 대신 렌즈 미리보기에 그려요.'
          : '안경과 연결이 끊겼어요. 안경을 다시 연결한 뒤 앱을 다시 열어 주세요.'
}
