// 좌표 계산과 사람이 읽는 거리·시간.
//
// 걷는 동안 GPS 는 1초에 몇 번씩 튄다. 단계 전환은 "지금 지점이 회전 지점에
// 닿았나"로만 판단하므로(haversine), 지도 타일이나 경로 기하가 필요 없다.

export interface LatLon {
  lat: number
  lon: number
}

const EARTH_R = 6371008.8

/** 두 좌표 사이의 거리(미터). */
export function haversine(a: LatLon, b: LatLon): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLon = toRad(b.lon - a.lon)
  const lat1 = toRad(a.lat)
  const lat2 = toRad(b.lat)
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2
  return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** 진짜 좌표인가(NaN·범위 밖 제외). */
export function isCoordinate(lat: unknown, lon: unknown): boolean {
  return (
    typeof lat === 'number' &&
    typeof lon === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180
  )
}

/**
 * 안내에 쓰는 거리: 1km 아래는 10m 단위로 반올림한다(걷는 중에 "123m"는
 * 소음이다). 0m 는 "지금".
 */
export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters)) return '-'
  const m = Math.max(0, meters)
  if (m < 10) return '지금'
  if (m < 100) return `${Math.round(m / 5) * 5}m`
  if (m < 1000) return `${Math.round(m / 10) * 10}m`
  if (m < 10_000) return `${(m / 1000).toFixed(1)}km`
  return `${Math.round(m / 1000)}km`
}

/** 이어폰으로 읽는 거리: "120미터", "1.2킬로미터". */
export function spokenDistance(meters: number): string {
  if (!Number.isFinite(meters)) return ''
  const m = Math.max(0, meters)
  if (m < 30) return '곧'
  if (m < 1000) return `${Math.round(m / 10) * 10}미터`
  return `${(m / 1000).toFixed(1)}킬로미터`
}

/** 남은 시간: "8분", "1시간 5분", "1분 안". */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '-'
  const minutes = Math.round(seconds / 60)
  if (minutes < 1) return '1분 안'
  if (minutes < 60) return `${minutes}분`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest ? `${hours}시간 ${rest}분` : `${hours}시간`
}

/** 도착 시각("18:42"). now 는 테스트를 위해 받는다. */
export function formatEta(seconds: number, now: Date = new Date()): string {
  if (!Number.isFinite(seconds) || seconds < 0) return ''
  const at = new Date(now.getTime() + seconds * 1000)
  const hh = String(at.getHours()).padStart(2, '0')
  const mm = String(at.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

/** 걷는 속도(미터/초). 도보 시간은 이 값으로 계산한다. */
export const WALK_MPS = 4800 / 3600
/** 차량 시간을 계산할 때 쓰는 최저 속도(정체·신호 대기 여유). */
export const DRIVE_MIN_MPS = 15 / 3.6

/** 몇 분 전인지: "방금", "3분 전". */
export function ageText(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000)
  if (minutes < 1) return '방금'
  if (minutes < 60) return `${minutes}분 전`
  const hours = Math.floor(minutes / 60)
  return `${hours}시간 전`
}

/** 좌표를 글로: "16.0544, 108.2472". */
export function formatCoordinate(p: LatLon): string {
  return `${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}`
}

/** OSRM·지도 링크가 쓰는 좌표 순서(경도,위도) 문자열. */
export function lonLat(p: LatLon): string {
  return `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`
}
