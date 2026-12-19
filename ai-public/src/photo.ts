// 📷 사진 (1.2.0): the same relay room the guide app uses, in this app's own
// token. The Even app's WebView cannot hand a photo back from the camera app,
// and a locked phone cannot take one at all, so the room does the hand-off:
//
//   1) this app arms it          POST ?action=arm&token=…&seconds=120
//   2) MacroDroid sees the room  GET  ?action=poll&token=…  → "1"
//      takes the photo and puts  POST ?action=photo&token=…
//   3) this app takes it out     GET  ?action=photo&token=…&raw=1&consume=1
//
// The photo then goes through the vision module exactly like an album photo.
//
// The token is this device's own secret. It defaults to the notification token
// (long, random, made here on first run) and can be typed over in settings, so a
// MacroDroid macro someone set up with a word of their own keeps working — but
// nobody else can drop an image into the wearer's room.

export const PHOTO_ARM_SECONDS = 120
/** Longest the relay accepts for one arming; a tap extends by the default. */
export const PHOTO_MAX_ARM_SECONDS = 900
/** How often the app asks the room whether a photo has arrived. */
export const PHOTO_POLL_MS = 1500
/**
 * A poll tick that arrives this much later than its 1.5 s is not a slow tick
 * (1.4.5): it is the WebView waking up after the Camera app froze it, so the
 * return happened without a `focus` or a `visibilitychange` to say so.
 */
export const PHOTO_FREEZE_GAP_MS = 4000

/**
 * Whether a tick that came this long after the last one is the WebView coming
 * back from a freeze. Two missed ticks is already a return: nothing else makes
 * a 1.5 s interval skip four seconds while the app is on screen.
 */
export function isPhotoReturnTick(gapMs: number): boolean {
  if (!Number.isFinite(gapMs)) return false
  return gapMs > Math.max(PHOTO_FREEZE_GAP_MS, PHOTO_POLL_MS * 2)
}

/**
 * The countdown on the lens: `2:00` → `1:50` → … (1.3.0). One helper so the
 * phone's tests and the lens can never disagree about how a remaining time is
 * written; a wait that has run out reads `0:00`.
 */
export function waitCountdown(remainingMs: number): string {
  const sec = Math.max(0, Math.ceil((Number.isFinite(remainingMs) ? remainingMs : 0) / 1000))
  const mm = Math.floor(sec / 60)
  const ss = String(sec % 60).padStart(2, '0')
  return `${mm}:${ss}`
}
export const PHOTO_MIN_TOKEN_LENGTH = 6
export const PHOTO_MAX_TOKEN_LENGTH = 200

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

function defaultFetch(input: string, init?: RequestInit): Promise<Response> {
  const f = (globalThis as { fetch?: typeof fetch }).fetch
  if (!f) return Promise.reject(new Error('fetch is not available here'))
  return f(input, init)
}

/** The token the room is named by: the photo token, else this device's secret. */
export function photoTokenOf(settings: { photoToken?: string; notifyToken?: string }): string {
  const own = String(settings.photoToken || '').trim()
  if (own) return own
  return String(settings.notifyToken || '').trim()
}

/** The relay refuses a token shorter than six characters; so does this app. */
export function isValidPhotoToken(token: unknown): boolean {
  const t = typeof token === 'string' ? token.trim() : ''
  return t.length >= PHOTO_MIN_TOKEN_LENGTH && t.length <= PHOTO_MAX_TOKEN_LENGTH && !/\s/.test(t)
}

function withParams(base0: string, params: Record<string, string | number>): string {
  const base = String(base0 || '').trim()
  if (!base) return ''
  try {
    const url = new URL(base)
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value))
    return url.toString()
  } catch {
    return ''
  }
}

export function armUrl(relayUrl: string, token: string, seconds = PHOTO_ARM_SECONDS): string {
  return withParams(relayUrl, { action: 'arm', token, seconds })
}

export function disarmUrl(relayUrl: string, token: string): string {
  return withParams(relayUrl, { action: 'disarm', token })
}

export function pollUrl(relayUrl: string, token: string): string {
  return withParams(relayUrl, { action: 'poll', format: 'json', token })
}

export function photoUrl(relayUrl: string, token: string, consume = true): string {
  return withParams(relayUrl, { action: 'photo', token, raw: 1, consume: consume ? 1 : 0 })
}

export interface PhotoRelayAnswer {
  ok: boolean
  message?: string
}

/** Opens the room for `seconds`; a refusal comes back as a sentence to show. */
export async function armPhotoWait(
  relayUrl: string,
  token: string,
  seconds = PHOTO_ARM_SECONDS,
  f: FetchLike = defaultFetch,
): Promise<PhotoRelayAnswer> {
  const url = armUrl(relayUrl, token, seconds)
  if (!url) return { ok: false, message: '중계 서버 주소를 확인해 주세요.' }
  if (!isValidPhotoToken(token)) return { ok: false, message: `사진 토큰은 ${PHOTO_MIN_TOKEN_LENGTH}자 이상이어야 해요.` }
  try {
    const res = await f(url, { method: 'POST', cache: 'no-store' })
    const data = (await res.json().catch(() => null)) as { ok?: boolean; message?: string } | null
    if (!res.ok || !data || data.ok !== true) {
      return { ok: false, message: data?.message ?? `중계 서버가 응답하지 않아요 (${res.status}).` }
    }
    return { ok: true }
  } catch {
    return { ok: false, message: '중계 서버에 연결하지 못했어요. 주소와 인터넷을 확인해 주세요.' }
  }
}

/**
 * Closes the room early. An armed room lets MacroDroid take a photo nobody is
 * waiting for, which would then be explained later as if it were new.
 */
export async function disarmPhotoWait(
  relayUrl: string,
  token: string,
  f: FetchLike = defaultFetch,
): Promise<PhotoRelayAnswer> {
  const url = disarmUrl(relayUrl, token)
  if (!url || !isValidPhotoToken(token)) return { ok: false, message: '중계 서버 주소와 사진 토큰을 확인해 주세요.' }
  try {
    const res = await f(url, { method: 'POST', cache: 'no-store' })
    return res.ok ? { ok: true } : { ok: false, message: `중계 서버가 응답하지 않아요 (${res.status}).` }
  } catch {
    return { ok: false, message: '중계 서버에 연결하지 못했어요.' }
  }
}

export interface PhotoRoomStatus {
  ok: boolean
  armed: boolean
  hasPhoto: boolean
  /** Milliseconds left in the window, 0 when it is closed. */
  remainingMs: number
  message?: string
}

export async function pollPhotoRoom(
  relayUrl: string,
  token: string,
  f: FetchLike = defaultFetch,
): Promise<PhotoRoomStatus> {
  const url = pollUrl(relayUrl, token)
  const closed: PhotoRoomStatus = { ok: false, armed: false, hasPhoto: false, remainingMs: 0 }
  if (!url) return { ...closed, message: '중계 서버 주소를 확인해 주세요.' }
  if (!isValidPhotoToken(token)) return { ...closed, message: `사진 토큰은 ${PHOTO_MIN_TOKEN_LENGTH}자 이상이어야 해요.` }
  try {
    const res = await f(url, { cache: 'no-store' })
    const data = (await res.json().catch(() => null)) as (Partial<PhotoRoomStatus> & { message?: string }) | null
    if (!res.ok || !data || data.ok !== true) {
      return { ...closed, message: data?.message ?? `중계 서버가 응답하지 않아요 (${res.status}).` }
    }
    return {
      ok: true,
      armed: data.armed === true,
      hasPhoto: data.hasPhoto === true,
      remainingMs: Number.isFinite(Number(data.remainingMs)) ? Math.max(0, Number(data.remainingMs)) : 0,
    }
  } catch {
    return { ...closed, message: '중계 서버에 연결하지 못했어요.' }
  }
}

export interface RelayPhoto {
  ok: boolean
  /** The relay's own data URL, when it answered with JSON instead of bytes. */
  dataUrl?: string
  /** Raw image bytes, to be shrunk like a camera photo. */
  blob?: Blob
  message?: string
}

/** Takes the waiting photo out of the room (and empties it). */
export async function fetchRelayPhoto(
  relayUrl: string,
  token: string,
  f: FetchLike = defaultFetch,
): Promise<RelayPhoto> {
  const url = photoUrl(relayUrl, token, true)
  if (!url) return { ok: false, message: '중계 서버 주소를 확인해 주세요.' }
  try {
    const res = await f(url, { cache: 'no-store' })
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { message?: string } | null
      return { ok: false, message: data?.message ?? `사진을 받지 못했어요 (${res.status}).` }
    }
    const type = (res.headers?.get?.('content-type') ?? '').toLowerCase()
    if (type.startsWith('image/')) {
      const blob = await res.blob()
      if (!blob || !(blob.size > 0)) return { ok: false, message: '중계 서버의 사진이 비어 있어요.' }
      return { ok: true, blob }
    }
    const data = (await res.json().catch(() => null)) as
      | { hasPhoto?: boolean; dataUrl?: string; message?: string }
      | null
    if (data && data.hasPhoto === true && typeof data.dataUrl === 'string' && /^data:image\//i.test(data.dataUrl)) {
      return { ok: true, dataUrl: data.dataUrl }
    }
    return { ok: false, message: data?.message ?? '중계 서버에 사진이 없어요.' }
  } catch {
    return { ok: false, message: '중계 서버에서 사진을 받지 못했어요. 인터넷을 확인해 주세요.' }
  }
}

// ── Making the photo small enough for a vision request ──────────────────────

export const MAX_PHOTO_EDGE = 1280
export const PHOTO_QUALITY = 0.82

/** Keeps the aspect ratio and never enlarges a small photo. */
export function fitSize(width: number, height: number, maxEdge = MAX_PHOTO_EDGE): { width: number; height: number } {
  if (!(width > 0) || !(height > 0)) return { width: 0, height: 0 }
  const scale = Math.min(1, maxEdge / Math.max(width, height))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

interface LoadedImage {
  source: CanvasImageSource
  width: number
  height: number
  cleanup: () => void
}

async function loadImage(file: Blob): Promise<LoadedImage> {
  const createBitmap = (globalThis as { createImageBitmap?: typeof createImageBitmap }).createImageBitmap
  if (typeof createBitmap === 'function') {
    try {
      const bitmap = await createBitmap(file)
      if (bitmap.width > 0 && bitmap.height > 0) {
        return { source: bitmap, width: bitmap.width, height: bitmap.height, cleanup: () => bitmap.close?.() }
      }
      bitmap.close?.()
    } catch {
      /* the <img> path below works in every WebView */
    }
  }
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('사진을 열지 못했어요. 다른 사진을 골라 주세요.'))
      el.src = url
    })
    if (!(img.naturalWidth > 0) || !(img.naturalHeight > 0)) {
      throw new Error('사진 크기를 읽지 못했어요. 다른 사진을 골라 주세요.')
    }
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, cleanup: () => URL.revokeObjectURL(url) }
  } catch (e) {
    URL.revokeObjectURL(url)
    throw e
  }
}

/**
 * Downscales a photo to a small JPEG data URL (about 200–400 KB), which uploads
 * quickly and fits every vision API's limit.
 */
export async function photoToDataUrl(file: Blob): Promise<string> {
  if (!file || file.size === 0) throw new Error('사진을 고르지 않았어요.')
  if (typeof document === 'undefined') throw new Error('이 화면에서는 사진을 처리할 수 없어요.')
  const image = await loadImage(file)
  try {
    const size = fitSize(image.width, image.height)
    if (!size.width || !size.height) throw new Error('사진 크기를 읽지 못했어요.')
    const canvas = document.createElement('canvas')
    canvas.width = size.width
    canvas.height = size.height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('사진을 바꾸지 못했어요. 다시 시도해 주세요.')
    ctx.drawImage(image.source, 0, 0, size.width, size.height)
    const url = canvas.toDataURL('image/jpeg', PHOTO_QUALITY)
    if (!/^data:image\/jpeg/i.test(url)) throw new Error('사진을 바꾸지 못했어요. 다시 시도해 주세요.')
    return url
  } finally {
    image.cleanup()
  }
}
