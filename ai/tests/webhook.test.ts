// The MacroDroid trigger this app speaks through when its own screen has no
// speech engine (the Even app's WebView). 1.0.3 sends the answer as the POST
// body, and __STOP__ cuts a line that is already being read.

import { describe, expect, it, vi } from 'vitest'
import {
  STOP_BODY,
  WEBHOOK_CONTENT_TYPE,
  hasSpeechWebhook,
  normalizeWebhookUrl,
  postWebhook,
  sendSpeechWebhook,
  sendStopWebhook,
  type FetchLike,
} from '../src/webhook'

interface Answer {
  ok?: boolean
  status?: number
}

function stubFetch(answers: Answer[]): FetchLike {
  let i = 0
  return vi.fn(async () => {
    const a = answers[Math.min(i, answers.length - 1)]
    i += 1
    return {
      ok: a.ok ?? true,
      status: a.status ?? 200,
      headers: { get: () => null },
      json: async () => ({}),
      blob: async () => new Blob([]),
    } as unknown as Response
  })
}

function calls(f: FetchLike): [string, RequestInit][] {
  return (f as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls
}

describe('normalizeWebhookUrl', () => {
  it('keeps a trigger path and its own query', () => {
    const hook = 'https://trigger.macrodroid.com/abc/voice?x=1'
    expect(normalizeWebhookUrl(hook)).toBe(hook)
    expect(normalizeWebhookUrl(`  ${hook}  `)).toBe(hook)
    expect(normalizeWebhookUrl('trigger.macrodroid.com/abc/voice')).toBe(
      'https://trigger.macrodroid.com/abc/voice',
    )
  })

  it('refuses what cannot be a trigger', () => {
    expect(normalizeWebhookUrl('')).toBe('')
    expect(normalizeWebhookUrl('   ')).toBe('')
    expect(normalizeWebhookUrl(undefined)).toBe('')
    expect(normalizeWebhookUrl(42)).toBe('')
    expect(normalizeWebhookUrl('javascript:alert(1)')).toBe('')
    expect(normalizeWebhookUrl('ftp://trigger.macrodroid.com/abc')).toBe('')
    expect(hasSpeechWebhook('')).toBe(false)
    expect(hasSpeechWebhook('https://trigger.macrodroid.com/abc/voice')).toBe(true)
  })
})

describe('the answer goes over as a POST body', () => {
  const hook = 'https://trigger.macrodroid.com/abc/voice'

  it('posts the plain line, with no ?text= and no URL encoding', async () => {
    const f = stubFetch([{ ok: true }])
    const r = await sendSpeechWebhook(hook, '  다낭은 지금 27도예요 & 선선해요  ', f)
    expect(r.ok).toBe(true)
    const [url, init] = calls(f)[0]
    expect(url).toBe(hook)
    expect(url).not.toContain('text=')
    expect(init.method).toBe('POST')
    expect(init.body).toBe('다낭은 지금 27도예요 & 선선해요')
    expect((init.headers as Record<string, string>)['Content-Type']).toBe(WEBHOOK_CONTENT_TYPE)
    expect(init.mode).toBe('no-cors')
  })

  it('asks for a stop with the __STOP__ body', async () => {
    expect(STOP_BODY).toBe('__STOP__')
    const f = stubFetch([{ ok: true }])
    expect(await sendStopWebhook(hook, f)).toEqual({ ok: true })
    const [url, init] = calls(f)[0]
    expect(url).toBe(hook)
    expect(init.method).toBe('POST')
    expect(init.body).toBe('__STOP__')
  })

  it('does not call a trigger it does not have, or send an empty answer', async () => {
    const f = stubFetch([{ ok: true }])
    expect((await sendSpeechWebhook(hook, '   ', f)).ok).toBe(false)
    expect((await sendSpeechWebhook(hook, '   ', f)).message).toContain('읽을 답변이 없어요')
    expect(calls(f)).toHaveLength(0)

    expect((await sendSpeechWebhook('', '안녕', f)).ok).toBe(false)
    expect((await sendSpeechWebhook('', '안녕', f)).message).toContain('웹훅 주소')
    expect((await sendStopWebhook('', f)).ok).toBe(false)
    expect(calls(f)).toHaveLength(0)
  })

  it('reports a trigger it could not reach', async () => {
    const offline: FetchLike = async () => {
      throw new Error('offline')
    }
    const r = await sendSpeechWebhook(hook, '다낭은 선선해요', offline)
    expect(r.ok).toBe(false)
    expect(r.message).toContain('웹훅')
    expect((await sendStopWebhook(hook, offline)).ok).toBe(false)
  })

  it('postWebhook carries the body it is given', async () => {
    const f = stubFetch([{ ok: true }])
    expect(await postWebhook(hook, STOP_BODY, f)).toEqual({ ok: true })
    expect(calls(f)[0][1].body).toBe(STOP_BODY)
    expect(calls(f)[0][1].method).toBe('POST')
  })
})
