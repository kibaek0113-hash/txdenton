import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SETTINGS,
  SETTINGS_KEY,
  engineLabel,
  hasAnswerKey,
  hasSpeechKey,
  parseSettings,
  sttLabel,
  sttRoute,
} from '../src/settings'

describe('parseSettings', () => {
  it('falls back to defaults for empty or broken input', () => {
    expect(parseSettings('')).toEqual(DEFAULT_SETTINGS)
    expect(parseSettings('{not json')).toEqual(DEFAULT_SETTINGS)
    expect(parseSettings('null')).toEqual(DEFAULT_SETTINGS)
    expect(parseSettings('[]')).toEqual(DEFAULT_SETTINGS)
  })

  it('starts hands-free: auto engines, the phone mic and answers read aloud', () => {
    expect(DEFAULT_SETTINGS.stt).toBe('auto')
    expect(DEFAULT_SETTINGS.llm).toBe('auto')
    expect(DEFAULT_SETTINGS.micSource).toBe('phone')
    expect(DEFAULT_SETTINGS.web).toBe(true)
    expect(DEFAULT_SETTINGS.autoStop).toBe(true)
    expect(DEFAULT_SETTINGS.silenceMs).toBe(800)
    expect(DEFAULT_SETTINGS.ttsOn).toBe(true)
    expect(DEFAULT_SETTINGS.ttsRate).toBe(1)
    expect(SETTINGS_KEY).toBe('even-ai-voice.settings.v1')
  })

  it('keeps the wearer’s keys and trims stray spaces', () => {
    const s = parseSettings(
      JSON.stringify({ groqKey: '  gsk_abc  ', deepgramKey: ' dg ', geminiKey: ' AIza ' }),
    )
    expect(s.groqKey).toBe('gsk_abc')
    expect(s.deepgramKey).toBe('dg')
    expect(s.geminiKey).toBe('AIza')
  })

  it('moves a retired Llama model to the current default', () => {
    expect(parseSettings(JSON.stringify({ groqChatModel: 'llama-3.3-70b-versatile' })).groqChatModel).toBe(
      DEFAULT_SETTINGS.groqChatModel,
    )
    expect(
      parseSettings(JSON.stringify({ groqChatModel: 'meta-llama/llama-4-scout-17b-16e-instruct' })).groqChatModel,
    ).toBe(DEFAULT_SETTINGS.groqChatModel)
    // A model the wearer actually chose is left alone.
    expect(parseSettings(JSON.stringify({ groqChatModel: 'qwen/qwen3-32b' })).groqChatModel).toBe('qwen/qwen3-32b')
  })

  it('moves the shut-down gemini-2.5-flash to the current default (1.5.1)', () => {
    // Every build before 1.5.1 offered this name as the default, so a saved
    // setting often names it — and asking it first was a refused request.
    expect(parseSettings(JSON.stringify({ geminiModel: 'gemini-2.5-flash' })).geminiModel).toBe(
      DEFAULT_SETTINGS.geminiModel,
    )
    expect(DEFAULT_SETTINGS.geminiModel).toBe('gemini-3.5-flash-lite')
    // A live name the wearer chose is left alone.
    expect(parseSettings(JSON.stringify({ geminiModel: 'gemini-3.8-flash' })).geminiModel).toBe(
      'gemini-3.8-flash',
    )
  })

  it('repairs an unknown engine, mic or model name', () => {
    const s = parseSettings(
      JSON.stringify({
        stt: 'telepathy',
        llm: 'oracle',
        micSource: 'toe',
        groqSttModel: '  ',
        deepgramModel: '',
        geminiModel: '',
      }),
    )
    expect(s.stt).toBe('auto')
    expect(s.llm).toBe('auto')
    expect(s.micSource).toBe('phone')
    expect(s.groqSttModel).toBe(DEFAULT_SETTINGS.groqSttModel)
    expect(s.deepgramModel).toBe(DEFAULT_SETTINGS.deepgramModel)
    expect(s.geminiModel).toBe(DEFAULT_SETTINGS.geminiModel)
  })

  it('keeps a switched-off auto-send, search and voice switch off', () => {
    const s = parseSettings(JSON.stringify({ autoStop: false, ttsOn: false, web: false }))
    expect(s.autoStop).toBe(false)
    expect(s.ttsOn).toBe(false)
    expect(s.web).toBe(false)
    // Anything that is not an explicit false leaves the search on.
    expect(parseSettings(JSON.stringify({ web: 'yes' })).web).toBe(true)
  })

  it('clamps the pause and the reading rate to usable values', () => {
    expect(parseSettings(JSON.stringify({ silenceMs: 100 })).silenceMs).toBe(500)
    expect(parseSettings(JSON.stringify({ silenceMs: 99999 })).silenceMs).toBe(3000)
    expect(parseSettings(JSON.stringify({ silenceMs: 1249 })).silenceMs).toBe(800)
    expect(parseSettings(JSON.stringify({ silenceMs: 'soon' })).silenceMs).toBe(800)
    expect(parseSettings(JSON.stringify({ ttsRate: 9 })).ttsRate).toBe(1.5)
    expect(parseSettings(JSON.stringify({ ttsRate: 0.1 })).ttsRate).toBe(0.6)
    expect(parseSettings(JSON.stringify({ ttsRate: 'fast' })).ttsRate).toBe(1)
  })

  it('moves the 1.0.1 pause to the new shorter default but keeps a chosen one', () => {
    // Every 1.0.1 device saved 1200.
    expect(parseSettings(JSON.stringify({ silenceMs: 1200 })).silenceMs).toBe(800)
    expect(parseSettings(JSON.stringify({ silenceMs: 1000 })).silenceMs).toBe(1000)
    expect(parseSettings(JSON.stringify({ silenceMs: 1500 })).silenceMs).toBe(1500)
  })

  it('starts 1.4.3 with the two-column dashboard and the brief’s four stocks', () => {
    expect(DEFAULT_SETTINGS.dashMode).toBe('cols2')
    expect(DEFAULT_SETTINGS.dashStocks.split('\n')).toEqual([
      '삼성전자(005930.KS)',
      'HLB(028300.KQ)',
      '엔비디아(NVDA)',
      '코스피(^KS11)',
    ])
    // 1.4.3: no city pinned — the dashboard's sky is where the phone says they are.
    expect(DEFAULT_SETTINGS.dashCity).toBe('')
    expect(DEFAULT_SETTINGS.relayUrl).toBe('https://txdenton.vercel.app/api/relay')
    // Notifications stay off until the wearer sets MacroDroid up; the secret is
    // made on the first run (main.ts), so a saved 1.0.x device has none yet.
    expect(DEFAULT_SETTINGS.notifyOn).toBe(false)
    expect(DEFAULT_SETTINGS.notifySec).toBe(5)
    expect(DEFAULT_SETTINGS.notifyToken).toBe('')
  })

  it('keeps 연속 대화 off until the wearer turns it on (1.4.4)', () => {
    // The mic opened only on a tap, which is what every earlier version did.
    expect(DEFAULT_SETTINGS.handsFree).toBe(false)
    expect(parseSettings(JSON.stringify({ groqKey: 'gsk_1' })).handsFree).toBe(false)
    // A saved true is the wearer's own choice and is kept.
    expect(parseSettings(JSON.stringify({ handsFree: true })).handsFree).toBe(true)
    // Anything else that is not true stays off rather than becoming “on”.
    expect(parseSettings(JSON.stringify({ handsFree: 'yes' })).handsFree).toBe(false)
    expect(parseSettings(JSON.stringify({ handsFree: 1 })).handsFree).toBe(false)
    expect(parseSettings(JSON.stringify({ handsFree: false })).handsFree).toBe(false)
  })

  it('keeps the dashboard shape, the stock list and the secret the wearer chose', () => {
    const s = parseSettings(
      JSON.stringify({
        dashMode: 'slimBottom',
        dashStocks: '삼성전자(005930.KS)@56000\nNVDA@135.5',
        dashCity: '하노이',
        notifyOn: true,
        notifyToken: 'abcdefghijklmnopqrstuvwx',
        notifySec: 8,
      }),
    )
    expect(s.dashMode).toBe('slimBottom')
    expect(s.dashStocks).toBe('삼성전자(005930.KS)@56000\nNVDA@135.5')
    expect(s.dashCity).toBe('하노이')
    // 1.4.2's default (다낭) was nobody's choice, so 1.4.3 moves it to auto — the
    // wearer came home and the trip's sky should not follow them.
    expect(parseSettings(JSON.stringify({ dashCity: '다낭' })).dashCity).toBe('')
    expect(parseSettings(JSON.stringify({ dashCity: '  ' })).dashCity).toBe('')
    expect(s.notifyOn).toBe(true)
    expect(s.notifyToken).toBe('abcdefghijklmnopqrstuvwx')
    expect(s.notifySec).toBe(8)
    // A 1.0.x blob has none of these: the two-column dashboard, notifications off.
    const old = parseSettings(JSON.stringify({ groqKey: 'gsk_1' }))
    expect(old.dashMode).toBe('cols2')
    expect(old.dashStocks).toBe(DEFAULT_SETTINGS.dashStocks)
    expect(old.notifyOn).toBe(false)
  })

  it('keeps the left box’s own lines, and gives an older install the default set (1.4.6)', () => {
    // A fresh install and every install from 1.4.5: the clock, the sky, the two
    // batteries. The rates stay off — "환율은 지금 필요없는 정보".
    expect(DEFAULT_SETTINGS.leftItems).toBe('time,weather,battery')
    expect(parseSettings(JSON.stringify({ groqKey: 'gsk_1' })).leftItems).toBe('time,weather,battery')
    expect(parseSettings(JSON.stringify({ leftItems: 'memo,time,jpy' })).leftItems).toBe('time,jpy,memo')
    // A wearer who unchecked every line keeps an empty card.
    expect(parseSettings(JSON.stringify({ leftItems: '' })).leftItems).toBe('')
    expect(parseSettings(JSON.stringify({ leftItems: 'nothing' })).leftItems).toBe('')
    const s = parseSettings(
      JSON.stringify({
        leftWorld: 'America/New_York',
        leftMemo: '  치과 서류  ',
        leftDdayLabel: '베트남',
        leftDdayDate: '2027-01-31',
      }),
    )
    expect(s.leftWorld).toBe('America/New_York')
    expect(s.leftMemo).toBe('치과 서류')
    expect(s.leftDdayLabel).toBe('베트남')
    expect(s.leftDdayDate).toBe('2027-01-31')
    // A zone the runtime has no city for, and a date that is not a date.
    expect(parseSettings(JSON.stringify({ leftWorld: 'Mars/Olympus' })).leftWorld).toBe('Asia/Ho_Chi_Minh')
    expect(parseSettings(JSON.stringify({ leftDdayDate: '31/01/2027' })).leftDdayDate).toBe('')
  })

  it('moves 1.1.0’s dashboard switch to the new shape setting, and only once', () => {
    // 1.1.0 saved dashOn: false for a wearer who turned the dashboard off.
    expect(parseSettings(JSON.stringify({ dashOn: false })).dashMode).toBe('off')
    expect(parseSettings(JSON.stringify({ dashOn: true })).dashMode).toBe('cols2')
    expect(parseSettings(JSON.stringify({})).dashMode).toBe('cols2')
    // A shape saved by 1.1.1 wins over the old flag.
    expect(parseSettings(JSON.stringify({ dashOn: false, dashMode: 'slimTop' })).dashMode).toBe('slimTop')
    // A nonsense value is not trusted.
    expect(parseSettings(JSON.stringify({ dashMode: 'wide' })).dashMode).toBe('cols2')
  })

  it('accepts only a callable relay address, and a sane notification duration', () => {
    expect(parseSettings(JSON.stringify({ relayUrl: 'https://example.com/api/relay/' })).relayUrl).toBe(
      'https://example.com/api/relay',
    )
    expect(parseSettings(JSON.stringify({ relayUrl: '' })).relayUrl).toBe('')
    expect(parseSettings(JSON.stringify({ relayUrl: 'ftp://example.com' })).relayUrl).toBe('')
    expect(parseSettings(JSON.stringify({ relayUrl: 'nonsense' })).relayUrl).toBe('')
    expect(parseSettings(JSON.stringify({ notifySec: 2 })).notifySec).toBe(3)
    expect(parseSettings(JSON.stringify({ notifySec: 99 })).notifySec).toBe(30)
    expect(parseSettings(JSON.stringify({ notifySec: 'soon' })).notifySec).toBe(5)
    expect(parseSettings(JSON.stringify({ notifySec: 12 })).notifySec).toBe(12)
  })

  it('adds the 1.0.6 lens auto-clear with 30 seconds for a saved 1.0.5 device', () => {
    // 1.0.5 never stored the value, so an old settings blob gets the default.
    expect(DEFAULT_SETTINGS.autoClearSec).toBe(30)
    expect(parseSettings(JSON.stringify({ groqKey: 'gsk_1' })).autoClearSec).toBe(30)
    // A chosen value survives, and off stays off.
    expect(parseSettings(JSON.stringify({ autoClearSec: 15 })).autoClearSec).toBe(15)
    expect(parseSettings(JSON.stringify({ autoClearSec: 60 })).autoClearSec).toBe(60)
    expect(parseSettings(JSON.stringify({ autoClearSec: 0 })).autoClearSec).toBe(0)
    // Anything outside the picker is pulled to the nearest choice.
    expect(parseSettings(JSON.stringify({ autoClearSec: 44 })).autoClearSec).toBe(30)
    expect(parseSettings(JSON.stringify({ autoClearSec: 'soon' })).autoClearSec).toBe(0)
  })
})

describe('key helpers', () => {
  it('knows whether an answer or a recording can be made', () => {
    expect(hasAnswerKey(DEFAULT_SETTINGS)).toBe(false)
    expect(hasAnswerKey({ ...DEFAULT_SETTINGS, groqKey: 'gsk_1' })).toBe(true)
    expect(hasAnswerKey({ ...DEFAULT_SETTINGS, geminiKey: 'AIza' })).toBe(true)
    expect(hasSpeechKey(DEFAULT_SETTINGS)).toBe(false)
    expect(hasSpeechKey({ ...DEFAULT_SETTINGS, groqKey: 'gsk_1' })).toBe(true)
    expect(hasSpeechKey({ ...DEFAULT_SETTINGS, deepgramKey: 'dg' })).toBe(true)
  })
})

describe('sttRoute', () => {
  it('uses Groq first, then Deepgram, then the phone, in auto mode', () => {
    expect(sttRoute({ ...DEFAULT_SETTINGS, groqKey: 'g', deepgramKey: 'd' }, true)).toBe('groq')
    expect(sttRoute({ ...DEFAULT_SETTINGS, deepgramKey: 'd' }, true)).toBe('deepgram')
    expect(sttRoute(DEFAULT_SETTINGS, true)).toBe('browser')
  })

  it('says none when there is no key and no phone recogniser', () => {
    expect(sttRoute(DEFAULT_SETTINGS, false)).toBe('none')
    expect(sttRoute({ ...DEFAULT_SETTINGS, stt: 'browser' }, false)).toBe('none')
  })

  it('honours a picked engine and falls back when its key is missing', () => {
    expect(sttRoute({ ...DEFAULT_SETTINGS, stt: 'browser', groqKey: 'g' }, true)).toBe('browser')
    expect(sttRoute({ ...DEFAULT_SETTINGS, stt: 'deepgram' }, true)).toBe('browser')
    expect(sttRoute({ ...DEFAULT_SETTINGS, stt: 'groq' }, true)).toBe('browser')
    expect(sttRoute({ ...DEFAULT_SETTINGS, stt: 'groq' }, false)).toBe('none')
  })

  it('labels each route for the phone screen', () => {
    expect(sttLabel('groq')).toBe('Groq Whisper')
    expect(sttLabel('deepgram')).toBe('Deepgram')
    expect(sttLabel('browser')).toBe('폰 음성인식')
    expect(sttLabel('none')).toBe('음성인식 없음')
  })
})

describe('engineLabel', () => {
  it('names the engine that will answer', () => {
    expect(engineLabel({ ...DEFAULT_SETTINGS, groqKey: 'g', geminiKey: 'a' })).toBe('Groq')
    expect(engineLabel({ ...DEFAULT_SETTINGS, geminiKey: 'a' })).toBe('Gemini')
    expect(engineLabel({ ...DEFAULT_SETTINGS, groqKey: 'g', llm: 'gemini', geminiKey: 'a' })).toBe('Gemini')
    expect(engineLabel(DEFAULT_SETTINGS)).toBe('AI 없음')
  })
})
