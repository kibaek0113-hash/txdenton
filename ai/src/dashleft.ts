// 🧩 The left box of the idle dashboard, built from whatever the wearer checked
// in settings (1.4.6).
//
// 1.1.1 drew the same five lines for everyone — clock, date, sky, dollar, dong.
// 1.4.6 hands the box to the wearer: a lunar date, the feels-like, today's rain
// and the fine dust, both batteries, any of the three rates, a world clock, a
// memo and a D-Day. The card holds eight lines (172 × 248, six for padding and
// the border, 27 px a line), so a set that needs more is dropped whole from the
// bottom of a fixed priority — never cut in the middle — and the phone's own
// preview draws exactly what the glasses get, because both are built here.
//
// Everything in this file is pure: no network, no storage, no clock of its own.
// The lunar date is the runtime's own Chinese calendar through Intl, so no table
// of new moons has to be maintained; where a runtime has no such calendar the
// lunar half simply does not appear.

import { clockText, dateText, jpyLine, usdLine, vndLine, type ColumnGeometry } from './stocks'
import { weatherCodeLabel } from './weather'

/** What one line of the left box can be. */
export type LeftItem = 'time' | 'weather' | 'battery' | 'usd' | 'vnd' | 'jpy' | 'world' | 'memo' | 'dday'

/** The order the lines appear in, and the order the phone's checkboxes use. */
export const LEFT_ITEMS: readonly LeftItem[] = ['time', 'weather', 'battery', 'usd', 'vnd', 'jpy', 'world', 'memo', 'dday']

/**
 * A fresh install shows the clock with the date, the detailed sky and the two
 * batteries. The rates are off (1.4.6: "환율은 지금 필요없는 정보"), and so are the
 * extras the wearer has to fill in before they can say anything.
 */
export const DEFAULT_LEFT_ITEMS: readonly LeftItem[] = ['time', 'weather', 'battery']

export const LEFT_ITEM_LABELS: Record<LeftItem, string> = {
  time: '시간 · 날짜 (양력·음력)',
  weather: '날씨 상세 (체감·비·미세먼지)',
  battery: '배터리 (안경 % · 폰 %)',
  usd: '달러 환율 ($)',
  vnd: '동 환율 (100동)',
  jpy: '엔 환율 (100엔)',
  world: '세계 시계',
  memo: '한 줄 메모',
  dday: 'D-Day',
}

/** How many lines an item takes when it has something to draw (the phone's hint). */
export const LEFT_ITEM_LINES: Record<LeftItem, number> = {
  time: 2,
  weather: 2,
  battery: 1,
  usd: 1,
  vnd: 1,
  jpy: 1,
  world: 1,
  memo: 1,
  dday: 1,
}

/**
 * Who keeps its line when the box is full. The clock, the sky and the batteries
 * are what the box was for; the rates go first, because a wearer who wanted them
 * still has the phone. A D-Day and a memo the wearer typed are their own words,
 * so they outrank the extras that come from the network.
 */
const KEEP: Record<LeftItem, number> = {
  time: 90,
  weather: 80,
  battery: 70,
  dday: 60,
  memo: 55,
  world: 50,
  usd: 40,
  vnd: 30,
  jpy: 20,
}

export function isLeftItem(value: unknown): value is LeftItem {
  return typeof value === 'string' && (LEFT_ITEMS as readonly string[]).includes(value)
}

/**
 * The saved list, as ids. `undefined` (a build before 1.4.6) is the default set;
 * an empty string is a wearer who unchecked everything, and stays empty.
 */
export function parseLeftItems(raw: unknown): LeftItem[] {
  if (raw === undefined || raw === null) return [...DEFAULT_LEFT_ITEMS]
  const parts = Array.isArray(raw) ? raw.map((v) => String(v)) : String(raw).split(',')
  const out: LeftItem[] = []
  for (const part of parts) {
    const id = part.trim()
    if (isLeftItem(id) && !out.includes(id)) out.push(id)
  }
  // The display order is this app's, whatever order the value was written in.
  return LEFT_ITEMS.filter((id) => out.includes(id))
}

/** What settings store: `time,weather,battery`. */
export function leftItemsValue(items: readonly LeftItem[]): string {
  return LEFT_ITEMS.filter((id) => items.includes(id)).join(',')
}

/** How many lines the chosen set wants at most — what the phone compares with the box. */
export function leftItemLines(items: readonly LeftItem[]): number {
  return items.reduce((sum, id) => sum + (LEFT_ITEM_LINES[id] ?? 1), 0)
}

// ── 세계 시계 ───────────────────────────────────────────────────────────────

export interface WorldZone {
  label: string
  timeZone: string
}

/** The cities a wearer is likely to keep an eye on, all with tz data in the WebView. */
export const WORLD_ZONES: Record<string, WorldZone> = {
  'Asia/Ho_Chi_Minh': { label: '호치민', timeZone: 'Asia/Ho_Chi_Minh' },
  'Asia/Seoul': { label: '서울', timeZone: 'Asia/Seoul' },
  'Asia/Tokyo': { label: '도쿄', timeZone: 'Asia/Tokyo' },
  'Asia/Bangkok': { label: '방콕', timeZone: 'Asia/Bangkok' },
  'Asia/Singapore': { label: '싱가포르', timeZone: 'Asia/Singapore' },
  'America/New_York': { label: '뉴욕', timeZone: 'America/New_York' },
  'America/Los_Angeles': { label: 'LA', timeZone: 'America/Los_Angeles' },
  'Europe/London': { label: '런던', timeZone: 'Europe/London' },
  'Australia/Sydney': { label: '시드니', timeZone: 'Australia/Sydney' },
}

/** Empty is off; the wearer is in Vietnam, so that is where the unused setting points. */
export const DEFAULT_WORLD_ZONE = 'Asia/Ho_Chi_Minh'

export function worldZone(id: unknown): WorldZone | null {
  return typeof id === 'string' && WORLD_ZONES[id] ? WORLD_ZONES[id] : null
}

/** `호치민 13:06` — the hour where the wearer's people are, not where the phone is. */
export function worldClockText(now: Date, zone: WorldZone | null | undefined): string {
  if (!zone) return ''
  try {
    const hhmm = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone.timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(now)
    return hhmm ? `${zone.label} ${hhmm}` : ''
  } catch {
    // A runtime without this zone's data shows nothing rather than the phone's time.
    return ''
  }
}

// ── 음력 ────────────────────────────────────────────────────────────────────

let lunarFormat: Intl.DateTimeFormat | null | undefined

/**
 * The Chinese calendar formatter, or null where the runtime has none. Checked
 * once: `resolvedOptions().calendar` says whether this WebView really carries the
 * lunar calendar or quietly fell back to the Gregorian one (some Android builds
 * ship without the extra calendars).
 */
function lunarFormatter(): Intl.DateTimeFormat | null {
  if (lunarFormat !== undefined) return lunarFormat
  try {
    const f = new Intl.DateTimeFormat('ko-KR-u-ca-chinese', { month: 'numeric', day: 'numeric' })
    lunarFormat = f.resolvedOptions().calendar === 'chinese' ? f : null
  } catch {
    lunarFormat = null
  }
  return lunarFormat
}

/** `음11.9` — the Korean lunar day, or '' where the runtime has no lunar calendar. */
export function lunarText(now: Date): string {
  const f = lunarFormatter()
  if (!f) return ''
  try {
    const parts = f.formatToParts(now)
    const month = Number(parts.find((p) => p.type === 'month')?.value)
    const day = Number(parts.find((p) => p.type === 'day')?.value)
    if (!Number.isFinite(month) || !Number.isFinite(day) || month < 1 || day < 1) return ''
    return `음${month}.${day}`
  } catch {
    return ''
  }
}

/** `12.17 (목) 음11.9` — the date line; the lunar half is dropped where it cannot be read. */
export function dateWithLunar(now: Date): string {
  const solar = dateText(now)
  const lunar = lunarText(now)
  return lunar ? `${solar} ${lunar}` : solar
}

// ── D-Day ───────────────────────────────────────────────────────────────────

/**
 * `D-45 베트남` · `D-DAY 베트남` · `D+3 베트남`, counted in the wearer's own
 * calendar days (a date typed on the phone is that day, not a UTC instant).
 */
export function ddayText(target: string | null | undefined, label: string | null | undefined, now: Date): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(target ?? '').trim())
  if (!m) return ''
  const year = Number(m[1])
  const month = Number(m[2]) - 1
  const day = Number(m[3])
  if (month < 0 || month > 11 || day < 1 || day > 31) return ''
  const at = Date.UTC(year, month, day)
  if (!Number.isFinite(at)) return ''
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
  const days = Math.round((at - today) / 86_400_000)
  const count = days === 0 ? 'D-DAY' : days > 0 ? `D-${days}` : `D+${-days}`
  const name = String(label ?? '').trim()
  return name ? `${count} ${name}` : count
}

// ── 미세먼지 ────────────────────────────────────────────────────────────────

export type DustLevel = 'good' | 'normal' | 'bad' | 'worst'

const DUST_WORDS: Record<DustLevel, string> = {
  good: '미세좋음',
  normal: '미세보통',
  bad: '미세나쁨',
  worst: '미세매우나쁨',
}

/** The environment ministry's four bands (PM10 and PM2.5), the worse of the two. */
function band(value: number, good: number, normal: number, bad: number): DustLevel {
  if (value <= good) return 'good'
  if (value <= normal) return 'normal'
  if (value <= bad) return 'bad'
  return 'worst'
}

const DUST_ORDER: DustLevel[] = ['good', 'normal', 'bad', 'worst']

/** `미세좋음` · `미세보통` · `미세나쁨` · `미세매우나쁨`, or '' with no numbers. */
export function dustLabel(pm10: number | null | undefined, pm25: number | null | undefined): string {
  const levels: DustLevel[] = []
  if (typeof pm10 === 'number' && Number.isFinite(pm10)) levels.push(band(pm10, 30, 80, 150))
  if (typeof pm25 === 'number' && Number.isFinite(pm25)) levels.push(band(pm25, 15, 35, 75))
  if (!levels.length) return ''
  const worst = levels.reduce((a, b) => (DUST_ORDER.indexOf(b) > DUST_ORDER.indexOf(a) ? b : a))
  return DUST_WORDS[worst]
}

// ── 배터리 ──────────────────────────────────────────────────────────────────

export interface BatteryNow {
  /** The glasses' own level, from the Even app (0–100), when it says. */
  glasses?: number | null
  /** The phone's level (0–100), where the WebView exposes the Battery API. */
  phone?: number | null
}

function percent(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(100, Math.round(value))) : null
}

/**
 * `안경 82% · 폰 83%`, then narrower forms, then whichever one arrived: a browser
 * preview has no glasses battery, and the Even app's WebView has no Battery API,
 * so one of the two is the normal case, not a broken one.
 */
export function batteryLine(battery: BatteryNow | null | undefined, geo?: ColumnGeometry): string {
  const glasses = percent(battery?.glasses)
  const phone = percent(battery?.phone)
  const fits = (text: string) => (geo ? geo.measure(text) <= geo.maxWidth : true)
  if (glasses !== null && phone !== null) {
    for (const text of [`안경 ${glasses}% · 폰 ${phone}%`, `안경 ${glasses}% 폰 ${phone}%`, `안경${glasses} 폰${phone}`]) {
      if (fits(text)) return text
    }
  }
  if (glasses !== null && fits(`안경 ${glasses}%`)) return `안경 ${glasses}%`
  if (phone !== null && fits(`폰 ${phone}%`)) return `폰 ${phone}%`
  return glasses !== null ? `안경 ${glasses}%` : phone !== null ? `폰 ${phone}%` : ''
}

/** The phone's battery, where this screen can ask. Quiet when it cannot. */
export async function readPhoneBattery(): Promise<number | null> {
  try {
    const nav =
      typeof navigator !== 'undefined'
        ? (navigator as Navigator & { getBattery?: () => Promise<{ level?: number }> })
        : undefined
    if (!nav?.getBattery) return null
    const info = await nav.getBattery()
    const level = Number(info?.level)
    return Number.isFinite(level) ? Math.round(Math.max(0, Math.min(1, level)) * 100) : null
  } catch {
    return null
  }
}

// ── 왼쪽 칸 ─────────────────────────────────────────────────────────────────

export interface LeftWeather {
  name?: string
  tempC?: number | null
  feelsC?: number | null
  /** Today's chance of rain, percent (Open-Meteo's daily maximum). */
  rain?: number | null
  code?: number | null
}

export interface LeftBoxData {
  now: Date
  weather?: LeftWeather | null
  dust?: { pm10?: number | null; pm25?: number | null } | null
  /** The pinned city, when the sky has not come back yet. */
  city?: string
  fx?: { usdKrw?: number | null; vnd100Krw?: number | null; jpy100Krw?: number | null } | null
  battery?: BatteryNow | null
  world?: WorldZone | null
  memo?: string
  dday?: { label?: string; date?: string } | null
}

export interface LeftBoxOptions {
  items: readonly LeftItem[]
  geo: ColumnGeometry
}

interface LineGroup {
  id: LeftItem
  full: string[]
  compact: string[]
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function trimTo(text: string, geo: ColumnGeometry): string {
  if (!text || geo.measure(text) <= geo.maxWidth) return text
  let out = text
  while (out && geo.measure(`${out}…`) > geo.maxWidth) out = [...out].slice(0, -1).join('')
  return out ? `${out}…` : ''
}

/**
 * `광주 맑음 8°` and `비10% · 미세좋음` — the place and the temperature with the
 * feels-like beside it, then today's rain and the dust. The sky word stays when it
 * still fits next to the feels-like; the rain gets its line only from 10 %, so a
 * dry week does not write `비0%` every day.
 */
function weatherGroup(data: LeftBoxData, geo: ColumnGeometry): LineGroup {
  const w = data.weather
  const place = String(w?.name || data.city || '').trim()
  const temp = numberOrNull(w?.tempC)
  const feels = numberOrNull(w?.feelsC)
  const differs = temp !== null && feels !== null && Math.round(feels) !== Math.round(temp)
  const sky = typeof w?.code === 'number' && Number.isFinite(w.code) ? weatherCodeLabel(w.code).short : ''
  const deg = temp === null ? '' : `${Math.round(temp)}°`
  const feelsText = differs ? `(체감${Math.round(feels!)}°)` : ''
  const headCandidates = [
    [place, sky, deg, feelsText],
    [place, deg, feelsText],
    [place, sky, deg],
    [place, deg],
    [place],
    [deg],
  ]
  const head = headCandidates
    .map((parts) => parts.filter(Boolean).join(' '))
    .find((text) => text && geo.measure(text) <= geo.maxWidth)
  if (!head) return { id: 'weather', full: [], compact: [] }

  const rain = numberOrNull(w?.rain)
  const rainText = rain !== null && rain >= 10 ? `비${Math.round(rain)}%` : ''
  const dust = dustLabel(data.dust?.pm10, data.dust?.pm25)
  const detail = [
    [rainText, dust],
    [dust],
    [rainText],
  ]
    .map((parts) => parts.filter(Boolean).join(' · '))
    .find((text) => text && geo.measure(text) <= geo.maxWidth)

  return {
    id: 'weather',
    full: detail ? [head, detail] : [head],
    compact: [head],
  }
}

function timeGroup(data: LeftBoxData, geo: ColumnGeometry): LineGroup {
  const clock = clockText(data.now)
  const date = dateWithLunar(data.now)
  const compact = [`${clock} ${dateText(data.now)}`, `${clock} ${dateText(data.now).replace(' ', '')}`, clock].find(
    (text) => geo.measure(text) <= geo.maxWidth,
  )!
  return { id: 'time', full: [clock, date], compact: [compact] }
}

function groupFor(id: LeftItem, data: LeftBoxData, geo: ColumnGeometry): LineGroup {
  const one = (text: string): LineGroup => ({ id, full: text ? [text] : [], compact: text ? [text] : [] })
  switch (id) {
    case 'time':
      return timeGroup(data, geo)
    case 'weather':
      return weatherGroup(data, geo)
    case 'battery':
      return one(batteryLine(data.battery, geo))
    case 'usd':
      return one(usdLine(data.fx))
    case 'vnd':
      return one(vndLine(data.fx))
    case 'jpy':
      return one(jpyLine(data.fx))
    case 'world':
      return one(worldClockText(data.now, data.world))
    case 'memo': {
      const memo = String(data.memo ?? '').trim()
      return one(memo ? trimTo(`메모: ${memo}`, geo) : '')
    }
    case 'dday':
      return one(ddayText(data.dday?.date, data.dday?.label, data.now))
  }
}

/**
 * The left box's text. Every item the wearer checked appears at its most
 * important line; the lines left over buy back the details, in the KEEP order
 * above (the lunar date, then the rain and the dust). Only when even one line an
 * item does not fit are items dropped — lowest KEEP score first — so a checked
 * box is almost never a line that quietly never shows. Nothing is ever cut in the
 * middle: the card is read at a glance, and half a number is worse than none.
 */
export function buildLeftBox(data: LeftBoxData, opts: LeftBoxOptions): string {
  const { geo } = opts
  const groups = LEFT_ITEMS.filter((id) => opts.items.includes(id))
    .map((id) => groupFor(id, data, geo))
    .filter((group) => group.compact.length > 0)
  const chosen = new Map<LeftItem, string[]>()
  let used = 0
  for (const group of groups) {
    chosen.set(group.id, group.compact)
    used += group.compact.length
  }
  // More items than lines: the lowest KEEP score goes, until the rest fit.
  for (const group of [...groups].sort((a, b) => KEEP[a.id] - KEEP[b.id])) {
    if (used <= geo.maxLines) break
    chosen.delete(group.id)
    used -= group.compact.length
  }
  // Room left: the fullest form of each item, the most important first.
  for (const group of [...groups].sort((a, b) => KEEP[b.id] - KEEP[a.id])) {
    const lines = chosen.get(group.id)
    if (!lines) continue
    const extra = group.full.length - lines.length
    if (extra > 0 && used + extra <= geo.maxLines) {
      chosen.set(group.id, group.full)
      used += extra
    }
  }
  return groups
    .flatMap((group) => chosen.get(group.id) ?? [])
    .slice(0, geo.maxLines)
    .join('\n')
}
