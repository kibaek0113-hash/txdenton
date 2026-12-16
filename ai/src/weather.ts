// Weather without a key, a model or a quota: Open-Meteo's geocoder and forecast.
//
// Weather is half of what the wearer asks about, and a Gemini free tier answers it
// only until its daily quota (429) or a region block runs out — past that, a model
// with no live data can only say it cannot check. Open-Meteo needs no key, sends
// `Access-Control-Allow-Origin: *`, and counts 10,000 calls a day for free, so the
// same question keeps getting a real answer with no Gemini and no Groq behind it.
//
// One geocoding call turns the place into coordinates, one forecast call returns
// current conditions and three days, and the Korean summary below is built here —
// no model is asked, so nothing can hallucinate a temperature.

export const GEOCODE_URL = 'https://geocoding-api.open-meteo.com/v1/search'
export const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast'
export const WEATHER_TIMEOUT_MS = 8000
/** A place's weather is worth reusing for this long between questions. */
export const WEATHER_CACHE_MS = 10 * 60 * 1000

/**
 * The last-resort place for a weather question with no place in it (1.4.3): the
 * wearer's home city, not the trip they were on. Everything before this is the
 * phone's own location — see `parseWeatherQuery`'s `here` and the dashboard.
 */
export const DEFAULT_CITY = { label: '광주', query: 'Gwangju' } as const

export class WeatherError extends Error {
  constructor(
    message: string,
    /**
     * The geocoder answered and knows no such place. A different name may still
     * work, so a caller can try the place the wearer is staying in before it
     * gives the question to a model that has no forecast at all.
     */
    readonly missing = false,
  ) {
    super(message)
  }
}

export interface WeatherPlace {
  /** What the wearer calls the place, in Korean ("다낭"). */
  name: string
  lat: number
  lon: number
  timezone: string
}

export interface WeatherDay {
  date: string
  maxC: number
  minC: number
  /** Percent, 0–100. */
  rain: number
  precipMm: number
  code: number
}

export interface WeatherNow {
  place: WeatherPlace
  tempC: number
  feelsC: number
  humidity: number
  windKmh: number
  precipMm: number
  code: number
  isDay: boolean
  /** Today, tomorrow, the day after — in the place's own calendar. */
  days: WeatherDay[]
  /** The forecast's own timestamp ("2026-12-13T09:15"), for staleness. */
  observedAt: string
}

/** The blocks the lens and the phone show, in the shape `parseAnswer` returns. */
export interface SpokenAnswer {
  headline: string
  lines: string[]
  detail: string
}

export type WeatherDayKey = 'today' | 'tomorrow' | 'dayAfter'

export interface WeatherQuery {
  /** What the wearer said, as it will be shown ("다낭"). */
  label: string
  /** What goes to the geocoder ("Da Nang", or a Korean name it also knows). */
  query: string
  day: WeatherDayKey
  /**
   * The place was taken from the sentence because the dictionary does not hold
   * it ("단학"). A word like that is often a misheard city, so a geocoder that
   * has never heard of it falls back to the last-resort city (`DEFAULT_CITY`).
   */
  guessed?: boolean
  /**
   * Where the wearer is standing, from the phone's GPS or the relay (1.1.2).
   * With these the geocoder is not asked at all: "여기 날씨" is the weather at
   * the coordinates the phone just reported, not at the city centre.
   */
  coords?: { lat: number; lon: number }
}

// ── Places ──────────────────────────────────────────────────────────────────

/**
 * Places the wearer asks about, with the spellings speech recognition produces.
 * Whisper on a short Bluetooth recording writes "단항" for "다낭"; the geocoder
 * has never heard of "단항", so the alias is what makes the question work.
 */
interface CityEntry {
  label: string
  query: string
  aliases: string[]
}

const CITIES: CityEntry[] = [
  {
    label: '다낭',
    query: 'Da Nang',
    aliases: [
      '다낭',
      '다농',
      '단항',
      '단학',
      '단안',
      '단낭',
      '다낙',
      '다난',
      '단앙',
      '다앙',
      '다낭시',
      'danang',
      'danag',
      'da nang',
      'dnang',
    ],
  },
  { label: '하노이', query: 'Hanoi', aliases: ['하노이', '하노이시', '하노이특별시', 'hanoi', 'ha noi'] },
  {
    label: '호치민',
    query: 'Ho Chi Minh City',
    aliases: ['호치민', '호찌민', '호치밍', '호지민', '사이공', '호치민시', 'hochiminh', 'ho chi minh', 'saigon', 'hcmc'],
  },
  { label: '다나트', query: 'Nha Trang', aliases: ['나트랑', '냐짱', '나짱', '나트랑시', 'nhatrang', 'nha trang'] },
  { label: '호이안', query: 'Hoi An', aliases: ['호이안', '호이안시', 'hoian', 'hoi an'] },
  { label: '후에', query: 'Hue', aliases: ['후에', '후에시', 'hue'] },
  { label: '달랏', query: 'Da Lat', aliases: ['달랏', '달랏시', 'dalat', 'da lat'] },
  { label: '푸꾸옥', query: 'Phu Quoc', aliases: ['푸꾸옥', '푸쿡', '푸꾸옥섬', 'phuquoc', 'phu quoc'] },
  { label: '하이퐁', query: 'Hai Phong', aliases: ['하이퐁', '하이퐁시', 'haiphong', 'hai phong'] },
  { label: '하롱', query: 'Ha Long', aliases: ['하롱', '하롱베이', 'halong', 'ha long'] },
  { label: '서울', query: 'Seoul', aliases: ['서울', '서울시', 'seoul'] },
  { label: '부산', query: 'Busan', aliases: ['부산', '부산시', 'busan', 'pusan'] },
  { label: '제주', query: 'Jeju', aliases: ['제주', '제주도', '제주시', '서귀포', 'jeju', 'cheju'] },
  { label: '인천', query: 'Incheon', aliases: ['인천', '인천시', 'incheon'] },
  { label: '대구', query: 'Daegu', aliases: ['대구', '대구시', 'daegu', 'taegu'] },
  { label: '대전', query: 'Daejeon', aliases: ['대전', '대전시', 'daejeon', 'taejon'] },
  { label: '광주', query: 'Gwangju', aliases: ['광주', '광주시', 'gwangju'] },
  { label: '울산', query: 'Ulsan', aliases: ['울산', '울산시', 'ulsan'] },
  { label: '김해', query: 'Gimhae', aliases: ['김해', '김해시', 'gimhae'] },
  { label: '경주', query: 'Gyeongju', aliases: ['경주', '경주시', 'gyeongju'] },
  { label: '강릉', query: 'Gangneung', aliases: ['강릉', '강릉시', 'gangneung'] },
  { label: '방콕', query: 'Bangkok', aliases: ['방콕', 'bangkok'] },
  { label: '치앙마이', query: 'Chiang Mai', aliases: ['치앙마이', 'chiangmai', 'chiang mai'] },
  { label: '푸껫', query: 'Phuket', aliases: ['푸껫', '푸켓', 'phuket'] },
  { label: '싱가포르', query: 'Singapore', aliases: ['싱가포르', '싱가폴', 'singapore'] },
  { label: '도쿄', query: 'Tokyo', aliases: ['도쿄', '동경', 'tokyo'] },
  { label: '오사카', query: 'Osaka', aliases: ['오사카', 'osaka'] },
  { label: '후쿠오카', query: 'Fukuoka', aliases: ['후쿠오카', 'fukuoka'] },
  { label: '삿포로', query: 'Sapporo', aliases: ['삿포로', 'sapporo'] },
  { label: '타이베이', query: 'Taipei', aliases: ['타이베이', '타이페이', '대만', 'taipei'] },
  { label: '홍콩', query: 'Hong Kong', aliases: ['홍콩', 'hongkong', 'hong kong'] },
  { label: '세부', query: 'Cebu', aliases: ['세부', 'cebu'] },
  { label: '마닐라', query: 'Manila', aliases: ['마닐라', 'manila'] },
  { label: '발리', query: 'Denpasar', aliases: ['발리', '덴파사르', 'bali', 'denpasar'] },
  { label: '파리', query: 'Paris', aliases: ['파리', 'paris'] },
  { label: '런던', query: 'London', aliases: ['런던', 'london'] },
  { label: '뉴욕', query: 'New York', aliases: ['뉴욕', 'newyork', 'new york'] },
  { label: '시드니', query: 'Sydney', aliases: ['시드니', 'sydney'] },
]

/** Words that sit next to "날씨" but are never the place. */
const NOT_A_PLACE =
  /^(오늘|어제|내일|모레|글피|지금|현재|이번|다음|주말|아침|점심|저녁|밤|낮|새벽|오전|오후|여기|거기|저기|우리|날씨|기온|온도|습도|바람|비|눈|우산|그곳|현지|요즘|곧)$/

function squash(text: string): string {
  return text.replace(/[\s.,!?~'"()[\]]/g, '').toLowerCase()
}

/**
 * The same letters without their diacritics, so a name the map writes as
 * "Đà Nẵng" meets the alias "da nang" (1.4.3: the place name now comes back
 * from the phone's coordinates, in whatever spelling the map uses).
 */
function fold(text: string): string {
  return squash(text)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
}

/** A place the wearer named, if it is one this app knows by its speech spellings. */
export function knownCity(text: string): { label: string; query: string } | null {
  const flat = squash(text)
  const entries = CITIES.flatMap((c) => c.aliases.map((a) => ({ alias: squash(a), c })))
  entries.sort((a, b) => b.alias.length - a.alias.length)
  for (const { alias, c } of entries) {
    if (alias && flat.includes(alias)) return { label: c.label, query: c.query }
  }
  // A map's spelling keeps its accents ("Đà Nẵng Mỹ Khê"), which the aliases do
  // not. Three letters is the floor: below that a folded match is noise.
  const plain = fold(text)
  for (const { alias, c } of entries) {
    const folded = fold(alias)
    if (folded.length >= 3 && plain.includes(folded)) return { label: c.label, query: c.query }
  }
  return null
}

/** Administrative words that add nothing to a city's name on a lens line. */
const CITY_SUFFIX = /(특별자치시|특별자치도|광역시|특별시|시|군|도)$/u

/**
 * A place name short enough for the dashboard's first line (1.4.3). The phone's
 * location arrives as "광주광역시 치평동" or "Đà Nẵng Mỹ Khê", but the wearer
 * calls where they are by the city, so the neighbourhood goes first and the
 * administrative word after it ("광주광역시" → "광주").
 */
export function shortPlaceName(label: string | null | undefined): string {
  const tidy = String(label || '').replace(/\s+/g, ' ').trim()
  if (!tidy) return ''
  const known = knownCity(tidy)
  if (known) return known.label
  const head = tidy.split(/[\s,]+/)[0] || tidy
  const short = head.replace(CITY_SUFFIX, '').trim()
  return (short.length >= 2 ? short : head).slice(0, 12)
}

/** A city name the dictionary does not hold, taken from the question itself. */
export function guessCity(text: string): string {
  const korean = text.match(/([가-힣]{2,8})\s*(?:의\s*)?(?:날씨|기온|온도|습도|기상)/)
  if (korean) {
    const name = korean[1].replace(/(의|은|는|이|가|을|를|에|에서|엔|도)$/u, '')
    if (name.length >= 2 && !NOT_A_PLACE.test(name)) return name
  }
  const english =
    text.match(/weather\s+(?:in|at|for)\s+([A-Za-z][A-Za-z .'-]{1,24})/i) ??
    text.match(/([A-Za-z][A-Za-z .'-]{1,24})\s+(?:weather|forecast)/i)
  if (english) {
    const name = english[1].trim().replace(/\s+/g, ' ')
    if (name.length >= 2) return name
  }
  return ''
}

// ── Is this a weather question? ─────────────────────────────────────────────

/**
 * Weather words, including the ones a wearer says instead of "날씨" ("비 와?",
 * "우산 필요해?", "더워?"). A word that only looks similar ("비행기", "비교") is
 * not enough, so rain and snow need their particle or verb.
 */
const WEATHER_WORD =
  /(날씨|기상|기온|온도|습도|바람|우산|맑음|흐림|구름|소나기|장마|폭염|한파|영하|섭씨|더워|더운|덥|추워|추운|춥|선선|비\s*(?:가|는|를|올|오|와|왔|좀)|비\s*와|비\s*오|비\s*올|눈\s*(?:이|올|오|와|좀)|눈\s*와|눈\s*오|weather|forecast|temperature|humidity|rain|snow|how (?:hot|cold) is)/i

/** Things that sound like weather but need another service, not a forecast. */
const NOT_WEATHER =
  /(미세먼지|초미세먼지|황사|공기\s*질|대기\s*질|태풍|허리케인|지진|쓰나미|산사태|뉴스|주가|환율|비트코인|코스피|비행기|비행편|비자|비교|비용|비밀|눈물|눈썹|눈치|덥석|추천)/

const DAY_MARKS: { day: WeatherDayKey; re: RegExp }[] = [
  { day: 'dayAfter', re: /(모레|글피|이틀\s*뒤)/ },
  { day: 'tomorrow', re: /(내일|낼|명일|tomorrow)/i },
]

/**
 * Reads a weather question: the place (the city the wearer named, else where the
 * phone says they are standing, else `DEFAULT_CITY`) and the day it is about.
 * `null` means the question is not one Open-Meteo can answer, and it goes to the
 * model as before.
 *
 * `here` is where the phone says the wearer is standing (1.1.2). A question with
 * no city in it is answered at those coordinates; a city the wearer did name is
 * never replaced by them.
 */
export function parseWeatherQuery(
  question: string,
  here?: { lat: number; lon: number; label?: string },
): WeatherQuery | null {
  const q = question.trim()
  if (!q || NOT_WEATHER.test(q) || !WEATHER_WORD.test(q)) return null
  const day = DAY_MARKS.find((d) => d.re.test(q))?.day ?? 'today'
  const known = knownCity(q)
  if (known) return { ...known, day }
  const guessed = guessCity(q)
  if (guessed) return { label: guessed, query: guessed, day, guessed: true }
  if (here && Number.isFinite(here.lat) && Number.isFinite(here.lon)) {
    return { label: here.label || '여기', query: '', day, coords: { lat: here.lat, lon: here.lon } }
  }
  return { ...DEFAULT_CITY, day }
}

// ── Looking it up ───────────────────────────────────────────────────────────

interface CacheEntry {
  at: number
  now: WeatherNow
}

const cache = new Map<string, CacheEntry>()

/** Tests (and a fresh question after a long pause) start from an empty cache. */
export function clearWeatherCache(): void {
  cache.clear()
}

function toNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function toText(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

async function getJson(url: string, fetchFn: typeof fetch): Promise<unknown> {
  const controller = typeof AbortController === 'function' ? new AbortController() : undefined
  const timer = controller ? setTimeout(() => controller.abort(), WEATHER_TIMEOUT_MS) : undefined
  try {
    const res = await fetchFn(url, controller ? { signal: controller.signal } : undefined)
    if (!res.ok) throw new WeatherError(`Open-Meteo ${res.status}`)
    return await res.json()
  } catch (e) {
    if (e instanceof WeatherError) throw e
    throw new WeatherError('날씨를 불러오지 못했어요.')
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** The place's coordinates. `label` is the Korean name the wearer used. */
export async function findPlace(
  query: string,
  label: string,
  fetchFn: typeof fetch = fetch,
): Promise<WeatherPlace> {
  const url = `${GEOCODE_URL}?name=${encodeURIComponent(query)}&count=5&language=ko&format=json`
  const json = (await getJson(url, fetchFn)) as { results?: unknown }
  const results = Array.isArray(json?.results) ? json.results : []
  for (const raw of results) {
    const r = raw as Record<string, unknown>
    const lat = toNumber(r.latitude)
    const lon = toNumber(r.longitude)
    if (lat === null || lon === null) continue
    const name = label || toText(r.name) || query
    return { name, lat, lon, timezone: toText(r.timezone) || 'auto' }
  }
  throw new WeatherError('그 도시를 찾지 못했어요.', true)
}

function readDay(raw: Record<string, unknown>, index: number): WeatherDay | null {
  const dates = raw.time
  const maxes = raw.temperature_2m_max
  const mins = raw.temperature_2m_min
  if (!Array.isArray(dates) || !Array.isArray(maxes) || !Array.isArray(mins)) return null
  const maxC = toNumber(maxes[index])
  const minC = toNumber(mins[index])
  if (maxC === null || minC === null) return null
  const rains = Array.isArray(raw.precipitation_probability_max) ? raw.precipitation_probability_max : []
  const sums = Array.isArray(raw.precipitation_sum) ? raw.precipitation_sum : []
  const codes = Array.isArray(raw.weather_code) ? raw.weather_code : []
  return {
    date: toText(dates[index]),
    maxC: Math.round(maxC),
    minC: Math.round(minC),
    rain: Math.round(toNumber(rains[index]) ?? 0),
    precipMm: Math.round((toNumber(sums[index]) ?? 0) * 10) / 10,
    code: Math.round(toNumber(codes[index]) ?? 0),
  }
}

/** Current conditions and three days, in the place's own timezone. */
export async function fetchWeather(
  place: WeatherPlace,
  fetchFn: typeof fetch = fetch,
): Promise<WeatherNow> {
  const url =
    `${FORECAST_URL}?latitude=${place.lat}&longitude=${place.lon}` +
    '&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,wind_speed_10m' +
    '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum' +
    '&timezone=auto&forecast_days=3'
  const json = (await getJson(url, fetchFn)) as { current?: Record<string, unknown>; daily?: Record<string, unknown> }
  const current = json?.current
  const tempC = toNumber(current?.temperature_2m)
  if (!current || tempC === null) throw new WeatherError('날씨 자료가 비어 있어요.')
  const days: WeatherDay[] = []
  for (let i = 0; i < 3; i++) {
    const day = json.daily ? readDay(json.daily, i) : null
    if (!day) break
    days.push(day)
  }
  if (!days.length) throw new WeatherError('오늘 날씨 자료가 없어요.')
  return {
    place,
    tempC: Math.round(tempC),
    feelsC: Math.round(toNumber(current.apparent_temperature) ?? tempC),
    humidity: Math.round(toNumber(current.relative_humidity_2m) ?? 0),
    windKmh: Math.round(toNumber(current.wind_speed_10m) ?? 0),
    precipMm: Math.round((toNumber(current.precipitation) ?? 0) * 10) / 10,
    code: Math.round(toNumber(current.weather_code) ?? 0),
    isDay: toNumber(current.is_day) !== 0,
    days,
    observedAt: toText(current.time),
  }
}

/** The place and its weather, from the cache when it is fresh. */
export async function lookupWeather(
  query: WeatherQuery,
  fetchFn: typeof fetch = fetch,
  nowMs: number = Date.now(),
): Promise<WeatherNow> {
  const key = query.coords
    ? `@${query.coords.lat.toFixed(2)},${query.coords.lon.toFixed(2)}|${squash(query.label)}`
    : squash(`${query.query}|${query.label}`)
  const hit = cache.get(key)
  if (hit && nowMs - hit.at < WEATHER_CACHE_MS) return hit.now
  const place: WeatherPlace = query.coords
    ? {
        name: query.label || '여기',
        lat: query.coords.lat,
        lon: query.coords.lon,
        timezone: 'auto',
      }
    : await findPlace(query.query, query.label, fetchFn).catch(async (e) => {
        // A word the dictionary does not hold is often a misheard city ("단학"
        // for "다낭"): speech recognition writes it, the geocoder has never heard
        // of it. The last-resort city (광주, or wherever the wearer's own city is)
        // answers better than handing it to a model that has no forecast — but only
        // when the geocoder really said it knows no such place. A failed request
        // keeps its error, and a city the wearer actually named is never quietly
        // swapped for another.
        if (!query.guessed || !(e instanceof WeatherError) || !e.missing) throw e
        return findPlace(DEFAULT_CITY.query, DEFAULT_CITY.label, fetchFn)
      })
  const now = await fetchWeather(place, fetchFn)
  cache.set(key, { at: nowMs, now })
  return now
}

// ── WMO weather codes, in Korean ────────────────────────────────────────────

/** The firmware has no glyph for some of these, so the lens text stays Hangul. */
const CODE_LABELS: { codes: number[]; short: string; spoken: string }[] = [
  { codes: [0], short: '맑음', spoken: '맑아요' },
  { codes: [1], short: '대체로 맑음', spoken: '대체로 맑아요' },
  { codes: [2], short: '구름 조금', spoken: '구름이 조금 있어요' },
  { codes: [3], short: '흐림', spoken: '흐려요' },
  { codes: [45, 48], short: '안개', spoken: '안개가 껴 있어요' },
  { codes: [51, 53, 55], short: '이슬비', spoken: '이슬비가 내려요' },
  { codes: [56, 57], short: '어는 이슬비', spoken: '어는 이슬비가 내려요' },
  { codes: [61], short: '약한 비', spoken: '약한 비가 내려요' },
  { codes: [63], short: '비', spoken: '비가 내려요' },
  { codes: [65], short: '강한 비', spoken: '비가 많이 내려요' },
  { codes: [66, 67], short: '어는 비', spoken: '어는 비가 내려요' },
  { codes: [71], short: '약한 눈', spoken: '약한 눈이 내려요' },
  { codes: [73], short: '눈', spoken: '눈이 내려요' },
  { codes: [75], short: '강한 눈', spoken: '눈이 많이 내려요' },
  { codes: [77], short: '눈 알갱이', spoken: '눈 알갱이가 날려요' },
  { codes: [80], short: '약한 소나기', spoken: '약한 소나기가 지나가요' },
  { codes: [81], short: '소나기', spoken: '소나기가 내려요' },
  { codes: [82], short: '강한 소나기', spoken: '소나기가 세차게 내려요' },
  { codes: [85, 86], short: '눈 소나기', spoken: '눈 소나기가 내려요' },
  { codes: [95], short: '천둥번개', spoken: '천둥번개가 쳐요' },
  { codes: [96, 99], short: '뇌우와 우박', spoken: '우박이 섞인 뇌우예요' },
]

export function weatherCodeLabel(code: number): { short: string; spoken: string } {
  return CODE_LABELS.find((l) => l.codes.includes(code)) ?? { short: '날씨', spoken: '날씨가 변덕스러워요' }
}

/** Rain or snow is falling (or about to) under this code. */
export function isWetCode(code: number): boolean {
  return (code >= 51 && code <= 67) || (code >= 71 && code <= 77) || (code >= 80 && code <= 86) || code >= 95
}

// ── The answer ──────────────────────────────────────────────────────────────

/**
 * The chance of rain as the clause a person would say. The number stays exact;
 * only the wording changes with how likely it is.
 */
function rainClause(rain: number, flat = false): string {
  if (rain <= 0) return '비 소식은 거의 없어요'
  // The first mention can carry the surprise of a high chance; a second one in
  // the same breath reads better flat.
  if (rain >= 70 && !flat) return `비가 올 확률이 ${rain}%나 돼요`
  return `비 올 확률은 ${rain}%예요`
}

/** Why it feels warmer or colder than the number — only when it really does. */
function feelsLine(tempC: number, feelsC: number): string {
  if (Math.abs(feelsC - tempC) < 1) return ''
  return feelsC > tempC
    ? `체감은 ${feelsC}도라 조금 더 덥게 느껴져요.`
    : `바람 때문에 체감은 ${feelsC}도로 더 쌀쌀해요.`
}

function tipFor(w: WeatherNow, day: WeatherDay): string {
  if (day.rain >= 50 || isWetCode(day.code)) return '나가실 때 우산 하나 꼭 챙기세요.'
  if (day.maxC >= 33) return '한낮엔 물 자주 드시고 그늘로 피하시는 게 좋아요.'
  if (day.minC <= 15) return '아침저녁은 쌀쌀하니까 얇은 겉옷 하나 챙기세요.'
  if (w.humidity >= 85) return '습도가 높아서 끈적하니까 물을 조금씩 자주 드세요.'
  return '가볍게 다녀오기 좋은 날씨예요.'
}

const DAY_NAME: Record<WeatherDayKey, string> = {
  today: '오늘',
  tomorrow: '내일',
  dayAfter: '모레',
}

/** The day as the topic of a sentence: 모레 ends in a vowel and takes 는. */
const DAY_TOPIC: Record<WeatherDayKey, string> = {
  today: '오늘은',
  tomorrow: '내일은',
  dayAfter: '모레는',
}

/**
 * The Korean answer for a lookup that already succeeded: a lens headline, at most
 * five short lines, and two to four spoken sentences. It never says the weather
 * could not be checked — the numbers in it came from the forecast a moment ago.
 */
export function weatherAnswer(w: WeatherNow, query: WeatherQuery): SpokenAnswer {
  const place = w.place.name || query.label || DEFAULT_CITY.label
  const today = w.days[0]
  const tomorrow = w.days[1]
  const index = query.day === 'tomorrow' ? 1 : query.day === 'dayAfter' ? 2 : 0
  const leading = w.days[index] ?? today
  const leadingLabel = weatherCodeLabel(leading.code)
  const current = weatherCodeLabel(w.code)

  const headline =
    query.day === 'today'
      ? `${place} 지금 ${w.tempC}도, ${current.short}`
      : `${place} ${DAY_NAME[query.day]} ${leading.minC}~${leading.maxC}도, ${leadingLabel.short}`

  const lines: string[] = []
  if (query.day === 'today') {
    lines.push(`지금 ${w.tempC}도 · 체감 ${w.feelsC}도`)
    lines.push(`오늘 ${today.minC}~${today.maxC}도 · 비 ${today.rain}%`)
    lines.push(`습도 ${w.humidity}% · 바람 ${w.windKmh}km/h`)
    if (tomorrow) lines.push(`내일 ${tomorrow.minC}~${tomorrow.maxC}도 · 비 ${tomorrow.rain}%`)
  } else {
    lines.push(`${DAY_NAME[query.day]} ${leading.minC}~${leading.maxC}도 · ${leadingLabel.short}`)
    lines.push(`비 올 확률 ${leading.rain}% · ${leading.precipMm}mm`)
    lines.push(`오늘 ${today.minC}~${today.maxC}도 · 비 ${today.rain}%`)
    lines.push(`지금 ${w.tempC}도 · ${current.short}`)
  }

  const detail: string[] = []
  if (query.day === 'today') {
    const feels = feelsLine(w.tempC, w.feelsC)
    if (feels) detail.push(feels)
    detail.push(`오늘은 ${today.minC}도에서 ${today.maxC}도까지 오르는데 ${rainClause(today.rain)}.`)
    if (tomorrow) {
      detail.push(`내일은 ${tomorrow.minC}~${tomorrow.maxC}도이고 ${rainClause(tomorrow.rain, true)}.`)
    }
  } else {
    detail.push(
      `${DAY_TOPIC[query.day]} ${leading.minC}도에서 ${leading.maxC}도까지이고, ${rainClause(leading.rain)}.`,
    )
    detail.push(`오늘은 ${today.minC}도에서 ${today.maxC}도까지 오르고, ${rainClause(today.rain)}.`)
    detail.push(`지금은 ${w.tempC}도이고 ${current.spoken}.`)
    if (query.day === 'dayAfter' && tomorrow) {
      detail.push(`내일은 ${tomorrow.minC}~${tomorrow.maxC}도이고 ${rainClause(tomorrow.rain, true)}.`)
    }
  }
  // The lens already carries the numbers; the ear gets one practical sentence.
  detail.push(tipFor(w, query.day === 'today' ? today : leading))

  return {
    headline: headline.slice(0, 60),
    lines: [...new Set(lines.filter(Boolean))].slice(0, 5),
    detail: detail.filter(Boolean).join(' ').replace(/\s{2,}/g, ' ').trim(),
  }
}

/** Whether the sky right now is wet, for a line the wearer can act on. */
export function rainingNow(w: WeatherNow): boolean {
  return isWetCode(w.code) || w.precipMm > 0
}
