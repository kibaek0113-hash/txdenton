// One line for the lens when an engine fails (1.3.0).
//
// The phone card has room for the engine's own sentence; the lens has one line
// and a wearer mid-conversation. These pin what that line says — and that it is
// short enough not to wrap on a 576 px lens.

import { describe, expect, it } from 'vitest'
import { getTextWidth } from '@evenrealities/pretext'
import { lensErrorKind, lensErrorNote } from '../src/lenserror'

describe('the lens line for a failure', () => {
  it('reads a free-tier limit first', () => {
    const message = 'Groq 무료 사용량 한도에 걸렸습니다. 잠시 뒤 자동으로 다시 됩니다.'
    expect(lensErrorKind(message)).toBe('rate')
    expect(lensErrorNote(message)).toBe('한도 초과 · 잠시 후 재시도')
    expect(lensErrorNote('Gemini Live 무료 한도에 닿았습니다 (429).')).toBe('한도 초과 · 잠시 후 재시도')
    expect(lensErrorNote('429 Too Many Requests')).toBe('한도 초과 · 잠시 후 재시도')
  })

  it('reads a key problem, even when the sentence also mentions the connection', () => {
    expect(lensErrorNote('Deepgram 연결이 거부되었습니다. 키(401/403)를 확인하세요.')).toBe('API 키 확인 필요')
    expect(lensErrorNote('Groq API 키가 올바르지 않습니다.')).toBe('API 키 확인 필요')
    expect(lensErrorNote('Gemini API 키를 입력하세요.')).toBe('API 키 확인 필요')
  })

  it('reads a network problem', () => {
    expect(lensErrorNote('인터넷 연결을 확인하세요.')).toBe('네트워크 확인 필요')
    expect(lensErrorNote('Gemini Live 서버 연결(WebSocket) 시간이 초과됐습니다.')).toBe('네트워크 확인 필요')
  })

  it('reads a server fault, and falls back to a plain sentence', () => {
    expect(lensErrorNote('Groq 오류 503: unavailable')).toBe('서버 오류 · 잠시 후')
    expect(lensErrorNote('무언가 이상해요')).toBe('잠시 문제가 있어요')
    expect(lensErrorNote('')).toBe('잠시 문제가 있어요')
  })

  it('stays one short line on the lens', () => {
    const room = 576 - 2 * 4
    for (const message of ['429', '401', '인터넷', '500', 'other']) {
      const note = lensErrorNote(message)
      expect(note.length).toBeLessThanOrEqual(20)
      expect(getTextWidth(note)).toBeLessThan(room / 2)
    }
  })
})
