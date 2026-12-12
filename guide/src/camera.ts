// The live camera route: the phone shows what the glasses are pointed at, and a
// tap on the G2 temple (or the R1 ring, which the Even app reports the same way)
// snaps the frame — the wearer never has to touch the phone to take the shot.
//
// Some Android WebViews block getUserMedia inside the Even app. That is not a
// dead end: the caller falls back to the `📷 사진 찍어 해설` button, which opens
// the phone's own camera app and works everywhere.

export interface LiveCamera {
  stop: () => void
}

export type LiveStart = { ok: true; camera: LiveCamera } | { ok: false; error: string }

function mediaDevices(): MediaDevices | undefined {
  if (typeof navigator === 'undefined') return undefined
  return navigator.mediaDevices
}

/** False in a WebView that has no camera bridge at all. */
export function liveCameraSupported(): boolean {
  return typeof mediaDevices()?.getUserMedia === 'function'
}

const FALLBACK_HINT =
  '대신 “🖼️ 앨범에서 고르기”로 사진을 고르거나 “📷 사진 찍어 해설” 버튼을 쓰세요.'

export function describeCameraError(err: unknown): string {
  const name = (err as { name?: string })?.name ?? ''
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return `카메라 권한이 거부되었습니다. Even 앱(또는 브라우저) 설정에서 카메라를 허용해 주세요. ${FALLBACK_HINT}`
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return `카메라를 찾지 못했습니다. ${FALLBACK_HINT}`
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return `다른 앱이 카메라를 쓰고 있습니다. 카메라·영상통화 앱을 닫고 다시 시도해 주세요. ${FALLBACK_HINT}`
  }
  if (name === 'OverconstrainedError') {
    return `이 기기의 카메라를 이 설정으로 열 수 없습니다. ${FALLBACK_HINT}`
  }
  return err instanceof Error ? `${err.message} ${FALLBACK_HINT}` : `카메라를 열지 못했습니다. ${FALLBACK_HINT}`
}

/**
 * Opens the rear camera into a <video>. The element is muted and plays inline so
 * an Android WebView shows the preview instead of asking to go fullscreen.
 */
export async function startLiveCamera(video: HTMLVideoElement): Promise<LiveStart> {
  const media = mediaDevices()
  if (!media?.getUserMedia) {
    return {
      ok: false,
      error: `이 화면에서는 라이브 카메라를 쓸 수 없습니다. ${FALLBACK_HINT}`,
    }
  }
  let stream: MediaStream
  try {
    stream = await media.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 } },
      audio: false,
    })
  } catch (first) {
    // A WebView may refuse the ideal rear-camera constraint but still give us
    // any camera; a picture with the front lens beats no picture at all.
    try {
      stream = await media.getUserMedia({ video: true, audio: false })
    } catch {
      return { ok: false, error: describeCameraError(first) }
    }
  }

  try {
    video.srcObject = stream
    video.muted = true
    video.playsInline = true
    video.setAttribute('playsinline', '')
    await video.play().catch(() => {
      /* autoplay may need a tap; the preview still fills in once it plays */
    })
  } catch (err) {
    stream.getTracks().forEach((t) => t.stop())
    return { ok: false, error: describeCameraError(err) }
  }

  let stopped = false
  return {
    ok: true,
    camera: {
      stop: () => {
        if (stopped) return
        stopped = true
        stream.getTracks().forEach((t) => t.stop())
        try {
          video.pause()
          video.srcObject = null
        } catch {
          /* the element may already be gone */
        }
      },
    },
  }
}
