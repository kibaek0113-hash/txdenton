// 1.2.0: the wearer chooses what one tap and two taps mean. The Even R1 ring
// sends the very same events as the G2's temple, so one choice covers both.

import { describe, expect, it } from 'vitest'
import {
  DEFAULT_DOUBLE_TAP_ACTION,
  DEFAULT_TAP_ACTION,
  DOUBLE_TAP_ACTIONS,
  TAP_ACTIONS,
  doubleTapActionLabel,
  isDoubleTapAction,
  isTapAction,
  tapActionLabel,
} from '../src/gestures'
import { DEFAULT_SETTINGS, parseSettings } from '../src/settings'

describe('gesture choices', () => {
  it('offers the three things one tap can do, with the question first', () => {
    expect(TAP_ACTIONS.map((a) => a.id)).toEqual(['ask', 'modes', 'photo'])
    expect(DEFAULT_TAP_ACTION).toBe('ask')
    expect(tapActionLabel('ask')).toContain('음성 질문')
    expect(tapActionLabel('modes')).toContain('모드 전환')
    expect(tapActionLabel('photo')).toContain('사진')
  })

  it('offers the four things two taps can do, with the dashboard first', () => {
    expect(DOUBLE_TAP_ACTIONS.map((a) => a.id)).toEqual(['fold', 'sound', 'photo', 'news'])
    expect(DEFAULT_DOUBLE_TAP_ACTION).toBe('fold')
    expect(doubleTapActionLabel('fold')).toContain('대쉬보드')
    expect(DOUBLE_TAP_ACTIONS.find((a) => a.id === 'fold')?.hint).toContain('읽는 중엔 정지')
    expect(doubleTapActionLabel('sound')).toContain('소리')
    expect(doubleTapActionLabel('news')).toContain('뉴스')
  })

  it('refuses a value it does not offer', () => {
    expect(isTapAction('ask')).toBe(true)
    expect(isTapAction('speak')).toBe(false)
    expect(isDoubleTapAction('fold')).toBe(true)
    expect(isDoubleTapAction('translate')).toBe(false)
    expect(isTapAction(undefined)).toBe(false)
  })
})

describe('settings that hold the gestures', () => {
  it('starts a fresh install on the old behaviour', () => {
    const s = parseSettings('')
    expect(s.tap).toBe('ask')
    expect(s.doubleTap).toBe('fold')
    expect(s.mode).toBe('assistant')
    expect(s.newsCat).toBe('top')
    // No photo token typed: the device's own notification secret is the room.
    expect(s.photoToken).toBe('')
  })

  it('keeps the wearer’s choices, and drops a value it cannot run', () => {
    const s = parseSettings(
      JSON.stringify({ tap: 'modes', doubleTap: 'sound', photoToken: ' damu777 ', mode: 'news', newsCat: 'tech' }),
    )
    expect(s.tap).toBe('modes')
    expect(s.doubleTap).toBe('sound')
    expect(s.photoToken).toBe('damu777')
    expect(s.mode).toBe('news')
    expect(s.newsCat).toBe('tech')

    const junk = parseSettings(JSON.stringify({ tap: 'sing', doubleTap: 'dance', mode: 'radio', newsCat: 'sports' }))
    expect(junk.tap).toBe(DEFAULT_SETTINGS.tap)
    expect(junk.doubleTap).toBe(DEFAULT_SETTINGS.doubleTap)
    expect(junk.mode).toBe('assistant')
    expect(junk.newsCat).toBe('top')
  })
})
