// 연속 대화 (1.4.4): the decision of whether the microphone may open again.
// The waiting and the real listen live in main.ts; this is every state change
// that decides them, with no microphone, timer or lens involved.

import { describe, expect, it } from 'vitest'
import {
  CONTINUOUS_ANSWER_HINT,
  CONTINUOUS_HINT,
  CONTINUOUS_LENS_BODY,
  CONTINUOUS_LENS_HINT,
  CONTINUOUS_LENS_STATUS,
  CONTINUOUS_LIVE_HINT,
  CONTINUOUS_SILENT_LIMIT,
  CONTINUOUS_STOP_NOTE,
  CONTINUOUS_STOPPED_NOTE,
  FOLLOWUP_POLL_MS,
  FOLLOWUP_SETTLE_MS,
  FollowUpState,
} from '../src/followup'

describe('FollowUpState', () => {
  it('does nothing until the wearer has asked something (a stray tap is not a loop)', () => {
    const loop = new FollowUpState()
    expect(loop.active).toBe(false)
    expect(loop.answered()).toEqual({ reopen: false, note: '' })
    expect(loop.heardNothing()).toEqual({ reopen: false, note: '' })
    expect(loop.active).toBe(false)
  })

  it('opens the mic again after an answer, and starts the silence count over', () => {
    const loop = new FollowUpState()
    loop.begin()
    expect(loop.active).toBe(true)
    expect(loop.answered()).toEqual({ reopen: true, note: '' })
    // One silent turn, then an answer that finally came: not close to the limit.
    expect(loop.heardNothing().reopen).toBe(true)
    expect(loop.silent).toBe(1)
    expect(loop.answered().reopen).toBe(true)
    expect(loop.silent).toBe(0)
    expect(loop.active).toBe(true)
  })

  it('retries one empty listen, then ends the loop with the silence note', () => {
    const loop = new FollowUpState()
    loop.begin()
    loop.answered()
    // First silence: worth another try (a cough, the mic still opening).
    expect(loop.heardNothing()).toEqual({ reopen: true, note: '' })
    expect(loop.silent).toBe(1)
    expect(loop.active).toBe(true)
    // Second in a row: the wearer is not talking to the glasses any more.
    expect(loop.heardNothing()).toEqual({ reopen: false, note: CONTINUOUS_STOP_NOTE })
    expect(loop.active).toBe(false)
    // And it stays ended until the wearer asks again.
    expect(loop.answered().reopen).toBe(false)
    expect(loop.heardNothing().reopen).toBe(false)
  })

  it('takes a different limit when one is given', () => {
    const strict = new FollowUpState(1)
    strict.begin()
    expect(strict.heardNothing()).toEqual({ reopen: false, note: CONTINUOUS_STOP_NOTE })
    expect(strict.active).toBe(false)
  })

  it('stops on the wearer’s command and starts again from their next question', () => {
    const loop = new FollowUpState()
    loop.begin()
    loop.answered()
    loop.stop()
    expect(loop.active).toBe(false)
    expect(loop.silent).toBe(0)
    expect(loop.answered()).toEqual({ reopen: false, note: '' })
    // A tap (or a typed question) after the stop is a new beginning.
    loop.begin()
    expect(loop.active).toBe(true)
    expect(loop.answered().reopen).toBe(true)
  })

  it('begins fresh: an old silence count never ends a new conversation', () => {
    const loop = new FollowUpState()
    loop.begin()
    loop.heardNothing()
    expect(loop.silent).toBe(1)
    loop.begin()
    expect(loop.silent).toBe(0)
    expect(loop.heardNothing().reopen).toBe(true)
  })
})

describe('the words and the wait', () => {
  it('settles for about a second and a half after the answer’s voice', () => {
    expect(FOLLOWUP_SETTLE_MS).toBeGreaterThanOrEqual(1200)
    expect(FOLLOWUP_SETTLE_MS).toBeLessThanOrEqual(1500)
    expect(FOLLOWUP_POLL_MS).toBeLessThan(FOLLOWUP_SETTLE_MS)
    expect(CONTINUOUS_SILENT_LIMIT).toBe(2)
  })

  it('says on the lens that the loop is running and how to end it', () => {
    expect(CONTINUOUS_LENS_STATUS).toBe('연속 대화 중')
    expect(CONTINUOUS_LENS_HINT).toContain('두 번 톡')
    expect(CONTINUOUS_LENS_BODY).toContain('말씀하세요')
    // Two short lines: the 576×288 lens runs out of room fast.
    expect(CONTINUOUS_LENS_BODY.split('\n').length).toBeLessThanOrEqual(2)
  })

  it('says on the phone how to continue and how to stop', () => {
    for (const hint of [CONTINUOUS_HINT, CONTINUOUS_LIVE_HINT, CONTINUOUS_ANSWER_HINT]) {
      expect(hint).toContain('두 번 톡')
    }
    expect(CONTINUOUS_HINT).toContain('계속 말해도')
    expect(CONTINUOUS_STOP_NOTE).toBe('무음이 이어져 듣기를 멈췄어요. 톡으로 다시 시작하세요.')
    expect(CONTINUOUS_STOPPED_NOTE).toContain('톡으로 다시 시작')
  })
})
