// 1.5.2: the single conversation window — lines wrapped at about 27 characters
// by the app itself, older lines pushed off the top, and the wearer's own Korean
// shown as the other language plus a `▶ 한글 발음` line underneath.

import { describe, expect, it } from 'vitest'
import { LINE_MAX_CHARS, renderLens, wrapConversation } from '../src/trans/lens'
import { sanitizeLensText } from '../src/lens'
import type { Utterance } from '../src/trans/transcript'

const geo = { maxWidth: 560, maxLines: 9, measure: (t: string) => t.length * 8 }

const utter = (patch: Partial<Utterance>): Utterance => ({
  id: 1,
  lang: 'vi',
  original: '',
  translation: '',
  at: 0,
  ...patch,
})

describe('27-character wrapping', () => {
  it('breaks a long sentence on spaces within 27 characters a line', () => {
    expect(LINE_MAX_CHARS).toBe(27)
    const lines = wrapConversation(
      '다낭에서 선크림은 빅C나 롯데마트에서 사는 게 편의점보다 훨씬 싸고 종류도 많습니다',
      560,
      (t) => t.length * 8,
    )
    expect(lines.length).toBeGreaterThan(1)
    for (const line of lines) expect([...line].length).toBeLessThanOrEqual(27)
    expect(lines.join(' ')).toBe('다낭에서 선크림은 빅C나 롯데마트에서 사는 게 편의점보다 훨씬 싸고 종류도 많습니다')
  })

  it('breaks a single over-long word by character and keeps every line inside 27 chars', () => {
    const word = 'abcdefghijklmnopqrstuvwxyz0123456789'
    const lines = wrapConversation(word, 560, (t) => t.length * 8)
    expect(lines).toEqual(['abcdefghijklmnopqrstuvwxyz0', '123456789'])
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(27)
  })

  it('still respects the pixel width when the font is wider than expected', () => {
    const lines = wrapConversation('가나다 라마바 사아자', 60, (t) => [...t].length * 30)
    for (const line of lines) expect([...line].length * 30).toBeLessThanOrEqual(60)
  })
})

describe('the conversation window on the lens', () => {
  it('shows the wearer’s Korean as the target sentence with ▶ 한글 발음 under it, no label', () => {
    const body = renderLens(
      [utter({ lang: 'ko', original: '안녕하세요', translation: 'Xin chào', pronunciation: '신 짜오↘' })],
      { ...geo, showMine: false, bilingual: true, targetLang: 'vi' },
    )
    expect(body.split('\n')).toEqual(['Xin chào', '▶ 신 짜오↘'])
  })

  it('leaves the target script off when G2 cannot draw it, and keeps the reading', () => {
    const body = renderLens(
      [utter({ lang: 'ko', original: '안녕하세요', translation: '你好', pronunciation: '니↓ 하오↓' })],
      { ...geo, showMine: false, bilingual: true, targetLang: 'zh' },
    )
    expect(body).toBe('▶ 니↓ 하오↓')
  })

  it('piles lines up in order and pushes older ones off the top', () => {
    const list: Utterance[] = [
      utter({ id: 1, lang: 'vi', original: 'Một', translation: '하나' }),
      utter({ id: 2, lang: 'ko', original: '둘', translation: 'Hai', pronunciation: '하이' }),
      utter({ id: 3, lang: 'vi', original: 'Ba', translation: '셋' }),
    ]
    const body = renderLens(list, { ...geo, maxLines: 4, showMine: false, bilingual: true, targetLang: 'vi' })
    // 2 (target + reading) + line 3 = 3 lines; line 1 is pushed off the top.
    expect(body.split('\n')).toEqual(['Hai', '▶ 하이', 'Ba', '셋'])
  })

  it('keeps the status symbols the window uses (▶ ● arrows) in lens text', () => {
    expect(sanitizeLensText('● 말하세요 · 톡: 끝')).toBe('● 말하세요 · 톡: 끝')
    expect(sanitizeLensText('▶ 신 짜오↘')).toBe('▶ 신 짜오↘')
    expect(sanitizeLensText('니↓ 하오↓')).toBe('니↓ 하오↓')
  })
})
