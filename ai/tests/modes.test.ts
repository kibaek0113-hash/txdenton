// 1.2.0: one app, four tabs. The tab is what a tap means and what an idle lens
// shows, so the table, the cycle and the spoken command are pinned here.

import { describe, expect, it } from 'vitest'
import { MODES, isMode, modeAt, modeBar, modeFromCommand, modeInfo, nextMode } from '../src/modes'

describe('the four modes', () => {
  it('runs 비서 → 사진 → 뉴스 → 소리, and wraps', () => {
    expect(MODES).toEqual(['assistant', 'photo', 'news', 'sound'])
    expect(nextMode('assistant')).toBe('photo')
    expect(nextMode('photo')).toBe('news')
    expect(nextMode('news')).toBe('sound')
    expect(nextMode('sound')).toBe('assistant')
    expect(modeAt(0)).toBe('assistant')
    expect(modeAt(5)).toBe('photo')
    expect(modeAt(-1)).toBe('sound')
  })

  it('names every tab with an icon a phone can draw and a word the lens can hold', () => {
    for (const mode of MODES) {
      const info = modeInfo(mode)
      expect(info.id).toBe(mode)
      expect(info.tab.length).toBeGreaterThan(2)
      expect(info.tag.length).toBeLessThanOrEqual(4)
      expect(info.hint.length).toBeGreaterThan(4)
      expect(info.idle.length).toBeGreaterThan(4)
    }
  })

  it('never trusts a stored value it did not write', () => {
    expect(isMode('photo')).toBe(true)
    expect(isMode('translate')).toBe(false)
    expect(isMode(undefined)).toBe(false)
    expect(isMode(3)).toBe(false)
  })

  it('puts all four on one lens line, the open one in brackets', () => {
    // 1.2.1: the wearer sees the four tabs on the glasses, not only on the phone.
    expect(modeBar('assistant')).toBe('[비서]  사진  뉴스  소리')
    expect(modeBar('photo')).toBe('비서  [사진]  뉴스  소리')
    expect(modeBar('news')).toBe('비서  사진  [뉴스]  소리')
    expect(modeBar('sound')).toBe('비서  사진  뉴스  [소리]')
    for (const mode of MODES) {
      const bar = modeBar(mode)
      for (const other of MODES) expect(bar).toContain(modeInfo(other).tag)
      // Exactly one tab is bracketed: the one that is open.
      expect(bar.split('[')).toHaveLength(2)
      expect(bar).toContain(`[${modeInfo(mode).tag}]`)
    }
    // The slim header asks for one space, so the clock and both rates still fit.
    expect(modeBar('assistant', ' ')).toBe('[비서] 사진 뉴스 소리')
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
