import { getTextWidth } from '@evenrealities/pretext'
import './styles.css'
import {
  askQuestion,
  checkGeminiKey,
  checkGroqKey,
  narrationFor,
  type AskResult,
} from './ask'
import { Conversation, MAX_CONTEXT_TURNS } from './conversation'
import { bodyGeometry, connectGlasses } from './glasses'
import { EMPTY_LENS, buildAnswerDoc, lensPages, lensStatus, pageTag, pageText } from './lens'
import { Recorder, trimTrailingSilence } from './recorder'
import {
  SETTINGS_KEY,
  engineLabel,
  hasAnswerKey,
  parseSettings,
  sttLabel,
  sttRoute,
  type Settings,
} from './settings'
import {
  NO_SPEECH_MESSAGE,
  checkDeepgramKey,
  pcmSeconds,
  toWav,
  transcribeDeepgram,
  transcribeGroq,
  usableTranscript,
} from './stt'
import { NO_TTS_TEXT, TTS_SAMPLE, isSpeaking, speak, speechAvailable, stopSpeaking, testSpeak } from './tts'
import * as ui from './ui'
import { normalizeWebhookUrl, sendSpeechWebhook, sendStopWebhook } from './webhook'
import { startWebSpeech, webSpeechSupported, type WebSpeechHandle } from './web-speech'

const glasses = await connectGlasses()
const conversation = new Conversation()

function readBrowserStorage(): string {
  try {
    return localStorage.getItem(SETTINGS_KEY) ?? ''
  } catch {
    return ''
  }
}

// The Even app keeps its own storage; window.localStorage is the fallback (and
// what the browser preview uses). The API keys live only here, on this device.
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
const lensGeo = { maxWidth: geo.maxWidth, maxLines: geo.maxLines, measure: getTextWidth }

let pages: string[] = [EMPTY_LENS]
let pageIndex = 0
let lensStatusText = ''
let lensBody = ''
let phase: ui.Phase = 'idle'
let recorder: Recorder | null = null
let webSpeech: WebSpeechHandle | null = null
let busy = false
let lastAnswer: AskResult | null = null
let voiceTimer: ReturnType<typeof setInterval> | null = null
let lastPcmAt = 0
let micStartedAt = 0

const PROVIDER: Record<AskResult['provider'], string> = { groq: 'Groq', gemini: 'Gemini' }

const HINT = '안경 다리 한 번: 말하기 · 답변 넘기기, 두 번: 읽기 정지.'

// ── Lens ────────────────────────────────────────────────────────────────────
async function paintLens(statusText: string, body: string): Promise<void> {
  if (statusText !== lensStatusText) {
    lensStatusText = statusText
    await glasses.setStatus(statusText)
  }
  if (body !== lensBody) {
    lensBody = body
    await glasses.setBody(body)
  }
  ui.previewLens(statusText, body)
}

async function showPage(): Promise<void> {
  const more = pages.length > 1 && pageIndex < pages.length - 1
  await paintLens(
    lensStatus(['답변', pageTag(pageIndex, pages.length), more ? '탭: 다음' : '탭: 또 묻기']),
    pageText(pages, pageIndex),
  )
}

async function showIdleLens(): Promise<void> {
  pageIndex = 0
  pages = [EMPTY_LENS]
  await paintLens('Even AI', EMPTY_LENS)
}

async function nextPage(): Promise<void> {
  if (pageIndex < pages.length - 1) {
    pageIndex++
    await showPage()
    return
  }
  // Past the last page the same tap starts the next question.
  await startListening()
}

// ── Voice out ───────────────────────────────────────────────────────────────
function watchVoice(): void {
  if (voiceTimer) return
  voiceTimer = setInterval(() => {
    const speaking = isSpeaking()
    ui.setTtsBusy(speaking)
    if (!speaking && voiceTimer) {
      clearInterval(voiceTimer)
      voiceTimer = null
    }
  }, 400)
}

function speakAnswer(answer: AskResult): void {
  if (speechAvailable()) {
    if (!speak(narrationFor(answer), settings.ttsRate)) {
      ui.showTtsTest({ ok: false, message: '소리를 재생하지 못했어요. 휴대폰 음량을 확인해 주세요.' })
      return
    }
    ui.setTtsBusy(true)
    watchVoice()
    return
  }
  // This WebView has no speech engine (Even app). MacroDroid can still speak
  // with the phone's own voice, so the answer goes out through the webhook.
  void speakThroughWebhook(narrationFor(answer))
}

// ── MacroDroid reading ──────────────────────────────────────────────────────
// The webhook hands the line to MacroDroid, which speaks with the phone's own
// voice. Nothing comes back from it, so “reading” is estimated from the length
// of the line (the rule the local engine's watchdog uses) and ended early by
// 정지 or a double tap, which post __STOP__ to the same address.
/** True while MacroDroid is (probably) still reading the line we handed over. */
let webhookSpeaking = false
let webhookTimer: ReturnType<typeof setTimeout> | null = null
/** No line needs credit for longer than this, however slowly it is read. */
const WEBHOOK_READ_MAX_MS = 90_000
/** Bumped by every stop, so a line still in flight can be cancelled on arrival. */
let voiceEpoch = 0

function clearWebhookTimer(): void {
  if (webhookTimer) clearTimeout(webhookTimer)
  webhookTimer = null
}

function markWebhookSpeaking(text: string): void {
  clearWebhookTimer()
  webhookSpeaking = true
  const ms =
    Math.min(WEBHOOK_READ_MAX_MS, Math.max(4000, text.length * 220)) / settings.ttsRate + 2000
  webhookTimer = setTimeout(() => {
    webhookTimer = null
    webhookSpeaking = false
    ui.setTtsBusy(false)
  }, ms)
  ui.setTtsBusy(true)
}

async function speakThroughWebhook(text: string): Promise<void> {
  const hook = normalizeWebhookUrl(settings.ttsWebhookUrl)
  if (!hook) return
  const epoch = voiceEpoch
  const result = await sendSpeechWebhook(hook, text)
  if (!result.ok) {
    ui.showTtsTest({ ok: false, message: result.message ?? 'MacroDroid 웹훅을 부르지 못했어요.' })
    return
  }
  // 정지 (or a double tap) came while the request was in flight: the line must
  // not start playing after the wearer already stopped it.
  if (epoch !== voiceEpoch) {
    void sendStopWebhook(hook)
    return
  }
  markWebhookSpeaking(text)
}

/**
 * Stops the voice: this screen's engine, and MacroDroid when it is the one
 * reading (only the phone can stop its own speech, so it gets __STOP__).
 * `keepWebhook` is for leaving the screen, where that speech should carry on in
 * the wearer's ear with the phone in a pocket.
 */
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
  ui.setTtsBusy(false)
  if (wasWebhook && !speechAvailable()) {
    const hook = normalizeWebhookUrl(settings.ttsWebhookUrl)
    if (hook) void sendStopWebhook(hook)
  }
}

function replay(): void {
  if (!lastAnswer) return
  stopVoice()
  speakAnswer(lastAnswer)
}

// ── Errors and keys ─────────────────────────────────────────────────────────
async function fail(message: string): Promise<void> {
  busy = false
  recorder = null
  if (webSpeech) {
    webSpeech.cancel()
    webSpeech = null
  }
  await glasses.stopMic()
  ui.setMicLevel(0)
  setPhase('error')
  ui.setStatus('error', message)
  ui.setAskNote(message, 'error')
  await paintLens(lensStatus(['문제가 생겼어요']), '휴대폰 화면을 확인해 주세요.')
}

function requireAnswerKey(): void {
  const msg = '먼저 설정에서 Groq 키를 넣어 주세요. 무료이고 카드도 필요 없어요.'
  ui.setStatus('error', 'Groq 키가 필요해요')
  ui.setAskNote(msg, 'error')
  ui.openSettings()
  void paintLens(lensStatus(['설정이 필요해요']), '휴대폰에서 Groq 키를 넣어 주세요.')
}

function readyStatus(): string {
  const route = speechRoute()
  return `준비됐어요 · ${sttLabel(route)} · ${engineLabel(settings)}`
}

/**
 * The speech route that can actually run here. The Even app's WebView reports a
 * phone recogniser and then blocks it (`not-allowed`), so inside the app that is
 * no route at all — only a saved Groq/Deepgram key can listen.
 */
function speechRoute(): ReturnType<typeof sttRoute> {
  const route = sttRoute(settings, webSpeechSupported())
  return route === 'browser' && glasses.isReal ? 'none' : route
}

function setPhase(p: ui.Phase): void {
  phase = p
  ui.setPhase(p)
}

/** Read through a call so TypeScript does not narrow `phase` across an await. */
function listening(): boolean {
  return phase === 'listening'
}

// ── Listening ───────────────────────────────────────────────────────────────
async function startListening(): Promise<void> {
  if (busy || phase === 'thinking' || listening()) return
  stopVoice()
  // Without an answer key a recording would only end in an error, so say what
  // is missing before the wearer talks into the microphone.
  if (!hasAnswerKey(settings)) {
    requireAnswerKey()
    return
  }

  const route = speechRoute()
  if (route === 'none') {
    if (!hasAnswerKey(settings)) requireAnswerKey()
    else {
      ui.setStatus('error', '말로 묻기 어려워요')
      ui.setAskNote(
        glasses.isReal
          ? 'Even 앱 화면에서는 폰 음성인식이 막혀 있어요. 설정에서 무료 Groq 키를 넣으면 말로 물을 수 있어요. 지금은 아래에 질문을 직접 적어 주세요.'
          : '지금은 음성을 알아들을 수 없어요. 설정에서 Groq 키를 넣거나, 아래에 질문을 직접 적어 주세요.',
        'error',
      )
      ui.openSettings()
    }
    return
  }

  ui.setHeard(null)
  ui.setMicLevel(0)
  ui.setAskNote(HINT)
  setPhase('listening')
  ui.setStatus('busy', '듣고 있어요')
  await paintLens(lensStatus(['듣는 중', '탭하면 바로 질문']), '말씀하세요…')

  if (route === 'browser') {
    startBrowserListening()
    return
  }

  recorder = new Recorder({ autoStop: settings.autoStop, silenceMs: settings.silenceMs })
  micStartedAt = Date.now()
  lastPcmAt = micStartedAt
  const r = await glasses.startMic(settings.micSource)
  if (!listening()) {
    // The wearer tapped again while the mic was opening.
    await glasses.stopMic()
    return
  }
  if (!r.ok) {
    recorder = null
    if (webSpeechSupported()) {
      ui.setAskNote(`${r.error ?? '마이크를 열지 못했어요.'} 폰 음성인식으로 들을게요.`, 'error')
      startBrowserListening()
      return
    }
    await fail(r.error ?? '마이크를 열지 못했어요.')
    return
  }
}

function startBrowserListening(): void {
  recorder = null
  let settled = false
  let deadline: ReturnType<typeof setTimeout> | null = null
  const once = (fn: () => void) => {
    if (settled) return
    settled = true
    if (deadline) clearTimeout(deadline)
    webSpeech = null
    fn()
  }
  // The phone's recogniser can sit silent on a bad network; do not leave the
  // wearer waiting on a screen that will never answer.
  deadline = setTimeout(() => once(() => void fail('음성인식이 응답하지 않아요. 다시 말해 주거나 설정에서 Groq 키를 넣어 주세요.')), 20000)
  webSpeech = startWebSpeech({
    lang: 'ko-KR',
    onInterim: (text) => ui.setHeard(text),
    onFinal: (text) =>
      once(() => {
        ui.setHeard(text)
        void ask(text, true)
      }),
    onError: (message) => once(() => void fail(message)),
    onEnd: () => once(() => void fail(NO_SPEECH_MESSAGE)),
  })
  if (!webSpeech) {
    if (deadline) clearTimeout(deadline)
    void fail('폰 음성인식을 열지 못했어요. 설정에서 Groq 키를 넣어 주시면 바로 돼요.')
  }
}

async function cancelListening(): Promise<void> {
  recorder = null
  if (webSpeech) {
    webSpeech.cancel()
    webSpeech = null
  }
  await glasses.stopMic()
  ui.setMicLevel(0)
  setPhase('idle')
}

async function finishListening(): Promise<void> {
  if (phase !== 'listening') return
  // The phone's recogniser finishes on its own pause; stop() lets it deliver.
  if (webSpeech) {
    const handle = webSpeech
    handle.stop()
    return
  }
  const rec = recorder
  if (!rec) {
    // The mic is still opening (or was already closed): an early second tap
    // ends the attempt instead of leaving the screen stuck on "듣고 있어요".
    await cancelListening()
    await noSpeech()
    return
  }
  recorder = null
  busy = true
  ui.setMicLevel(0)
  setPhase('thinking')
  ui.setStatus('busy', '알아듣는 중…')
  await glasses.stopMic()
  const pcm = rec.finish()
  if (!rec.heard || pcmSeconds(pcm) < 0.3) {
    busy = false
    await noSpeech()
    return
  }
  await transcribeAndAsk(pcm)
}

async function noSpeech(): Promise<void> {
  ui.setStatus('idle', '잘 못 들었어요')
  ui.setAskNote(NO_SPEECH_MESSAGE, 'error')
  setPhase('idle')
  await showIdleLens()
}

async function transcribeAndAsk(pcm: Int16Array): Promise<void> {
  try {
    await paintLens(lensStatus(['알아듣는 중']), '방금 하신 말을 글로 바꾸고 있어요…')
    const route = speechRoute()
    // Drop the hiss still held after the last word; Whisper reads it as speech.
    const wav = toWav(trimTrailingSilence(pcm))
    let raw = ''
    if (route === 'groq') raw = await transcribeGroq(wav, settings.groqKey, settings.groqSttModel)
    else if (route === 'deepgram') raw = await transcribeDeepgram(wav, settings.deepgramKey, settings.deepgramModel)
    else {
      busy = false
      await fail('지금은 음성을 알아들을 방법이 없어요. 설정에서 Groq 키를 넣어 주세요.')
      return
    }
    const question = usableTranscript(raw)
    if (!question) {
      busy = false
      await noSpeech()
      return
    }
    ui.setHeard(question)
    await ask(question, true)
  } catch (e) {
    await fail(e instanceof Error ? e.message : '음성을 알아듣지 못했어요.')
  }
}

// ── Asking ──────────────────────────────────────────────────────────────────
async function ask(text: string, viaVoice: boolean): Promise<void> {
  const question = text.trim()
  if (!question) return
  // No busy guard here: a recognised question arrives with `busy` already set
  // (the mic has stopped and the lens says 알아듣는 중). Double taps and a
  // second submission are stopped at the entry points instead.
  stopVoice()
  busy = true
  ui.setMicLevel(0)
  setPhase('thinking')
  ui.setStatus('busy', '생각하는 중…')
  ui.setAskNote(viaVoice ? '이렇게 들었어요. 다르면 다시 말해 주세요.' : '')

  // The turns before this question are the context; the new one follows them.
  const turns = conversation.recent(MAX_CONTEXT_TURNS)
  conversation.addUser(question)
  ui.renderLog(conversation.all())
  await paintLens(lensStatus(['생각 중…']), '잠깐만요…')

  try {
    if (!hasAnswerKey(settings)) {
      requireAnswerKey()
      busy = false
      setPhase('idle')
      return
    }
    const answer = await askQuestion(question, turns, settings)
    lastAnswer = answer
    // "웹 검색" is shown only when the answer really came from a live search.
    const meta = `${PROVIDER[answer.provider]} · ${answer.model}${answer.searched ? ' · 웹 검색' : ''}`
    conversation.addAssistant(narrationFor(answer), Date.now(), meta)
    ui.renderLog(conversation.all())
    pages = lensPages(buildAnswerDoc(answer), lensGeo)
    pageIndex = 0
    ui.showAnswer(answer, meta)
    ui.setAskNote(
      pages.length > 1
        ? '안경 다리 한 번: 다음 장 · 마지막 장에서 한 번 더: 또 묻기 · 두 번: 읽기 정지'
        : '안경 다리 한 번: 또 묻기 · 두 번: 읽기 정지',
    )
    ui.setStatus('ok', meta)
    setPhase('answer')
    await showPage()
    if (settings.ttsOn) speakAnswer(answer)
    else ui.setTtsBusy(false)
  } catch (e) {
    await fail(e instanceof Error ? e.message : '답변을 만들지 못했어요.')
  } finally {
    busy = false
  }
}

// ── Mic input ───────────────────────────────────────────────────────────────
glasses.onAudio((pcm) => {
  if (!recorder || phase !== 'listening') return
  lastPcmAt = Date.now()
  const done = recorder.push(pcm)
  ui.setMicLevel(recorder.level)
  if (done) void finishListening()
})

// A mic can be "on" and still deliver nothing (permission, a busy app, a host
// that answers true and stays silent). Say so instead of looking frozen.
setInterval(() => {
  if (phase !== 'listening' || !recorder) return
  const gap = Date.now() - Math.max(lastPcmAt, micStartedAt)
  if (gap > 3500) {
    ui.setAskNote('마이크에 소리가 안 들어와요. 설정에서 마이크를 “안경 마이크”로 바꾸거나, 잠시 뒤 다시 눌러 주세요.', 'error')
  }
}, 1200)

// ── Glasses input ───────────────────────────────────────────────────────────
glasses.onInput((input) => {
  if (input === 'tap') {
    if (phase === 'listening') void finishListening()
    else if (phase === 'thinking') return
    else if (phase === 'answer') void nextPage()
    else void startListening()
  } else if (input === 'doubleTap') {
    // Double tap is 정지 (1.0.3, at the wearer's request): the answer is in the
    // earphones and the phone is out of reach, so one gesture cuts it — here, or
    // by posting __STOP__ to MacroDroid in the Even app. It used to read the
    // answer again; that is now the phone's 다시 듣기 button. A single tap still
    // turns the page: the two gestures arrive as their own events
    // (DOUBLE_CLICK_EVENT vs CLICK_EVENT).
    stopVoice()
  } else if (input === 'foregroundExit') {
    void cancelListening()
    // MacroDroid speaks through the phone itself, so a locked screen does not
    // cut its line: the wearer is listening with the phone in a pocket.
    stopVoice(true)
  }
})

// ── Phone UI ────────────────────────────────────────────────────────────────
ui.mountUi(settings, glasses.isReal, {
  onMic: () => {
    if (phase === 'listening') void finishListening()
    else if (phase === 'thinking') return
    else void startListening()
  },
  onAsk: (text) => {
    if (busy || phase === 'thinking') return
    void (async () => {
      if (phase === 'listening') await cancelListening()
      await ask(text, false)
    })()
  },
  onPrefs: (patch) => {
    settings = { ...settings, ...patch }
    persist(settings)
    if (patch.ttsOn === false) stopVoice()
    if (!busy && phase === 'idle') ui.setStatus('idle', readyStatus())
  },
  onSave: (next) => {
    settings = next
    persist(settings)
    ui.syncSettings(settings)
    if (!hasAnswerKey(settings)) {
      ui.setStatus('error', 'Groq 또는 Gemini 키가 필요해요')
      ui.setAskNote('아래 “설정 · 목소리 인식과 AI”에서 무료 Groq 키를 넣어 주세요.', 'error')
      return
    }
    ui.setStatus('idle', readyStatus())
    ui.setAskNote(HINT)
  },
  onCheckKey: (provider, key) => {
    if (!key) {
      ui.showKeyCheck(provider, '키를 입력해 주세요.', 'error')
      return
    }
    ui.showKeyCheck(provider, '확인 중…', 'busy')
    const check =
      provider === 'groq'
        ? checkGroqKey(key).then((r) => {
            if (r.model && r.model !== settings.groqChatModel) {
              settings = { ...settings, groqChatModel: r.model }
              persist(settings)
              ui.showGroqChatModel(r.model)
            }
            return r
          })
        : provider === 'deepgram'
          ? checkDeepgramKey(key).then((message) => ({ ok: true, message }))
          : checkGeminiKey(key, settings.geminiModel)
    check
      .then((r) => ui.showKeyCheck(provider, r.message, r.ok ? 'ok' : 'error'))
      .catch((e: unknown) =>
        ui.showKeyCheck(provider, e instanceof Error ? e.message : '확인하지 못했어요.', 'error'),
      )
  },
  onReplay: () => replay(),
  onStop: () => stopVoice(),
  onTtsTest: () => {
    if (!speechAvailable()) {
      if (!normalizeWebhookUrl(settings.ttsWebhookUrl)) {
        ui.showTtsTest({ ok: false, message: NO_TTS_TEXT })
        return
      }
      ui.showTtsTest({
        ok: true,
        message: 'MacroDroid 웹훅으로 소리 테스트를 보냈어요. 2~3초 뒤 이어폰에서 들리는지 확인해 주세요.',
      })
      void speakThroughWebhook(TTS_SAMPLE)
      return
    }
    const r = testSpeak(settings.ttsRate)
    ui.showTtsTest(r)
    if (r.ok) watchVoice()
  },
  onClear: () => {
    stopVoice()
    void cancelListening()
    conversation.clear()
    ui.renderLog([])
    ui.clearAnswer()
    ui.setHeard(null)
    setPhase('idle')
    lastAnswer = null
    ui.setAskNote(HINT)
    ui.setStatus('idle', readyStatus())
    void showIdleLens()
  },
})

// ── Start ───────────────────────────────────────────────────────────────────
const created = await glasses.createPage('Even AI', EMPTY_LENS)
if (!created) ui.setStatus('error', '안경 화면을 만들지 못했어요. 안경 연결을 확인해 주세요.')
lensStatusText = 'Even AI'
lensBody = EMPTY_LENS
ui.previewLens(lensStatusText, lensBody)
ui.renderLog([])
ui.setTtsBusy(false)

if (!hasAnswerKey(settings)) {
  ui.setStatus('idle', 'API 키를 넣어 주세요')
  ui.setAskNote('아래 “설정 · 목소리 인식과 AI”에서 무료 Groq 키를 넣으면 바로 쓸 수 있어요.', 'error')
  ui.openSettings()
} else {
  ui.setStatus('idle', readyStatus())
}
