import { describe, expect, it, vi } from 'vitest'
import {
  MIN_TOKEN_LENGTH,
  RELAY_ARM_SECONDS,
  STOP_BODY,
  WEBHOOK_CONTENT_TYPE,
  armRelay,
  armUrl,
  checkRelay,
  disarmRelay,
  fetchRelayPhoto,
  generateToken,
  healthUrl,
  isValidToken,
  normalizeRelayUrl,
  normalizeWebhookUrl,
  photoUrl,
  pollRelay,
  pollUrl,
  postWebhook,
  relayEndpoint,
  sendSpeechWebhook,
  sendStopWebhook,
  type FetchLike,
} from '../src/relay'

interface Answer {
  ok?: boolean
  status?: number
  /** The content-type the real relay would send back. */
  type?: string
  /** The JSON body. */
  json?: unknown
  blob?: Blob
}

/** A fetch stand-in that answers with these objects instead of the network. */
function stubFetch(answers: Answer[]): FetchLike {
  let i = 0
  return vi.fn(async () => {
    const a = answers[Math.min(i, answers.length - 1)]
    i += 1
    return {
      ok: a.ok ?? true,
      status: a.status ?? 200,
      headers: { get: () => a.type ?? null },
      json: async () => a.json,
      blob: async () => a.blob,
      text: async () => JSON.stringify(a.json),
    } as unknown as Response
  })
}

describe('normalizeRelayUrl', () => {
  it('keeps a plain project address and adds a missing scheme', () => {
    expect(normalizeRelayUrl('https://txdenton.vercel.app')).toBe('https://txdenton.vercel.app')
    expect(normalizeRelayUrl('txdenton.vercel.app')).toBe('https://txdenton.vercel.app')
    expect(normalizeRelayUrl('  https://txdenton.vercel.app/  ')).toBe('https://txdenton.vercel.app')
  })

  it('turns a pasted endpoint link back into the base', () => {
    const base = 'https://txdenton.vercel.app'
    expect(normalizeRelayUrl(`${base}/api/relay`)).toBe(base)
    expect(normalizeRelayUrl(`${base}/api/relay/`)).toBe(base)
    expect(normalizeRelayUrl(`${base}/api/relay?action=arm&token=abcdef&seconds=120`)).toBe(base)
    expect(normalizeRelayUrl(`${base}/?x=1#top`)).toBe(base)
  })

  it('accepts a LAN test relay', () => {
    expect(normalizeRelayUrl('http://192.168.0.5:3000')).toBe('http://192.168.0.5:3000')
    expect(normalizeRelayUrl('http://localhost:3000')).toBe('http://localhost:3000')
  })

  it('rejects what cannot be a server', () => {
    expect(normalizeRelayUrl('')).toBe('')
    expect(normalizeRelayUrl('   ')).toBe('')
    expect(normalizeRelayUrl(undefined)).toBe('')
    expect(normalizeRelayUrl(42)).toBe('')
    expect(normalizeRelayUrl('javascript:alert(1)')).toBe('')
    expect(normalizeRelayUrl('https://local')).toBe('')
    expect(normalizeRelayUrl('ftp://txdenton.vercel.app')).toBe('')
  })
})

describe('normalizeWebhookUrl', () => {
  it('keeps the trigger path and its own query', () => {
    const hook = 'https://trigger.macrodroid.com/abc/lens?foo=1'
    expect(normalizeWebhookUrl(hook)).toBe(hook)
    expect(normalizeWebhookUrl('trigger.macrodroid.com/abc/lens')).toBe(
      'https://trigger.macrodroid.com/abc/lens',
    )
  })

  it('rejects an empty or impossible address', () => {
    expect(normalizeWebhookUrl('')).toBe('')
    expect(normalizeWebhookUrl('javascript:alert(1)')).toBe('')
  })
})

describe('token', () => {
  it('needs six characters and no spaces', () => {
    expect(MIN_TOKEN_LENGTH).toBe(6)
    expect(isValidToken('123456')).toBe(true)
    expect(isValidToken('  123456  ')).toBe(true)
    expect(isValidToken('12345')).toBe(false)
    expect(isValidToken('')).toBe(false)
    expect(isValidToken('has space')).toBe(false)
    expect(isValidToken('x'.repeat(201))).toBe(false)
    expect(isValidToken(123456)).toBe(false)
  })

  it('makes a long random hex room name', () => {
    const a = generateToken()
    const b = generateToken()
    expect(a).toMatch(/^[0-9a-f]{32}$/)
    expect(isValidToken(a)).toBe(true)
    expect(a).not.toBe(b)
    expect(generateToken(8)).toHaveLength(16)
  })
})

describe('addresses the relay understands', () => {
  const base = 'https://txdenton.vercel.app'

  it('builds the endpoint under /api/relay', () => {
    expect(relayEndpoint(base)).toBe(`${base}/api/relay`)
    expect(relayEndpoint('')).toBe('')
  })

  it('names the action, the room and the window in the query', () => {
    const arm = new URL(armUrl(base, 'abcdef', 120))
    expect(arm.searchParams.get('action')).toBe('arm')
    expect(arm.searchParams.get('token')).toBe('abcdef')
    expect(arm.searchParams.get('seconds')).toBe('120')

    const poll = new URL(pollUrl(base, 'abcdef'))
    expect(poll.searchParams.get('action')).toBe('poll')
    expect(poll.searchParams.get('format')).toBe('json')

    const photo = new URL(photoUrl(base, 'abcdef'))
    expect(photo.searchParams.get('action')).toBe('photo')
    expect(photo.searchParams.get('raw')).toBe('1')
    expect(photo.searchParams.get('consume')).toBe('1')

    expect(new URL(healthUrl(base)).searchParams.get('action')).toBe('health')
    expect(armUrl('', 'abcdef')).toBe('')
  })
})

describe('armRelay', () => {
  it('opens the room and passes the answer through', async () => {
    const f = stubFetch([{ ok: true, json: { ok: true, armed: 1 } }])
    await expect(armRelay('txdenton.vercel.app', 'abcdef', RELAY_ARM_SECONDS, f)).resolves.toEqual({ ok: true })
    const called = (f as unknown as { mock: { calls: [string][] } }).mock.calls[0][0]
    expect(called).toContain('/api/relay?')
    expect(called).toContain('action=arm')
  })

  it('says why it could not open the room', async () => {
    const refused = stubFetch([{ ok: false, status: 400, json: { ok: false, message: '종료' } }])
    const r1 = await armRelay('txdenton.vercel.app', 'abcdef', RELAY_ARM_SECONDS, refused)
    expect(r1.ok).toBe(false)
    expect(r1.message).toContain('종료')

    const offline: FetchLike = async () => {
      throw new Error('offline')
    }
    const r2 = await armRelay('txdenton.vercel.app', 'abcdef', RELAY_ARM_SECONDS, offline)
    expect(r2.ok).toBe(false)
    expect(r2.message).toContain('연결하지 못했습니다')
  })

  it('does not call the server with a missing address or a short token', async () => {
    const f = stubFetch([{ ok: true, json: { ok: true } }])
    expect((await armRelay('', 'abcdef', 120, f)).ok).toBe(false)
    expect((await armRelay('txdenton.vercel.app', '123', 120, f)).ok).toBe(false)
    expect((f as unknown as { mock: { calls: unknown[] } }).mock.calls).toHaveLength(0)
  })
})

describe('disarmRelay', () => {
  it('closes the room so no photo is taken for nobody', async () => {
    const f = stubFetch([{ ok: true, json: { ok: true, armed: 0 } }])
    await expect(disarmRelay('txdenton.vercel.app', 'abcdef', f)).resolves.toEqual({ ok: true })
    const url = (f as unknown as { mock: { calls: [string][] } }).mock.calls[0][0]
    expect(new URL(url).searchParams.get('action')).toBe('disarm')
    expect(new URL(url).searchParams.get('token')).toBe('abcdef')
  })

  it('does not throw when the phone is offline', async () => {
    const offline: FetchLike = async () => {
      throw new Error('offline')
    }
    expect((await disarmRelay('txdenton.vercel.app', 'abcdef', offline)).ok).toBe(false)
    const f = stubFetch([{ ok: true, json: {} }])
    expect((await disarmRelay('', 'abcdef', f)).ok).toBe(false)
  })
})

describe('pollRelay', () => {
  it('reports the open window and the waiting photo', async () => {
    const f = stubFetch([
      { ok: true, json: { ok: true, armed: true, hasPhoto: false, remainingMs: 4200 } },
    ])
    await expect(pollRelay('txdenton.vercel.app', 'abcdef', f)).resolves.toEqual({
      ok: true,
      armed: true,
      hasPhoto: false,
      remainingMs: 4200,
    })
  })

  it('treats a photo as arrived even when the window closed', async () => {
    const f = stubFetch([
      { ok: true, json: { ok: true, armed: false, hasPhoto: true, remainingMs: 0 } },
    ])
    const s = await pollRelay('txdenton.vercel.app', 'abcdef', f)
    expect(s.hasPhoto).toBe(true)
    expect(s.armed).toBe(false)
  })

  it('survives a lost poll without pretending a photo came', async () => {
    const f: FetchLike = async () => {
      throw new Error('offline')
    }
    const s = await pollRelay('txdenton.vercel.app', 'abcdef', f)
    expect(s.ok).toBe(false)
    expect(s.hasPhoto).toBe(false)
    expect(s.message).toContain('연결하지 못했습니다')
  })
})

describe('fetchRelayPhoto', () => {
  const jpeg = { size: 2048 } as Blob

  it('takes the raw bytes so they go through the phone photo path', async () => {
    const f = stubFetch([{ ok: true, type: 'image/jpeg', blob: jpeg }])
    const r = await fetchRelayPhoto('txdenton.vercel.app', 'abcdef', f)
    expect(r.ok).toBe(true)
    expect(r.blob).toBe(jpeg)
  })

  it('falls back to the JSON data URL', async () => {
    const f = stubFetch([
      {
        ok: true,
        type: 'application/json',
        json: { ok: true, hasPhoto: true, dataUrl: 'data:image/jpeg;base64,QUJD' },
      },
    ])
    const r = await fetchRelayPhoto('txdenton.vercel.app', 'abcdef', f)
    expect(r.ok).toBe(true)
    expect(r.dataUrl).toBe('data:image/jpeg;base64,QUJD')
  })

  it('says so when nothing is waiting', async () => {
    const f = stubFetch([{ ok: true, type: 'application/json', json: { ok: true, hasPhoto: false } }])
    const r = await fetchRelayPhoto('txdenton.vercel.app', 'abcdef', f)
    expect(r.ok).toBe(false)
    expect(r.message).toBe('중계 서버에 사진이 없습니다.')
  })

  it('reports an empty or failed download instead of an empty photo', async () => {
    const empty = stubFetch([{ ok: true, type: 'image/jpeg', blob: { size: 0 } as Blob }])
    expect((await fetchRelayPhoto('txdenton.vercel.app', 'abcdef', empty)).ok).toBe(false)

    const notFound = stubFetch([{ ok: false, status: 404, json: { ok: false, message: '없음' } }])
    const r = await fetchRelayPhoto('txdenton.vercel.app', 'abcdef', notFound)
    expect(r.ok).toBe(false)
    expect(r.message).toContain('없음')
  })
})

describe('checkRelay', () => {
  it('says whether the room survives a serverless cold start', async () => {
    const kv = stubFetch([
      { ok: true, json: { ok: true, service: 'txdenton-relay', version: '1.0.0', kv: true } },
    ])
    const r1 = await checkRelay('txdenton.vercel.app', kv)
    expect(r1.ok).toBe(true)
    expect(r1.message).toContain('KV 저장소')

    const memory = stubFetch([{ ok: true, json: { ok: true, version: '1.0.0', kv: false } }])
    const r2 = await checkRelay('txdenton.vercel.app', memory)
    expect(r2.ok).toBe(true)
    expect(r2.message).toContain('메모리 저장소')
  })

  it('reports a wrong address as a failure', async () => {
    const offline: FetchLike = async () => {
      throw new Error('offline')
    }
    expect((await checkRelay('txdenton.vercel.app', offline)).ok).toBe(false)
    expect((await checkRelay('', offline)).ok).toBe(false)
  })
})

describe('MacroDroid webhook', () => {
  const hook = 'https://trigger.macrodroid.com/abc/lens'

  function calls(f: FetchLike): [string, RequestInit][] {
    return (f as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls
  }

  it('sends the line as a plain POST body, not a query parameter', async () => {
    const f = stubFetch([{ ok: true }])
    const r = await sendSpeechWebhook(hook, '  모나리자입니다  ', f)
    expect(r.ok).toBe(true)
    const [url, init] = calls(f)[0]
    // 1.0.3 put the line in `?text=…`, which MacroDroid read back as "Text" /
    // "text=…" through {webhook_query_params}.
    expect(url).toBe(hook)
    expect(url).not.toContain('text=')
    expect(init.method).toBe('POST')
    expect(init.body).toBe('모나리자입니다')
    // A CORS-safelisted type keeps this a simple request: no preflight in the
    // Even WebView, and the macro can store the raw UTF-8 text.
    expect((init.headers as Record<string, string>)['Content-Type']).toBe(WEBHOOK_CONTENT_TYPE)
    expect(WEBHOOK_CONTENT_TYPE.startsWith('text/plain')).toBe(true)
    expect(init.mode).toBe('no-cors')
  })

  it('posts once per line, with no URL encoding left to unescape', async () => {
    const f = stubFetch([{ ok: true }])
    await sendSpeechWebhook(hook, '1503년작 · 루브르 소장 & 희미한 미소 100%', f)
    const [, init] = calls(f)[0]
    expect(init.body).toBe('1503년작 · 루브르 소장 & 희미한 미소 100%')
    expect(calls(f)).toHaveLength(1)
  })

  it('sends __STOP__ to cut a line MacroDroid is reading', async () => {
    expect(STOP_BODY).toBe('__STOP__')
    const f = stubFetch([{ ok: true }])
    const r = await sendStopWebhook(hook, f)
    expect(r.ok).toBe(true)
    const [url, init] = calls(f)[0]
    expect(url).toBe(hook)
    expect(init.method).toBe('POST')
    expect(init.body).toBe('__STOP__')
  })

  it('refuses an empty line and an address it cannot use', async () => {
    const f = stubFetch([{ ok: true }])
    const empty = await sendSpeechWebhook(hook, '   ', f)
    expect(empty.ok).toBe(false)
    expect(empty.message).toContain('읽을 해설이 없습니다')
    expect(calls(f)).toHaveLength(0)

    const noUrl = await sendSpeechWebhook('', '모나리자입니다', f)
    expect(noUrl.ok).toBe(false)
    expect(noUrl.message).toContain('웹훅 주소')

    const noUrlStop = await sendStopWebhook('', f)
    expect(noUrlStop.ok).toBe(false)
    expect(noUrlStop.message).toContain('웹훅 주소')
    expect(calls(f)).toHaveLength(0)
  })

  it('adds the scheme to a pasted host and keeps its own path and query', async () => {
    const f = stubFetch([{ ok: true }])
    const withQuery = 'trigger.macrodroid.com/abc/lens?x=1'
    await sendSpeechWebhook(withQuery, '안녕', f)
    expect(calls(f)[0][0]).toBe(`https://${withQuery}`)
  })

  it('reports a webhook it could not call', async () => {
    const offline: FetchLike = async () => {
      throw new Error('offline')
    }
    const r = await sendSpeechWebhook(hook, '모나리자입니다', offline)
    expect(r.ok).toBe(false)
    expect(r.message).toContain('웹훅')
    expect((await sendStopWebhook(hook, offline)).ok).toBe(false)
  })

  it('postWebhook carries whatever body it is given and reports no answer', async () => {
    const f = stubFetch([{ ok: true }])
    expect(await postWebhook(hook, STOP_BODY, f)).toEqual({ ok: true })
    expect(calls(f)[0][1].body).toBe(STOP_BODY)
  })
})
