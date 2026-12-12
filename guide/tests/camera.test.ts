// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  describeCameraError,
  liveCameraSupported,
  startLiveCamera,
} from '../src/camera'

function fakeStream() {
  const stop = vi.fn()
  return { trackStop: stop, stream: { getTracks: () => [{ stop }] } as unknown as MediaStream }
}

function fakeVideo() {
  return {
    srcObject: null as unknown,
    muted: false,
    playsInline: false,
    setAttribute: vi.fn(),
    play: vi.fn(async () => {}),
    pause: vi.fn(),
  } as unknown as HTMLVideoElement
}

function setMediaDevices(value: unknown) {
  Object.defineProperty(navigator, 'mediaDevices', { value, configurable: true })
}

afterEach(() => {
  setMediaDevices(undefined)
})

describe('liveCameraSupported', () => {
  it('is false in a WebView with no camera bridge', () => {
    setMediaDevices(undefined)
    expect(liveCameraSupported()).toBe(false)
  })

  it('is true when getUserMedia exists', () => {
    setMediaDevices({ getUserMedia: vi.fn() })
    expect(liveCameraSupported()).toBe(true)
  })
})

describe('describeCameraError', () => {
  it('explains a refused permission and points at the photo button', () => {
    const msg = describeCameraError({ name: 'NotAllowedError' })
    expect(msg).toContain('권한')
    expect(msg).toContain('📷 사진 찍어 해설')
  })

  it('explains a missing camera', () => {
    expect(describeCameraError({ name: 'NotFoundError' })).toContain('찾지 못했습니다')
  })

  it('explains a camera another app holds', () => {
    expect(describeCameraError({ name: 'NotReadableError' })).toContain('다른 앱')
  })

  it('explains a refused constraint', () => {
    expect(describeCameraError({ name: 'OverconstrainedError' })).toContain('설정으로 열 수 없습니다')
  })

  it('passes an unknown message through with the fallback hint', () => {
    expect(describeCameraError(new Error('boom'))).toContain('boom')
    expect(describeCameraError(null)).toContain('카메라를 열지 못했습니다')
  })
})

describe('startLiveCamera', () => {
  it('opens the rear camera into the preview element', async () => {
    const { stream } = fakeStream()
    const getUserMedia = vi.fn(async () => stream)
    setMediaDevices({ getUserMedia })
    const video = fakeVideo()
    const r = await startLiveCamera(video)
    expect(r.ok).toBe(true)
    expect(getUserMedia).toHaveBeenCalledWith(
      expect.objectContaining({ audio: false, video: expect.objectContaining({ facingMode: expect.anything() }) }),
    )
    expect(video.srcObject).toBe(stream)
    expect(video.muted).toBe(true)
    expect(video.playsInline).toBe(true)
  })

  it('stops the camera tracks when the preview closes', async () => {
    const { stream, trackStop } = fakeStream()
    setMediaDevices({ getUserMedia: vi.fn(async () => stream) })
    const video = fakeVideo()
    const r = await startLiveCamera(video)
    if (!r.ok) throw new Error('camera should have opened')
    r.camera.stop()
    r.camera.stop()
    expect(trackStop).toHaveBeenCalledTimes(1)
    expect(video.srcObject).toBe(null)
  })

  it('falls back to any camera when the rear one is refused', async () => {
    const { stream } = fakeStream()
    const getUserMedia = vi
      .fn()
      .mockRejectedValueOnce({ name: 'OverconstrainedError' })
      .mockResolvedValueOnce(stream)
    setMediaDevices({ getUserMedia })
    const r = await startLiveCamera(fakeVideo())
    expect(r.ok).toBe(true)
    expect(getUserMedia).toHaveBeenLastCalledWith({ video: true, audio: false })
  })

  it('reports a blocked camera with the reason and the photo-button way out', async () => {
    setMediaDevices({ getUserMedia: vi.fn(async () => Promise.reject({ name: 'NotAllowedError' })) })
    const r = await startLiveCamera(fakeVideo())
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error).toContain('권한')
    expect(r.error).toContain('📷 사진 찍어 해설')
  })

  it('reports a screen that has no live camera at all', async () => {
    setMediaDevices(undefined)
    const r = await startLiveCamera(fakeVideo())
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error).toContain('라이브 카메라를 쓸 수 없습니다')
  })

  it('releases the camera when the element refuses to play', async () => {
    const { stream, trackStop } = fakeStream()
    setMediaDevices({ getUserMedia: vi.fn(async () => stream) })
    const video = fakeVideo()
    // happy-dom's video has no srcObject setter semantics of its own; force the
    // failure path by making the assignment throw.
    Object.defineProperty(video, 'srcObject', {
      configurable: true,
      set() {
        throw new Error('element gone')
      },
      get: () => null,
    })
    const r = await startLiveCamera(video)
    expect(r.ok).toBe(false)
    expect(trackStop).toHaveBeenCalled()
  })
})
