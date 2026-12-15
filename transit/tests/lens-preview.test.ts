// @vitest-environment happy-dom
// Even 앱 안(RealGlasses)에서도 폰의 "안경 화면 미리보기"가 비지 않게 — 두 구현이 같은 함수로 그린다.
import { describe, expect, it } from 'vitest'
import { RealGlasses, drawLensPreview } from '../src/glasses'

function mountPreview(): void {
  document.body.innerHTML = `
    <div id="lens-preview">
      <div class="lens-top"></div>
      <div class="lens-center"></div>
      <div class="lens-bottom"></div>
    </div>`
}

function previewTexts(): string[] {
  return ['lens-top', 'lens-center', 'lens-bottom'].map(
    (cls) => document.querySelector(`#lens-preview .${cls}`)?.textContent ?? '',
  )
}

/** 안경 다리(bridge) 대신 쓰는 최소 스텁 — SDK 호출만 세어 둔다. */
function fakeBridge() {
  const calls: string[] = []
  return {
    calls,
    onEvenHubEvent: () => undefined,
    getLocalStorage: async () => '',
    setLocalStorage: async () => undefined,
    createStartUpPageContainer: async () => {
      calls.push('create')
      return 0
    },
    rebuildPageContainer: async () => {
      calls.push('rebuild')
      return true
    },
    textContainerUpgrade: async () => {
      calls.push('upgrade')
      return true
    },
    shutDownPageContainer: async () => undefined,
  }
}

describe('안경 화면 미리보기', () => {
  it('drawLensPreview 가 세 칸에 위·가운데·아래 글자를 넣는다', () => {
    mountPreview()
    drawLensPreview({ top: '강남역8번출구', center: '360번 3분 후', bottom: '톡 새로고침' })
    expect(previewTexts()).toEqual(['강남역8번출구', '360번 3분 후', '톡 새로고침'])
  })

  it('미리보기 자리가 없으면 조용히 넘어간다', () => {
    document.body.innerHTML = ''
    expect(() => drawLensPreview({ top: 'a', center: 'b', bottom: 'c' })).not.toThrow()
  })

  it('RealGlasses(Even 앱 WebView)도 showHud·updateHud 때 미리보기를 채운다', async () => {
    mountPreview()
    const bridge = fakeBridge()
    const glasses = new RealGlasses(bridge as never)
    expect(glasses.isReal).toBe(true)

    await glasses.showHud({ top: '1/2 · 갱신 08:02', center: '87번 3분 후', bottom: '쓸기 1/2' })
    expect(previewTexts()).toEqual(['1/2 · 갱신 08:02', '87번 3분 후', '쓸기 1/2'])

    await glasses.updateHud({ top: '1/2 · 갱신 08:03', center: '08번 8분 후', bottom: '쓸기 1/2' })
    expect(previewTexts()).toEqual(['1/2 · 갱신 08:03', '08번 8분 후', '쓸기 1/2'])
    // 안경으로도 같은 글자가 나갔다.
    expect(bridge.calls).toContain('create')
    expect(bridge.calls).toContain('upgrade')
  })
})
