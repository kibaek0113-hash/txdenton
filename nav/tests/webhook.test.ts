import { describe, expect, it, vi } from 'vitest'
import {
  STOP_BODY,
  hasSpeechWebhook,
  normalizeWebhookUrl,
  postWebhook,
  sendSpeech,
  sendStopWebhook,
  speechText,
} from '../src/webhook'

describe('normalizeWebhookUrl', () => {
  it('MacroDroid 트리거 주소는 경로·쿼리를 그대로 둔다', () => {
    const url = 'https://trigger.macrodroid.com/abc-def/speak?x=1'
    expect(normalizeWebhookUrl(url)).toBe(url)
  })

  it('앞뒤 공백만 지운다', () => {
    expect(normalizeWebhookUrl('  https://trigger.macrodroid.com/a/b  ')).toBe('https://trigger.macrodroid.com/a/b')
  })

  it('스킴이 없으면 https 로', () => {
    expect(normalizeWebhookUrl('trigger.macrodroid.com/a/b')).toBe('https://trigger.macrodroid.com/a/b')
  })

  it('위험한 스킴과 주소 아닌 값은 버린다', () => {
    expect(normalizeWebhookUrl('javascript:alert(1)')).toBe('')
    expect(normalizeWebhookUrl('data:text/html,hi')).toBe('')
    expect(normalizeWebhookUrl('그냥 문장')).toBe('')
    expect(normalizeWebhookUrl('')).toBe('')
    expect(normalizeWebhookUrl(null)).toBe('')
  })

  it('hasSpeechWebhook 은 같은 판단', () => {
    expect(hasSpeechWebhook('https://trigger.macrodroid.com/a')).toBe(true)
    expect(hasSpeechWebhook('')).toBe(false)
  })
})

describe('postWebhook', () => {
  it('본문을 text/plain 으로, no-cors 로 보낸다', async () => {
    const f = vi.fn(async () => ({ ok: true }) as Response)
    const res = await postWebhook('https://trigger.macrodroid.com/a/b', '120미터 후 우회전', f as never)
    expect(res.ok).toBe(true)
    expect(f).toHaveBeenCalledTimes(1)
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://trigger.macrodroid.com/a/b')
    expect(init.method).toBe('POST')
    expect(init.mode).toBe('no-cors')
    expect(init.body).toBe('120미터 후 우회전')
    expect(String((init.headers as Record<string, string>)['Content-Type'])).toContain('text/plain')
  })

  it('주소가 틀리면 보내지 않고 이유를 말한다', async () => {
    const f = vi.fn(async () => ({ ok: true }) as Response)
    const res = await postWebhook('', '문장', f as never)
    expect(res.ok).toBe(false)
    expect(res.message).toContain('주소')
    expect(f).not.toHaveBeenCalled()
  })

  it('빈 문장은 보내지 않는다', async () => {
    const f = vi.fn(async () => ({ ok: true }) as Response)
    const res = await postWebhook('https://trigger.macrodroid.com/a', '  ', f as never)
    expect(res.ok).toBe(false)
    expect(f).not.toHaveBeenCalled()
  })

  it('네트워크가 죽으면 실패로 알린다', async () => {
    const res = await postWebhook(
      'https://trigger.macrodroid.com/a',
      '문장',
      (async () => {
        throw new Error('offline')
      }) as never,
    )
    expect(res.ok).toBe(false)
    expect(res.message).toContain('부르지 못했')
  })
})

describe('speechText — 안경 기호를 말로', () => {
  it('화살표 아이콘을 읽는 말로 바꾼다', () => {
    expect(speechText('>>>')).toBe('오른쪽')
    expect(speechText('<<<')).toBe('왼쪽')
    expect(speechText('^^^')).toBe('직진')
    expect(speechText('(U)')).toBe('유턴')
    expect(speechText('*  목적지  *')).toBe('목적지')
  })

  it('공백을 정리한다', () => {
    expect(speechText('  120m   후   우회전 ')).toBe('120m 후 우회전')
  })
})

describe('sendSpeech / sendStopWebhook', () => {
  it('기호를 말로 바꿔 보낸다', async () => {
    const f = vi.fn(async () => ({ ok: true }) as Response)
    const res = await sendSpeech('https://trigger.macrodroid.com/a', '>>> 120m 후 우회전', f as never)
    expect(res.ok).toBe(true)
    const [, init] = f.mock.calls[0] as unknown as [string, RequestInit]
    expect(init.body).toBe('오른쪽 120m 후 우회전')
  })

  it('정지는 __STOP__', async () => {
    const f = vi.fn(async () => ({ ok: true }) as Response)
    await sendStopWebhook('https://trigger.macrodroid.com/a', f as never)
    const [, init] = f.mock.calls[0] as unknown as [string, RequestInit]
    expect(init.body).toBe(STOP_BODY)
    expect(STOP_BODY).toBe('__STOP__')
  })
})
