// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MAX_PHOTO_EDGE, PHOTO_QUALITY, fitSize, frameToDataUrl, photoToDataUrl } from '../src/photo'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('fitSize', () => {
  it('shrinks a phone photo to the 1280 px edge, keeping its shape', () => {
    expect(fitSize(4032, 3024)).toEqual({ width: 1280, height: 960 })
    expect(fitSize(3024, 4032)).toEqual({ width: 960, height: 1280 })
  })

  it('never enlarges a small photo', () => {
    expect(fitSize(800, 600)).toEqual({ width: 800, height: 600 })
    expect(fitSize(MAX_PHOTO_EDGE, MAX_PHOTO_EDGE)).toEqual({ width: 1280, height: 1280 })
  })

  it('keeps at least one pixel and rejects a broken size', () => {
    expect(fitSize(5000, 10)).toEqual({ width: 1280, height: 3 })
    expect(fitSize(0, 100)).toEqual({ width: 0, height: 0 })
    expect(fitSize(Number.NaN, 100)).toEqual({ width: 0, height: 0 })
  })
})

interface FakeCanvas {
  width: number
  height: number
  getContext: (kind: string) => unknown
  toDataURL: (type?: string, quality?: number) => string
  drawn: unknown[]
}

function stubCanvas(result = 'data:image/jpeg;base64,FRAME'): FakeCanvas {
  const canvas: FakeCanvas = {
    width: 0,
    height: 0,
    drawn: [],
    getContext: () => ({
      drawImage: (...args: unknown[]) => canvas.drawn.push(args),
    }),
    toDataURL: (type?: string) => (type === 'image/jpeg' ? result : 'data:image/png;base64,X'),
  }
  vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
    if (tag === 'canvas') return canvas as unknown as HTMLElement
    return document.createElement.bind(document)(tag)
  }) as typeof document.createElement)
  return canvas
}

describe('frameToDataUrl', () => {
  it('grabs the live frame at the photo size and returns a JPEG', () => {
    const canvas = stubCanvas()
    const url = frameToDataUrl({ videoWidth: 4032, videoHeight: 3024 })
    expect(url).toBe('data:image/jpeg;base64,FRAME')
    expect(canvas.width).toBe(1280)
    expect(canvas.height).toBe(960)
    expect(canvas.drawn).toHaveLength(1)
  })

  it('asks for the same JPEG quality the photo path uses', () => {
    const canvas = stubCanvas()
    const spy = vi.spyOn(canvas, 'toDataURL')
    frameToDataUrl({ videoWidth: 640, videoHeight: 480 })
    expect(spy).toHaveBeenCalledWith('image/jpeg', PHOTO_QUALITY)
  })

  it('tells the wearer to wait when the preview has no frame yet', () => {
    expect(() => frameToDataUrl({ videoWidth: 0, videoHeight: 0 })).toThrow(/준비되지 않았습니다/)
    expect(() => frameToDataUrl({})).toThrow(/준비되지 않았습니다/)
  })

  it('refuses when the canvas cannot give a JPEG', () => {
    stubCanvas('data:image/png;base64,WRONG')
    expect(() => frameToDataUrl({ videoWidth: 100, videoHeight: 100 })).toThrow(/저장하지 못했습니다/)
  })
})

describe('photoToDataUrl', () => {
  it('refuses an empty selection', async () => {
    await expect(photoToDataUrl(new Blob([]))).rejects.toThrow(/선택하지 않았습니다/)
  })
})
