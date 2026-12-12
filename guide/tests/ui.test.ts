// @vitest-environment happy-dom
// Loads the real index.html and drives the phone screen without a browser, so a
// broken element id or a missing handler fails here instead of on the phone.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GuideEntry } from '../src/history'
import { newEntryId } from '../src/history'
import { DEFAULT_SETTINGS, parseSettings, type Settings } from '../src/settings'
import { stopSpeaking, NO_SPEECH_TEXT } from '../src/tts'
import {
  mountUi,
  renderHistory,
  setCaptureNote,
  setCaptureStatus,
  setModeButtons,
  setShutterBusy,
  setStatus,
  setTtsBusy,
  showLive,
  showResult,
  showShot,
  setAutoClearNote,
  setRelayWaiting,
  showKeyCheck,
  showRelayCheck,
  showTtsTest,
  syncSettings,
} from '../src/ui'

const html = readFileSync(join(process.cwd(), 'index.html'), 'utf8')

// The shrink step needs a real canvas, which happy-dom does not draw. What this
// file checks is the wiring: a chosen file must reach the same explain handler
// whichever button opened the picker.
vi.mock('../src/photo', () => ({
  photoToDataUrl: vi.fn(async () => 'data:image/jpeg;base64,PICKED'),
}))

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

function giveSpeech() {
  const synth = {
    spoken: [] as FakeUtterance[],
    getVoices: () => [{ name: 'Samsung Korean', lang: 'ko-KR' }],
    speak: (u: FakeUtterance) => synth.spoken.push(u),
    cancel: () => {},
  }
  ;(window as unknown as { speechSynthesis: unknown }).speechSynthesis = synth
  ;(globalThis as unknown as { SpeechSynthesisUtterance: unknown }).SpeechSynthesisUtterance =
    FakeUtterance
  return synth
}

function mount(overrides: Partial<Settings> = {}) {
  document.body.innerHTML = bodyHtml
  const settings: Settings = parseSettings(JSON.stringify({ groqKey: 'gsk_KEY', ...overrides }))
  const handlers = {
    onMode: vi.fn(),
    onPrefs: vi.fn(),
    onPhoto: vi.fn(),
    onLive: vi.fn(),
    onShutter: vi.fn(),
    onReplay: vi.fn(),
    onStop: vi.fn(),
    onTtsTest: vi.fn(),
    onHistory: vi.fn(),
    onClearHistory: vi.fn(),
    onClearLens: vi.fn(),
    onRelay: vi.fn(),
    onRelayCheck: vi.fn(),
    onSave: vi.fn(),
    onCheckKey: vi.fn(),
  }
  mountUi(settings, true, handlers)
  return { settings, handlers }
}

function entry(patch: Partial<GuideEntry> = {}): GuideEntry {
  return {
    id: newEntryId(),
    at: Date.now(),
    mode: 'art',
    title: '모나리자',
    summary: ['1503년작', '루브르 소장'],
    detail: '레오나르도 다 빈치의 초상화입니다.',
    narration: '모나리자입니다.',
    photo: 'data:image/jpeg;base64,AAAA',
    provider: 'groq',
    ...patch,
  }
}

afterEach(() => {
  stopSpeaking()
  delete (window as unknown as { speechSynthesis?: unknown }).speechSynthesis
  delete (globalThis as unknown as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance
})

describe('phone screen', () => {
  it('shows the four modes and starts on 만능 해설', () => {
    giveSpeech()
    mount()
    for (const id of ['auto', 'art', 'product', 'doc']) {
      expect(document.querySelector(`#mode-${id}`)).not.toBeNull()
    }
    expect(document.querySelector('#mode-auto')?.getAttribute('aria-selected')).toBe('true')
    expect(document.querySelector('#mode-desc')?.textContent).toContain('알아서 판단')
  })

  it('switches mode with one tap and tells the app', () => {
    giveSpeech()
    const { handlers } = mount()
    document.querySelector<HTMLButtonElement>('#mode-art')?.click()
    expect(handlers.onMode).toHaveBeenCalledWith('art')
    expect(document.querySelector('#mode-art')?.getAttribute('aria-selected')).toBe('true')
    expect(document.querySelector('#mode-auto')?.getAttribute('aria-selected')).toBe('false')
    expect(document.querySelector('#mode-desc')?.textContent).toContain('작가와 시대')
  })

  it('does not re-report the mode that is already chosen', () => {
    giveSpeech()
    const { handlers } = mount()
    document.querySelector<HTMLButtonElement>('#mode-auto')?.click()
    expect(handlers.onMode).not.toHaveBeenCalled()
  })

  it('offers the phone camera through a capture input', () => {
    giveSpeech()
    mount()
    const input = document.querySelector<HTMLInputElement>('#photo-input')
    expect(input?.getAttribute('accept')).toBe('image/*')
    expect(input?.getAttribute('capture')).toBe('environment')
    const click = vi.spyOn(input as HTMLInputElement, 'click')
    document.querySelector<HTMLButtonElement>('#photo-btn')?.click()
    expect(click).toHaveBeenCalled()
  })

  it('offers the album picker as its own capture-free input under the camera button', () => {
    giveSpeech()
    mount()
    const input = document.querySelector<HTMLInputElement>('#album-input')
    expect(input?.getAttribute('accept')).toBe('image/*')
    // No capture attribute: that is what makes the Even WebView open the album
    // instead of the camera app it drops the callback from.
    expect(input?.hasAttribute('capture')).toBe(false)
    const click = vi.spyOn(input as HTMLInputElement, 'click')
    document.querySelector<HTMLButtonElement>('#album-btn')?.click()
    expect(click).toHaveBeenCalled()
    const card = document.querySelector('.card.capture')
    const ids = [...(card?.querySelectorAll('button.photo-btn') ?? [])].map((b) => b.id)
    expect(ids).toEqual(['photo-btn', 'album-btn'])
    expect(document.querySelector('#album-btn')?.textContent).toContain('앨범에서 고르기')
  })

  it('explains a photo picked from the album through the same path as a shot', async () => {
    giveSpeech()
    const { handlers } = mount()
    const input = document.querySelector<HTMLInputElement>('#album-input') as HTMLInputElement
    const file = new File(['jpeg'], 'art.jpg', { type: 'image/jpeg' })
    Object.defineProperty(input, 'files', { value: [file], configurable: true })
    input.dispatchEvent(new Event('change'))
    await vi.waitFor(() =>
      expect(handlers.onPhoto).toHaveBeenCalledWith('data:image/jpeg;base64,PICKED'),
    )
    // A second pick of the same photo has to work, so the box is emptied.
    expect(input.value).toBe('')
  })

  it('offers the live camera from the one button', () => {
    giveSpeech()
    const { handlers } = mount()
    document.querySelector<HTMLButtonElement>('#live-btn')?.click()
    expect(handlers.onLive).toHaveBeenCalledWith(true)
    showLive(true, '안경 다리를 톡 누르면 찍힙니다')
    expect(document.querySelector<HTMLElement>('#live-wrap')?.hidden).toBe(false)
    expect(document.querySelector('#capture-note')?.textContent).toContain('안경 다리')
    document.querySelector<HTMLButtonElement>('#live-off-btn')?.click()
    expect(handlers.onLive).toHaveBeenLastCalledWith(false)
    showLive(false)
    expect(document.querySelector<HTMLElement>('#live-wrap')?.hidden).toBe(true)
  })

  it('sends the on-screen shutter press', () => {
    giveSpeech()
    const { handlers } = mount()
    document.querySelector<HTMLButtonElement>('#shutter-btn')?.click()
    expect(handlers.onShutter).toHaveBeenCalled()
  })

  it('locks the shutter while an explanation is being made', () => {
    giveSpeech()
    mount()
    setShutterBusy(true)
    const btn = document.querySelector<HTMLButtonElement>('#shutter-btn')
    expect(btn?.disabled).toBe(true)
    expect(btn?.textContent).toContain('해설 만드는 중')
    setShutterBusy(false)
    expect(btn?.disabled).toBe(false)
    expect(btn?.textContent).toContain('셔터')
  })

  it('starts with automatic reading on', () => {
    giveSpeech()
    mount()
    expect(document.querySelector<HTMLInputElement>('#set-tts')?.checked).toBe(true)
    expect(document.querySelector('#tts-note')?.textContent).toContain('이어폰에는 긴 해설')
  })

  it('turns automatic reading off and stops the voice', () => {
    giveSpeech()
    const { handlers } = mount()
    const box = document.querySelector<HTMLInputElement>('#set-tts') as HTMLInputElement
    box.checked = false
    box.dispatchEvent(new Event('change'))
    expect(handlers.onPrefs).toHaveBeenCalledWith({ ttsOn: false })
    expect(handlers.onStop).toHaveBeenCalled()
    expect(document.querySelector('#tts-note')?.textContent).toContain('자동 읽기가 꺼져')
  })

  it('passes a speed change on, clamped to the slider', () => {
    giveSpeech()
    const { handlers } = mount()
    const rate = document.querySelector<HTMLInputElement>('#set-tts-rate') as HTMLInputElement
    rate.value = '1.3'
    rate.dispatchEvent(new Event('change'))
    expect(handlers.onPrefs).toHaveBeenCalledWith({ ttsRate: 1.3 })
    rate.value = '9'
    rate.dispatchEvent(new Event('change'))
    expect(handlers.onPrefs).toHaveBeenLastCalledWith({ ttsRate: 1.4 })
  })

  it('wires 다시 듣기, 정지 and 소리 테스트', () => {
    giveSpeech()
    const { handlers } = mount()
    showResult(entry())
    document.querySelector<HTMLButtonElement>('#replay-btn')?.click()
    // 정지 is live while a line is being read.
    setTtsBusy(true)
    document.querySelector<HTMLButtonElement>('#stop-btn')?.click()
    document.querySelector<HTMLButtonElement>('#tts-test-btn')?.click()
    expect(handlers.onReplay).toHaveBeenCalled()
    expect(handlers.onStop).toHaveBeenCalled()
    expect(handlers.onTtsTest).toHaveBeenCalled()
  })

  it('keeps 다시 듣기 off until there is a narration', () => {
    giveSpeech()
    mount()
    expect(document.querySelector<HTMLButtonElement>('#replay-btn')?.disabled).toBe(true)
    showResult(entry())
    expect(document.querySelector<HTMLButtonElement>('#replay-btn')?.disabled).toBe(false)
  })

  it('reports a reading state on the replay button', () => {
    giveSpeech()
    mount()
    showResult(entry())
    setTtsBusy(true)
    expect(document.querySelector('#replay-btn')?.textContent).toContain('읽는 중')
    expect(document.querySelector<HTMLButtonElement>('#stop-btn')?.disabled).toBe(false)
    setTtsBusy(false)
    expect(document.querySelector('#replay-btn')?.textContent).toContain('다시 듣기')
    expect(document.querySelector<HTMLButtonElement>('#stop-btn')?.disabled).toBe(true)
  })
})

describe('explanation card', () => {
  it('shows the title, the lens lines, the detail and the shot', () => {
    giveSpeech()
    mount()
    showResult(entry())
    expect(document.querySelector<HTMLElement>('#result-card')?.hidden).toBe(false)
    expect(document.querySelector('#result-title')?.textContent).toBe('모나리자')
    expect(document.querySelectorAll('#result-summary li')).toHaveLength(2)
    expect(document.querySelector('#result-summary li')?.textContent).toBe('1503년작')
    expect(document.querySelector('#result-detail')?.textContent).toContain('레오나르도')
    expect(document.querySelector<HTMLImageElement>('#shot-thumb')?.getAttribute('src')).toBe(
      'data:image/jpeg;base64,AAAA',
    )
    expect(document.querySelector('#result-meta')?.textContent).toContain('Groq')
  })

  it('hides the line list when a model only wrote prose', () => {
    giveSpeech()
    mount()
    showResult(entry({ summary: [] }))
    expect(document.querySelector<HTMLElement>('#result-summary')?.hidden).toBe(true)
  })

  it('shows the narration the voice will read', () => {
    giveSpeech()
    mount()
    showResult(entry())
    expect(document.querySelector('#result-narration')?.textContent).toContain('모나리자입니다')
    expect(document.querySelector('#result-narration-note')?.textContent).toContain('이어폰')
  })

  it('hides the narration block when there is nothing to read', () => {
    giveSpeech()
    mount()
    showResult(entry({ narration: '' }))
    expect(document.querySelector<HTMLElement>('#narration-box')?.hidden).toBe(true)
    expect(document.querySelector('#result-narration-note')?.textContent).toBe('')
  })

  it('hides the shot when there is none', () => {
    giveSpeech()
    mount()
    showResult(entry({ photo: '' }))
    expect(document.querySelector<HTMLElement>('#shot-wrap')?.hidden).toBe(true)
    showShot('data:image/jpeg;base64,BBBB')
    expect(document.querySelector<HTMLElement>('#shot-wrap')?.hidden).toBe(false)
  })
})

describe('history list', () => {
  it('says so when nothing has been explained yet', () => {
    giveSpeech()
    mount()
    renderHistory([])
    expect(document.querySelector('#history-list')?.textContent).toContain('아직 해설한 것이 없습니다')
  })

  it('lists the newest first and reopens one on a press', () => {
    giveSpeech()
    const { handlers } = mount()
    const first = entry({ title: '에펠탑' })
    const second = entry({ title: '모나리자' })
    renderHistory([second, first])
    const items = document.querySelectorAll<HTMLButtonElement>('.hist-item')
    expect(items).toHaveLength(2)
    expect(items[0].textContent).toContain('모나리자')
    expect(items[0].querySelector('img')?.getAttribute('src')).toContain('data:image/jpeg')
    items[0].click()
    expect(handlers.onHistory).toHaveBeenCalledWith(second)
  })

  it('clears the list from the 지우기 button', () => {
    giveSpeech()
    const { handlers } = mount()
    document.querySelector<HTMLButtonElement>('#clear-btn')?.click()
    expect(handlers.onClearHistory).toHaveBeenCalled()
  })
})

describe('settings form', () => {
  it('keeps the keys out of the visible text until 보기 is pressed', () => {
    giveSpeech()
    mount()
    const key = document.querySelector<HTMLInputElement>('#set-groq-key') as HTMLInputElement
    expect(key.value).toBe('gsk_KEY')
    expect(key.type).toBe('password')
    document.querySelector<HTMLButtonElement>('.key-toggle[data-for="set-groq-key"]')?.click()
    expect(key.type).toBe('text')
  })

  it('saves the engine, both keys and both models', () => {
    giveSpeech()
    const { handlers } = mount()
    ;(document.querySelector('#set-engine') as HTMLSelectElement).value = 'gemini'
    ;(document.querySelector('#set-groq-key') as HTMLInputElement).value = '  gsk_NEW  '
    ;(document.querySelector('#set-key') as HTMLInputElement).value = 'AIza_NEW'
    ;(document.querySelector('#set-groq-model') as HTMLInputElement).value = ''
    ;(document.querySelector('#set-model') as HTMLInputElement).value = 'gemini-2.5-flash'
    document.querySelector<HTMLFormElement>('#settings-form')?.dispatchEvent(
      new Event('submit', { cancelable: true }),
    )
    const saved = handlers.onSave.mock.calls[0][0] as Settings
    expect(saved.engine).toBe('gemini')
    expect(saved.groqKey).toBe('gsk_NEW')
    expect(saved.geminiKey).toBe('AIza_NEW')
    expect(saved.groqModel).toBe(DEFAULT_SETTINGS.groqModel)
    expect(saved.geminiModel).toBe('gemini-2.5-flash')
    expect(document.querySelector('#save-note')?.textContent).toContain('저장했습니다')
  })

  it('remembers that the live camera should open with the app', () => {
    giveSpeech()
    const { handlers } = mount()
    const box = document.querySelector<HTMLInputElement>('#set-live-default') as HTMLInputElement
    box.checked = true
    box.dispatchEvent(new Event('change'))
    expect(handlers.onPrefs).toHaveBeenCalledWith({ capture: 'live' })
  })

  it('checks each key with the provider that owns it', () => {
    giveSpeech()
    const { handlers } = mount()
    document.querySelector<HTMLButtonElement>('#groq-check-btn')?.click()
    expect(handlers.onCheckKey).toHaveBeenCalledWith('groq', 'gsk_KEY')
    ;(document.querySelector('#set-key') as HTMLInputElement).value = 'AIza_X'
    document.querySelector<HTMLButtonElement>('#check-btn')?.click()
    expect(handlers.onCheckKey).toHaveBeenLastCalledWith('gemini', 'AIza_X')
  })

  it('writes a key-check answer under the right field', () => {
    giveSpeech()
    mount()
    showKeyCheck('groq', 'Groq 키 정상', 'ok')
    showKeyCheck('gemini', '키가 올바르지 않습니다.', 'error')
    expect(document.querySelector('#groq-check-note')?.textContent).toContain('정상')
    expect(document.querySelector('#check-note')?.textContent).toContain('올바르지')
  })
})

describe('status and preview helpers', () => {
  it('shows a capture state as a pill', () => {
    giveSpeech()
    mount()
    setCaptureStatus('해설 중…', 'busy')
    expect(document.querySelector('#capture-status')?.textContent).toBe('해설 중…')
    setCaptureStatus('실패', 'error')
    expect(document.querySelector('#capture-status')?.getAttribute('data-kind')).toBe('off')
    setCaptureStatus('완료', 'ok')
    expect(document.querySelector('#capture-status')?.getAttribute('data-kind')).toBe('on')
  })

  it('turns a failure message red', () => {
    giveSpeech()
    mount()
    setCaptureNote('Groq 무료 사용량 한도에 걸렸습니다.', 'error')
    expect(document.querySelector('#capture-note')?.getAttribute('data-kind')).toBe('error')
  })

  it('shows the status line with its colour kind', () => {
    giveSpeech()
    mount()
    setStatus('error', '키를 확인하세요')
    expect(document.querySelector('#status')?.textContent).toBe('키를 확인하세요')
    expect(document.querySelector('#status')?.getAttribute('data-kind')).toBe('error')
  })

  it('reports a voice test result', () => {
    giveSpeech()
    mount()
    showTtsTest('한국어 음성으로 읽습니다.', true)
    expect(document.querySelector('#tts-note')?.getAttribute('data-kind')).toBe('ok')
    showTtsTest('음량을 확인하세요.', false)
    expect(document.querySelector('#tts-note')?.getAttribute('data-kind')).toBe('error')
  })

  it('keeps the mode buttons in step with a saved setting', () => {
    giveSpeech()
    mount()
    syncSettings({ ...DEFAULT_SETTINGS, mode: 'doc', ttsOn: false, ttsRate: 1.1 })
    expect(document.querySelector('#mode-doc')?.getAttribute('aria-selected')).toBe('true')
    expect(document.querySelector<HTMLInputElement>('#set-tts')?.checked).toBe(false)
    setModeButtons('product')
    expect(document.querySelector('#mode-product')?.getAttribute('aria-selected')).toBe('true')
  })
})

describe('a phone with no speech engine', () => {
  it('does not promise earphones, and points at the text it does show', () => {
    mount()
    showResult(entry())
    expect(document.querySelector('#result-narration-note')?.textContent).toContain('글로 보여 드립니다')
  })

  it('names the limit without sending the wearer to the app they are in', () => {
    mount()
    expect(NO_SPEECH_TEXT).toContain('Even 앱 화면에서는')
    expect(NO_SPEECH_TEXT).toContain('안경 화면과 폰 텍스트로')
    expect(document.querySelector('#tts-note')?.textContent).toBe(NO_SPEECH_TEXT)
  })

  it('disables the voice switches instead of failing later', () => {
    document.body.innerHTML = bodyHtml
    const handlers = {
      onMode: vi.fn(),
      onPrefs: vi.fn(),
      onPhoto: vi.fn(),
      onLive: vi.fn(),
      onShutter: vi.fn(),
      onReplay: vi.fn(),
      onStop: vi.fn(),
      onTtsTest: vi.fn(),
      onHistory: vi.fn(),
      onClearHistory: vi.fn(),
      onClearLens: vi.fn(),
      onRelay: vi.fn(),
      onRelayCheck: vi.fn(),
      onSave: vi.fn(),
      onCheckKey: vi.fn(),
    }
    mountUi(DEFAULT_SETTINGS, false, handlers)
    const box = document.querySelector<HTMLInputElement>('#set-tts') as HTMLInputElement
    expect(box.disabled).toBe(true)
    expect(box.checked).toBe(false)
    expect(document.querySelector<HTMLButtonElement>('#tts-test-btn')?.disabled).toBe(true)
    expect(document.querySelector('#tts-note')?.textContent).toContain('음성 읽기가 지원되지 않아')
    // Said as a limit of the screen, never as a red error blaming the wearer
    // for being in the Even app when they already are.
    expect(document.querySelector('#tts-note')?.getAttribute('data-kind')).not.toBe('error')
    expect(document.querySelector('#tts-note')?.textContent).not.toContain('Even 앱에서 열어')
    expect(document.querySelector<HTMLElement>('#preview-note')?.hidden).toBe(false)
  })
})

describe('안경 화면 자동 비우기 picker', () => {
  it('shows the saved time and says what it means', () => {
    mount({ autoClearSec: 60 })
    const sel = document.querySelector<HTMLSelectElement>('#set-auto-clear') as HTMLSelectElement
    expect(sel.value).toBe('60')
    expect(sel.options).toHaveLength(5)
    expect([...sel.options].map((o) => o.value)).toEqual(['0', '15', '30', '60', '120'])
    expect(document.querySelector('#auto-clear-note')?.textContent).toContain('1분')
  })

  it('saves a new time as soon as it is picked', () => {
    const { handlers } = mount()
    const sel = document.querySelector<HTMLSelectElement>('#set-auto-clear') as HTMLSelectElement
    sel.value = '15'
    sel.dispatchEvent(new Event('change'))
    expect(handlers.onPrefs).toHaveBeenCalledWith({ autoClearSec: 15 })
    expect(document.querySelector('#auto-clear-note')?.textContent).toContain('15초')
  })

  it('turns the countdown off cleanly', () => {
    mount({ autoClearSec: 0 })
    expect(document.querySelector('#auto-clear-note')?.textContent).toBe('자동으로 비우지 않음')
    setAutoClearNote(120)
    expect(document.querySelector('#auto-clear-note')?.textContent).toContain('2분')
  })

  it('has a 🧹 button that only asks to clear the lens', () => {
    const { handlers } = mount()
    document.querySelector<HTMLButtonElement>('#clear-lens-btn')?.click()
    expect(handlers.onClearLens).toHaveBeenCalledTimes(1)
  })
})

describe('중계 서버 controls', () => {
  const relay = { relayUrl: 'https://txdenton.vercel.app', relayToken: 'abcdef123456' }

  it('hides 잠금없이 사진 받기 until an address and token are saved', () => {
    mount()
    expect(document.querySelector<HTMLElement>('#relay-btn')?.hidden).toBe(true)
    mount(relay)
    expect(document.querySelector<HTMLElement>('#relay-btn')?.hidden).toBe(false)
    expect(document.querySelector('#relay-btn')?.textContent).toContain('잠금없이 사진 받기')
  })

  it('asks for the window to open and to stop', () => {
    const { handlers } = mount(relay)
    const btn = document.querySelector<HTMLButtonElement>('#relay-btn') as HTMLButtonElement
    btn.click()
    expect(handlers.onRelay).toHaveBeenLastCalledWith(true)
    setRelayWaiting(true, 125_000)
    expect(btn.dataset.on).toBe('true')
    expect(btn.textContent).toContain('2:05')
    btn.click()
    expect(handlers.onRelay).toHaveBeenLastCalledWith(false)
    setRelayWaiting(false)
    expect(btn.dataset.on).toBe('false')
    expect(btn.textContent).toContain('2분 대기')
  })

  it('makes a token that fills the field and is saved at once', () => {
    const { handlers } = mount(relay)
    document.querySelector<HTMLButtonElement>('#relay-token-gen')?.click()
    const input = document.querySelector<HTMLInputElement>('#set-relay-token') as HTMLInputElement
    expect(input.value).toMatch(/^[0-9a-f]{32}$/)
    expect(handlers.onPrefs).toHaveBeenCalledWith({ relayToken: input.value })
    expect(document.querySelector('#relay-check-note')?.textContent).toContain('토큰을 만들었습니다')
  })

  it('checks the address the wearer typed, not the saved one', () => {
    const { handlers } = mount()
    ;(document.querySelector('#set-relay-url') as HTMLInputElement).value = 'txdenton.vercel.app'
    ;(document.querySelector('#set-relay-token') as HTMLInputElement).value = 'abcdef'
    document.querySelector<HTMLButtonElement>('#relay-check-btn')?.click()
    expect(handlers.onRelayCheck).toHaveBeenCalledWith('txdenton.vercel.app', 'abcdef')
    showRelayCheck('중계 서버 연결됨 · KV 저장소', 'ok')
    expect(document.querySelector('#relay-check-note')?.textContent).toContain('KV 저장소')
    expect(document.querySelector('#relay-check-note')?.getAttribute('data-kind')).toBe('ok')
  })

  it('saves the relay fields and the countdown with the form', () => {
    const { handlers } = mount()
    ;(document.querySelector('#set-engine') as HTMLSelectElement).value = 'auto'
    ;(document.querySelector('#set-relay-url') as HTMLInputElement).value = 'https://txdenton.vercel.app'
    ;(document.querySelector('#set-relay-token') as HTMLInputElement).value = 'abcdef123456'
    ;(document.querySelector('#set-tts-webhook') as HTMLInputElement).value =
      'https://trigger.macrodroid.com/abc/lens'
    ;(document.querySelector('#set-auto-clear') as HTMLSelectElement).value = '120'
    document.querySelector<HTMLFormElement>('#settings-form')?.dispatchEvent(new Event('submit'))
    const saved = handlers.onSave.mock.calls[0][0] as Settings
    expect(saved.relayUrl).toBe('https://txdenton.vercel.app')
    expect(saved.relayToken).toBe('abcdef123456')
    expect(saved.ttsWebhookUrl).toBe('https://trigger.macrodroid.com/abc/lens')
    expect(saved.autoClearSec).toBe(120)
  })
})

describe('a MacroDroid webhook where there is no speech engine', () => {
  const hook = { ttsWebhookUrl: 'https://trigger.macrodroid.com/abc/lens' }

  it('keeps the voice switch usable and says the webhook reads instead', () => {
    mount(hook)
    const box = document.querySelector<HTMLInputElement>('#set-tts') as HTMLInputElement
    expect(box.disabled).toBe(false)
    expect(document.querySelector('#tts-note')?.textContent).toContain('MacroDroid 웹훅')
    expect(document.querySelector('#tts-note')?.getAttribute('data-kind')).not.toBe('error')
  })

  it('offers 다시 듣기 once there is a narration to hand over', () => {
    mount(hook)
    showResult(entry())
    const replay = document.querySelector<HTMLButtonElement>('#replay-btn') as HTMLButtonElement
    expect(replay.disabled).toBe(false)
    expect(document.querySelector('#result-narration-note')?.textContent).toContain('MacroDroid 웹훅')
  })

  it('still tells the truth when no webhook is set', () => {
    mount()
    expect(document.querySelector<HTMLInputElement>('#set-tts')?.disabled).toBe(true)
  })

  it('unlocks 해설 자동 읽기, 소리 테스트 and 정지 the moment the webhook is saved (1.0.4)', () => {
    const { handlers } = mount()
    const box = document.querySelector<HTMLInputElement>('#set-tts') as HTMLInputElement
    const test = document.querySelector<HTMLButtonElement>('#tts-test-btn') as HTMLButtonElement
    expect(box.disabled).toBe(true)
    expect(test.disabled).toBe(true)

    // The wearer types the address in Settings and presses 저장: 1.0.3 left the
    // controls greyed out until the app was closed and opened again.
    ;(document.querySelector('#set-tts-webhook') as HTMLInputElement).value =
      hook.ttsWebhookUrl
    document
      .querySelector<HTMLFormElement>('#settings-form')
      ?.dispatchEvent(new Event('submit', { cancelable: true }))
    const saved = handlers.onSave.mock.calls[0][0] as Settings
    expect(saved.ttsWebhookUrl).toBe(hook.ttsWebhookUrl)

    // What the app does with the saved form: persist, then sync the screen.
    syncSettings(saved)
    expect(box.disabled).toBe(false)
    expect(box.checked).toBe(true)
    expect(test.disabled).toBe(false)
    expect(document.querySelector('#tts-note')?.textContent).toContain('MacroDroid 웹훅')
    expect(document.querySelector('#tts-note')?.getAttribute('data-kind')).not.toBe('error')
  })

  it('leaves 정지 usable in the Even WebView while a line can be cut', () => {
    mount(hook)
    const stop = document.querySelector<HTMLButtonElement>('#stop-btn') as HTMLButtonElement
    // Nothing has been read yet.
    expect(stop.disabled).toBe(true)
    showResult(entry())
    expect(stop.disabled).toBe(false)
    // MacroDroid cannot report that it finished, so the line stays stoppable
    // after the app's own estimate runs out.
    setTtsBusy(true)
    expect(stop.disabled).toBe(false)
    setTtsBusy(false)
    expect(stop.disabled).toBe(false)
  })

  it('passes a 정지 tap to the app so it can post __STOP__', () => {
    const { handlers } = mount(hook)
    showResult(entry())
    document.querySelector<HTMLButtonElement>('#stop-btn')?.click()
    expect(handlers.onStop).toHaveBeenCalled()
  })

  it('locks the voice controls again when the webhook address is cleared', () => {
    const base = { ...DEFAULT_SETTINGS, groqKey: 'gsk_KEY' }
    mount(hook)
    showResult(entry())
    syncSettings(base)
    expect(document.querySelector<HTMLInputElement>('#set-tts')?.disabled).toBe(true)
    expect(document.querySelector<HTMLButtonElement>('#tts-test-btn')?.disabled).toBe(true)
    expect(document.querySelector<HTMLButtonElement>('#stop-btn')?.disabled).toBe(true)
    expect(document.querySelector<HTMLButtonElement>('#replay-btn')?.disabled).toBe(true)
    expect(document.querySelector('#tts-note')?.textContent).toBe(NO_SPEECH_TEXT)
  })
})
