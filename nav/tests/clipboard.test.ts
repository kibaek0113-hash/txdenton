// @vitest-environment happy-dom
//
// 클립보드: Even 앱 WebView 에서는 navigator.clipboard 가 막힐 때가 있어
// textarea + execCommand 로 한 번 더 시도한다.

import { describe, expect, it } from 'vitest'
import { copyText, shortenUrl } from '../src/clipboard'

describe('copyText', () => {
  it('navigator.clipboard 가 있으면 그 길로 넣는다', async () => {
    const written: string[] = []
    const ok = await copyText('https://map.naver.com/p/directions/x', {
      clipboard: { writeText: async (t) => void written.push(t) },
    })
    expect(ok).toBe(true)
    expect(written).toEqual(['https://map.naver.com/p/directions/x'])
  })

  it('클립보드가 거부하면 textarea + execCommand 로 한 번 더', async () => {
    const execs: string[] = []
    const doc = document.implementation.createHTMLDocument('t')
    doc.execCommand = ((cmd: string) => {
      execs.push(cmd)
      return true
    }) as typeof doc.execCommand
    const ok = await copyText('주소', { clipboard: { writeText: async () => Promise.reject(new Error('denied')) }, document: doc })
    expect(ok).toBe(true)
    expect(execs).toEqual(['copy'])
    // 임시 textarea 는 남기지 않는다.
    expect(doc.body.querySelector('textarea')).toBeNull()
  })

  it('아무 길도 없으면 false — 화면에 주소를 남겨 길게 눌러 복사하게 한다', async () => {
    const doc = document.implementation.createHTMLDocument('t')
    doc.execCommand = (() => false) as typeof doc.execCommand
    const ok = await copyText('주소', { clipboard: null, document: doc })
    expect(ok).toBe(false)
    expect(await copyText('', { clipboard: null, document: doc })).toBe(false)
  })
})

describe('shortenUrl', () => {
  it('길면 줄이고 짧으면 그대로', () => {
    expect(shortenUrl('https://a.b/c')).toBe('https://a.b/c')
    expect(shortenUrl('x'.repeat(60), 20)).toHaveLength(20)
  })
})
