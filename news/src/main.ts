// Even News 1.0.0 의 두뇌: 안경 화면과 폰 화면 사이의 상태 한 벌.
//
//   목록(안경 OS 목록)  ──쓸기──▶ 다음/이전 헤드라인
//        │  톡
//        ▼
//   기사(TextContainer)  ──쓸기──▶ 안경이 본문을 스크롤, 끝에서 다음 기사
//        │  톡                     두 번 톡 ──▶ 제목+3줄 읽기 / 읽는 중이면 정지
//        ▼
//      목록

import './styles.css'
import { bodyGeometry, connectGlasses } from './glasses'
import { articleSpeech, articleStatus, buildArticleText, listLabels, listStatus } from './lens'
import {
  LENS_LIST_SIZE,
  PHONE_LIST_SIZE,
  catInfo,
  checkRelay,
  fetchNews,
  relayBase,
  summaryLines,
  viaLabel,
  type NewsCat,
  type NewsResult,
} from './news'
import type { NewsItem } from './rss'
import { SETTINGS_KEY, aiProvider, parseSettings, type Settings } from './settings'
import { checkKey as checkAiKey, summarize } from './summary'
import { NO_SPEECH_TEXT, isSpeaking, speak, speechAvailable, stopSpeaking, testSpeak } from './tts'
import * as ui from './ui'
import { normalizeWebhookUrl, sendSpeechWebhook, sendStopWebhook } from './webhook'

const glasses = await connectGlasses()

function readBrowserStorage(): string {
  try {
    return localStorage.getItem(SETTINGS_KEY) ?? ''
  } catch {
    return ''
  }
}

async function loadSettings(): Promise<Settings> {
  const fromBridge = await glasses.getItem(SETTINGS_KEY)
  return parseSettings(fromBridge || readBrowserStorage())
}

function persist(s: Settings): void {
  const raw = JSON.stringify(s)
  void glasses.setItem(SETTINGS_KEY, raw)
  try {
    localStorage.setItem(SETTINGS_KEY, raw)
  } catch {
    /* private mode */
  }
}

let settings = await loadSettings()

const geo = bodyGeometry()
const lensGeo = { maxWidth: geo.maxWidth, maxLines: geo.maxLines, measure: ui.lensGeometry().measure }

// ── 상태 ──────────────────────────────────────────────────────────────────
let items: NewsItem[] = []
/** 안경 목록에서 지금 고른 줄(0부터). 목록 이벤트가 오면 그 값이 진실이다. */
let selected = 0
let mode: 'list' | 'article' = 'list'
let articleIndex = 0
let loading = false
let fetchedAt = 0
/** AI 가 다듬은 3줄(기사 링크별). 키가 없으면 비어 있고 RSS 3줄을 쓴다. */
let aiLines = new Map<string, string[]>()
/** 기사 화면에서 위/아래 끝에서 기사를 넘길 때의 최소 간격(왕복 방지). */
const ARTICLE_NAV_COOLDOWN_MS = 1400
let lastNavAt = 0

function listCount(): number {
  return Math.min(items.length, LENS_LIST_SIZE)
}

function itemAt(index: number): NewsItem | null {
  return items[index] ?? null
}

function linesFor(item: NewsItem): { lines: string[]; ai: boolean } {
  const ai = aiLines.get(item.link)
  if (ai && ai.length) return { lines: ai, ai: true }
  return { lines: summaryLines(item), ai: false }
}

// ── 안경 ──────────────────────────────────────────────────────────────────
async function paintList(): Promise<void> {
  mode = 'list'
  const label = catInfo(settings.cat).label
  const status = listStatus(label, selected, listCount() || LENS_LIST_SIZE)
  // OS 목록(안경)은 선택을 테두리로 그리므로 글자로 ▶ 를 넣지 않는다.
  // 미리보기와 목록 컴포넌트가 거절된 안경에서만 ▶ 를 글자로 옮긴다.
  const mark = glasses.marksSelectionInList === true
  const labels = listLabels(items, selected, lensGeo, LENS_LIST_SIZE, mark)
  await glasses.showList(status, labels)
  glasses.setSelected?.(selected)
}

async function paintArticle(index: number): Promise<void> {
  const item = itemAt(index)
  if (!item) {
    await paintList()
    return
  }
  mode = 'article'
  articleIndex = index
  const { lines, ai } = linesFor(item)
  const body = buildArticleText(item, lines, lensGeo)
  await glasses.showArticle(articleStatus(index, listCount()), body)
  ui.showArticle(item, lines, {
    ai,
    index,
    note: ai
      ? 'AI가 다듬은 3줄입니다.'
      : lines.length
        ? '구글 뉴스에는 본문이 없어, 같은 사건을 다룬 다른 매체 헤드라인을 핵심 3줄로 씁니다.'
        : '관련 보도를 받지 못했습니다. 원문은 폰에서 열어 확인해 주세요.',
  })
}

async function repaint(): Promise<void> {
  if (mode === 'article') await paintArticle(articleIndex)
  else await paintList()
}

// ── 뉴스 받기 ─────────────────────────────────────────────────────────────
async function load(cat: NewsCat = settings.cat, opts: { nocache?: boolean } = {}): Promise<void> {
  if (loading) return
  loading = true
  const label = catInfo(cat).label
  ui.setStatus('busy', `${label} 받는 중…`)
  ui.setFetchedNote('구글 뉴스에서 헤드라인을 받고 있습니다…')
  await glasses.showList(`${label} · 받는 중`, ['불러오는 중…'])
  let result: NewsResult
  try {
    result = await fetchNews(relayBase(settings.relayUrl), cat, {
      limit: PHONE_LIST_SIZE,
      nocache: opts.nocache === true,
    })
  } catch (err) {
    loading = false
    ui.setStatus('error', err instanceof Error ? err.message : '뉴스를 받지 못했습니다.')
    ui.setFetchedNote('뉴스를 받지 못했습니다.', 'error')
    await paintList()
    return
  }
  loading = false

  if (!result.ok) {
    ui.setStatus('error', result.message ?? '뉴스를 받지 못했습니다.')
    ui.setFetchedNote(result.message ?? '뉴스를 받지 못했습니다.', 'error')
    ui.setVia('받지 못함', 'warn')
    if (items.length) {
      // 지난 목록은 그대로 두고 안경도 그 목록으로 돌린다.
      if (mode === 'article') await paintArticle(articleIndex)
      else await paintList()
    } else {
      await glasses.showArticle(`${label} · 실패`, '휴대폰 화면을 확인하세요.\n\n설정에서 중계 서버 주소를 확인하고 새로고침해 주세요.')
    }
    return
  }

  items = result.items
  aiLines = new Map()
  selected = 0
  articleIndex = 0
  fetchedAt = Date.now()
  const when = new Date(fetchedAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })
  ui.renderList(items, 0)
  ui.setVia(viaLabel(result), result.stale ? 'warn' : 'on')
  ui.setFetchedNote(
    result.stale
      ? `${when} · 구글 뉴스가 응답하지 않아 지난 헤드라인입니다 (${items.length}건)`
      : `${when} 갱신 · ${label} ${items.length}건 · ${result.via === 'proxy' ? '공개 프록시로 직접' : '내 중계 서버'}`,
    result.stale ? 'error' : undefined,
  )
  ui.setStatus('ok', `${label} · ${items.length}건`)
  ui.clearArticle()
  await paintList()
}

/** 기사 하나 열기: RSS 3줄을 먼저 띄우고, 키가 있으면 AI 요약으로 다듬는다. */
async function openArticle(index: number): Promise<void> {
  const item = itemAt(index)
  if (!item) return
  selected = index
  lastNavAt = 0
  await paintArticle(index)
  ui.setStatus('ok', `기사 ${index + 1}/${listCount()} · 안경에 띄웠습니다`)

  const provider = aiProvider(settings)
  const related = summaryLines(item, 3)
  if (!provider || !related.length) {
    if (provider) ui.showSaveNote('이 기사는 관련 헤드라인이 없어 AI 요약을 건너뜁니다.')
    return
  }
  const res = await summarize(
    item,
    {
      provider,
      groqKey: settings.groqKey,
      groqModel: settings.groqModel,
      geminiKey: settings.geminiKey,
      geminiModel: settings.geminiModel,
    },
    related,
  )
  if (!res.ok || !res.lines.length) {
    if (res.message) ui.showSaveNote(`AI 요약을 쓰지 못했습니다: ${res.message}`, 'error')
    return
  }
  // 그새 다른 기사를 열었으면 덮어쓰지 않는다.
  if (mode !== 'article' || itemAt(articleIndex)?.link !== item.link) return
  aiLines.set(item.link, res.lines)
  await paintArticle(articleIndex)
  ui.setStatus('ok', `${res.provider === 'groq' ? 'Groq' : 'Gemini'}가 다듬은 3줄`)
}

async function backToList(): Promise<void> {
  mode = 'list'
  // 목록을 다시 그리면 OS 의 선택이 첫 줄로 돌아간다. 그 현실에 맞춘다.
  selected = 0
  await paintList()
  ui.setStatus('ok', `${items.length}건 · 쓸기: 고르기 · 톡: 열기`)
}

function navigateArticle(delta: number): void {
  if (Date.now() - lastNavAt < ARTICLE_NAV_COOLDOWN_MS) return
  const next = Math.max(0, Math.min(listCount() - 1, articleIndex + delta))
  if (next === articleIndex) return
  lastNavAt = Date.now()
  void openArticle(next)
}

// ── 읽어 주기 (이어폰) ────────────────────────────────────────────────────
let webhookSpeaking = false
let webhookTimer: ReturnType<typeof setTimeout> | null = null
let voiceEpoch = 0
const WEBHOOK_READ_MAX_MS = 90_000
let voiceTimer: ReturnType<typeof setInterval> | null = null

function clearWebhookTimer(): void {
  if (webhookTimer) clearTimeout(webhookTimer)
  webhookTimer = null
}

function markWebhookSpeaking(text: string): void {
  clearWebhookTimer()
  webhookSpeaking = true
  const ms = Math.min(WEBHOOK_READ_MAX_MS, Math.max(4000, text.length * 130)) / settings.ttsRate + 2000
  webhookTimer = setTimeout(() => {
    webhookTimer = null
    webhookSpeaking = false
    ui.setReading(false)
  }, ms)
  ui.setReading(true)
}

async function speakThroughWebhook(text: string): Promise<void> {
  const hook = normalizeWebhookUrl(settings.ttsWebhookUrl)
  if (!hook) {
    ui.showTtsNote(NO_SPEECH_TEXT, false)
    return
  }
  const epoch = voiceEpoch
  const result = await sendSpeechWebhook(hook, text)
  if (!result.ok) {
    ui.showTtsNote(result.message ?? 'MacroDroid 웹훅을 부르지 못했습니다.', false)
    return
  }
  // 정지를 누른 뒤에 도착한 글은 읽지 않는다.
  if (epoch !== voiceEpoch) {
    void sendStopWebhook(hook)
    return
  }
  markWebhookSpeaking(text)
  ui.showTtsNote('MacroDroid가 이어폰으로 읽습니다. 두 번 톡(또는 ⏹ 정지)으로 멈춥니다.', true)
}

function watchVoice(): void {
  if (voiceTimer) return
  voiceTimer = setInterval(() => {
    if (!isSpeaking()) {
      ui.setReading(false)
      if (voiceTimer) clearInterval(voiceTimer)
      voiceTimer = null
    }
  }, 500)
}

/** 지금 안경의 기사(목록이면 고른 기사) 읽기. */
function readCurrent(index?: number): void {
  const item = index !== undefined ? itemAt(index) : mode === 'article' ? itemAt(articleIndex) : itemAt(selected)
  if (!item) return
  const { lines } = linesFor(item)
  const text = articleSpeech(item, lines)
  if (speechAvailable()) {
    if (!speak(text, settings.ttsRate)) {
      ui.showTtsNote('소리를 재생하지 못했습니다. 휴대폰 음량을 확인하세요.', false)
      return
    }
    ui.setReading(true)
    watchVoice()
    return
  }
  void speakThroughWebhook(text)
}

function stopVoice(keepWebhook = false): void {
  if (keepWebhook && webhookSpeaking) return
  stopSpeaking()
  if (voiceTimer) {
    clearInterval(voiceTimer)
    voiceTimer = null
  }
  const wasWebhook = webhookSpeaking
  webhookSpeaking = false
  voiceEpoch += 1
  clearWebhookTimer()
  ui.setReading(false)
  if (wasWebhook && !speechAvailable()) {
    const hook = normalizeWebhookUrl(settings.ttsWebhookUrl)
    if (hook) void sendStopWebhook(hook)
  }
}

function isReading(): boolean {
  return isSpeaking() || webhookSpeaking
}

// ── 안경 입력 ─────────────────────────────────────────────────────────────
glasses.onInput((signal) => {
  if (signal.kind === 'tap') {
    if (mode === 'list') void openArticle(signal.index ?? selected)
    else void backToList()
    return
  }
  if (signal.kind === 'doubleTap') {
    // 읽는 중이면 정지, 아니면 지금 기사를 읽는다(웹훅이면 __STOP__).
    if (isReading()) stopVoice()
    else readCurrent()
    return
  }
  if (signal.kind === 'scrollUp' || signal.kind === 'scrollDown') {
    if (mode === 'article') {
      navigateArticle(signal.kind === 'scrollDown' ? 1 : -1)
      return
    }
    // 목록: OS 가 알려 준 선택 항목이 있으면 그 값이 진실이다.
    const count = listCount()
    if (!count) return
    const base = signal.index !== undefined ? signal.index : selected
    const next =
      signal.index !== undefined
        ? base
        : Math.max(0, Math.min(count - 1, base + (signal.kind === 'scrollDown' ? 1 : -1)))
    if (next === selected && signal.index === undefined) return
    selected = Math.max(0, Math.min(count - 1, next))
    if (glasses.marksSelectionInList) {
      // ▶ 를 옮겨야 하므로 목록을 다시 그린다(OS 목록만 다시 그리면 안 된다).
      void paintList()
      return
    }
    void glasses.setStatus(listStatus(catInfo(settings.cat).label, selected, count))
    glasses.setSelected?.(selected)
    return
  }
  if (signal.kind === 'foregroundExit') {
    // 주머니 속에서도 읽던 기사는 이어폰에서 계속된다.
    stopVoice(true)
    return
  }
  if (signal.kind === 'foregroundEnter') {
    if (items.length && Date.now() - fetchedAt > 3 * 60 * 1000) void load(settings.cat)
    else void repaint()
  }
})

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') stopVoice(true)
    else if (items.length && Date.now() - fetchedAt > 3 * 60 * 1000) void load(settings.cat)
    else void repaint()
  })
}

// ── 폰 화면 ───────────────────────────────────────────────────────────────
function applySettings(next: Settings, note?: string): void {
  const before = settings
  settings = next
  persist(settings)
  ui.syncSettings(settings)
  if (note) ui.showSaveNote(note, 'ok')
  // 카테고리를 바꿔 저장했으면 그 카테고리를 바로 받아 온다.
  if (before.cat !== settings.cat) void load(settings.cat)
}

ui.mountUi(settings, glasses.isReal, {
  onCat: (cat) => {
    settings = { ...settings, cat }
    persist(settings)
    void load(cat)
  },
  onRefresh: () => void load(settings.cat, { nocache: true }),
  onOpen: (index) => void openArticle(index),
  onRead: (index) => {
    if (index !== undefined && mode !== 'article') void openArticle(index).then(() => readCurrent(index))
    else if (index !== undefined) {
      readCurrent(index)
    } else readCurrent()
  },
  onStop: () => stopVoice(),
  onTtsTest: () => {
    if (!speechAvailable()) {
      if (!normalizeWebhookUrl(settings.ttsWebhookUrl)) {
        ui.showTtsNote(NO_SPEECH_TEXT, false)
        return
      }
      ui.showTtsNote('MacroDroid 웹훅으로 소리 테스트를 보냈습니다. 2~3초 뒤 이어폰에서 들리는지 확인하세요.', true)
      void speakThroughWebhook('안녕하세요. 이븐 뉴스입니다. 이렇게 기사를 읽어 드립니다.')
      return
    }
    const r = testSpeak(settings.ttsRate)
    ui.showTtsNote(r.message, r.ok)
  },
  onPrefs: (patch) => {
    settings = { ...settings, ...patch }
    persist(settings)
    ui.syncSettings(settings)
  },
  onSave: (next) => {
    const clean = parseSettings(JSON.stringify(next))
    const hasAi = !!aiProvider(clean)
    applySettings(
      clean,
      hasAi
        ? '저장했습니다. 이제 기사를 열면 AI가 3줄을 다듬어 줍니다.'
        : '저장했습니다. 키 없이도 관련 헤드라인 3줄로 바로 동작합니다.',
    )
  },
  onCheckRelay: (url) => {
    ui.showRelayCheckText('확인 중…', 'busy')
    checkRelay(url || settings.relayUrl)
      .then((r) => ui.showRelayCheckText(r.message, r.ok ? 'ok' : 'error'))
      .catch(() => ui.showRelayCheckText('중계 서버를 확인하지 못했습니다.', 'error'))
  },
  onCheckAi: (provider, key, model) => {
    ui.showKeyCheckText(provider, '확인 중…', 'busy')
    checkAiKey(provider, key, model)
      .then((r) => ui.showKeyCheck(provider, r))
      .catch((e: unknown) =>
        ui.showKeyCheck(provider, {
          ok: false,
          message: e instanceof Error ? e.message : '확인하지 못했습니다.',
        }),
      )
  },
})

async function start(): Promise<void> {
  ui.setCatButtons(settings.cat)
  ui.setStatus('busy', '뉴스 받는 중…')
  ui.setReading(false)
  const created = await glasses.showList(
    listStatus(catInfo(settings.cat).label, 0, LENS_LIST_SIZE),
    ['불러오는 중…'],
  )
  if (!created && glasses.isReal) ui.setStatus('error', '안경 화면을 만들지 못했습니다. 안경 연결을 확인하세요.')
  await load(settings.cat)
}

await start()
