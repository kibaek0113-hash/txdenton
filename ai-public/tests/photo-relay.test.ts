// 📷 The relay room this app opens for a photo (1.2.0). The URLs are what a
// MacroDroid macro is set up against, so they are pinned exactly; the three
// round trips (arm → poll → photo) run against a fake fetch.

import { describe, expect, it } from 'vitest'
import {
  PHOTO_ARM_SECONDS,
  armPhotoWait,
  armUrl,
  disarmPhotoWait,
  disarmUrl,
  fetchRelayPhoto,
  fitSize,
  isValidPhotoToken,
  photoTokenOf,
  photoUrl,
  pollPhotoRoom,
  pollUrl,
} from '../src/photo'

const RELAY = 'https://txdenton.vercel.app/api/relay'
const TOKEN = 'k3m9x2p7q1w8z5v4'

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

describe('the photo room', () => {
  it('uses the device’s own secret unless the wearer typed one', () => {
    expect(photoTokenOf({ photoToken: '', notifyToken: TOKEN })).toBe(TOKEN)
    expect(photoTokenOf({ photoToken: '  damu777 ', notifyToken: TOKEN })).toBe('damu777')
    expect(photoTokenOf({})).toBe('')
  })

  it('refuses a token too short to be a room name', () => {
    expect(isValidPhotoToken(TOKEN)).toBe(true)
    expect(isValidPhotoToken('damu777')).toBe(true)
    expect(isValidPhotoToken('abc')).toBe(false)
    expect(isValidPhotoToken('has space')).toBe(false)
    expect(isValidPhotoToken(undefined)).toBe(false)
  })

  it('builds the four addresses MacroDroid and the app call', () => {
    expect(armUrl(RELAY, TOKEN, 120)).toBe(`${RELAY}?action=arm&token=${TOKEN}&seconds=120`)
    expect(disarmUrl(RELAY, TOKEN)).toBe(`${RELAY}?action=disarm&token=${TOKEN}`)
    expect(pollUrl(RELAY, TOKEN)).toBe(`${RELAY}?action=poll&format=json&token=${TOKEN}`)
    expect(photoUrl(RELAY, TOKEN)).toBe(`${RELAY}?action=photo&token=${TOKEN}&raw=1&consume=1`)
    // A relay address that cannot be a URL makes no room at all.
    expect(armUrl('', TOKEN)).toBe('')
    expect(armUrl('not a url', TOKEN)).toBe('')
  })

  it('opens the room with a POST and reports a refusal as a sentence', async () => {
    const asks: { url: string; method?: string }[] = []
    const ok = await armPhotoWait(RELAY, TOKEN, PHOTO_ARM_SECONDS, async (url, init) => {
      asks.push({ url, method: init?.method })
      return json({ ok: true, armed: 1 })
    })
    expect(ok.ok).toBe(true)
    expect(asks[0].method).toBe('POST')
    expect(asks[0].url).toContain('seconds=120')

    const refused = await armPhotoWait(RELAY, TOKEN, 120, async () => json({ ok: false, message: 'token 은 6자 이상이어야 합니다.' }, 400))
    expect(refused.ok).toBe(false)
    expect(refused.message).toContain('6자')

    const offline = await armPhotoWait(RELAY, TOKEN, 120, async () => {
      throw new Error('offline')
    })
    expect(offline.ok).toBe(false)
    expect(offline.message).toContain('중계 서버에 연결')
  })

  it('closes the room early so nobody takes a photo for nobody', async () => {
    const asked: string[] = []
    const r = await disarmPhotoWait(RELAY, TOKEN, async (url) => {
      asked.push(url)
      return json({ ok: true })
    })
    expect(r.ok).toBe(true)
    expect(asked[0]).toContain('action=disarm')
  })

  it('reads the room’s answer: armed, remaining time and a waiting photo', async () => {
    const status = await pollPhotoRoom(RELAY, TOKEN, async () =>
      json({ ok: true, armed: true, hasPhoto: true, remainingMs: 118000 }),
    )
    expect(status).toEqual({ ok: true, armed: true, hasPhoto: true, remainingMs: 118000 })

    const closed = await pollPhotoRoom(RELAY, TOKEN, async () => json({ ok: true, armed: false, hasPhoto: false }))
    expect(closed.armed).toBe(false)
    expect(closed.remainingMs).toBe(0)

    const bad = await pollPhotoRoom(RELAY, TOKEN, async () => json({ ok: false, message: 'nope' }, 500))
    expect(bad.ok).toBe(false)
    expect(bad.message).toBe('nope')
  })

  it('takes the photo out as bytes, or as the relay’s own data URL', async () => {
    const bytes = await fetchRelayPhoto(RELAY, TOKEN, async () =>
      new Response(new Uint8Array([0xff, 0xd8, 0xff]).buffer as ArrayBuffer, {
        headers: { 'Content-Type': 'image/jpeg' },
      }),
    )
    expect(bytes.ok).toBe(true)
    expect(bytes.blob?.size).toBe(3)

    const inline = await fetchRelayPhoto(RELAY, TOKEN, async () =>
      json({ ok: true, hasPhoto: true, dataUrl: 'data:image/jpeg;base64,AAAA' }),
    )
    expect(inline.dataUrl).toMatch(/^data:image\/jpeg/)

    const empty = await fetchRelayPhoto(RELAY, TOKEN, async () => json({ ok: true, hasPhoto: false }))
    expect(empty.ok).toBe(false)
  })
})

describe('shrinking a photo for a vision request', () => {
  it('keeps the aspect ratio and never enlarges', () => {
    expect(fitSize(4000, 3000)).toEqual({ width: 1280, height: 960 })
    expect(fitSize(800, 600)).toEqual({ width: 800, height: 600 })
    expect(fitSize(0, 0)).toEqual({ width: 0, height: 0 })
    expect(fitSize(1080, 2400)).toEqual({ width: 576, height: 1280 })
  })
})
