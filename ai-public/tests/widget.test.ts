// 📊 The Dashboard widget an Even Hub app ships beside its Plugin experience:
// `public/widget/manifest.json` + `public/widget/layout.json` (Vite copies them
// to `dist/widget/`). The Even Realities App, not this code, draws them — so the
// only thing a test can hold is the contract: both views, the container limits,
// the 32-byte initial text budget, an HTTPS endpoint on the relay the app
// already talks to, and a binding for every name that resolves in the sample
// data. A typo here is a blank card on the wearer's glasses.

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { DEFAULT_RELAY_URL } from '../src/stocks'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const DIR = join(ROOT, 'public', 'widget')
const CARD = { width: 352, height: 288 }
const EXPANDED = { width: 576, height: 288 }
const MAX_TEXT = 8
const MAX_IMAGE = 4
/** Initial content (layout `content`, `defaultData`) is 32 UTF-8 bytes a field. */
const INITIAL_BYTES = 32

const read = (name: string): string => readFileSync(join(DIR, name), 'utf8')
const json = (name: string): any => JSON.parse(read(name))

interface Container {
  containerID: number
  containerName: string
  xPosition: number
  yPosition: number
  width: number
  height: number
  content: string
}

const manifest = json('manifest.json')
const layout = json('layout.json')

/** `$.a.b` → the value in the sample response, or undefined. */
function lookup(sample: unknown, path: string): unknown {
  const match = /^\$((?:\.[A-Za-z0-9_]+)+)$/.exec(path)
  if (!match) return undefined
  let node: any = sample
  for (const key of match[1].split('.').slice(1)) {
    if (!node || typeof node !== 'object') return undefined
    node = node[key]
  }
  return node
}

const views = [
  { name: 'card', canvas: CARD, view: layout.card },
  { name: 'expanded', canvas: EXPANDED, view: layout.expanded },
] as const

describe('widget layout', () => {
  it('has both views with a matching container count', () => {
    for (const { name, view } of views) {
      expect(view, name).toBeTruthy()
      const texts = Array.isArray(view.textObject) ? view.textObject : []
      const images = Array.isArray(view.imageObject) ? view.imageObject : []
      expect(texts.length, `${name} needs at least one container`).toBeGreaterThan(0)
      expect(view.containerTotalNum, `${name} containerTotalNum`).toBe(texts.length + images.length)
      expect(texts.length).toBeLessThanOrEqual(MAX_TEXT)
      expect(images.length).toBeLessThanOrEqual(MAX_IMAGE)
    }
  })

  it('keeps every container inside its canvas with a line of room', () => {
    for (const { name, canvas, view } of views) {
      for (const box of view.textObject as Container[]) {
        expect(box.xPosition, `${name}/${box.containerName} x`).toBeGreaterThanOrEqual(0)
        expect(box.yPosition, `${name}/${box.containerName} y`).toBeGreaterThanOrEqual(0)
        expect(box.xPosition + box.width, `${name}/${box.containerName} right`).toBeLessThanOrEqual(canvas.width)
        expect(box.yPosition + box.height, `${name}/${box.containerName} bottom`).toBeLessThanOrEqual(canvas.height)
        // The lens draws 20 px text on a 28 px line; a shorter box clips a line.
        expect(box.height, `${name}/${box.containerName} height`).toBeGreaterThanOrEqual(28)
      }
    }
  })

  it('names and IDs each container once per view', () => {
    for (const { name, view } of views) {
      const boxes = view.textObject as Container[]
      expect(new Set(boxes.map((b) => b.containerName)).size, `${name} names`).toBe(boxes.length)
      expect(new Set(boxes.map((b) => b.containerID)).size, `${name} ids`).toBe(boxes.length)
    }
  })

  it('shows the brief on the card: three stocks, then weather and the dong rate', () => {
    const names = (layout.card.textObject as Container[]).map((box) => box.containerName)
    expect(names).toHaveLength(4)
    expect(names).toEqual(['stockSamsung', 'stockHlb', 'stockNvidia', 'glance'])
    const expanded = (layout.expanded.textObject as Container[]).map((box) => box.containerName)
    expect(expanded.length).toBeLessThanOrEqual(MAX_TEXT)
    for (const extra of ['head', 'expKospi', 'expWeather', 'expToday', 'expFx']) {
      expect(expanded).toContain(extra)
    }
  })
})

describe('widget manifest', () => {
  it('refreshes on a whole number of seconds the CLI accepts', () => {
    expect(Number.isInteger(manifest.data.interval)).toBe(true)
    expect(manifest.data.interval).toBeGreaterThanOrEqual(60)
    // Older Portal validators read these two copies; they must agree.
    expect(manifest.interval.seconds).toBe(manifest.data.interval)
    expect(manifest.data.interval).toBe(300)
  })

  it('asks the relay the app already talks to, over HTTPS and GET', () => {
    const url = new URL(manifest.data.endpoint)
    expect(url.protocol).toBe('https:')
    expect(url.origin + url.pathname).toBe(new URL(DEFAULT_RELAY_URL).origin + new URL(DEFAULT_RELAY_URL).pathname)
    expect(url.searchParams.get('action')).toBe('widget')
    expect(manifest.data.request.method).toBe('GET')
    expect(manifest.data.request.url).toBe(manifest.data.endpoint)
  })

  it('points at the layout file that ships beside it', () => {
    expect(manifest.layout).toBe('layout.json')
    expect(read(manifest.layout).length).toBeGreaterThan(0)
  })

  it('keeps its bundled file names plain, inside widget/', () => {
    for (const name of [manifest.layout, manifest.icon].filter(Boolean)) {
      expect(name).not.toContain('/')
      expect(name).not.toContain('..')
    }
  })
})

describe('widget bindings', () => {
  const referenced = views.flatMap(({ view }) => (view.textObject as Container[]).map((box) => box.containerName))

  it('binds every container and maps it to a response field', () => {
    for (const name of referenced) {
      expect(manifest.bindings[name], `bindings.${name}`).toEqual({ from: `data.${name}` })
      expect(typeof manifest.data.responseMap[name], `responseMap.${name}`).toBe('string')
    }
  })

  it('resolves every mapped field in the default data', () => {
    // The Portal's upload preview and the first seconds on the glasses both draw
    // defaultData; an unresolved field there leaves a container blank.
    for (const name of referenced) {
      const value = lookup(manifest.defaultData.response, manifest.data.responseMap[name])
      expect(typeof value, `defaultData for ${name}`).toBe('string')
      expect((value as string).length, `defaultData for ${name}`).toBeGreaterThan(0)
    }
  })

  it('keeps the initial text inside the 32-byte budget', () => {
    for (const { view } of views) {
      for (const box of view.textObject as Container[]) {
        expect(Buffer.byteLength(box.content, 'utf8'), `${box.containerName} content`).toBeLessThanOrEqual(
          INITIAL_BYTES,
        )
      }
    }
    for (const [field, value] of Object.entries(manifest.defaultData.response)) {
      expect(Buffer.byteLength(String(value), 'utf8'), `defaultData.${field}`).toBeLessThanOrEqual(INITIAL_BYTES)
    }
  })
})
