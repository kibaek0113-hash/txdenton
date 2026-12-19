// @vitest-environment happy-dom
// Loads the real index.html and drives the phone screen without a browser, so a
// broken element id or a missing handler fails here instead of on the phone.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Settings } from '../src/settings'
import { stopSpeaking } from '../src/tts'
import {
  clearAnswer,
  lensGeometry,
  mountUi,
  openSettings,
  previewLens,
  renderLog,
  setAskNote,
  setDashNote,
  setNotifyNote,
  showLocationHere,
  showDashQuotes,
  showGroqChatModel,
  showNotifyList,
  setHeard,
  setMicLevel,
  setPhase,
  setPhotoWaiting,
  setStatus,
  setTtsBusy,
  showAnswer,
  showKeyCheck,
  showPlaceLinks,
  showTtsTest,
  syncSettings,
} from '../src/ui'
import { parseStocks } from '../src/stocks'
import type { QuoteSnapshot } from '../src/dashboard'
import type { NotifyItem } from '../src/notify'

const html = readFileSync(join(process.cwd(), 'index.html'), 'utf8')
const bodyHtml = html
  .slice(html.indexOf('<body>') + 6, html.indexOf('</body>'))
  .replace(/<script[\s\S]*?<\/script>/g, '')

class FakeUtterance {
  lang = ''
  rate = 1
  voice: unknown = null
  onend: (() => void) | null = null
  onerror: (() => void) | null = null
  constructor(readonly text: string) {}
}

class FakeSynth {
  spoken: FakeUtterance[] = []
  getVoices() {
    return [{ name: 'Korean phone voice', lang: 'ko-KR' }]
  }
  speak(u: FakeUtterance) {
    this.spoken.push(u)
  }
  cancel() {}
}

function installSpeech() {
  Object.defineProperty(window, 'speechSynthesis', {
    value: new FakeSynth(),
    configurable: true,
    writable: true,
  })
  ;(globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance = FakeUtterance
}

function mount(overrides: Partial<Settings> = {}) {
  document.body.innerHTML = bodyHtml
  const settings: Settings = { ...DEFAULT_SETTINGS, ...overrides }
  const handlers = {
    onMic: vi.fn(),
    onAsk: vi.fn(),
    onPrefs: vi.fn(),
    onSave: vi.fn(),
    onCheckKey: vi.fn(),
    onReplay: vi.fn(),
    onStop: vi.fn(),
    onTtsTest: vi.fn(),
    onClear: vi.fn(),
    onClearLens: vi.fn(),
    onDashRefresh: vi.fn(),
    onNewNotifyToken: vi.fn(),
    onLocRefresh: vi.fn(),
    onMode: vi.fn(),
    onPhotoWait: vi.fn(),
    onPhotoCancel: vi.fn(),
    onPhotoCheck: vi.fn(),
    onPhotoFile: vi.fn(),
    onNews: vi.fn(),
    onNewsShow: vi.fn(),
    onNewsRead: vi.fn(),
    onNewsPick: vi.fn(),
    onSound: vi.fn(),
    onTransToggle: vi.fn(),
    onTransPause: vi.fn(),
    onTransClear: vi.fn(),
  }
  mountUi(settings, true, handlers)
  return { settings, handlers }
}

beforeEach(() => {
  installSpeech()
  stopSpeaking()
})

describe('phone screen', () => {
  it('finds every element the screen code looks up in index.html', () => {
    mount()
    const source = readFileSync(join(process.cwd(), 'src/ui.ts'), 'utf8')
    const ids = new Set<string>()
    for (const m of source.matchAll(/#([a-zA-Z][a-zA-Z0-9_-]*)/g)) ids.add(m[1])
    expect(ids.size).toBeGreaterThan(30)
    const missing = [...ids].filter((id) => !document.getElementById(id))
    expect(missing).toEqual([])
  })

  it('opens on the talk button, with no answer and an empty conversation', () => {
    mount()
    expect(document.querySelector('#mic-label')?.textContent).toBe('눌러서 말하기')
    expect((document.querySelector('#answer-card') as HTMLElement).hidden).toBe(true)
    renderLog([])
    expect(document.querySelector('#log .empty')?.textContent).toContain('아직 대화가 없어요')
    expect((document.querySelector('#set-tts') as HTMLInputElement).checked).toBe(true)
    expect((document.querySelector('#set-autostop') as HTMLInputElement).checked).toBe(true)
  })

  it('tells the wearer what a second tap does, by the auto-send setting', () => {
    mount()
    setPhase('listening')
    expect(document.querySelector('#mic-label')?.textContent).toBe('듣고 있어요')
    expect(document.querySelector('#mic-sub')?.textContent).toContain('알아서 보내요')

    mount({ autoStop: false })
    setPhase('listening')
    expect(document.querySelector('#mic-sub')?.textContent).toContain('다시 눌러')
  })

  it('shows the thinking state and blocks a second typed question', () => {
    mount()
    setPhase('thinking')
    expect(document.querySelector('#mic-label')?.textContent).toContain('생각하는 중')
    expect((document.querySelector('#ask-btn') as HTMLButtonElement).disabled).toBe(true)
  })

  it('keeps the answer title, short lines and provider on screen', () => {
    mount()
    showAnswer(
      { headline: '다낭은 지금 선선해요', lines: ['낮에는 27도예요', '저녁엔 22도예요'], detail: '긴팔을 챙기세요.' },
      'Groq · openai/gpt-oss-120b',
    )
    expect((document.querySelector('#answer-card') as HTMLElement).hidden).toBe(false)
    expect(document.querySelector('#answer-title')?.textContent).toBe('다낭은 지금 선선해요')
    expect(document.querySelectorAll('#answer-lines li')).toHaveLength(2)
    expect(document.querySelector('#answer-meta')?.textContent).toContain('openai/gpt-oss-120b')
    expect(document.querySelector('#answer-detail')?.textContent).toBe('긴팔을 챙기세요.')
    expect((document.querySelector('#replay-btn') as HTMLButtonElement).disabled).toBe(false)

    setTtsBusy(true)
    expect(document.querySelector('#replay-btn')?.textContent).toContain('읽는 중')
    expect((document.querySelector('#stop-btn') as HTMLButtonElement).disabled).toBe(false)

    clearAnswer()
    expect((document.querySelector('#answer-card') as HTMLElement).hidden).toBe(true)
  })

  it('renders the conversation as question and answer bubbles', () => {
    mount()
    renderLog([
      { role: 'user', text: '다낭 날씨 어때?', at: 1 },
      { role: 'assistant', text: '낮에는 더워요.', at: 2, meta: 'Groq · gpt-oss-120b' },
    ])
    const turns = document.querySelectorAll('#log .turn')
    expect(turns).toHaveLength(2)
    expect(turns[0].classList.contains('user')).toBe(true)
    expect(turns[1].classList.contains('assistant')).toBe(true)
    expect(turns[1].querySelector('.turn-meta')?.textContent).toBe('Groq · gpt-oss-120b')

    renderLog([])
    expect(document.querySelector('#log .empty')).toBeTruthy()
  })

  it('starts listening from the big button', () => {
    const { handlers } = mount()
    document.querySelector<HTMLButtonElement>('#mic-btn')?.click()
    expect(handlers.onMic).toHaveBeenCalledTimes(1)
  })

  it('sends a typed question and clears the box', () => {
    const { handlers } = mount()
    const input = document.querySelector('#ask-input') as HTMLInputElement
    input.value = '  다낭 날씨 어때?  '
    document
      .querySelector('#ask-form')
      ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    expect(handlers.onAsk).toHaveBeenCalledWith('다낭 날씨 어때?')
    expect(input.value).toBe('')

    input.value = '   '
    document
      .querySelector('#ask-form')
      ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    expect(handlers.onAsk).toHaveBeenCalledTimes(1)
  })

  it('turns the earphone switch off and stops what is playing', () => {
    const { handlers } = mount()
    const box = document.querySelector('#set-tts') as HTMLInputElement
    box.checked = false
    box.dispatchEvent(new Event('change', { bubbles: true }))
    expect(handlers.onPrefs).toHaveBeenCalledWith({ ttsOn: false })
    expect(handlers.onStop).toHaveBeenCalled()
  })

  it('sends the reading rate, auto-send and mic choices straight through', () => {
    const { handlers } = mount()
    const rate = document.querySelector('#set-tts-rate') as HTMLInputElement
    rate.value = '9'
    rate.dispatchEvent(new Event('change', { bubbles: true }))
    expect(handlers.onPrefs).toHaveBeenCalledWith({ ttsRate: 1.5 })

    const auto = document.querySelector('#set-autostop') as HTMLInputElement
    auto.checked = false
    auto.dispatchEvent(new Event('change', { bubbles: true }))
    expect(handlers.onPrefs).toHaveBeenCalledWith({ autoStop: false })

    const silence = document.querySelector('#set-silence') as HTMLInputElement
    silence.value = '800'
    silence.dispatchEvent(new Event('input', { bubbles: true }))
    expect(document.querySelector('#silence-label')?.textContent).toContain('0.8초')
    silence.dispatchEvent(new Event('change', { bubbles: true }))
    expect(handlers.onPrefs).toHaveBeenCalledWith({ silenceMs: 800 })

    const mic = document.querySelector('#set-mic') as HTMLSelectElement
    mic.value = 'glasses'
    mic.dispatchEvent(new Event('change', { bubbles: true }))
    expect(handlers.onPrefs).toHaveBeenCalledWith({ micSource: 'glasses' })

    const web = document.querySelector('#set-web') as HTMLInputElement
    expect(web.checked).toBe(true)
    web.checked = false
    web.dispatchEvent(new Event('change', { bubbles: true }))
    expect(handlers.onPrefs).toHaveBeenCalledWith({ web: false })
  })

  it('saves the lens auto-clear choice and empties the lens on demand', () => {
    const { handlers } = mount()
    const select = document.querySelector('#set-auto-clear') as HTMLSelectElement
    // 30 seconds is the default the wearer starts with.
    expect(select.value).toBe('30')
    expect(document.querySelector('#auto-clear-note')?.textContent).toContain('30초')

    select.value = '60'
    select.dispatchEvent(new Event('change', { bubbles: true }))
    expect(handlers.onPrefs).toHaveBeenCalledWith({ autoClearSec: 60 })
    expect(document.querySelector('#auto-clear-note')?.textContent).toContain('1분')

    select.value = '0'
    select.dispatchEvent(new Event('change', { bubbles: true }))
    expect(handlers.onPrefs).toHaveBeenCalledWith({ autoClearSec: 0 })
    expect(document.querySelector('#auto-clear-note')?.textContent).toContain('비우지 않음')

    document.querySelector<HTMLButtonElement>('#clear-lens-btn')?.click()
    expect(handlers.onClearLens).toHaveBeenCalledTimes(1)
  })

  it('saves every key, engine and model from the settings form', () => {
    const { handlers } = mount()
    ;(document.querySelector('#set-web') as HTMLInputElement).checked = false
    ;(document.querySelector('#set-stt') as HTMLSelectElement).value = 'deepgram'
    ;(document.querySelector('#set-llm') as HTMLSelectElement).value = 'gemini'
    ;(document.querySelector('#set-groq-key') as HTMLInputElement).value = ' gsk_abc '
    ;(document.querySelector('#set-groq-stt') as HTMLInputElement).value = 'whisper-large-v3'
    ;(document.querySelector('#set-groq-chat') as HTMLInputElement).value = 'qwen/qwen3-32b'
    ;(document.querySelector('#set-deepgram-key') as HTMLInputElement).value = 'dg'
    ;(document.querySelector('#set-key') as HTMLInputElement).value = 'AIza'
    ;(document.querySelector('#set-model') as HTMLInputElement).value = 'gemini-flash-latest'
    ;(document.querySelector('#set-mic') as HTMLSelectElement).value = 'phone'
    document
      .querySelector('#settings-form')
      ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))

    const saved = handlers.onSave.mock.calls[0][0] as Settings
    expect(saved.web).toBe(false)
    expect(saved.stt).toBe('deepgram')
    expect(saved.llm).toBe('gemini')
    expect(saved.groqKey).toBe('gsk_abc')
    expect(saved.groqSttModel).toBe('whisper-large-v3')
    expect(saved.groqChatModel).toBe('qwen/qwen3-32b')
    expect(saved.deepgramKey).toBe('dg')
    expect(saved.geminiKey).toBe('AIza')
    expect(saved.geminiModel).toBe('gemini-flash-latest')
    expect(saved.autoClearSec).toBe(30)
    expect(document.querySelector('#save-note')?.textContent).toBe('저장했어요.')
  })

  it('offers Gemini Live as an engine and saves its voice (1.1.4)', () => {
    const { handlers } = mount()
    const engine = document.querySelector('#set-llm') as HTMLSelectElement
    const values = [...engine.querySelectorAll('option')].map((o) => o.value)
    expect(values).toContain('live')
    expect(engine.textContent).toContain('Gemini Live')

    engine.value = 'live'
    ;(document.querySelector('#set-key') as HTMLInputElement).value = 'AIza'
    ;(document.querySelector('#set-live-voice') as HTMLSelectElement).value = 'Aoede'
    document
      .querySelector('#settings-form')
      ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    const saved = handlers.onSave.mock.calls[0][0] as Settings
    expect(saved.llm).toBe('live')
    expect(saved.liveVoice).toBe('Aoede')
  })

  it('shows the saved engine and voice when the settings box is filled', () => {
    mount({ llm: 'live', geminiKey: 'AIza', liveVoice: 'Puck' })
    expect((document.querySelector('#set-llm') as HTMLSelectElement).value).toBe('live')
    expect((document.querySelector('#set-live-voice') as HTMLSelectElement).value).toBe('Puck')
  })

  it('lets the wearer pick a Live voice from the dropdown, with women and men (1.4.7)', () => {
    const { handlers } = mount()
    const voice = document.querySelector('#set-live-voice') as HTMLSelectElement
    expect(voice.tagName).toBe('SELECT')
    const options = [...voice.querySelectorAll('option')]
    expect(options.map((o) => o.value)).toEqual(['Kore', 'Aoede', 'Charon', 'Puck', 'Fenrir', 'Orus'])
    // Each option says in Korean whose voice it is.
    expect(options.find((o) => o.value === 'Kore')?.textContent).toContain('여성')
    expect(options.find((o) => o.value === 'Charon')?.textContent).toContain('남성')
    // The help text says this is the real-time (Live) voice, and that the
    // photo/normal answer voice is the phone's own TTS instead.
    const help = voice.closest('label')?.querySelector('small')?.textContent ?? ''
    expect(help).toContain('Gemini Live')
    expect(help).toContain('실시간 대화')
    expect(help).toContain('TTS')

    voice.value = 'Charon'
    document
      .querySelector('#settings-form')
      ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    expect((handlers.onSave.mock.calls[0][0] as Settings).liveVoice).toBe('Charon')
  })

  it('keeps a voice name saved by an older install as an option of its own (1.4.7)', () => {
    mount({ llm: 'live', geminiKey: 'AIza', liveVoice: 'Zephyr' })
    const voice = document.querySelector('#set-live-voice') as HTMLSelectElement
    expect(voice.value).toBe('Zephyr')
    expect(voice.querySelector('option[value="Zephyr"]')?.textContent).toContain('Zephyr')
  })

  it('checks each key against the service it belongs to', () => {
    const { handlers } = mount()
    ;(document.querySelector('#set-groq-key') as HTMLInputElement).value = ' gsk_1 '
    ;(document.querySelector('#set-deepgram-key') as HTMLInputElement).value = 'dg_1'
    ;(document.querySelector('#set-key') as HTMLInputElement).value = 'AIza_1'
    document.querySelector<HTMLButtonElement>('#groq-check-btn')?.click()
    document.querySelector<HTMLButtonElement>('#deepgram-check-btn')?.click()
    document.querySelector<HTMLButtonElement>('#check-btn')?.click()
    expect(handlers.onCheckKey.mock.calls).toEqual([
      ['groq', 'gsk_1'],
      ['deepgram', 'dg_1'],
      ['gemini', 'AIza_1'],
    ])
  })

  it('shows what was heard and the microphone level', () => {
    mount()
    setHeard('다낭 날씨 어때')
    expect((document.querySelector('#heard') as HTMLElement).hidden).toBe(false)
    expect(document.querySelector('#heard')?.textContent).toContain('다낭 날씨 어때')
    setHeard(null)
    expect((document.querySelector('#heard') as HTMLElement).hidden).toBe(true)

    setMicLevel(0.5)
    expect(document.querySelector<HTMLElement>('#meter-fill')?.style.width).toBe('50.0%')
  })

  it('reports state, notes and key results with the right tone', () => {
    mount()
    setStatus('ok', '준비됐어요')
    expect(document.querySelector('#status')?.getAttribute('data-kind')).toBe('ok')
    setAskNote('잘 못 들었어요', 'error')
    expect(document.querySelector('#ask-note')?.getAttribute('data-kind')).toBe('error')
    showKeyCheck('groq', 'Groq 키가 정상이에요', 'ok')
    expect(document.querySelector('#groq-check-note')?.getAttribute('data-kind')).toBe('ok')
    showKeyCheck('deepgram', '키가 올바르지 않아요', 'error')
    expect(document.querySelector('#deepgram-check-note')?.textContent).toContain('올바르지')
    showTtsTest({ ok: true, message: '한국어 음성으로 읽어요.' })
    expect(document.querySelector('#tts-note')?.textContent).toContain('한국어')
  })

  it('keeps the model box in step when the key check finds a better model', () => {
    mount()
    showGroqChatModel('qwen/qwen3-32b')
    expect((document.querySelector('#set-groq-chat') as HTMLInputElement).value).toBe('qwen/qwen3-32b')
    syncSettings({ ...DEFAULT_SETTINGS, groqKey: 'gsk', ttsOn: false })
    expect((document.querySelector('#set-groq-key') as HTMLInputElement).value).toBe('gsk')
    expect((document.querySelector('#set-tts') as HTMLInputElement).checked).toBe(false)
  })

  it('shows and hides key characters', () => {
    mount()
    const key = document.querySelector('#set-groq-key') as HTMLInputElement
    expect(key.type).toBe('password')
    const toggle = document.querySelector<HTMLButtonElement>('.key-toggle[data-for="set-groq-key"]') as HTMLButtonElement
    toggle.click()
    expect(key.type).toBe('text')
    toggle.click()
    expect(key.type).toBe('password')
  })

  it('opens the settings box when a key is missing', () => {
    mount()
    const box = document.querySelector('#settings-box') as HTMLDetailsElement
    expect(box.open).toBe(false)
    openSettings()
    expect(box.open).toBe(true)
  })

  it('jumps to the settings from the ⚙️ 설정 tab at the end of the top row (1.5.0)', () => {
    mount()
    const box = document.querySelector('#settings-box') as HTMLDetailsElement
    const settingsTab = document.querySelector('#tab-settings') as HTMLButtonElement
    const assistantTab = document.querySelector('#mode-tabs .tab[data-mode="assistant"]') as HTMLButtonElement
    expect(settingsTab.textContent).toContain('설정')
    expect(settingsTab.getAttribute('aria-selected')).toBe('false')

    settingsTab.click()
    expect(box.open).toBe(true)
    expect(settingsTab.getAttribute('aria-selected')).toBe('true')
    // One highlight: the mode tab behind it lets go while the settings are open.
    expect(assistantTab.getAttribute('aria-selected')).toBe('false')
    expect(document.querySelector('#mode-hint')?.textContent).toContain('설정')
  })

  it('takes the settings tab back when the box is closed by hand', () => {
    mount()
    const box = document.querySelector('#settings-box') as HTMLDetailsElement
    const settingsTab = document.querySelector('#tab-settings') as HTMLButtonElement
    settingsTab.click()
    box.open = false
    box.dispatchEvent(new Event('toggle'))
    expect(settingsTab.getAttribute('aria-selected')).toBe('false')
    expect(document.querySelector('#mode-tabs .tab[data-mode="assistant"]')?.getAttribute('aria-selected')).toBe('true')
    expect(document.querySelector('#mode-hint')?.textContent).toBe('말로 묻고 답을 듣기')
  })

  it('folds the settings away when a mode tab is pressed, and highlights it alone', () => {
    mount()
    const box = document.querySelector('#settings-box') as HTMLDetailsElement
    ;(document.querySelector('#tab-settings') as HTMLButtonElement).click()
    expect(box.open).toBe(true)
    ;(document.querySelector('#mode-tabs .tab[data-mode="photo"]') as HTMLButtonElement).click()
    expect(box.open).toBe(false)
    expect(document.querySelector('#tab-settings')?.getAttribute('aria-selected')).toBe('false')
  })

  it('mirrors the lens page in its real 576×288 boxes, and knows the geometry', () => {
    mount()
    previewLens('page', { 1: '답변 · 2/3', 2: '· 낮에는 27도예요' })
    const boxes = [...document.querySelectorAll('#lens-preview .lens-canvas .lens-box')]
    expect(boxes).toHaveLength(2)
    expect(boxes[0].textContent).toBe('답변 · 2/3')
    expect(boxes[1].textContent).toContain('27도')
    expect(lensGeometry().maxLines).toBe(9)
  })

  it('shows the two-column dashboard at the side-by-side positions the glass uses', () => {
    mount()
    previewLens('cols2', { 3: '11:40', 4: '삼성전자 175,900 ▼5.9%', 1: '시세 · 두 번 톡: 접기' })
    const lens = document.getElementById('lens-preview')!
    expect(lens.dataset.layout).toBe('cols2')
    const boxes = [...lens.querySelectorAll<HTMLElement>('.lens-box')]
    expect(boxes.map((b) => [b.style.left, b.style.top, b.style.width, b.style.height])).toEqual([
      ['0px', '0px', '172px', '248px'],
      ['180px', '0px', '396px', '248px'],
      ['0px', '252px', '576px', '36px'],
    ])
    expect(boxes[1].textContent).toContain('▼5.9%')
    expect(boxes[0].classList.contains('bordered')).toBe(true)
  })

  it('lists the left box’s lines as checkboxes, with the default three checked (1.4.6)', () => {
    mount()
    const rows = [...document.querySelectorAll<HTMLInputElement>('#left-items input[type=checkbox]')]
    expect(rows.map((box) => box.dataset.left)).toEqual([
      'time',
      'weather',
      'battery',
      'usd',
      'vnd',
      'jpy',
      'world',
      'memo',
      'dday',
    ])
    expect(rows.filter((box) => box.checked).map((box) => box.dataset.left)).toEqual(['time', 'weather', 'battery'])
    // The city, the memo and the D-Day fields are there only when their line is on.
    expect((document.getElementById('left-world-row') as HTMLElement).hidden).toBe(true)
    expect((document.getElementById('left-memo-row') as HTMLElement).hidden).toBe(true)
    expect((document.getElementById('left-dday-row') as HTMLElement).hidden).toBe(true)
    expect(document.getElementById('left-note')?.textContent).toContain('5줄')
  })

  it('saves a checked line at once, and shows its own fields as they are turned on', () => {
    const { handlers } = mount({ leftItems: 'time,memo' })
    const jpy = document.getElementById('set-left-jpy') as HTMLInputElement
    jpy.checked = true
    jpy.dispatchEvent(new Event('change', { bubbles: true }))
    // The card order is the app's, whatever order the boxes were ticked in.
    expect(handlers.onPrefs).toHaveBeenCalledWith({ leftItems: 'time,jpy,memo' })

    const memo = document.getElementById('set-left-memo-text') as HTMLInputElement
    expect((document.getElementById('left-memo-row') as HTMLElement).hidden).toBe(false)
    memo.value = '치과 서류'
    memo.dispatchEvent(new Event('change', { bubbles: true }))
    expect(handlers.onPrefs).toHaveBeenCalledWith({ leftMemo: '치과 서류' })

    const day = document.getElementById('set-left-dday-date') as HTMLInputElement
    day.value = '2027-01-31'
    day.dispatchEvent(new Event('change', { bubbles: true }))
    expect(handlers.onPrefs).toHaveBeenCalledWith({ leftDdayDate: '2027-01-31' })

    const zone = document.getElementById('set-left-world-zone') as HTMLSelectElement
    expect(zone.options.length).toBeGreaterThan(5)
    zone.value = 'America/New_York'
    zone.dispatchEvent(new Event('change', { bubbles: true }))
    expect(handlers.onPrefs).toHaveBeenCalledWith({ leftWorld: 'America/New_York' })
  })

  it('warns when more lines are checked than the card holds', () => {
    mount({ leftItems: 'time,weather,battery,usd,vnd,jpy,world,memo,dday' })
    const note = document.getElementById('left-note')!
    expect(note.dataset.kind).toBe('error')
    expect(note.textContent).toContain('11줄')
    expect(note.textContent).toContain('8줄')
  })

  it('shows a slim strip at the top or the bottom, leaving the rest of the lens empty', () => {
    mount()
    previewLens('slimTop', { 2: '11:40 · 다낭 맑음 30° · $1,325 · 100동 5.09' })
    let box = document.querySelector<HTMLElement>('#lens-preview .lens-box')!
    expect([box.style.top, box.style.height]).toEqual(['0px', '96px'])

    previewLens('slimBottom', { 2: '11:40 · 다낭 맑음 30° · $1,325 · 100동 5.09' })
    box = document.querySelector<HTMLElement>('#lens-preview .lens-box')!
    expect([box.style.top, box.style.height]).toEqual(['192px', '96px'])
  })

  it('draws nothing at all on a folded lens', () => {
    mount()
    previewLens('blank', { 2: '' })
    const box = document.querySelector<HTMLElement>('#lens-preview .lens-box')!
    expect(box.textContent).toBe('')
    expect(box.classList.contains('bordered')).toBe(false)
  })

  it('draws the native list of the menu layout with the focused row highlighted', () => {
    mount()
    previewLens('menu', {
      1: '[비서] 공항 뉴스 통역 사진 소리 · 내 공항 · 인천공항 ICN',
      5: '1. AI 비서 (말로 묻기 · 공항 변경)\n2. 내 공항 (혼잡도·환율·날씨)\n3. 라운지 · 흡연실 · 길안내\n4. 근처 맛집 · 길찾기\n5. 실시간 뉴스 · 통역',
    })
    const lens = document.getElementById('lens-preview')!
    expect(lens.dataset.layout).toBe('menu')
    const boxes = [...lens.querySelectorAll<HTMLElement>('.lens-box')]
    expect(boxes).toHaveLength(2)
    // The status line stays on top; the list fills the rest of the lens.
    expect(boxes[0].dataset.id).toBe('1')
    expect(boxes[0].style.height).toBe('34px')
    expect(boxes[1].classList.contains('lens-list')).toBe(true)
    expect([boxes[1].style.top, boxes[1].style.height]).toEqual(['34px', '254px'])
    const rows = [...boxes[1].querySelectorAll<HTMLElement>('.lens-list-item')]
    expect(rows.map((r) => r.textContent)).toEqual([
      '1. AI 비서 (말로 묻기 · 공항 변경)',
      '2. 내 공항 (혼잡도·환율·날씨)',
      '3. 라운지 · 흡연실 · 길안내',
      '4. 근처 맛집 · 길찾기',
      '5. 실시간 뉴스 · 통역',
    ])
    expect(rows.filter((r) => r.classList.contains('selected')).map((r) => r.dataset.index)).toEqual(['0'])

    // An explicit cursor (or the preview's own highlight) moves the selection.
    previewLens('menu', { 1: '상태', 5: 'a\nb\nc' }, 1)
    const rows2 = [...lens.querySelectorAll<HTMLElement>('.lens-list-item')]
    expect(rows2.filter((r) => r.classList.contains('selected')).map((r) => r.dataset.index)).toEqual(['1'])
  })
})

// 1.2.4: the phone page is long (the lens preview, the whole settings form), so
// the way out of a photo wait and the way back to the top live in two buttons
// fixed to the screen instead of in the card that may be a screenful away.
describe('the two buttons that stay on screen (1.2.4)', () => {
  const quickStop = () => document.querySelector('#photo-stop-btn') as HTMLButtonElement
  const quickTop = () => document.querySelector('#scroll-top-btn') as HTMLButtonElement

  it('offers the photo cancel only while a room is open', () => {
    const { handlers } = mount()
    expect(quickStop().hidden).toBe(true)

    setPhotoWaiting(true)
    expect(quickStop().hidden).toBe(false)
    quickStop().click()
    expect(handlers.onPhotoCancel).toHaveBeenCalledTimes(1)

    setPhotoWaiting(false)
    expect(quickStop().hidden).toBe(true)
  })

  it('shows 맨 위로 only once the page has been scrolled down', () => {
    mount()
    expect(quickTop().hidden).toBe(true)

    const at = (y: number) => {
      Object.defineProperty(window, 'scrollY', { value: y, configurable: true })
      window.dispatchEvent(new Event('scroll'))
    }
    at(600)
    expect(quickTop().hidden).toBe(false)
    at(40)
    expect(quickTop().hidden).toBe(true)
    at(0)
  })
})

// 1.0.3: the Even app's WebView has no speech engine, so a MacroDroid webhook is
// the only voice this screen has. These tests drive that switch through the real
// settings form.
describe('a MacroDroid webhook where there is no speech engine', () => {
  const hook = 'https://trigger.macrodroid.com/abc/voice'

  function removeSpeech() {
    delete (window as unknown as { speechSynthesis?: unknown }).speechSynthesis
    delete (globalThis as unknown as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance
  }

  function submitSettings() {
    document
      .querySelector('#settings-form')
      ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  }

  it('unlocks 이어폰으로 읽어 주기, 소리 테스트 and 정지 the moment the webhook is saved', () => {
    removeSpeech()
    const { handlers } = mount()
    const box = document.querySelector('#set-tts') as HTMLInputElement
    const test = document.querySelector('#tts-test-btn') as HTMLButtonElement
    expect(box.disabled).toBe(true)
    expect(test.disabled).toBe(true)

    // The wearer types the trigger address and presses 저장 — no restart.
    ;(document.querySelector('#set-tts-webhook') as HTMLInputElement).value = hook
    submitSettings()
    const saved = handlers.onSave.mock.calls[0][0] as Settings
    expect(saved.ttsWebhookUrl).toBe(hook)

    // What the app does with the saved form.
    syncSettings(saved)
    expect(box.disabled).toBe(false)
    expect(box.checked).toBe(true)
    expect(test.disabled).toBe(false)
    expect(document.querySelector('#tts-note')?.textContent).toContain('MacroDroid 웹훅')
    expect(document.querySelector('#tts-note')?.getAttribute('data-kind')).not.toBe('error')
  })

  it('adds the scheme to a pasted trigger host and saves it', () => {
    const { handlers } = mount()
    ;(document.querySelector('#set-tts-webhook') as HTMLInputElement).value =
      'trigger.macrodroid.com/abc/voice'
    submitSettings()
    const saved = handlers.onSave.mock.calls[0][0] as Settings
    expect(saved.ttsWebhookUrl).toBe(hook)
  })

  it('leaves 다시 듣기 and 정지 usable while there is an answer to read or cut', () => {
    removeSpeech()
    mount({ ttsWebhookUrl: hook })
    showAnswer({ headline: '다낭은 선선해요', lines: ['낮에는 27도'], detail: '얇은 긴팔을 챙기세요.' }, 'Groq · gpt')
    const replay = document.querySelector('#replay-btn') as HTMLButtonElement
    const stop = document.querySelector('#stop-btn') as HTMLButtonElement
    expect(replay.disabled).toBe(false)
    expect(stop.disabled).toBe(false)
    expect(document.querySelector('#answer-note')?.textContent).toContain('MacroDroid 웹훅')

    setTtsBusy(true)
    expect(document.querySelector('#replay-btn')?.textContent).toContain('읽는 중')
    expect(stop.disabled).toBe(false)
    // MacroDroid cannot report that it finished, so the line stays stoppable.
    setTtsBusy(false)
    expect(stop.disabled).toBe(false)
  })

  it('passes a 정지 tap to the app so it can post __STOP__', () => {
    removeSpeech()
    const { handlers } = mount({ ttsWebhookUrl: hook })
    showAnswer({ headline: '답', lines: [], detail: '' }, 'Groq · gpt')
    document.querySelector<HTMLButtonElement>('#stop-btn')?.click()
    expect(handlers.onStop).toHaveBeenCalled()
  })

  it('locks the voice controls again when the webhook address is cleared', () => {
    removeSpeech()
    mount({ ttsWebhookUrl: hook })
    showAnswer({ headline: '답', lines: [], detail: '' }, 'Groq · gpt')
    syncSettings({ ...DEFAULT_SETTINGS, groqKey: 'gsk' })
    expect((document.querySelector('#set-tts') as HTMLInputElement).disabled).toBe(true)
    expect((document.querySelector('#tts-test-btn') as HTMLButtonElement).disabled).toBe(true)
    expect((document.querySelector('#replay-btn') as HTMLButtonElement).disabled).toBe(true)
    expect((document.querySelector('#stop-btn') as HTMLButtonElement).disabled).toBe(true)
  })
})

// ── 📈 대쉬보드 · 💬 알림 카드 ─────────────────────────────────────────────

const SNAPSHOT: QuoteSnapshot = {
  quotes: [
    { symbol: '005930.KS', label: '삼성전자', currency: 'KRW', price: 55200, changePercent: -1.2, ok: true },
    { symbol: '028300.KQ', label: 'HLB', currency: 'KRW', price: 26950, changePercent: -4.3, ok: true },
    { symbol: 'NVDA', label: '엔비디아', currency: 'USD', price: 135.2, changePercent: -1.8, ok: true },
    { symbol: '^KS11', label: '코스피', currency: 'KRW', price: 2480.54, changePercent: -0.7, ok: true },
  ],
  fx: { usdKrw: 1324.53, vnd100Krw: 5.09 },
  updatedAt: '2026-12-13T04:20:00.000Z',
}

const NOTIFY: NotifyItem = {
  id: 'n-1',
  app: '카카오톡',
  title: '엄마',
  text: '보고 싶다\n밥은 먹었니?',
  at: '2026-12-13T04:20:00.000Z',
}

describe('the dashboard and notification cards', () => {
  it('shows one clean row per saved stock, with its name, 평단 and a delete button', () => {
    mount()
    const rows = [...document.querySelectorAll<HTMLElement>('#stock-rows .stock-row')]
    expect(rows).toHaveLength(4)
    expect(rows[0].querySelector<HTMLInputElement>('.stock-name')?.value).toBe('삼성전자')
    expect(rows[0].querySelector<HTMLInputElement>('.stock-avg')?.value).toBe('')
    expect(rows[0].querySelector('.stock-sym')?.textContent).toBe('005930.KS')
    expect(rows[3].querySelector('.stock-sym')?.textContent).toBe('^KS11')
    expect(rows[0].querySelector('.stock-del')?.textContent).toBe('✕')
  })

  it('saves a typed name and 평단 as the same text 1.1.0 stored', () => {
    const { handlers } = mount()
    const rows = document.querySelectorAll<HTMLElement>('#stock-rows .stock-row')
    const name = rows[0].querySelector<HTMLInputElement>('.stock-name')!
    const avg = rows[0].querySelector<HTMLInputElement>('.stock-avg')!
    name.value = '삼성전자'
    name.dispatchEvent(new Event('input', { bubbles: true }))
    avg.value = '56000'
    avg.dispatchEvent(new Event('change', { bubbles: true }))
    expect(handlers.onPrefs).toHaveBeenCalledWith({
      dashStocks: '삼성전자(005930.KS)@56000\nS&P500(^GSPC)\n엔비디아(NVDA)\n코스피(^KS11)',
    })
    expect(document.querySelector('#dash-note')?.textContent).toContain('4종목')
  })

  it('resolves a bare code or a US ticker as it is typed', () => {
    const { handlers } = mount()
    const rows = document.querySelectorAll<HTMLElement>('#stock-rows .stock-row')
    const name = rows[0].querySelector<HTMLInputElement>('.stock-name')!
    name.value = '028300'
    name.dispatchEvent(new Event('input', { bubbles: true }))
    expect(rows[0].querySelector('.stock-sym')?.textContent).toBe('028300.KS')
    name.dispatchEvent(new Event('change', { bubbles: true }))
    expect(handlers.onPrefs).toHaveBeenLastCalledWith({
      dashStocks: '028300(028300.KS)\nS&P500(^GSPC)\n엔비디아(NVDA)\n코스피(^KS11)',
    })

    const nvda = rows[2].querySelector<HTMLInputElement>('.stock-name')!
    nvda.value = 'TSLA'
    nvda.dispatchEvent(new Event('input', { bubbles: true }))
    expect(rows[2].querySelector<HTMLInputElement>('.stock-name')?.value).toBe('TSLA')
    nvda.dispatchEvent(new Event('change', { bubbles: true }))
    expect(handlers.onPrefs).toHaveBeenLastCalledWith({
      dashStocks: '028300(028300.KS)\nS&P500(^GSPC)\n테슬라(TSLA)\n코스피(^KS11)',
    })
  })

  it('stops the save and says so when a name cannot be found', () => {
    const { handlers } = mount()
    const rows = document.querySelectorAll<HTMLElement>('#stock-rows .stock-row')
    const name = rows[0].querySelector<HTMLInputElement>('.stock-name')!
    name.value = '없는종목'
    name.dispatchEvent(new Event('input', { bubbles: true }))
    expect(rows[0].querySelector('.stock-sym')?.textContent).toBe('찾지 못함')
    name.dispatchEvent(new Event('change', { bubbles: true }))
    expect(document.querySelector('#dash-note')?.textContent).toContain('찾지 못했어요')
    expect(handlers.onPrefs).not.toHaveBeenCalledWith(expect.objectContaining({ dashStocks: expect.any(String) }))
  })

  it('adds a row with ＋ 종목 추가, and deletes one with ✕', () => {
    const { handlers } = mount()
    const add = document.querySelector<HTMLButtonElement>('#stock-add-btn')!
    expect(add.textContent).toContain('종목 추가')
    add.click()
    expect(document.querySelectorAll('#stock-rows .stock-row')).toHaveLength(5)
    expect(document.activeElement).toBe(
      document.querySelectorAll('#stock-rows .stock-row')[4].querySelector('.stock-name'),
    )

    const del = document.querySelectorAll<HTMLButtonElement>('#stock-rows .stock-del')[1]
    del.click()
    expect(document.querySelectorAll('#stock-rows .stock-row')).toHaveLength(4)
    expect(handlers.onPrefs).toHaveBeenCalledWith({
      dashStocks: '삼성전자(005930.KS)\n엔비디아(NVDA)\n코스피(^KS11)',
    })
  })

  it('has no room to add a seventh stock', () => {
    mount({ dashStocks: ['삼성전자', 'HLB', '엔비디아', '코스피', '테슬라', '애플'].join('\n') })
    const add = document.querySelector<HTMLButtonElement>('#stock-add-btn')!
    expect(add.disabled).toBe(true)
    add.click()
    expect(document.querySelectorAll('#stock-rows .stock-row')).toHaveLength(6)
  })

  it('opens the picker on the shape the wearer saved, not the first option', () => {
    mount({ dashMode: 'slimBottom' })
    expect(document.querySelector<HTMLSelectElement>('#set-dash-mode')?.value).toBe('slimBottom')
  })

  it('leaves the editor empty when every stock was deleted', () => {
    mount({ dashStocks: '' })
    expect(document.querySelectorAll('#stock-rows .stock-row')).toHaveLength(0)
  })

  it('chooses the dashboard shape, and the city it names', () => {
    const { handlers } = mount()
    const mode = document.querySelector<HTMLSelectElement>('#set-dash-mode')!
    expect([...mode.options].map((o) => o.value)).toEqual(['cols2', 'slimTop', 'slimBottom', 'off'])
    expect(mode.value).toBe('off')
    mode.value = 'slimBottom'
    mode.dispatchEvent(new Event('change', { bubbles: true }))
    expect(handlers.onPrefs).toHaveBeenCalledWith({ dashMode: 'slimBottom' })

    mode.value = 'off'
    mode.dispatchEvent(new Event('change', { bubbles: true }))
    expect(handlers.onPrefs).toHaveBeenCalledWith({ dashMode: 'off' })
    expect(document.querySelector('#dash-note')?.textContent).toContain('비워')

    const city = document.querySelector<HTMLInputElement>('#set-dash-city')!
    city.value = '하노이'
    city.dispatchEvent(new Event('change', { bubbles: true }))
    expect(handlers.onPrefs).toHaveBeenCalledWith({ dashCity: '하노이' })
  })

  it('refreshes on the button', () => {
    const { handlers } = mount()
    document.querySelector<HTMLButtonElement>('#dash-refresh-btn')?.click()
    expect(handlers.onDashRefresh).toHaveBeenCalled()
  })

  it('shows each stock with its price, day move and my return', () => {
    mount()
    showDashQuotes(parseStocks('삼성전자(005930.KS)@56000\nHLB(028300.KQ)\n엔비디아(NVDA)@135.5\n코스피(^KS11)'), SNAPSHOT)
    const rows = [...document.querySelectorAll('#dash-list .dash-row')]
    expect(rows).toHaveLength(4)
    expect(rows[0].textContent).toContain('55,200원')
    expect(rows[0].textContent).toContain('-1.2%')
    expect(rows[0].textContent).toContain('내 -1.4%')
    expect(rows[0].textContent).toContain('평단 56,000원')
    expect(rows[2].textContent).toContain('$135.20')
    expect(rows[3].textContent).toContain('2,480.54')
    expect(rows[3].textContent).not.toContain('내 ')
    expect(document.querySelector('#dash-list')?.textContent).toContain('달러 1,324.5원')
  })

  it('says a quote is missing instead of showing an empty price', () => {
    mount()
    showDashQuotes(parseStocks('NVDA'), null)
    expect(document.querySelector('#dash-list')?.textContent).toContain('아직 시세를 못 받았어요')
  })

  it('shows the notification token and the URL MacroDroid needs', () => {
    mount({ notifyToken: 'abcdefghijklmnopqrstuvwx', relayUrl: 'https://txdenton.vercel.app/api/relay' })
    expect(document.querySelector<HTMLInputElement>('#notify-token')?.value).toBe('abcdefghijklmnopqrstuvwx')
    const url = new URL(document.querySelector<HTMLInputElement>('#notify-url')?.value ?? '')
    expect(url.searchParams.get('action')).toBe('notify')
    expect(url.searchParams.get('token')).toBe('abcdefghijklmnopqrstuvwx')
    expect(document.querySelector<HTMLButtonElement>('#notify-copy-btn')?.disabled).toBe(false)
  })

  it('keeps the copy button off until there is a secret to copy', () => {
    mount({ notifyToken: '' })
    expect(document.querySelector<HTMLButtonElement>('#notify-copy-btn')?.disabled).toBe(true)
  })

  it('passes the notification switch, duration and a new token to the app', () => {
    const { handlers } = mount()
    const sw = document.querySelector<HTMLInputElement>('#set-notify')!
    sw.checked = true
    sw.dispatchEvent(new Event('change', { bubbles: true }))
    expect(handlers.onPrefs).toHaveBeenCalledWith({ notifyOn: true })

    const sec = document.querySelector<HTMLSelectElement>('#set-notify-sec')!
    sec.value = '8'
    sec.dispatchEvent(new Event('change', { bubbles: true }))
    expect(handlers.onPrefs).toHaveBeenCalledWith({ notifySec: 8 })

    document.querySelector<HTMLButtonElement>('#notify-new-token-btn')?.click()
    expect(handlers.onNewNotifyToken).toHaveBeenCalled()
  })

  it('lists the notifications this screen has seen, and says when there are none', () => {
    mount()
    showNotifyList([])
    expect(document.querySelector('#notify-list')?.textContent).toContain('아직 받은 알림이 없어요')
    showNotifyList([NOTIFY])
    const text = document.querySelector('#notify-list')?.textContent ?? ''
    expect(text).toContain('카카오톡 · 엄마')
    expect(text).toContain('보고 싶다')
    expect(text).not.toContain('밥은 먹었니')
  })

  it('writes the notes beside the two card titles', () => {
    mount()
    setDashNote('3종목 · 저장했어요', 'ok')
    expect(document.querySelector('#dash-note')?.textContent).toContain('저장했어요')
    expect(document.querySelector('#dash-note')?.getAttribute('data-kind')).toBe('ok')
    setNotifyNote('안경에 알림을 띄웠어요', 'ok')
    expect(document.querySelector('#notify-note')?.textContent).toContain('띄웠어요')
  })
})

describe('📍 the location card (1.1.2)', () => {
  it('shows the MacroDroid GPS line with the device’s own token', () => {
    mount({ notifyToken: 'abcdefghijklmnopqrstuvwx', relayUrl: 'https://txdenton.vercel.app/api/relay' })
    const value = document.querySelector<HTMLInputElement>('#loc-url')?.value ?? ''
    const url = new URL(value)
    expect(url.searchParams.get('action')).toBe('location')
    expect(url.searchParams.get('token')).toBe('abcdefghijklmnopqrstuvwx')
    expect(value).toContain('lat=[last_loc_lat]')
    expect(value).toContain('lon=[last_loc_long]')
    expect(document.querySelector<HTMLButtonElement>('#loc-copy-btn')?.disabled).toBe(false)
  })

  it('keeps the copy button off until there is a relay and a token', () => {
    mount({ notifyToken: '' })
    expect(document.querySelector<HTMLButtonElement>('#loc-copy-btn')?.disabled).toBe(true)
  })

  it('says where the wearer is, or what is missing', () => {
    mount()
    showLocationHere({ lat: 16.0544, lon: 108.2472, label: '다낭 미케비치', source: 'gps', updatedAt: Date.now() })
    expect(document.querySelector('#loc-note')?.textContent).toContain('다낭 미케비치')
    expect(document.querySelector('#loc-note')?.getAttribute('data-kind')).toBe('ok')
    showLocationHere(null)
    expect(document.querySelector('#loc-note')?.textContent).toContain('위치 미연결')
  })

  it('asks the app to look the location up now', () => {
    const { handlers } = mount()
    document.querySelector<HTMLButtonElement>('#loc-refresh-btn')?.click()
    expect(handlers.onLocRefresh).toHaveBeenCalled()
  })
})

describe('🗺️ 길찾기 buttons under an answer (1.1.3)', () => {
  const answer = {
    headline: '미케비치 쌀국수는 두 곳이 좋아요',
    lines: ['Bánh mì Phượng은 줄이 길어요', 'Mì Quảng Bà Mua는 현지인이 많아요'],
    detail: '둘 다 걸어갈 만해요.',
    places: [
      { name: 'Bánh mì Phượng', query: 'Bánh mì Phượng Đà Nẵng' },
      { name: 'Mì Quảng Bà Mua' },
    ],
  }

  it('draws one link per place, and hides the row when there is none', () => {
    mount()
    const row = document.querySelector('#answer-nav') as HTMLElement
    expect(row.hidden).toBe(true)

    showAnswer(answer, 'Groq · openai/gpt-oss-120b')
    const links = [...document.querySelectorAll<HTMLAnchorElement>('#answer-nav a')]
    expect(row.hidden).toBe(false)
    expect(links).toHaveLength(2)
    expect(links[0].textContent).toBe('🗺️ Bánh mì Phượng 길찾기')
    expect(links[0].href).toContain('https://www.google.com/maps/dir/?api=1')
    expect(links[0].href).toContain('destination=B%C3%A1nh%20m%C3%AC%20Ph%C6%B0%E1%BB%A3ng%20%C4%90%C3%A0%20N%E1%BA%B5ng')
    expect(links[0].href).toContain('travelmode=walking')
    expect(links[0].href).not.toContain('origin=')
    expect(links[0].target).toBe('_blank')
    expect(links[0].rel).toBe('noopener noreferrer')
    expect(links[1].textContent).toBe('🗺️ Mì Quảng Bà Mua 길찾기')

    // A weather answer has no places, and an empty row is not shown at all.
    showAnswer({ headline: '선선해요', lines: ['27도예요'], detail: '긴팔을 챙기세요.' }, 'Groq · m')
    expect(row.hidden).toBe(true)
    expect(row.children).toHaveLength(0)
  })

  it('starts the walk where the wearer is standing', () => {
    mount()
    showAnswer(answer, 'Groq · m', { lat: 16.0547, lon: 108.2444, label: '다낭 미케비치' })
    const first = document.querySelector('#answer-nav a') as HTMLAnchorElement
    expect(first.href).toContain('origin=16.054700,108.244400')
  })

  it('clears the buttons with the answer', () => {
    mount()
    showAnswer(answer, 'Groq · m')
    clearAnswer()
    expect((document.querySelector('#answer-card') as HTMLElement).hidden).toBe(true)
    expect(document.querySelectorAll('#answer-nav a')).toHaveLength(0)
    expect((document.querySelector('#answer-nav') as HTMLElement).hidden).toBe(true)

    showPlaceLinks([{ name: '포 반' }])
    expect(document.querySelectorAll('#answer-nav a')).toHaveLength(1)
    showPlaceLinks([])
    expect((document.querySelector('#answer-nav') as HTMLElement).hidden).toBe(true)
  })
})
