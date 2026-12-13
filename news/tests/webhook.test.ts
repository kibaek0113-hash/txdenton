import { describe, expect, it } from 'vitest'
import {
  STOP_BODY,
  WEBHOOK_CONTENT_TYPE,
  normalizeWebhookUrl,
  postWebhook,
  sendSpeechWebhook,
  sendStopWebhook,
} from '../src/webhook'

describe('normalizeWebhookUrl', () => {
  it('MacroDroid 트리거의 경로·쿼리를 그대로 둔다', () => {
    expect(normalizeWebhookUrl(' https://trigger.macrodroid.com/abcd-1234/read?x=1 ')).toBe(
      'https://trigger.macrodroid.com/abcd-1234/read?x=1',
    )
  })

  it('스킴이 없으면 https 로', () => {
    expect(normalizeWebhookUrl('trigger.macrodroid.com/abc')).toBe('https://trigger.macrodroid.com/abc')
  })

  it('위험한 스킴·빈 값은 버린다', () => {
    expect(normalizeWebhookUrl('javascript:alert(1)')).toBe('')
    expect(normalizeWebhookUrl('ftp://x.com/y')).toBe('')
    expect(normalizeWebhookUrl('   ')).toBe('')
    expect(normalizeWebhookUrl(null)).toBe('')
  })
})

describe('postWebhook', () => {
  it('본문을 text/plain POST 로 보낸다(꼬리표 없음, no-cors)', async () => {
    const seen: { url: string; init?: RequestInit }[] = []
    const r = await postWebhook('https://trigger.macrodroid.com/a/b', '제목. 첫 줄. 둘째 줄', async (url, init) => {
      seen.push({ url, init })
      return { ok: true, status: 200 } as Response
    })
    expect(r.ok).toBe(true)
    expect(seen).toHaveLength(1)
    expect(seen[0].url).toBe('https://trigger.macrodroid.com/a/b')
    expect(seen[0].init?.method).toBe('POST')
    expect(seen[0].init?.mode).toBe('no-cors')
    expect(seen[0].init?.body).toBe('제목. 첫 줄. 둘째 줄')
    expect((seen[0].init?.headers as Record<string, string>)['Content-Type']).toBe(WEBHOOK_CONTENT_TYPE)
  })

  it('주소가 틀리면 부르지 않고 이유를 남긴다', async () => {
    let called = false
    const r = await postWebhook('', '글', async () => {
      called = true
      return { ok: true, status: 200 } as Response
    })
    expect(called).toBe(false)
    expect(r.ok).toBe(false)
    expect(r.message).toContain('웹훅 주소')
  })

  it('네트워크가 끊기면 ok:false', async () => {
    const r = await postWebhook('https://trigger.macrodroid.com/a', '글', async () => {
      throw new Error('offline')
    })
    expect(r.ok).toBe(false)
    expect(r.message).toContain('부르지 못했습니다')
  })
})

describe('읽기 · 정지', () => {
  it('읽을 글이 없으면 보내지 않는다', async () => {
    let called = false
    const r = await sendSpeechWebhook('https://trigger.macrodroid.com/a', '   ', async () => {
      called = true
      return { ok: true, status: 200 } as Response
    })
    expect(called).toBe(false)
    expect(r.ok).toBe(false)
  })

  it('정지는 본문이 __STOP__', async () => {
    let body = ''
    await sendStopWebhook('https://trigger.macrodroid.com/a', async (_url, init) => {
      body = String(init?.body)
      return { ok: true, status: 200 } as Response
    })
    expect(body).toBe(STOP_BODY)
    expect(STOP_BODY).toBe('__STOP__')
  })
})
