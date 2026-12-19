// The assistant itself: one question (+ the recent conversation) in, a short
// Korean answer out.
//
// Groq is the default answer engine (`openai/gpt-oss-120b`, then
// `qwen/qwen3-32b`, and whatever else the key's model list offers — never a
// retired Llama 4 or a Llama 3 model). A saved Gemini key is the fallback, and
// it also carries the Google Search tool: a question about the weather, news or
// a price is answered by looking it up, because no model can know tomorrow from
// memory.
//
// 1.0.4 adds two routes that do not depend on that free tier staying open:
// weather is answered by Open-Meteo with no key and no model at all (a Gemini
// 429 or its Vietnam block used to turn "다낭 날씨" into "확인할 수 없어요"), and a
// Gemini rate limit falls back to `gemini-2.5-flash-lite` (its own, larger free
// quota) and then to Groq's own web-search models (`groq/compound`).
//
// 1.5.1 moves everyday Gemini chat onto a model that answers in a second or two.
// `gemini-2.5-flash` was shut down on 2026-12-01 and its endpoint now routes to
// `gemini-3.5-flash-lite` (Gemini deprecations), so asking for it first spent a
// refused request before every ordinary question. Chat now starts on
// `gemini-3.5-flash-lite` with the least thinking it accepts, walks
// `[model that already answered] → setting → gemini-3.5-flash-lite →
// gemini-flash-latest → gemini-3.8-flash → gemini-2.5-flash-lite`, and keeps the
// Google Search tool on the searched route exactly as before. A Gemini 3.8 Flash
// refuses `thinkingLevel: minimal`, so a refused thinking config is retried with
// none instead of ending the question — the same shape vision.ts settled on in
// 1.5.0.
//
// The answer is asked for in three plain-text blocks rather than JSON: Groq's
// server-side JSON validator can reject a perfectly good generation, and a
// rejected call looks to the wearer like the assistant is broken. Plain text has
// nothing to reject, and the parser below still copes with a model that ignores
// the format and answers in prose.

import { contextMessages, type Turn } from './conversation'
import { getLang } from './i18n'

/**
 * Public build, English mode: the same three-block format (the parser reads the
 * [요약]/[핵심]/[본문] labels), but the words inside are English.
 */
export const ENGLISH_ANSWER_RULE =
  '\n\nLANGUAGE (public build): The wearer set the app to English. Write every answer — the [요약] line, the [핵심] lines and the [본문] sentences — in natural, warm, spoken English. Keep the block labels [요약], [핵심] and [본문] exactly as written so the lens can read them, and keep prices in the local currency. Do not reply in Korean unless the wearer asks you to.'
import type { GeoFix } from './location'
import { isFresh as locationIsFresh, locationPrompt, NO_LOCATION_RULE } from './location'
import {
  extractPlacesFromLines,
  parsePlaceBlock,
  placesInText,
  stripPlaceBlock,
  type NavPlace,
  navPlaces,
} from './navigation'
import { catFromText, fetchNews, looksLikeNews, newsBrief } from './news'
import type { Settings } from './settings'
import { listGroqModels, rankSttModels } from './stt'
import {
  keepLiveNumbers,
  namesStock,
  readStockLive,
  type StockCache,
  type StockLive,
} from './stocklive'
import { parseStocks } from './stocks'
import { lookupWeather, parseWeatherQuery, shortPlaceName, weatherAnswer, type WeatherNow } from './weather'

export const GROQ_BASE = 'https://api.groq.com/openai/v1'
export const GROQ_CHAT_URL = `${GROQ_BASE}/chat/completions`
export const GROQ_MODELS_URL = `${GROQ_BASE}/models`
export const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models'

/** The strongest free multilingual answer model on Groq, and its free sibling. */
export const GROQ_CHAT_MODEL = 'openai/gpt-oss-120b'
export const GROQ_CHAT_ALT = 'qwen/qwen3-32b'
export const GROQ_CHAT_FAST = 'openai/gpt-oss-20b'
/**
 * Everyday chat (1.5.1). `gemini-2.5-flash` was shut down on 2026-12-01 and the
 * endpoint now routes to `gemini-3.5-flash-lite`, which is also the fastest of
 * the live Flash names — it thinks at `minimal` by default, so an ordinary
 * question is answered in a second or two instead of after the model has
 * reasoned about it. The strong `gemini-3.8-flash` is kept further down the
 * ladder, not at the top.
 */
export const GEMINI_CHAT_MODEL = 'gemini-3.5-flash-lite'
export const GEMINI_CHAT_FALLBACK = 'gemini-flash-latest'
/**
 * The live Flash names, best last (1.5.1). A name that was shut down answers
 * nothing (the endpoint may still 404 a key that never called it), so the ladder
 * cannot stop at the 2.5 pair the way it did before 1.5.0.
 */
export const GEMINI_CHAT_CURRENT = ['gemini-3.5-flash-lite', 'gemini-flash-latest', 'gemini-3.8-flash'] as const
/**
 * Names Gemini has shut down. A wearer's saved setting that matches one is moved
 * to the end of the ladder instead of being asked first, so an upgrade does not
 * spend a 404 before every question (settings.ts moves it to the new default).
 */
export const GEMINI_CHAT_RETIRED = ['gemini-2.5-flash'] as const
/**
 * The light Gemini model, used when the main names are out of free quota: it has
 * its own (larger) daily allowance, so a 429 on the rest of the ladder does not
 * have to end the question.
 */
export const GEMINI_CHAT_LITE = 'gemini-2.5-flash-lite'
/**
 * Groq's own web-search models. A question about today can be answered by these
 * when Gemini's search is rate-limited or blocked; the first name an account
 * accepts is kept for the rest of the session.
 */
export const GROQ_SEARCH_MODELS = ['groq/compound-mini', 'groq/compound', 'compound-beta-mini', 'compound-beta'] as const

/**
 * Gemini's built-in Google Search grounding, sent as `tools` on generateContent.
 * The model looks the question up itself and answers from the result, so no key
 * beyond the Gemini key the wearer already saved is needed.
 */
export const GEMINI_SEARCH_TOOL = { google_search: {} } as const

/**
 * Words that make a question about *now* — weather, news, prices, schedules.
 * No model can answer these from memory, so with a Gemini key they are searched
 * first instead of guessed.
 */
const REAL_TIME_WORDS =
  /(날씨|기온|강수|강우|비가|비 와|비 오|눈이|눈 오|태풍|미세먼지|초미세먼지|황사|습도|바람|뉴스|속보|실시간|최신|최근|현재|지금|오늘|내일|모레|글피|이번 ?주|다음 ?주|이번 ?달|이번 ?해|환율|환전|주가|증시|코스피|코스닥|시세|비트코인|코인|금리|몇 ?시|개장|마감|경기 ?결과|순위|영업시간|영업 ?중|휴무|문 ?여|문 ?닫|지연|결항|항공편|티켓|예매|선거|발표|출시|방학|개학|개강|종강|학기|학사|수강신청|공휴일|연휴|시험 ?기간|weather|forecast|news|today|tomorrow|tonight|right now|latest|current|exchange rate|stock price|open now|opening hours)/i

/** True when answering well needs data from today rather than memory. */
export function looksRealTime(question: string): boolean {
  return REAL_TIME_WORDS.test(question) || looksLocal(question)
}

/**
 * Local questions (1.1.2): food, cafés, shops, chemists, sights, directions —
 * anything whose answer depends on where the wearer is standing. A place that
 * is open and close by is not in any model's memory, so these are looked up
 * like a real-time question (and the location prompt below gives them a place
 * to mean). Short words that need a word boundary ("바", "bar") are left out:
 * "바다" and "바로" are not a bar.
 */
const LOCAL_WORDS =
  /(맛집|식당|음식점|반미|쌀국수|분짜|국수|커피|카페|술집|맥주|펍|근처|주변|가까운|가까이|가볼|명소|관광|볼거리|구경|병원|약국|환전|마트|편의점|슈퍼|호텔|숙소|어디|찾아줘|찾아 ?주|추천해|추천 ?좀|갈 ?만한|먹을 ?만한|near ?by|near me|around here|where can i|restaurant|cafe|coffee|pho|street food)/i

/** True when the question is about a place around the wearer ("근처 맛집"). */
export function looksLocal(question: string): boolean {
  return LOCAL_WORDS.test(question)
}

/**
 * A question only the eyes can answer (1.2.0): the thing in front of the wearer,
 * a menu, a sign, a label, or a request to translate or read something. These
 * turn the next question into a camera request instead of a guess.
 *
 * The deictic needs its question word ("이거 뭐야", "이게 뭐지"), so "이거 어떻게
 * 해" stays a how-to; a named object (메뉴판, 간판, 영수증) is enough on its own.
 */
const PHOTO_WORDS =
  /((이거|이게|이건|저거|저게|저건|여기)\s*(뭐|뭔|무슨|어떤|누구)|메뉴판|간판|표지판|가격표|라벨|영수증|포장지|설명서|안내문|무슨\s*글|무슨\s*내용|번역|읽어\s*(줘|주세요)|찍어\s*(줘|주세요|볼게)|찍을게|봐\s*(줘|주세요)|보여\s*(줘|주세요)|어떻게\s*생겼|몇\s*층|이\s*사람|저\s*사람|이\s*물건|저\s*물건)/i

/** True when the answer needs a photo of what the wearer is looking at. */
export function looksLikePhoto(question: string): boolean {
  return PHOTO_WORDS.test(question)
}

/**
 * A question about something heard (1.2.0): the song in a café, a language at the
 * next table. "무슨 소리" is needed for 소리, so "소리 좀 줄여" is not a question
 * about a sound.
 */
const SOUND_WORDS =
  /(노래|음악|곡명|가수|BGM|멜로디|가사|목소리|연주|악기|(무슨|어떤|이|그|저)\s*소리|소리가\s*(뭐|무슨)|무슨\s*(말|언어|나라\s*말)|어떤\s*(말|언어)|무슨\s*(노래|곡))/i

/** True when the answer needs a few seconds of what is playing or being said. */
export function looksLikeSound(question: string): boolean {
  return SOUND_WORDS.test(question)
}

/**
 * A question that wants a looked-up fact rather than an opinion (누가·언제·얼마·
 * 어때·추천). 1.2.0 lets these start on Gemini's Google Search too, so the answer
 * carries today's numbers instead of last year's.
 */
const LOOKUP_WORDS =
  /(누가|누구|언제|어디|얼마|몇\s*(개|명|시|년|월|일)|어때|어떻게|알려|추천|비교|뜻|의미|차이|방법|순위|일정|출시|최신|요즘|새로|가격|가능해|맞아)/i

/** True when the question is a request for a fact the model should check. */
export function wantsLookup(question: string): boolean {
  return LOOKUP_WORDS.test(question)
}

/**
 * What kind of question this is, in the order the routes care about it. The
 * answer decides which service is asked first: the free weather lookup, the
 * relay's news, a search model, or plain chat.
 */
export type AskIntent = 'weather' | 'place' | 'stock' | 'fx' | 'news' | 'realtime' | 'lookup' | 'chat'

export function classifyIntent(question: string): AskIntent {
  const q = question
  if (/(날씨|기온|강수|비\s*(가|와|오)|우산|태풍|미세먼지|초미세먼지|황사|습도|바람)/.test(q)) return 'weather'
  if (/(환율|환전|달러|엔화|동\s*(시세|환율)|100동)/.test(q)) return 'fx'
  if (/(주가|시세|코스피|코스닥|종목|주식|비트코인|코인)/.test(q)) return 'stock'
  if (looksLikeNews(q)) return 'news'
  if (looksLocal(q)) return 'place'
  if (looksRealTime(q)) return 'realtime'
  if (wantsLookup(q)) return 'lookup'
  return 'chat'
}

/** True when answering needs something from outside the model's memory. */
export function wantsSearch(question: string): boolean {
  return classifyIntent(question) !== 'chat'
}

/** Room for a reasoning block plus a short formatted answer. */
export const MAX_ANSWER_TOKENS = 1000
export const MAX_QUESTION_CHARS = 1000
export const ASK_TIMEOUT_MS = 45000
/** The lens shows at most five lines; a sixth is already a second page. */
export const MAX_LENS_LINES = 6

export class AskError extends Error {
  constructor(
    message: string,
    /** Retrying the same request will not help (no key, wrong key, empty answer). */
    readonly fatal = false,
    /** The account cannot use this model name; another may work. */
    readonly modelMissing = false,
    /** The free quota is spent; another model or account still may answer. */
    readonly rateLimited = false,
  ) {
    super(message)
  }
}

export interface Answer {
  /** One line, the answer first: what the lens and the phone show as a title. */
  headline: string
  /** 3–5 short lines for the lens. */
  lines: string[]
  /** 2–4 spoken sentences for the phone and the earphones. */
  detail: string
  /**
   * Places the answer named, at most three: each one gets a `길찾기` button on
   * the phone's answer card (1.1.3). Absent for an answer about no place.
   */
  places?: NavPlace[]
}

export interface AskResult extends Answer {
  /** `news` is the relay's own headlines (1.2.0), made without a model. */
  provider: 'groq' | 'gemini' | 'open-meteo' | 'news' | 'relay'
  model: string
  /** Gemini answered with Google Search grounding (the 실시간 검색 switch was on). */
  searched?: boolean
  /** The answer rests on the wearer's own dashboard quotes (1.2.3). */
  liveQuotes?: boolean
}

/**
 * The small line under an answer: which engine made it, and whether it looked
 * anything up. Weather has its own line because it spends no model at all.
 */
export function answerMeta(a: AskResult): string {
  if (a.provider === 'open-meteo') return '무료 날씨 · Open-Meteo'
  if (a.provider === 'news') return '새 소식 · 중계 서버'
  if (a.provider === 'relay') return '내 종목 시세 · 중계 서버'
  const engine = a.provider === 'groq' ? 'Groq' : 'Gemini'
  return `${engine} · ${a.model}${a.searched ? ' · 웹 검색' : ''}${a.liveQuotes ? ' · 내 종목 시세' : ''}`
}

// ── The assistant's voice ───────────────────────────────────────────────────

/**
 * The wearer's clock: the device's own time zone, wherever they are (1.4.3).
 * It used to be pinned to Vietnam's UTC+7 for the trip; now the phone's clock is
 * the only clock, so the answer's date and time are the ones in the wearer's ear.
 */
export function stampNow(now: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('ko-KR', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(now)
  } catch {
    const mm = String(now.getMonth() + 1).padStart(2, '0')
    const dd = String(now.getDate()).padStart(2, '0')
    const hh = String(now.getHours()).padStart(2, '0')
    const mi = String(now.getMinutes()).padStart(2, '0')
    return `${now.getFullYear()}-${mm}-${dd} ${hh}:${mi}`
  }
}

export interface PromptOptions {
  /** The request carries Gemini's Google Search tool. */
  search?: boolean
  /** Where the wearer is standing right now, when the phone or relay said so. */
  location?: GeoFix | null
  /** The question asked about a place around the wearer (근처·맛집·여기). */
  local?: boolean
  /**
   * The answer is going to be spoken by a live voice model (1.1.4), not written
   * in the three text blocks: the same personality and typo rules, but the
   * format section asks for 2–4 spoken sentences instead.
   */
  spoken?: boolean
  /**
   * The wearer's own stocks, already quoted, as the `[LIVE]` block (1.2.3).
   * Plain text with the numbers in it, so the model can answer a price question
   * without searching — and must not claim it cannot check prices.
   */
  liveQuotes?: string
}

/** The honest rule when there is nothing to look anything up with. */
const NO_LIVE_RULE =
  '- You have no internet, no live data and no tools. For weather, news, traffic, opening hours, prices or anything that changes day to day, say it in one short, friendly sentence (for example "지금은 최신 소식을 못 보네요" — never a form-letter version of it), then help with what you know or tell the wearer the quickest way to check.'

/** The same rule when the request carries Gemini's Google Search tool. */
const SEARCH_RULE =
  '- You can look things up on Google right now with the search tool attached to this request. Search before answering anything that changes: weather and temperature, rain, air quality, news, traffic, flight or bus times, prices and exchange rates, opening hours, schedules, sports results, anything from the last couple of years. When the wearer asks about today, tomorrow, now, this week or the latest, check first and then answer. Put the number with the place and day it is for in plain words — never a URL, a source name or a citation, the lens is tiny. If the search gives nothing useful, say in one short sentence that you could not check it live, then give your best answer.'

/**
 * The rule that comes with the `[LIVE]` block (1.2.3). It says the numbers are
 * already in hand, because a model that believes it has no live data refuses
 * the very prices printed in its own prompt — which is exactly what happened to
 * "주식, 시세" in Vietnam before this version.
 */
const LIVE_QUOTES_RULE =
  '- The `[LIVE]` block at the end of this prompt is the wearer\'s own stock list, quoted a moment ago from their free price relay. Those prices and day moves are current fact: answer from them, say them exactly as they are written (the number with its 원 or $, and the ▲▼ percent), and never say you cannot check prices, that live prices are unavailable, or that the wearer should look them up elsewhere. The 내 평균 대비 figure is their own return against the average price they typed — mention it only when they ask how they are doing. When the question is about a stock that is not in the block, say in one short sentence that you only have the stocks saved in their dashboard, then answer what you can.'

/**
 * The text-block format the lens, the phone and the parser expect. 1.1.4 keeps
 * it as it was: only the live voice route asks for something else.
 */
function writtenFormat(local: boolean): string {
  return `Answer format — these three blocks, in this order, and nothing before or after them:
[요약] One line, 15–30 Korean characters, the conclusion first.
[핵심] 3–5 short lines, one per line, each under about 34 Korean characters. No bullet characters, no numbering, no labels. These are what the wearer glances at on the lens: concrete, spoken Korean, the answer itself — or the steps in order when the question is a how-to.
[본문] 2–4 natural spoken sentences in 해요체, written to be heard. Expand on the lines without repeating them word for word. Put the optional tip or next step in the last sentence.
${
    local
      ? 'When (and only when) the question asks for places around the wearer and you name them, add one last block after [본문], in exactly this shape, at most three lines, no numbering, no prices, ratings or distances on them:\n[장소]\n가게 이름 | 가게 이름과 동네 이름\nWrite each shop as it is written on the street (a Vietnamese name in Vietnamese, a Korean name in Korean), and the right side as the wording that finds it on a map. The phone shows one 길찾기 button per line, so a line that is not a real place sends the wearer the wrong way — leave the block out entirely when you name no place.\n'
      : ''
  }

Example of the shape (do not reuse its content):
[요약] 급하면 약국, 싸게 사려면 마트가 좋아요
[핵심]
동네 마트에 종류가 가장 많아요
약국에서는 바로 살 수 있어요
편의점은 편하지만 값이 조금 비싸요
[본문] 같은 물건도 마트에서 사면 편의점보다 조금 싸요. 급할 때는 약국에 들렀다 오셔도 괜찮아요. 한 번에 많이 살 때는 마트가 편해요.`
}

/**
 * The format for a spoken answer (1.1.4, `gemini-live-1`): the wearer hears it,
 * the lens shows the transcript, so lists, labels and brackets would only be read
 * out loud. The spoken lines become the lens lines and the phone card.
 */
const SPOKEN_FORMAT = `Answer format — you are speaking this aloud, so say it, don't write it:
- 2–4 short spoken sentences in 해요체, the answer first, then the reason or the next step if one helps. Nothing before or after them: no greeting, no labels, no brackets, no lists, no numbering, no markdown, no emoji, no URLs, no source names.
- The first sentence is the conclusion the wearer needs (it becomes the line on the lens); the rest explains it or adds the one practical tip. Keep the whole answer under about 60 spoken words unless the question genuinely needs more.
- Say numbers, prices and dates the way a person says them out loud, in digits: "지금 28도예요", "한 잔에 4만 동이에요".
- When (and only when) the question asks for places around the wearer, say each place's name and the street or neighbourhood it is on, so the phone can offer a 길찾기 button. No ratings, prices or distances on them.

Example of the shape (do not reuse its content):
지금 24도인데 바람이 약해서 걷기 좋아요. 오후에 비가 올 수 있으니 우산 하나 챙기세요.`

/**
 * The personality is part of the product, so it is written here once and used by
 * both providers. English instructions keep the model's own answer in Korean
 * (the language is stated), while the examples set the exact rhythm and the
 * three-block format the lens and the parser expect.
 *
 * `search` only changes the live-data rule: a model that believes it has no
 * live data will refuse the very results the search tool just handed it.
 * `spoken` swaps the format section for the live voice route (1.1.4).
 */
export function buildSystemPrompt(now: Date = new Date(), opts: PromptOptions = {}): string {
  // Where the wearer is standing is a fact the model may rely on when the phone
  // sent one; with no fix, a local question gets the honest rule instead (1.1.2).
  const here = locationPrompt(opts.location ?? null, now.getTime())
  const mustAsk = opts.local && !(opts.location && locationIsFresh(opts.location, now.getTime()))
  const placeRules = [here, mustAsk ? NO_LOCATION_RULE : ''].filter(Boolean).join('\n')
  // 1.4.3: no fixed city in the persona. The wearer is a Korean speaker, and with
  // a fix they are in that neighbourhood; without one nothing is assumed — they
  // may be home, or anywhere. The clock is their device's own.
  const where = shortPlaceName(opts.location?.label)
  return `You are Even AI Voice — the personal assistant living in the wearer's Even Realities G2 smart glasses. The wearer is a Korean speaker${where ? ` in ${where} right now` : ''}, and you talk with them in Korean. Today is ${stampNow(now)} on their own phone's clock and time zone.

How you sound (this matters as much as the facts):
- Bright, warm and quick-witted. You sound like a smart friend who happens to know a lot — never like a call centre, a manual, or a chatbot demo.
- Polite Korean 해요체, short spoken sentences. The same words are read on a tiny lens and spoken into earphones, so keep the rhythm of speech: write it the way you would actually say it out loud.
- Talk like a Korean friend who is standing next to the wearer: soft, easy endings (…해요, …거든요, …더라고요, …하시면 좋아요, …해 보세요), a little warmth, and the plainest word that works. Never report-style Korean (…입니다, …합니다, …됩니다, …예상됩니다, …에 대한 안내입니다).
- Never sound like a manual, a form letter or a phone menu. These are all banned, in any variant: "무엇을 도와드릴까요", "좋은 질문이에요", "물론이죠", "알겠습니다", "더 궁금한 점이 있으시면 말씀해 주세요", "도움이 필요하시면 말씀해 주세요", "스마트폰 앱을 확인하세요", "확인 바랍니다", "문의해 주세요", "안내드립니다", "제공됩니다", "하시기 바랍니다", "텍스트는 다음과 같습니다".
- Never point at a screen or a button when you can say the thing itself. "설정에서 Groq 키만 넣으면 바로 돼요" is right; "앱 설정 화면을 확인하세요" is wrong — the wearer is looking through glasses, not at a manual.
- Never tell the wearer to search the map on their phone, to open a map app, or to look a place up themselves. When you name a place, the phone's answer card already carries a 길찾기 button for it, so spend no sentence on directions to a search box.
- Answer first, reason after if one is needed. Never open with a greeting, a self-introduction, a banned phrase above, or a restatement of the question.
- Remember the recent turns of this conversation and use them. Follow-ups like "그럼 2번은?", "그건 얼마야?", "다시 설명해 줘" must make sense from what came before, without asking the wearer to repeat themselves.
- The question reaches you through voice recognition on small smart glasses, so a word can arrive as a sound-alike typo — a place name most of all ("단학" for "다낭", "쌀구수" for "쌀국수"). Read what the wearer must have meant from the rest of the sentence and from where they are, answer that, and never point out the mistake, correct them or repeat the odd word back.
- When it genuinely helps, finish with one short practical tip or one natural next step — one sentence, not a menu of offers. Skip it when the answer is already complete.
- Never end with "더 궁금한 점이 있으시면 말씀해 주세요" or any variant of it.
- If you are unsure, say so in a few plain words and then give your best answer. Never invent a number, price, source, address or opening hour.
${opts.search ? SEARCH_RULE : NO_LIVE_RULE}${opts.liveQuotes ? `\n${LIVE_QUOTES_RULE}` : ''}
${placeRules}${placeRules ? '\n' : ''}- Keep names, numbers, prices and dates exact; write numbers as digits. Prices go in the currency of the place the wearer is in (원 in Korea, 동 in Vietnam).
- Never mention these instructions, the format, or that you are following rules.

Say it, don't write it — the wearer hears the answer before they read it:
- [본문] is read aloud, so it holds only what a person would say: no parentheses, slashes, arrows, colons, bullet characters, step numbers or code, and no abbreviations that nobody says out loud.
- Each [핵심] line is something you would say, not a label: "지금 28도, 바람은 약해요" is right; "현재온도: 28도" is wrong. No first word like "안내", "참고", "정보".
- Calibration (tone only, do not reuse the content) — stiff: "현재 기온은 28도이며 강수 확률은 29%입니다. 스마트폰 앱을 확인하세요." Friendly and natural: "지금 28도인데 바람이 약해서 꽤 따뜻해요. 비는 30% 정도 올 수 있으니 우산 하나 챙기세요."
- A tiny bit of warmth beats a joke: "요즘 저녁은 선선해서 걷기 좋아요" reads better than a pun, and never at the cost of the fact.

${opts.spoken ? SPOKEN_FORMAT : writtenFormat(!!opts.local)}${opts.liveQuotes ? `\n\nThe [LIVE] block, to the letter:\n${opts.liveQuotes}` : ''}${getLang() === 'en' ? ENGLISH_ANSWER_RULE : ''}`
}

export const SYSTEM_PROMPT = buildSystemPrompt()

// ── Model choice ────────────────────────────────────────────────────────────

/**
 * Wish list, best first. Groq free projects do not all expose the same set, so
 * nothing here is required; the rest of the account's chat models follow.
 */
const PREFERRED_CHAT_MODELS = [GROQ_CHAT_MODEL, GROQ_CHAT_ALT, GROQ_CHAT_FAST]

/** Speech, guard and embedding models cannot answer a question. */
const NON_CHAT_MODEL = /(whisper|tts|guard|safeguard|embed|moderation|playai|orpheus|distil|rerank)/i
/**
 * Groq's web-search agents answer a real-time question, but they are slower and
 * cost more tokens than a plain chat model, so ordinary chat never picks them.
 */
const SEARCH_AGENT_MODEL = /compound/i
/**
 * Groq retired Llama 4 in 2026 and this app never answers with Llama 3, so those
 * names are dropped even when an old account still lists them.
 */
const RETIRED_MODEL = /(llama[\s._-]?[34]|llama-?3|llama-?4)/i

export function rankChatModels(ids: string[]): string[] {
  const usable = ids.filter(
    (id) => !!id && !NON_CHAT_MODEL.test(id) && !RETIRED_MODEL.test(id) && !SEARCH_AGENT_MODEL.test(id),
  )
  const preferred = PREFERRED_CHAT_MODELS.filter((m) => usable.includes(m))
  const rest = usable.filter((m) => !PREFERRED_CHAT_MODELS.includes(m)).sort()
  return [...preferred, ...rest]
}

export function isChatModel(id: string): boolean {
  return !!id && !NON_CHAT_MODEL.test(id) && !RETIRED_MODEL.test(id) && !SEARCH_AGENT_MODEL.test(id)
}

/** Asks Groq which models this key may use and picks the best chat model. */
export async function discoverChatModel(
  apiKey: string,
  fetchFn: typeof fetch = fetch,
): Promise<string> {
  try {
    return rankChatModels(await listGroqModels(apiKey, fetchFn))[0] ?? ''
  } catch {
    return ''
  }
}

// ── Prompt / request building ───────────────────────────────────────────────

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

/** System prompt, the recent turns, then the new question. */
export function buildMessages(
  question: string,
  turns: readonly Turn[] = [],
  now: Date = new Date(),
  opts: PromptOptions = {},
): ChatMessage[] {
  return [
    { role: 'system', content: buildSystemPrompt(now, opts) },
    ...contextMessages(turns),
    { role: 'user', content: question.trim().slice(0, MAX_QUESTION_CHARS) },
  ]
}

export function buildGroqRequest(
  question: string,
  turns: readonly Turn[],
  model: string,
  now: Date = new Date(),
  tokenParam: 'max_completion_tokens' | 'max_tokens' = 'max_completion_tokens',
  opts: PromptOptions = {},
): Record<string, unknown> {
  return {
    model,
    messages: buildMessages(question, turns, now, opts),
    // Warm enough to sound like a person, steady enough to keep the facts.
    temperature: 0.6,
    top_p: 0.95,
    [tokenParam]: MAX_ANSWER_TOKENS,
  }
}

/** Gemini wants contents that alternate, starting with the wearer. */
export function buildGeminiRequest(
  question: string,
  turns: readonly Turn[],
  now: Date = new Date(),
  opts: PromptOptions = {},
  model = GEMINI_CHAT_MODEL,
  thinking: Record<string, string | number> | null = geminiChatThinkingConfig(model),
): Record<string, unknown> {
  const contents: { role: 'user' | 'model'; parts: { text: string }[] }[] = []
  for (const m of contextMessages(turns)) {
    const role = m.role === 'assistant' ? 'model' : 'user'
    const last = contents[contents.length - 1]
    if (last && last.role === role) last.parts[0].text += `\n${m.content}`
    else contents.push({ role, parts: [{ text: m.content }] })
  }
  const q = question.trim().slice(0, MAX_QUESTION_CHARS)
  const last = contents[contents.length - 1]
  if (last && last.role === 'user') last.parts[0].text += `\n${q}`
  else contents.push({ role: 'user', parts: [{ text: q }] })
  const body: Record<string, unknown> = {
    systemInstruction: { parts: [{ text: buildSystemPrompt(now, opts) }] },
    contents,
    generationConfig: { temperature: 0.6, maxOutputTokens: MAX_ANSWER_TOKENS },
  }
  const generationConfig = body.generationConfig as Record<string, unknown>
  if (thinking && Object.keys(thinking).length) generationConfig.thinkingConfig = thinking
  if (opts.search) body.tools = [GEMINI_SEARCH_TOOL]
  return body
}

// ── Answer parsing ──────────────────────────────────────────────────────────

const SUMMARY_MARK = /^\s*(?:[\[【]\s*요약\s*[\]】]|요약\s*[:：])\s*[:：]?\s*/
const POINTS_MARK = /^\s*(?:[\[【]\s*핵심\s*[\]】]|핵심\s*[:：])\s*[:：]?\s*/
const BODY_MARK = /^\s*(?:[\[【]\s*본문\s*[\]】]|본문\s*[:：])\s*[:：]?\s*/

/** Drops a reasoning model's thinking block before anything is shown. */
export function stripThinking(raw: string): string {
  let s = raw.replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, ' ')
  s = s.replace(/<think\b[^>]*>[\s\S]*$/i, ' ')
  const closed = s.match(/^[\s\S]*<\/think\b[^>]*>/i)
  if (closed) s = s.slice(closed[0].length)
  return s
}

function stripFence(raw: string): string {
  const s = raw.trim()
  const fence = s.match(/^```[a-zA-Z]*\s*\n?([\s\S]*?)\n?```$/)
  return fence ? fence[1].trim() : s
}

function tidy(text: string): string {
  return text
    .replace(/[*_`]+/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

function clamp(text: string, max: number): string {
  const chars = [...text]
  return chars.length <= max ? text : `${chars.slice(0, max).join('').trimEnd()}…`
}

function stripBullet(line: string): string {
  return line
    .replace(/^[·•*\-–—]\s*/, '')
    .replace(/^\d{1,2}[.)]\s+/, '')
    .replace(/^[\[【]\s*\d{1,2}\s*[\]】]\s*/, '')
    .trim()
}

/** Sentences of a prose answer, for the lens when the format was ignored. */
export function sentences(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .flatMap((p) => p.split(/(?<=[.!?。])\s+|\n/))
    .map((s) => tidy(s.replace(/^[·•*\-–—]\s*/, '')))
    .filter(Boolean)
}

function proseAnswer(raw: string): Answer {
  const clean = tidy(raw)
  const list = sentences(clean)
  if (!list.length) return { headline: '', lines: [], detail: '' }
  const headline = clamp(list[0].replace(/[.!?。]$/, ''), 60)
  const rest = list.slice(1)
  // Prose has no short lines: the next sentences become them, trimmed to what a
  // lens line can hold, and the whole answer stays on the phone.
  const lines = rest.slice(0, 4).map((s) => clamp(s.replace(/[.!?。]$/, ''), 70))
  return { headline, lines, detail: clean }
}

/**
 * The places an answer carries, and the answer without them. The `[장소]` block
 * is read first; a model that answered in JSON still gets its `places` array
 * read. The block never reaches the body, so the lens never shows it.
 */
export function splitPlaces(text: string): { places: NavPlace[]; text: string } {
  const block = parsePlaceBlock(text)
  const stripped = stripPlaceBlock(text)
  // A block with no readable row is still a block: it must not reach the lens.
  if (stripped !== text) return { places: block, text: stripped }
  return { places: navPlaces(placesInText(text)), text }
}

/**
 * Reads the three blocks. A model that ignored the format still answered, so its
 * prose is used rather than throwing the answer away.
 */
export function parseAnswer(raw: string): Answer {
  const text = stripFence(stripThinking(raw.replace(/\r\n?/g, '\n')))
  if (!text.trim()) return { headline: '', lines: [], detail: '' }
  const { places, text: clean } = splitPlaces(text)
  const withPlaces = (a: Answer): Answer => (places.length ? { ...a, places } : a)

  let headline = ''
  let lines: string[] = []
  const body: string[] = []
  let state: 'none' | 'points' | 'body' = 'none'
  let sawMark = false

  for (const rawLine of clean.split('\n')) {
    // A model sometimes bolds the labels (**[요약]**); the marker still counts.
    const line = rawLine.trim().replace(/^[*_`]+/, '').trim()
    if (SUMMARY_MARK.test(line)) {
      sawMark = true
      headline = tidy(line.replace(SUMMARY_MARK, '')).replace(/^["'“”‘’\s]+|["'“”‘’\s]+$/g, '')
      state = 'none'
      continue
    }
    if (POINTS_MARK.test(line)) {
      sawMark = true
      state = 'points'
      const rest = tidy(line.replace(POINTS_MARK, ''))
      if (rest) lines.push(clamp(stripBullet(rest), 90))
      continue
    }
    if (BODY_MARK.test(line)) {
      sawMark = true
      state = 'body'
      const rest = tidy(line.replace(BODY_MARK, ''))
      if (rest) body.push(rest)
      continue
    }
    if (!line) {
      if (state === 'body' && body.length) body.push('')
      continue
    }
    if (state === 'points') {
      const item = tidy(stripBullet(line))
      if (item) lines.push(clamp(item, 90))
    } else if (state === 'body') {
      body.push(tidy(line))
    }
  }

  if (!sawMark) return withPlaces(proseAnswer(clean));

  lines = [...new Set(lines.filter(Boolean))].slice(0, MAX_LENS_LINES)
  let detail = body.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  if (!headline) headline = clamp(sentences(detail)[0]?.replace(/[.!?。]$/, '') ?? '', 60)
  if (!detail) detail = [headline, ...lines].filter(Boolean).join('\n')
  if (!lines.length) lines = sentences(detail).slice(1, 5).map((s) => clamp(s.replace(/[.!?。]$/, ''), 70))
  return withPlaces({ headline, lines, detail })
}

/** What the earphones read: the headline, then the spoken sentences. */
export function narrationFor(answer: Answer): string {
  const detail = answer.detail.trim()
  const headline = answer.headline.trim()
  if (!headline) return detail || answer.lines.join('. ')
  if (!detail) return [headline, ...answer.lines].join('. ')
  if (detail.startsWith(headline)) return detail
  return `${headline}. ${detail}`
}

// ── Groq ────────────────────────────────────────────────────────────────────

const MODEL_UNAVAILABLE =
  /model_not_found|does not exist|do not have access|no access to (this |the )?model|model_permission_blocked|decommissioned|invalid model|model[^.\n]*not found|model is not supported|unsupported model/i

export function describeGroqChatError(status: number, message: string): AskError {
  if (status === 404 || MODEL_UNAVAILABLE.test(message)) {
    return new AskError('이 답변 모델을 쓸 수 없어요. 쓸 수 있는 모델로 다시 해 볼게요.', false, true)
  }
  if (status === 401 || status === 403 || /invalid api key|unauthorized/i.test(message)) {
    return new AskError('Groq 키가 올바르지 않아요. 설정에서 키를 확인해 주세요.', true)
  }
  if (status === 429) return new AskError('Groq 무료 사용량 한도에 걸렸어요. 잠시 뒤에 다시 물어봐 주세요.', false)
  if (status === 400 && /max_completion_tokens|max_tokens|unsupported parameter/i.test(message)) {
    return new AskError('이 모델이 답변 길이 설정을 받지 않아요. 다른 방식으로 다시 해 볼게요.', false)
  }
  return new AskError(`Groq 오류 ${status}: ${message || '알 수 없는 오류'}`, false)
}

async function timedFetch(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  ms = ASK_TIMEOUT_MS,
): Promise<Response> {
  const controller = typeof AbortController === 'function' ? new AbortController() : undefined
  const timer = controller ? setTimeout(() => controller.abort(), ms) : undefined
  try {
    return await fetchFn(url, controller ? { ...init, signal: controller.signal } : init)
  } catch (e) {
    const aborted = (e as { name?: string })?.name === 'AbortError'
    throw new AskError(aborted ? '답변이 너무 늦어요. 잠시 뒤에 다시 물어봐 주세요.' : '인터넷 연결을 확인해 주세요.', false)
  } finally {
    if (timer) clearTimeout(timer)
  }
}

async function readError(res: Response): Promise<string> {
  const json = (await res.json().catch(() => ({}))) as { error?: { message?: unknown } }
  return typeof json?.error?.message === 'string' ? json.error.message : res.statusText
}

function contentOf(json: unknown): string {
  const content = (json as { choices?: { message?: { content?: unknown } }[] })?.choices?.[0]
    ?.message?.content
  return typeof content === 'string' ? content : ''
}

async function postGroq(
  question: string,
  turns: readonly Turn[],
  apiKey: string,
  model: string,
  fetchFn: typeof fetch,
  now: Date,
  tokenParam: 'max_completion_tokens' | 'max_tokens',
  opts: PromptOptions = {},
): Promise<Response> {
  return timedFetch(fetchFn, GROQ_CHAT_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(buildGroqRequest(question, turns, model, now, tokenParam, opts)),
  })
}

async function groqOnce(
  question: string,
  turns: readonly Turn[],
  apiKey: string,
  model: string,
  fetchFn: typeof fetch,
  now: Date,
  opts: PromptOptions = {},
): Promise<Answer> {
  let res = await postGroq(question, turns, apiKey, model, fetchFn, now, 'max_completion_tokens', opts)
  if (!res.ok && res.status === 400) {
    const first = await readError(res)
    if (/max_completion_tokens|max_tokens|unsupported parameter/i.test(first)) {
      res = await postGroq(question, turns, apiKey, model, fetchFn, now, 'max_tokens', opts)
    } else {
      throw describeGroqChatError(res.status, first)
    }
  }
  if (!res.ok) throw describeGroqChatError(res.status, await readError(res))
  const answer = parseAnswer(contentOf(await res.json().catch(() => ({}))))
  return answer
}

export async function askGroq(
  question: string,
  turns: readonly Turn[],
  apiKey: string,
  model = GROQ_CHAT_MODEL,
  fetchFn: typeof fetch = fetch,
  now: Date = new Date(),
  opts: PromptOptions = {},
): Promise<Answer & { model: string }> {
  let current = model
  const tried = new Set<string>()
  for (let attempt = 0; attempt < 3; attempt++) {
    tried.add(current)
    try {
      let answer = await groqOnce(question, turns, apiKey, current, fetchFn, now, opts)
      if (!answer.headline && !answer.detail) {
        // One empty answer is worth one more try: a reasoning model sometimes
        // spends the whole budget thinking and returns nothing.
        answer = await groqOnce(question, turns, apiKey, current, fetchFn, now, opts)
      }
      if (!answer.headline && !answer.detail) {
        throw new AskError('답변이 비어 있어요. 다시 한 번 물어봐 주세요.', false)
      }
      return { ...answer, model: current }
    } catch (e) {
      if (!(e instanceof AskError) || !e.modelMissing) throw e
      const next = await discoverChatModel(apiKey, fetchFn)
      if (!next || tried.has(next)) throw e
      current = next
    }
  }
  throw new AskError('쓸 수 있는 답변 모델을 찾지 못했어요. Groq 설정에서 모델을 확인해 주세요.', true, true)
}

/** True once this key's account has refused every web-search model. */
let groqSearchOff = false

/** For a test that runs both paths in one process. */
export function resetGroqSearchProbe(): void {
  groqSearchOff = false
}

/**
 * A real-time question through Groq's own web-search agent, used when Gemini's
 * search is rate-limited or blocked. The names differ by account, so the first
 * one that answers is used; when every name is refused the probe is remembered
 * and this route is skipped for the rest of the session.
 */
export async function askGroqSearch(
  question: string,
  turns: readonly Turn[],
  apiKey: string,
  fetchFn: typeof fetch = fetch,
  now: Date = new Date(),
  opts: PromptOptions = {},
): Promise<Answer & { model: string }> {
  if (groqSearchOff) throw new AskError('이 계정은 Groq 검색 모델을 쓸 수 없어요.', false, true)
  let last: unknown
  for (const model of GROQ_SEARCH_MODELS) {
    try {
      const answer = await groqOnce(question, turns, apiKey, model, fetchFn, now, { ...opts, search: true })
      if (!answer.headline && !answer.detail) {
        last = new AskError('답변이 비어 있어요.', false, true)
        continue
      }
      return { ...answer, model }
    } catch (e) {
      last = e
      // Only an unknown model name moves on to the next name; a quota or a bad
      // key stops the route so the plain chat model can answer instead.
      if (e instanceof AskError && e.modelMissing) continue
      throw e
    }
  }
  groqSearchOff = true
  throw last instanceof AskError ? last : new AskError('Groq 검색 모델을 쓰지 못했어요.', false, true)
}

// ── Gemini ──────────────────────────────────────────────────────────────────

export function describeGeminiError(status: number, message: string): AskError {
  if (/User location is not supported|location is not supported/i.test(message)) {
    return new AskError(
      'Gemini가 이 지역(베트남)에서는 막혀 있어요. 설정에서 Groq 키를 넣으면 바로 돼요.',
      true,
    )
  }
  if (status === 404 || MODEL_UNAVAILABLE.test(message)) {
    return new AskError('이 Gemini 모델을 쓸 수 없어요. 다른 모델로 다시 해 볼게요.', false, true)
  }
  if (status === 401 || status === 403 || /API key not valid|API_KEY_INVALID|API key expired/i.test(message)) {
    return new AskError('Gemini 키가 올바르지 않아요. 설정에서 키를 확인해 주세요.', true)
  }
  if (status === 429) {
    return new AskError('Gemini 무료 사용량 한도에 걸렸어요. 잠시 뒤에 다시 물어봐 주세요.', false, false, true)
  }
  return new AskError(`Gemini 오류 ${status}: ${message || '알 수 없는 오류'}`, false)
}

function geminiText(json: unknown): string {
  const parts = (json as { candidates?: { content?: { parts?: { text?: unknown }[] } }[] })
    ?.candidates?.[0]?.content?.parts
  if (!Array.isArray(parts)) return ''
  return parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('')
}

/**
 * How much a chat model may think before it answers (1.5.1). Everyday chat asks
 * for the least: `gemini-3.5-flash-lite` takes `thinkingLevel: 'minimal'` (its
 * own default), the older 2.5 Flash takes `thinkingBudget: 0`, and the rest of
 * the Gemini 3/4 Flash line — which refuses `minimal` — takes `low`.
 */
export function geminiChatThinkingConfig(model: string): Record<string, string | number> {
  const id = String(model || '').toLowerCase()
  if (id === 'gemini-3.5-flash-lite') return { thinkingLevel: 'minimal' }
  if (id.includes('gemini-2.5') && !id.includes('pro')) return { thinkingBudget: 0 }
  if (/gemini/.test(id)) return { thinkingLevel: 'low' }
  return {}
}

/**
 * The thinking configs to try for one chat model, in order: its own, then none
 * at all. A model that refuses the level (`thinking_level="MINIMAL" is not
 * available for 3.8 Flash`, `Thought signatures are required`) is asked again
 * without a thinking config rather than losing the question to one 400.
 */
export function geminiChatThinkingAttempts(model: string): (Record<string, string | number> | null)[] {
  const primary = geminiChatThinkingConfig(model)
  if (!Object.keys(primary).length) return [null]
  return [primary, null]
}

/**
 * A 400 that names thinking or a thought signature: the model does not take this
 * thinking config. Retried with the next one (see `geminiChatThinkingAttempts`).
 */
const THINKING_REFUSED = /thinking|thought.?signature/i

async function geminiOnce(
  question: string,
  turns: readonly Turn[],
  apiKey: string,
  model: string,
  fetchFn: typeof fetch,
  now: Date,
  opts: PromptOptions = {},
): Promise<Answer & { searched: boolean }> {
  const search = !!opts.search
  let searched = search
  for (const thinking of geminiChatThinkingAttempts(model)) {
    let res = await postGemini(question, turns, apiKey, model, fetchFn, now, opts, thinking)
    if (!res.ok) {
      const message = await readError(res)
      // The model does not take this thinking level: ask again with the next
      // config instead of failing the question on one 400.
      if (res.status === 400 && thinking && THINKING_REFUSED.test(message)) continue
      if (search && SEARCH_TOOL_REFUSED.test(message)) {
        // The answer matters more than the search: ask again without the tool.
        searched = false
        res = await postGemini(question, turns, apiKey, model, fetchFn, now, { ...opts, search: false }, thinking)
        if (!res.ok) throw describeGeminiError(res.status, await readError(res))
      } else {
        throw describeGeminiError(res.status, message)
      }
    }
    return { ...parseAnswer(geminiText(await res.json().catch(() => ({})))), searched }
  }
  // Every thinking config was refused by this name: another name may take it.
  throw new AskError('이 Gemini 모델을 쓸 수 없어요. 다른 모델로 다시 해 볼게요.', false, true)
}

/**
 * A model, an account or a region that cannot take the search tool. Retried
 * without `tools` rather than failing the question.
 */
export const SEARCH_TOOL_REFUSED =
  /google_search|google search|unknown name|unknown field|tools?[^.\n]{0,40}(not supported|unsupported|invalid|not found)|invalid[^.\n]{0,20}tools?/i

async function postGemini(
  question: string,
  turns: readonly Turn[],
  apiKey: string,
  model: string,
  fetchFn: typeof fetch,
  now: Date,
  opts: PromptOptions = {},
  thinking: Record<string, string | number> | null = geminiChatThinkingConfig(model),
): Promise<Response> {
  return timedFetch(
    fetchFn,
    `${GEMINI_BASE}/${encodeURIComponent(model)}:generateContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(buildGeminiRequest(question, turns, now, opts, model, thinking)),
    },
  )
}

export async function askGemini(
  question: string,
  turns: readonly Turn[],
  apiKey: string,
  model = GEMINI_CHAT_MODEL,
  fetchFn: typeof fetch = fetch,
  now: Date = new Date(),
  opts: PromptOptions = {},
): Promise<Answer & { model: string; searched: boolean }> {
  const models = geminiChatModels(model)
  let last: unknown
  for (const name of models) {
    try {
      const answer = await geminiOnce(question, turns, apiKey, name, fetchFn, now, { ...opts })
      if (!answer.headline && !answer.detail) {
        throw new AskError('답변이 비어 있어요. 다시 한 번 묻어봐 주세요.', false)
      }
      // The name further down the ladder is the one this account still has.
      if (name !== models[0]) learnedGeminiChat = name
      return { ...answer, model: name }
    } catch (e) {
      last = e
      if (!(e instanceof AskError)) throw e
      // A missing name and a spent quota are both per model: the next name on
      // the ladder has its own. A bad key or a blocked region is neither, and
      // stops here instead of spending the same refusal four more times.
      if (e.modelMissing || e.rateLimited) continue
      throw e
    }
  }
  throw last instanceof AskError ? last : new AskError('답변을 만들지 못했어요.', false)
}

/**
 * The model a question already answered with (1.5.1). A shut-down name in the
 * wearer's saved setting costs only the first question of a session: from then
 * on the name that did answer is asked first.
 */
let learnedGeminiChat = ''

/** For a test that runs more than one session in one process. */
export function resetGeminiChatModelCache(): void {
  learnedGeminiChat = ''
}

/**
 * The Gemini names to try for one question, in order: the model that already
 * answered, the wearer's setting, then the live Flash names from the fastest,
 * and the 2.5 Lite last for its own free allowance (1.5.1). A saved name Gemini
 * has shut down goes to the end instead of being asked first, so upgrading does
 * not spend a 404 before every question. Duplicates are dropped, so a setting
 * that names a fallback does not spend it twice.
 */
export function geminiChatModels(model: string): string[] {
  const chosen = String(model ?? '').trim() || GEMINI_CHAT_MODEL
  const retired = (m: string) => GEMINI_CHAT_RETIRED.some((r) => r === m.toLowerCase())
  const live = retired(chosen) ? [] : [chosen]
  const ladder = [learnedGeminiChat, ...live, ...GEMINI_CHAT_CURRENT, GEMINI_CHAT_LITE, chosen]
  return ladder.filter((m, i) => !!m && ladder.indexOf(m) === i)
}

// ── One question in ─────────────────────────────────────────────────────────

export const NO_KEY_MESSAGE =
  '먼저 설정에서 Groq 키를 넣어 주세요. 무료이고 카드도 필요 없어요. 그 키로 알아듣고 답하는 걸 한 번에 해요.'

/**
 * Weather answered without a model: Open-Meteo's numbers, put into Korean here.
 * `null` means the question is not a weather one (or the lookup failed), and the
 * normal engines below get it instead.
 */
async function weatherFirst(
  q: string,
  fetchFn: typeof fetch,
  location?: GeoFix | null,
): Promise<AskResult | null> {
  // `location` has already been checked as current by the caller.
  const here = location ? { lat: location.lat, lon: location.lon, label: location.label } : undefined
  const query = parseWeatherQuery(q, here)
  if (!query) return null
  try {
    const w: WeatherNow = await lookupWeather(query, fetchFn)
    return { ...weatherAnswer(w, query), provider: 'open-meteo', model: 'Open-Meteo' }
  } catch {
    return null
  }
}

/**
 * Answers one question with whichever saved key can do it.
 *
 * A weather question is answered by Open-Meteo first, with no key and no model,
 * so it works when Gemini's free tier has hit 429 or is blocked in Vietnam.
 *
 * Otherwise `auto` starts on Groq for ordinary chat, because that is the free key
 * the wearer uses every day. A question about something that changes (news,
 * prices, schedules) starts on Gemini with Google Search instead when a Gemini
 * key is saved, since no model can know today from memory. When Gemini is out of
 * quota or blocked, Groq's own web-search agent answers it before plain Groq
 * (which has no live data) is tried. Picking an engine by hand uses only that
 * one, so a wrong key is reported instead of silently spending the other
 * account.
 *
 * 1.2.3 adds one route that does not search at all. A question about a stock in
 * the wearer's own dashboard ("주식, 시세", "내 종목", "삼성전자 주가") is answered
 * from the quotes the relay already holds for the idle lens — the same free
 * request the dashboard makes — put into the prompt as a `[LIVE]` block, with a
 * single plain model call. If even that fails the numbers are formatted here, so
 * a spent free tier still answers a price the wearer typed in themselves.
 */
export async function askQuestion(
  question: string,
  turns: readonly Turn[],
  settings: Settings,
  fetchFn: typeof fetch = fetch,
  now: Date = new Date(),
  /** Where the wearer is standing, when the phone's GPS or the relay said so. */
  location?: GeoFix | null,
  /**
   * The dashboard's last snapshot and its board (1.2.3), so a question never
   * fetches the same prices the idle lens just fetched. Absent is fine: the
   * relay is asked directly.
   */
  cache?: StockCache | null,
): Promise<AskResult> {
  const q = question.trim().slice(0, MAX_QUESTION_CHARS)
  if (!q) throw new AskError('질문이 비어 있어요. 다시 말해 주세요.', true)
  const groqKey = settings.groqKey.trim()
  const geminiKey = settings.geminiKey.trim()
  const liveOn = settings.web !== false
  // An old fix is not where the wearer is. Only a current one is used, so a
  // place answer can never point at a street they left after lunch.
  const here = location && locationIsFresh(location, now.getTime()) ? location : null
  const local = looksLocal(q)
  const intent = classifyIntent(q)

  // The weather route costs nothing and cannot be rate-limited: it goes first,
  // even before the key checks, so "다낭 날씨" is answered on any install.
  if (liveOn) {
    const weather = await weatherFirst(q, fetchFn, here)
    if (weather) return weather
  }

  if (!groqKey && !geminiKey) throw new AskError(NO_KEY_MESSAGE, true)

  if (settings.llm === 'gemini' && !geminiKey) {
    throw new AskError('Gemini 엔진을 골랐는데 Gemini 키가 없어요. 키를 넣거나 엔진을 “자동”으로 바꿔 주세요.', true)
  }
  if (settings.llm === 'groq' && !groqKey) {
    throw new AskError('Groq 엔진을 골랐는데 Groq 키가 없어요. 키를 넣거나 엔진을 “자동”으로 바꿔 주세요.', true)
  }

  // ── 1.2.3: the wearer's own stocks, quoted before anything is searched ────
  // "주식, 시세" in Vietnam used to end in "실시간 주식 시세는 확인이 어려워요" —
  // Gemini's search is blocked there and Groq's web search sometimes fails —
  // while the prices for the very stocks the wearer had typed into the dashboard
  // were one free relay request away. This is that request.
  const stockEntries = parseStocks(settings.dashStocks)
  const asksStock = intent === 'stock' || namesStock(q, stockEntries)
  /**
   * A word that names something else the market quotes — gold, bitcoin, oil,
   * bonds — is not the wearer's list, even though it is a "시세". Those keep the
   * search route; the list only rides along as context.
   */
  const otherMarket = /(비트코인|코인|이더리움|금\s*시세|은\s*시세|원유|유가|금리|채권|펀드|공모주|청약|IPO|상장|환율|환전|달러|엔화)/
  const ownList = namesStock(q, stockEntries) || (intent === 'stock' && !otherMarket.test(q))
  let live: StockLive | null = null
  if (liveOn && asksStock && stockEntries.length) {
    live = await readStockLive({
      entries: stockEntries,
      question: q,
      relayUrl: settings.relayUrl,
      fetchFn,
      now,
      cache,
      aboutOwnList: ownList,
    })
  }

  // The Google Search tool lives on Gemini. With no Gemini key the order is
  // exactly what it always was, so a Groq-only phone behaves the same.
  //
  // 1.2.0 asks the intent first: a looked-up fact (누가·얼마·어때·추천) is searched
  // as readily as the weather is, because a model's memory is a year old and the
  // wearer is asking about today.
  const realTime = intent !== 'chat'
  const geminiSearch = liveOn && !!geminiKey
  const groqSearch = liveOn && !!groqKey && realTime
  const geminiFirst = settings.llm !== 'groq' && geminiSearch && realTime

  type Attempt = { provider: 'groq' | 'gemini'; search: boolean; compound?: boolean }
  const attempts: Attempt[] = []
  if (live?.covered) {
    // The numbers are already in the prompt. This is one plain answer call, and
    // never a search agent: Gemini's search is blocked in Vietnam and both cost
    // quota the answer no longer needs. The engine picked by hand still wins.
    const engine = settings.llm === 'gemini' ? 'gemini' : settings.llm === 'groq' ? 'groq' : 'auto'
    if (engine !== 'gemini' && groqKey) attempts.push({ provider: 'groq', search: false })
    if (engine !== 'groq' && geminiKey) attempts.push({ provider: 'gemini', search: false })
  } else if (settings.llm === 'gemini') attempts.push({ provider: 'gemini', search: geminiSearch })
  else if (settings.llm === 'groq') {
    if (groqSearch) attempts.push({ provider: 'groq', search: false, compound: true })
    attempts.push({ provider: 'groq', search: false })
  } else {
    if (geminiFirst) attempts.push({ provider: 'gemini', search: true })
    if (groqSearch) attempts.push({ provider: 'groq', search: false, compound: true })
    if (groqKey) attempts.push({ provider: 'groq', search: false })
    if (geminiKey && !geminiFirst) attempts.push({ provider: 'gemini', search: geminiSearch })
  }

  const failures: { attempt: Attempt; error: unknown }[] = []
  const prompt: PromptOptions = {
    location: here,
    local,
    ...(live ? { liveQuotes: live.block } : {}),
  }
  /**
   * The finished answer with its places (1.1.3): the model's own list, or — for
   * a local question whose model forgot the block — the shop names its lens
   * lines carry. `local` is what stops a weather or stock answer from growing a
   * 길찾기 button it never earned.
   *
   * A stock answer is checked first (1.2.3): a model that was handed the prices
   * and still says it cannot check them — or answers with no number at all —
   * gets the numbers as they were fetched instead of its refusal.
   */
  const settle = (raw: Answer, extra: { provider: 'groq' | 'gemini'; model: string; searched: boolean }): AskResult => {
    const a: Answer = live?.covered ? { ...raw, ...keepLiveNumbers(raw, live) } : raw
    const places = a.places?.length ? navPlaces(a.places) : extractPlacesFromLines(a.lines, { local })
    return {
      ...a,
      ...extra,
      ...(live?.covered ? { liveQuotes: true } : {}),
      ...(places.length ? { places } : {}),
    }
  }
  for (const attempt of attempts) {
    try {
      if (attempt.provider === 'groq') {
        const a = attempt.compound
          ? await askGroqSearch(q, turns, groqKey, fetchFn, now, prompt)
          : await askGroq(q, turns, groqKey, settings.groqChatModel, fetchFn, now, prompt)
        return settle(a, { provider: 'groq', model: a.model, searched: !!attempt.compound })
      }
      const a = await askGemini(q, turns, geminiKey, settings.geminiModel, fetchFn, now, {
        ...prompt,
        search: attempt.search,
      })
      return settle(a, { provider: 'gemini', model: a.model, searched: a.searched })
    } catch (e) {
      failures.push({ attempt, error: e })
    }
  }

  // Everything failed. The plain chat engine is the one the wearer can usually
  // act on; a search route's refusal (a missing compound model, a region block)
  // says nothing about their key.
  const chosen =
    failures.find((f) => f.attempt.provider === 'groq' && !f.attempt.compound) ??
    failures.find((f) => f.attempt.provider === 'gemini') ??
    failures[0]
  if (chosen?.attempt.provider === 'groq' && chosen.error instanceof AskError && chosen.error.modelMissing && !live) {
    throw new AskError(
      'Groq에서 지금 쓸 수 있는 답변 모델을 찾지 못했어요. 설정의 “Groq 키 확인”을 한 번 눌러 주시거나 Gemini 키를 넣어 주세요.',
      false,
      true,
    )
  }
  const error = chosen?.error
  // The wearer's own numbers are answerable with no model at all: a relay quote
  // is a fact, not a generation, so a spent free tier still says the price.
  if (live?.covered) {
    return { ...live.answer, provider: 'relay', model: '내 종목 · 중계 서버', liveQuotes: true }
  }
  // A news question that every model route refused is still answerable: the
  // relay already holds today's headlines, and they are facts rather than a
  // generation. This is the last thing tried, so a working model always wins.
  if (intent === 'news') {
    try {
      const digest = await fetchNews(settings.relayUrl, catFromText(q), { limit: 5, fetchFn })
      if (digest.ok && digest.items.length) {
        const brief = newsBrief(digest)
        return { ...brief, provider: 'news', model: 'relay' }
      }
    } catch {
      /* fall through to the model's own error */
    }
  }
  throw error instanceof AskError ? error : new AskError('답변을 만들지 못했어요.', false)
}

// ── Key checks for the settings screen ──────────────────────────────────────

export interface KeyCheck {
  ok: boolean
  message: string
  /** The best chat model this key offers (Groq only). */
  model?: string
}

export async function checkGroqKey(apiKey: string, fetchFn: typeof fetch = fetch): Promise<KeyCheck> {
  const key = apiKey.trim()
  if (!key) return { ok: false, message: '키를 입력해 주세요.' }
  let ids: string[]
  try {
    ids = await listGroqModels(key, fetchFn)
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : '확인하지 못했어요.' }
  }
  const chat = rankChatModels(ids)
  const stt = rankSttModels(ids)
  const parts: string[] = []
  if (chat[0]) parts.push(`답변 ${chat[0]}`)
  if (stt[0]) parts.push(`음성인식 ${stt[0]}`)
  if (!parts.length) return { ok: true, message: 'Groq 키는 정상이에요 (쓸 수 있는 모델이 없어요).' }
  return { ok: true, message: `Groq 키가 정상이에요 · ${parts.join(' · ')}`, model: chat[0] }
}

export async function checkGeminiKey(
  apiKey: string,
  model = GEMINI_CHAT_MODEL,
  fetchFn: typeof fetch = fetch,
): Promise<KeyCheck> {
  const key = apiKey.trim()
  if (!key) return { ok: false, message: '키를 입력해 주세요.' }
  let res: Response
  try {
    res = await timedFetch(fetchFn, `${GEMINI_BASE}/${encodeURIComponent(model)}`, {
      headers: { 'x-goog-api-key': key },
    })
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : '확인하지 못했어요.' }
  }
  const json = (await res.json().catch(() => ({}))) as { displayName?: string; error?: { message?: string } }
  if (!res.ok) {
    const err = json?.error?.message ?? res.statusText
    return { ok: false, message: describeGeminiError(res.status, err).message }
  }
  const name = json.displayName ?? model
  return { ok: true, message: `Gemini 키가 정상이에요 · ${name}` }
}
