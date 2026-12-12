// @vitest-environment happy-dom
// The phone's own recogniser as the Even app presents it: it exists, it starts,
// and then it refuses with `not-allowed`. The message must name a route that
// works instead of telling the wearer to allow a microphone in the app they are
// already inside.

import { afterEach, describe, expect, it } from 'vitest'
import { startWebSpeech, webSpeechSupported } from '../src/web-speech'

class FakeRecognition {
  lang = ''
  continuous = false
  interimResults = false
  maxAlternatives = 1
  onresult: ((e: unknown) => void) | null = null
  onerror: ((e: { error?: string }) => void) | null = null
  onend: (() => void) | null = null
  started = false
  start() {
    this.started = true
  }
  stop() {}
  abort() {}
}

let last: FakeRecognition | null = null

function installRecognition() {
  class Installed extends FakeRecognition {
    constructor() {
      super()
      last = this
    }
  }
  Object.defineProperty(window, 'webkitSpeechRecognition', {
    value: Installed,
    configurable: true,
    writable: true,
  })
}

afterEach(() => {
  last = null
  delete (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition
})

describe('the phone recogniser', () => {
  it('starts and reports the words it hears', () => {
    installRecognition()
    expect(webSpeechSupported()).toBe(true)
    const heard: string[] = []
    const handle = startWebSpeech({ onFinal: (t) => heard.push(t) })
    expect(handle).not.toBeNull()
    expect(last?.started).toBe(true)
    last?.onresult?.({
      resultIndex: 0,
      results: [{ isFinal: true, length: 1, 0: { transcript: '다낭 날씨 어때?' } }],
    })
    expect(heard).toEqual(['다낭 날씨 어때?'])
  })

  it('names a Groq key, not a permission screen, when the host blocks it', () => {
    installRecognition()
    const errors: string[] = []
    startWebSpeech({ onFinal: () => {}, onError: (m) => errors.push(m) })
    last?.onerror?.({ error: 'not-allowed' })
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('Groq 키')
    expect(errors[0]).not.toContain('권한이 거부')
    expect(errors[0]).not.toContain('Even 앱 설정에서')
  })

  it('treats our own cancel as silence, not as a failure', () => {
    installRecognition()
    const errors: string[] = []
    const handle = startWebSpeech({ onFinal: () => {}, onError: (m) => errors.push(m) })
    handle?.cancel()
    last?.onerror?.({ error: 'aborted' })
    expect(errors).toEqual([])
  })
})
