// 여러 모듈이 같이 쓰는 작은 타입 — 순환 import 를 피하려고 따로 둔다.

export interface GeoPoint {
  lat: number
  lon: number
}

/** 중계에 물어보는 데 필요한 정류장 정보(즐겨찾기와 검색 결과가 같은 모양). */
export interface StopRefLike {
  id: string
  kind: 'bus' | 'subway'
  name: string
  arsId?: string
  stId?: string
  cityCode?: number
  nodeId?: string
  lat?: number
  lon?: number
}
