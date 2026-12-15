// 클립보드: Even 앱 WebView 안에서는 navigator.clipboard 가 없거나 막힐 때가
// 있다(https 가 아닌 출처로 앱을 열면 보안 컨텍스트가 아니다). 그래서 한 번 더
// textarea + execCommand 로 시도하고, 둘 다 실패하면 false 를 돌려준다 — 화면에
// 주소를 남겨 길게 눌러 복사하게 하는 것은 ui.ts 의 몫이다.

interface ClipboardLike {
  writeText: (text: string) => Promise<void>
}

export interface CopyDeps {
  clipboard?: ClipboardLike | null
  document?: Document | null
}

function browserClipboard(): ClipboardLike | null {
  try {
    const nav = (globalThis as { navigator?: { clipboard?: ClipboardLike } }).navigator
    const clip = nav?.clipboard
    return clip && typeof clip.writeText === 'function' ? clip : null
  } catch {
    return null
  }
}

function currentDocument(): Document | null {
  return typeof document === 'undefined' ? null : document
}

/** 글자를 클립보드에 넣는다. 넣었으면 true, 아무 길도 없으면 false. */
export async function copyText(text: string, deps: CopyDeps = {}): Promise<boolean> {
  const value = String(text ?? '')
  if (!value) return false

  const clip = deps.clipboard === undefined ? browserClipboard() : deps.clipboard
  if (clip) {
    try {
      await clip.writeText(value)
      return true
    } catch {
      /* 권한·보안 컨텍스트 문제 — 아래 textarea 로 한 번 더 */
    }
  }

  const doc = deps.document === undefined ? currentDocument() : deps.document
  const body = doc?.body
  if (!doc || !body) return false
  const area = doc.createElement('textarea')
  area.value = value
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.top = '-1000px'
  area.style.opacity = '0'
  body.append(area)
  try {
    area.select()
    area.setSelectionRange(0, value.length)
    return doc.execCommand?.('copy') === true
  } catch {
    return false
  } finally {
    area.remove()
  }
}

/** 화면에 보여 줄 주소를 조금 줄인다(안내 문구용). */
export function shortenUrl(url: string, max = 48): string {
  const raw = String(url ?? '')
  return raw.length <= max ? raw : `${raw.slice(0, max - 1)}…`
}
