// 1.3.0: one app, five tabs. The tab is what a tap means and what an idle lens
// shows, so the table, the cycle and the spoken command are pinned here — and,
// since the interpreter is opened by voice while someone is already talking,
// the words that start it (and the ones that end it) are pinned too.

import { describe, expect, it } from 'vitest'
import { getTextWidth } from '@evenrealities/pretext'
import {
  MODES,
  isMode,
  modeAt,
  modeBar,
  modeFromCommand,
  modeInfo,
  nextMode,
  transStopCommand,
} from '../src/modes'

describe('the five modes', () => {
  it('runs 비서 → 공항 → 뉴스 → 통역 → 사진 → 소리 (six tabs), and wraps', () => {
    expect(MODES).toEqual(['assistant', 'airport', 'news', 'trans', 'photo', 'sound'])
    expect(nextMode('assistant')).toBe('airport')
    expect(nextMode('airport')).toBe('news')
    expect(nextMode('news')).toBe('trans')
    expect(nextMode('trans')).toBe('photo')
    expect(nextMode('photo')).toBe('sound')
    expect(nextMode('sound')).toBe('assistant')
    expect(modeAt(0)).toBe('assistant')
    expect(modeAt(6)).toBe('assistant')
    expect(modeAt(-1)).toBe('sound')
    expect(isMode('airport')).toBe(true)
  })

  it('names every tab with an icon a phone can draw and a word the lens can hold', () => {
    for (const mode of MODES) {
      const info = modeInfo(mode)
      expect(info.id).toBe(mode)
      expect(info.tab.length).toBeGreaterThan(2)
      expect(info.tag.length).toBeLessThanOrEqual(5)
      expect(info.hint.length).toBeGreaterThan(4)
      expect(info.idle.length).toBeGreaterThan(4)
    }
  })

  it('never trusts a stored value it did not write', () => {
    expect(isMode('trans')).toBe(true)
    expect(isMode('photo')).toBe(true)
    expect(isMode('translate')).toBe(false)
    expect(isMode(undefined)).toBe(false)
    expect(isMode(3)).toBe(false)
  })

  it('puts all six on one lens line, the open one in brackets', () => {
    // 1.3.0: the wearer sees the five tabs on the glasses, not only on the phone.
    expect(modeBar('assistant')).toBe('[비서] 공항 뉴스 통역 사진 소리')
    expect(modeBar('airport')).toBe('비서 [공항] 뉴스 통역 사진 소리')
    expect(modeBar('photo')).toBe('비서 공항 뉴스 통역 [사진] 소리')
    expect(modeBar('trans')).toBe('비서 공항 뉴스 [통역] 사진 소리')
    expect(modeBar('news')).toBe('비서 공항 [뉴스] 통역 사진 소리')
    expect(modeBar('sound')).toBe('비서 공항 뉴스 통역 사진 [소리]')
    for (const mode of MODES) {
      const bar = modeBar(mode)
      for (const other of MODES) expect(bar).toContain(modeInfo(other).tag)
      // Exactly one tab is bracketed: the one that is open.
      expect(bar.split('[')).toHaveLength(2)
      expect(bar).toContain(`[${modeInfo(mode).tag}]`)
    }
  })

  it('never clips on a 576 px lens, and still leaves room for the state', () => {
    // Six tabs measure 256 px of the 568 px bar; the state after the bar keeps
    // roughly 300 px.
    const room = 576 - 2 * 4
    for (const mode of MODES) {
      const width = getTextWidth(modeBar(mode))
      expect(width).toBeLessThan(room * 0.5)
    }
    // Every open tab is the same width within a pixel: the bar never jumps.
    const widths = MODES.map((m) => getTextWidth(modeBar(m)))
    expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(2)
  })
})

describe('switching a tab by voice', () => {
  it('takes the bare word', () => {
    expect(modeFromCommand('사진')).toBe('photo')
    expect(modeFromCommand('뉴스')).toBe('news')
    expect(modeFromCommand('소리')).toBe('sound')
    expect(modeFromCommand('음악')).toBe('sound')
    expect(modeFromCommand('비서')).toBe('assistant')
    expect(modeFromCommand('카메라')).toBe('photo')
    expect(modeFromCommand('속보')).toBe('news')
    // A trailing full stop or a space does not change the command.
    expect(modeFromCommand(' 뉴스. ')).toBe('news')
  })

  it('takes a command phrased as a sentence', () => {
    expect(modeFromCommand('사진 모드로 바꿔줘')).toBe('photo')
    expect(modeFromCommand('뉴스 모드')).toBe('news')
    expect(modeFromCommand('소리 모드 켜 줘')).toBe('sound')
    expect(modeFromCommand('카메라로 전환')).toBe('photo')
    expect(modeFromCommand('대화 모드로 가줘')).toBe('assistant')
  })

  it('takes an opening verb as well as a switch', () => {
    // 1.2.1: "뉴스 열어줘" must open the tab, not be read as a question about news.
    expect(modeFromCommand('뉴스 열어줘')).toBe('news')
    expect(modeFromCommand('사진 열어')).toBe('photo')
    expect(modeFromCommand('소리 열어 줘')).toBe('sound')
    expect(modeFromCommand('뉴스 틀어줘')).toBe('news')
    // And the way home.
    expect(modeFromCommand('비서로 돌아가')).toBe('assistant')
    expect(modeFromCommand('비서 돌아가줘')).toBe('assistant')
  })

  it('leaves a question a question', () => {
    // Asking about a photo must stay a question: the assistant answers it by
    // taking one, not by switching tabs.
    expect(modeFromCommand('이거 뭐야')).toBeNull()
    expect(modeFromCommand('이 메뉴판 봐줘')).toBeNull()
    expect(modeFromCommand('지금 나오는 노래 뭐야')).toBeNull()
    expect(modeFromCommand('경제 뉴스 읽어 줘')).toBeNull()
    expect(modeFromCommand('사진 찍을게')).toBeNull()
    expect(modeFromCommand('모나리자 누가 그렸어')).toBeNull()
    expect(modeFromCommand('')).toBeNull()
  })
})

describe('opening the interpreter by voice (1.3.0)', () => {
  it('starts on the one word a wearer says when someone is already talking', () => {
    expect(modeFromCommand('통역')).toBe('trans')
    expect(modeFromCommand('번역')).toBe('trans')
    expect(modeFromCommand('통역.')).toBe('trans')
  })

  it('takes the invitations the wearer actually uses', () => {
    expect(modeFromCommand('통역 켜줘')).toBe('trans')
    expect(modeFromCommand('통역 켜 줘')).toBe('trans')
    expect(modeFromCommand('통역 시작')).toBe('trans')
    expect(modeFromCommand('통역 시작해줘')).toBe('trans')
    expect(modeFromCommand('번역 시작해')).toBe('trans')
    expect(modeFromCommand('통역 모드')).toBe('trans')
    expect(modeFromCommand('통역 모드로 바꿔줘')).toBe('trans')
    expect(modeFromCommand('번역해줘')).toBe('trans')
    expect(modeFromCommand('번역해 줘')).toBe('trans')
  })

  it('takes a language named in front of the word', () => {
    expect(modeFromCommand('베트남어 통역')).toBe('trans')
    expect(modeFromCommand('베트남어 통역 시작')).toBe('trans')
    expect(modeFromCommand('영어 번역')).toBe('trans')
    expect(modeFromCommand('일본어 통역 켜줘')).toBe('trans')
  })

  it('comes back to 비서, which is also how the interpreter is left', () => {
    expect(modeFromCommand('비서')).toBe('assistant')
    expect(modeFromCommand('비서로 돌아가')).toBe('assistant')
  })
})

describe('stopping the interpreter by voice (1.3.0)', () => {
  it('takes the short ways out', () => {
    for (const word of ['그만', '그만해', '그만해요', '중지', '정지', '멈춰', '멈춰줘', '꺼줘', '스톱']) {
      expect(transStopCommand(word)).toBe(true)
    }
  })

  it('takes the interpreter by name', () => {
    for (const word of ['통역 그만', '통역그만', '통역 꺼', '번역 그만', '번역 꺼']) {
      expect(transStopCommand(word)).toBe(true)
    }
  })

  it('does not eat an ordinary sentence the counterpart said', () => {
    // The same microphone hears the other person: their sentence must never be
    // read as the wearer asking to stop.
    expect(transStopCommand('이거 얼마예요')).toBe(false)
    expect(transStopCommand('그만큼 비싸요')).toBe(false)
    expect(transStopCommand('조금만 기다려 주세요')).toBe(false)
    expect(transStopCommand('')).toBe(false)
  })
})
