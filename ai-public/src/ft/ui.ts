// ✈️ 공항 탭의 폰 화면 — 공항 검색·GPS·혼잡도·날씨·환율·라운지·흡연실·교통·
// 무료 입국신고 안내를 그리고, "웹에서 맛집·할인·마사지 보기" 버튼을
// https://www.fasttrackradar.com/airport/{CODE} 로 연결한다.
//
// 모든 문구는 L(ko, en) 로 한국어/English 즉시 전환된다.

import { L } from '../i18n'
import { AIRPORTS, AIRPORT_LIST, searchAirports, type AirportInfo } from './airports'
import type { TravelInfo, WeatherInfo } from './api'
import {
  adviceLabel,
  fmtTime,
  focusWindow,
  meterText,
  verdictLabel,
  type ArrivalAnalysis,
} from './congestion'
import {
  consular,
  emergencyLine,
  entryLensLines,
  freeCards,
  fmtFareRange,
  getCountry,
  getGuide,
  krwRange,
  primaryEntry,
  smokingList,
  transitKind,
  type AirportGuide,
  type CountryGuide,
} from './guide'
import { hourPoint, upcomingFlights } from './hud'

export interface AirportPhoneState {
  airport: AirportInfo
  status: 'loading' | 'ready' | 'error'
  error?: string
  date: string
  analysis: ArrivalAnalysis | null
  departure: ArrivalAnalysis | null
  travel: TravelInfo
  source: string
  nowMinutes: number
  gpsNote?: string
  nearby?: { code: string; km: number } | null
}

export interface AirportUiHandlers {
  onSelect: (code: string) => void
  onGps: () => void
  onRefresh: () => void
}

export const FTR_SITE = 'https://www.fasttrackradar.com'

export function airportPageUrl(code: string): string {
  return `${FTR_SITE}/airport/${encodeURIComponent(String(code || '').toUpperCase())}`
}

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function el(id: string): HTMLElement | null {
  return typeof document !== 'undefined' ? document.getElementById(id) : null
}

/** 공항 이름: 한국어는 짧은 이름, English 는 도시+Airport. */
export function airportDisplay(a: AirportInfo): string {
  return L(a.ko, `${a.en} Airport`)
}

export function airportCity(a: AirportInfo): string {
  return L(a.city, a.en)
}

function wmoText(code: number | undefined): string {
  if (code === undefined || !Number.isFinite(code)) return ''
  if (code === 0) return L('맑음', 'Clear')
  if (code <= 2) return L('대체로 맑음', 'Mostly clear')
  if (code === 3) return L('흐림', 'Cloudy')
  if (code === 45 || code === 48) return L('안개', 'Fog')
  if (code <= 57) return L('이슬비', 'Drizzle')
  if (code <= 67) return L('비', 'Rain')
  if (code <= 77) return L('눈', 'Snow')
  if (code <= 82) return L('소나기', 'Showers')
  if (code <= 86) return L('눈 소나기', 'Snow showers')
  return L('뇌우', 'Thunderstorm')
}

function weatherBlock(w: WeatherInfo | null): string {
  if (!w || !w.available) return `<p class="note">${esc(L('날씨 정보를 아직 받지 못했어요.', 'Weather not available yet.'))}</p>`
  const tmin = typeof w.tmin === 'number' ? Math.round(w.tmin) : null
  const tmax = typeof w.tmax === 'number' ? Math.round(w.tmax) : null
  const deg = L('도', '°C')
  const temp = tmin !== null && tmax !== null ? `${tmin}~${tmax}${deg}` : tmin !== null ? `${tmin}${deg}` : tmax !== null ? `${tmax}${deg}` : ''
  const desc = wmoText(w.code)
  return `<p class="ft-big">${esc(temp)}${desc ? ` · ${esc(desc)}` : ''}</p>`
}

function fxBlock(travel: TravelInfo, currency: string): string {
  const rates = travel.rates
  if (!rates) return `<p class="note">${esc(L('환율 정보를 아직 받지 못했어요.', 'Exchange rates not available yet.'))}</p>`
  const krw = rates.KRW
  const cur = String(currency || 'USD').toUpperCase()
  const rows: string[] = []
  if (krw) {
    const perUsd = Math.round(krw)
    rows.push(`<li><b>1 USD</b> = ${perUsd.toLocaleString('en-US')} ${L('원', 'KRW')}</li>`)
    const local = rates[cur]
    if (local && cur !== 'USD' && cur !== 'KRW') {
      const per = krw / local
      const unit = per >= 100 ? 10000 : 100
      const val = Math.round(per * unit)
      rows.push(
        `<li><b>${unit.toLocaleString('en-US')} ${cur}</b> = ${L(`약 ${val.toLocaleString('en-US')}원`, `${val.toLocaleString('en-US')} KRW`)}</li>`,
      )
    }
    if (cur !== 'KRW' && cur !== 'USD' && cur !== 'VND') {
      const vnd = rates.VND
      if (vnd) {
        const v = Math.round((10000 / vnd) * krw)
        rows.push(`<li><b>10,000 VND</b> = ${L(`약 ${v.toLocaleString('en-US')}원`, `${v.toLocaleString('en-US')} KRW`)}</li>`)
      }
    }
  }
  const when = travel.updated ? `<small class="note">${esc(L('환율 갱신', 'Rates updated'))}: ${esc(travel.updated.slice(0, 16).replace('T', ' '))}Z</small>` : ''
  return `<ul class="ft-fx">${rows.join('')}</ul>${when}`
}

function congBlock(
  label: string,
  analysis: ArrivalAnalysis | null,
  nowMinutes: number,
  opts: { isArrival: boolean; airport: AirportInfo },
): string {
  if (!analysis || !analysis.flights.length) {
    return `<div class="ft-cong"><h3>${esc(label)}</h3><p class="note">${esc(L('오늘 항공편 정보가 없어요.', 'No flights for today.'))}</p></div>`
  }
  const now = hourPoint(analysis, nowMinutes)
  const peak = focusWindow(analysis, 'peak', nowMinutes)
  const parts: string[] = []
  if (now && now.count > 0) {
    parts.push(
      `<p class="ft-big">${esc(L('지금', 'Now'))} ${esc(meterText(now.score))} <b>${now.score}/100</b> ${esc(verdictLabel(now.verdict))} <small class="note">(${now.count}${esc(L('편', ' flights'))})</small></p>`,
    )
  }
  if (peak) {
    const f = peak.flight
    const waitLbl = opts.isArrival ? L('예상 입국 대기', 'Est. immigration wait') : L('예상 보안검색 대기', 'Est. security wait')
    parts.push(
      `<p><b>${esc(L('피크', 'Peak'))} ${esc(fmtTime(f.minutes))}</b> · ${esc(waitLbl)} ${esc(L(`약 ${f.waitMin}분`, `~${f.waitMin} min`))} · ${esc(verdictLabel(f.verdict))}</p>`,
    )
    const advice = adviceLabel(f.verdict, opts.airport.ft)
    parts.push(`<p class="ft-advice" data-verdict="${esc(f.verdict)}">${esc(advice)}</p>`)
  }
  const next = upcomingFlights(analysis, nowMinutes, 3)
  const list = next.length
    ? `<ul class="ft-flights">${next
        .map((f) => {
          const from = f.origin || f.destination || ''
          return `<li><b>${esc(fmtTime(f.minutes))}</b> ${esc(f.flight)} · ${esc(from)} · ${f.score}/100 ${esc(verdictLabel(f.verdict))}${f.aircraft ? ` · ${esc(f.aircraft)}` : ''}</li>`
        })
        .join('')}</ul>`
    : ''
  return `<div class="ft-cong"><h3>${esc(label)}</h3>${parts.join('')}${list}</div>`
}

function loungeBlock(guide: AirportGuide | null): string {
  if (!guide || !guide.lounges.length) return `<p class="note">${esc(L('라운지 정보가 없어요.', 'No lounge info.'))}</p>`
  return `<ul class="ft-lounges">${guide.lounges
    .map((l) => {
      const cards = freeCards(l)
      const badges: string[] = []
      if (l.closed) badges.push(`<span class="ft-badge warn">${esc(L('휴관', 'Closed'))}</span>`)
      if (l.shower) badges.push(`<span class="ft-badge">${esc(L('샤워', 'Shower'))}</span>`)
      if (l.smoking) badges.push(`<span class="ft-badge">${esc(L('흡연', 'Smoking'))}</span>`)
      const cardLine = cards.length
        ? `${esc(L('카드 무료', 'Free with cards'))}: ${esc(cards.join(' · '))}`
        : l.cards.length
          ? `${esc(L('입장', 'Access'))}: ${esc(l.cards.join(' · '))}`
          : esc(L('입장 조건 확인 필요', 'Check access'))
      return `<li><div><b>${esc(l.name)}</b> ${badges.join(' ')} <small class="note">${esc(l.zone === 'dom' ? L('국내선', 'Domestic') : L('국제선', 'International'))}</small></div>
        <div class="ft-sub">${esc([l.terminal, l.loc].filter(Boolean).join(' · '))}</div>
        <div class="ft-sub">${esc(l.hours)}${l.stayH ? ` · ${esc(L(`최대 ${l.stayH}시간`, `max ${l.stayH}h`))}` : ''}</div>
        <div class="ft-sub">${cardLine}</div>
        ${l.note ? `<div class="ft-sub warn">${esc(l.note)}</div>` : ''}</li>`
    })
    .join('')}</ul>`
}

function smokingBlock(guide: AirportGuide | null): string {
  const list = smokingList(guide).filter((s) => s.text && s.text !== '__none__')
  if (!list.length) return `<p class="note">${esc(L('흡연실 정보가 없어요.', 'No smoking room info.'))}</p>`
  return `<ul class="ft-list">${list
    .filter((s) => s.text && s.text !== '__none__')
    .map((s) => `<li><b>${esc(s.label)}</b> ${esc(s.text)}</li>`)
    .join('')}</ul>`
}

function transitBlock(guide: AirportGuide | null, rates: Record<string, number> | null): string {
  if (!guide) return `<p class="note">${esc(L('교통 정보가 없어요.', 'No transit info.'))}</p>`
  const cur = guide.transit.currency || 'USD'
  const order: ('railbus' | 'taxi' | 'private')[] = ['taxi', 'railbus', 'private']
  const items = order
    .map((k) => {
      const m = guide.transit.modes[k]
      if (!m) return ''
      const fare = fmtFareRange(m.priceMin, m.priceMax, cur)
      const krw = krwRange(m.priceMin, m.priceMax, cur, rates)
      return `<li><b>${esc(transitKind(k))}</b> ${esc(m.name)} · ${esc(L(`${m.timeMin}~${m.timeMax}분`, `${m.timeMin}–${m.timeMax} min`))} · ${esc(fare)}${krw ? ` <small class="note">(${esc(krw)})</small>` : ''}</li>`
    })
    .filter(Boolean)
  return `<ul class="ft-list">${items.join('')}</ul>`
}

function entryBlock(country: CountryGuide | null): string {
  if (!country) return `<p class="note">${esc(L('입국신고 정보가 없어요.', 'No arrival-card info.'))}</p>`
  const primary = primaryEntry(country)
  const lines = entryLensLines(country)
  const items = country.entry.items.length
    ? `<ul class="ft-list">${country.entry.items
        .map((it) => {
          const status = it.status === 'mandatory' ? L('의무', 'Required') : it.status === 'optional' ? L('선택', 'Optional') : it.status
          const fee = it.free ? L('무료', 'Free') : it.fee || L('유료', 'Paid')
          return `<li><b>${esc(it.name)}</b> <span class="ft-badge ${it.free ? 'ok' : ''}">${esc(fee)}</span> <span class="ft-badge">${esc(status)}</span>${
            it.url ? ` <a href="${esc(it.url)}" target="_blank" rel="noopener">${esc(it.url)}</a>` : ''
          }</li>`
        })
        .join('')}</ul>`
    : ''
  const headline = primary
    ? `<p class="ft-big">${esc(lines[0])}</p>`
    : `<p class="ft-big">${esc(L('온라인 입국신고 없음 (기내 입국신고서 무료)', 'No online arrival card (free paper form on board)'))}</p>`
  return `${headline}${items}${country.entry.note ? `<p class="note">${esc(country.entry.note)}</p>` : ''}`
}

function tipsBlock(guide: AirportGuide | null): string {
  if (!guide) return ''
  const rows = ([
    [L('그랩·택시', 'Grab / Taxi'), guide.tips.grab.loc + (guide.tips.grab.why ? ` · ${guide.tips.grab.why}` : '')],
    [L('ATM', 'ATM'), guide.tips.atm.loc + (guide.tips.atm.why ? ` · ${guide.tips.atm.why}` : '')],
    [L('짐 보관', 'Luggage'), guide.tips.luggage.loc + (guide.tips.luggage.why ? ` · ${guide.tips.luggage.why}` : '')],
    [L('밤·Wi-Fi', 'Night / Wi-Fi'), [guide.tips.night.loc, guide.tips.night.wifi].filter(Boolean).join(' · ')],
    [L('먹거리', 'Food'), [guide.tips.food.n, guide.tips.food.loc, guide.tips.food.price].filter(Boolean).join(' · ')],
  ] as [string, string][]).filter(([, v]) => v && v.trim() && v !== ' · ')
  return `<ul class="ft-list">${rows.map(([k, v]) => `<li><b>${esc(k)}</b> ${esc(v)}</li>`).join('')}</ul>`
}

function sourceLabel(source: string | undefined): string {
  switch (String(source || '').toLowerCase()) {
    case 'aerodatabox':
      return L('AeroDataBox 실시간 항공편', 'AeroDataBox live flights')
    case 'airlabs':
      return L('AirLabs 실시간 항공편', 'AirLabs live flights')
    case 'demo':
      return L('데모 시간표 (실시간 아님)', 'Demo schedule (not live)')
    default:
      return source ? String(source) : L('출처 확인 중', 'source: —')
  }
}

/** 현재 공항 + 요약 카드들을 그린다. */
export function renderAirport(s: AirportPhoneState): void {
  const a = s.airport
  const guide = getGuide(a.iata)
  const country = getCountry(a.iata)
  const title = el('ft-current')
  if (title) {
    const nearby = s.nearby ? `<p class="note">${esc(L(`GPS 기준 가장 가까운 공항 · 약 ${Math.round(s.nearby.km)}km`, `Nearest airport to your GPS · ~${Math.round(s.nearby.km)} km`))}</p>` : ''
    const statusLine =
      s.status === 'loading'
        ? L('불러오는 중…', 'Loading…')
        : s.status === 'error'
          ? `${L('불러오지 못했어요', 'Could not load')}${s.error ? `: ${s.error}` : ''}`
          : `${L('현지 시각', 'Local time')} ${fmtTime(s.nowMinutes)} · ${s.date} · ${sourceLabel(s.source)}`
    title.innerHTML = `<div class="row between"><h3>${esc(airportDisplay(a))} <span class="pill">${esc(a.iata)}</span></h3><span class="note inline">${esc(L(a.name, a.en))}</span></div>
      <p class="ft-sub">${esc(airportCity(a))} · ${esc(a.country)} · ${esc(L('터미널', 'Terminals'))} ${esc(L(`국제 ${guide?.terminals.intl || '-'} / 국내 ${guide?.terminals.dom || '-'}`, `Intl ${guide?.terminals.intl || '-'} / Dom ${guide?.terminals.dom || '-'}`))}</p>
      <p class="note" data-kind="${s.status === 'error' ? 'error' : ''}">${esc(statusLine)}</p>
      ${nearby}${s.gpsNote ? `<p class="note">${esc(s.gpsNote)}</p>` : ''}`
  }

  const summary = el('ft-summary')
  if (summary) {
    const weather = s.travel.weather
    const currency = country?.currency || guide?.transit.currency || 'USD'
    const emg = emergencyLine(country)
    const customs = country?.customsShort || ''
    summary.innerHTML = `
      <h3>${esc(L('입국·출국 혼잡도', 'Arrival & departure congestion'))}</h3>
      <div class="ft-congs">
        ${congBlock(L('입국 (입국심사)', 'Arrival (immigration)'), s.analysis, s.nowMinutes, { isArrival: true, airport: a })}
        ${congBlock(L('출국 (보안검색)', 'Departure (security)'), s.departure, s.nowMinutes, { isArrival: false, airport: a })}
      </div>
      <h3>${esc(L('날씨', 'Weather'))}</h3>
      ${weatherBlock(weather)}
      <h3>${esc(L('실시간 환율', 'Live exchange rates'))}</h3>
      ${fxBlock(s.travel, currency)}
      <h3>${esc(L('라운지', 'Lounges'))}</h3>
      ${loungeBlock(guide)}
      <h3>${esc(L('흡연실', 'Smoking rooms'))}</h3>
      ${smokingBlock(guide)}
      <h3>${esc(L('교통', 'Transport'))}</h3>
      ${transitBlock(guide, s.travel.rates)}
      <h3>${esc(L('무료 입국신고', 'Free arrival card'))}</h3>
      ${entryBlock(country)}
      <h3>${esc(L('현지 팁 · 주의', 'Local tips & cautions'))}</h3>
      ${tipsBlock(guide)}
      ${guide?.tips.local ? `<p class="note">${esc(guide.tips.local)}</p>` : ''}
      <h3>${esc(L('긴급 · 세관', 'Emergency & customs'))}</h3>
      <p><b>${esc(L('긴급', 'Emergency'))}</b> ${esc(emg || L('현지 응급번호 확인', 'Check local numbers'))}</p>
      <p><b>${esc(L('영사콜센터', 'Consular helpline'))}</b> ${esc(consular().phone)} · <a href="${esc(consular().portal)}" target="_blank" rel="noopener">${esc(consular().portal)}</a></p>
      ${customs ? `<p class="ft-sub warn">⚠️ ${esc(customs)}</p>` : ''}
      ${s.travel.fallback ? `<p class="note">${esc(L('환율은 저장된 기준값이에요.', 'Exchange rates are a cached fallback.'))}</p>` : ''}`
  }

  const link = document.getElementById('ft-web-link') as HTMLAnchorElement | null
  if (link) {
    link.href = airportPageUrl(a.iata)
    link.textContent = L(`🍜 웹에서 맛집·할인·마사지 보기 (${a.iata}) →`, `🍜 Food · deals · massage on FastTrack Radar (${a.iata}) →`)
  }
  const webNote = el('ft-web-note')
  if (webNote) {
    webNote.textContent = L(
      'FastTrack Radar 사이트에서 전자책·eSIM·액티비티 할인과 공항 맛집·마사지·교통 정보를 더 볼 수 있어요.',
      'See more on FastTrack Radar: eSIM, activity deals, airport food, massage and transport.',
    )
  }
  const powered = el('ft-powered-en')
  if (powered) powered.textContent = L('Powered by FastTrack Radar (fasttrackradar.com)', 'Powered by FastTrack Radar (fasttrackradar.com)')
  const chips = el('ft-chips')
  if (chips) {
    const codes = ['ICN', 'DAD', 'NRT', 'BKK', 'SIN', 'HKG']
    chips.innerHTML = codes
      .map((c) => AIRPORTS[c])
      .filter(Boolean)
      .map((x) => `<button type="button" class="ft-chip${x.iata === a.iata ? ' on' : ''}" data-code="${esc(x.iata)}">${esc(L(x.ko, x.en))} <small>${esc(x.iata)}</small></button>`)
      .join('')
  }
}

function renderSuggest(list: AirportInfo[]): void {
  const box = el('ft-suggest')
  if (!box) return
  if (!list.length) {
    box.innerHTML = ''
    box.hidden = true
    return
  }
  box.hidden = false
  box.innerHTML = list
    .map(
      (a) =>
        `<button type="button" class="ft-sg" data-code="${esc(a.iata)}"><b>${esc(a.iata)}</b> ${esc(L(a.ko, `${a.en} Airport`))} <small>${esc(L(a.city, a.country))}</small></button>`,
    )
    .join('')
}

let wired = false

/** 공항 탭의 버튼·검색을 연결한다 (한 번만). */
export function mountAirportUi(h: AirportUiHandlers): void {
  if (wired || typeof document === 'undefined') return
  wired = true
  const input = el('ft-search-input') as HTMLInputElement | null
  const suggest = el('ft-suggest')
  let timer: ReturnType<typeof setTimeout> | null = null
  let currentList: AirportInfo[] = []
  input?.addEventListener('input', () => {
    const q = input.value.trim()
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      currentList = q ? searchAirports(q, 8) : []
      renderSuggest(currentList)
    }, 120)
  })
  suggest?.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-code]')
    const code = btn?.dataset.code
    if (!code) return
    if (input) input.value = ''
    renderSuggest([])
    h.onSelect(code)
  })
  el('ft-chips')?.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-code]')
    const code = btn?.dataset.code
    if (code) h.onSelect(code)
  })
  el('ft-gps-btn')?.addEventListener('click', () => h.onGps())
  el('ft-refresh-btn')?.addEventListener('click', () => h.onRefresh())
}

/** 탭이 열릴 때 정적 안내 문구를 현재 언어로 맞춘다. */
export function syncAirportChrome(): void {
  const set = (id: string, text: string) => {
    const node = el(id)
    if (node) node.textContent = text
  }
  set('ft-tab-title', L('✈️ 공항·여행 레이더', '✈️ Airport & Travel Radar'))
  set('ft-gps-btn', L('📍 내 근처 공항 (GPS)', '📍 Nearest airport (GPS)'))
  set('ft-refresh-btn', L('🔄 새로고침', '🔄 Refresh'))
  set('ft-search-label', L('공항 검색 (104개 공항)', 'Search airports (104)'))
  const input = el('ft-search-input') as HTMLInputElement | null
  if (input) input.placeholder = L('다낭 · DAD · 도쿄 · BKK · Seoul', 'Da Nang · DAD · Tokyo · BKK · Seoul')
  set(
    'ft-intro',
    L(
      '공항을 고르면 입국·출국 혼잡도, 예상 대기, 날씨, 실시간 환율, 라운지·흡연실·교통, 무료 입국신고를 한눈에 보여 줘요. 키 없이 바로 동작해요.',
      'Pick an airport to see arrival & departure congestion, estimated waits, weather, live FX, lounges, smoking rooms, transport and free arrival cards. Works right away — no API key needed.',
    ),
  )
  set('ft-summary-title', L('공항 정보', 'Airport details'))
  set('ft-lens-hint', L('안경에서는 입국 혼잡도·대기·날씨·환율을 4페이지로 보여 줘요. 톡/쓸기: 다음 페이지 · 두 번 톡: 메뉴로.', 'On the glasses: arrival congestion, waits, weather and FX across 4 pages. Tap/swipe: next page · double tap: back to menu.'))
}

/** 검색어 하나로 공항을 고른다. */
export function pickAirportByQuery(query: string): AirportInfo | null {
  const found = searchAirports(query, 1)
  return found[0] ?? null
}

export const AIRPORT_TOTAL = AIRPORT_LIST.length
