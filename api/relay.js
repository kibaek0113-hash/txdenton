'use strict';

/**
 * txdenton relay — a zero-dependency Vercel Serverless Function.
 *
 *   이븐 G2 안경 앱(WebView)과 MacroDroid(안드로이드 자동화) 사이를 잇는
 *   작은 상태 저장소입니다. npm 패키지가 하나도 필요 없어서 저장소를 Vercel에
 *   그대로 올리면 바로 동작합니다.
 *
 *   흐름
 *     1) 안경에서 "이게 뭐야" → 앱이 GET/POST ?action=arm&token=...&seconds=120
 *     2) MacroDroid 가 GET ?action=poll&token=... 을 돌리다가 본문이 "1" 이면
 *        카메라로 사진을 찍어 POST ?action=photo&token=... 로 올림
 *     3) 앱이 GET ?action=photo&token=...&consume=1 로 사진을 받아 렌즈에 표시
 *
 *   저장소
 *     - 환경변수 UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN
 *       (또는 Vercel KV 방식인 KV_REST_API_URL + KV_REST_API_TOKEN) 이 있으면
 *       Upstash/Vercel KV REST 로 저장 → 여러 인스턴스 사이에서도 상태가 유지됨.
 *     - 없으면 프로세스 메모리 + /tmp/txdenton-relay-<hash>.json 으로 저장.
 *       바로 써 보기에는 충분하지만, 서버리스 인스턴스가 바뀌면(콜드 스타트)
 *       상태가 사라질 수 있으니 실제 사용에는 KV 연결을 권장.
 *
 *   모든 상태는 token 별로 따로 저장됩니다(token 이 곧 방 이름).
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SERVICE = 'txdenton-relay';
const VERSION = '1.6.1';

const MAX_PHOTO_BYTES = 4 * 1024 * 1024; // 4MB (Vercel 요청 본문 한도 4.5MB)
const PHOTO_TTL_SECONDS = 180;
const DEFAULT_ARM_SECONDS = 120;
const MAX_ARM_SECONDS = 900;
const MIN_TOKEN_LENGTH = 6;
const MAX_TOKEN_LENGTH = 200;

/* 📈 시세 (1.1.0) — 대기 화면 대쉬보드가 읽는 값 */
const QUOTE_TTL_SECONDS = 60;
const QUOTE_FETCH_TIMEOUT_MS = 7000;

/* 📰 뉴스 (1.2.0) — Even News 가 읽는 구글 뉴스 한국판 RSS.
   RSS 는 CORS 를 열어 주지 않아 안경 앱(WebView)이 직접 부를 수 없다. 여기서
   받아 JSON 으로 바꿔 준다(키 없음·무료). */
const NEWS_TTL_SECONDS = 300;
/** 캐시가 지나도 구글 뉴스가 잠깐 죽었을 때는 이만큼은 되살려 준다. */
const NEWS_KEEP_SECONDS = 6 * 60 * 60;
const NEWS_FETCH_TIMEOUT_MS = 8000;
const NEWS_DEFAULT_LIMIT = 10;
const NEWS_MAX_LIMIT = 20;
/** 한 기사에 붙는 요약 줄 수(안경 3줄). */
const NEWS_SUMMARY_LINES = 3;
/** 관련 헤드라인이 없는 기사에 붙일 때 검색어로 쓸 낱말 수. */
const NEWS_SEARCH_TOKENS = 4;
const NEWS_SEARCH_TIMEOUT_MS = 6000;
/**
 * 카테고리 → 구글 뉴스 피드 경로. `hl=ko&gl=KR&ceid=KR:ko` 는 한국판.
 * 토픽 피드는 302 로 `/rss/topics/...` 로 넘어가는데, fetch 가 알아서 따라간다.
 */
const NEWS_CATS = {
  top: { label: '주요 속보', path: '/rss?hl=ko&gl=KR&ceid=KR:ko' },
  economy: { label: '경제·증시', path: '/rss/headlines/section/topic/BUSINESS?hl=ko&gl=KR&ceid=KR:ko' },
  tech: { label: 'IT·테크', path: '/rss/headlines/section/topic/TECHNOLOGY?hl=ko&gl=KR&ceid=KR:ko' },
  society: { label: '사회', path: '/rss/headlines/section/topic/NATION?hl=ko&gl=KR&ceid=KR:ko' },
};
/** 기본 종목: 삼성전자 · HLB · 엔비디아 · 코스피 (이름은 렌즈에 한국어로). */
const DEFAULT_SYMBOLS = ['005930.KS', '028300.KQ', 'NVDA', '^KS11'];
const MAX_SYMBOLS = 8;
const SYMBOL_PATTERN = /^[A-Z0-9.^=-]{1,15}$/;
const SYMBOL_LABELS = {
  '005930.KS': '삼성전자',
  '000660.KS': 'SK하이닉스',
  '005380.KS': '현대차',
  '028300.KQ': 'HLB',
  'NVDA': '엔비디아',
  'AAPL': '애플',
  'TSLA': '테슬라',
  'MSFT': '마이크로소프트',
  'GOOGL': '구글',
  '^KS11': '코스피',
  '^KQ11': '코스닥',
  '^IXIC': '나스닥',
  '^GSPC': 'S&P500',
  '^DJI': '다우',
};

/**
 * 1.1.1: what the wearer typed → the symbol Yahoo knows, so `삼성전자` or a bare
 * `005930` is enough (the app sends resolved symbols; this keeps an older or
 * hand-made request working too). Keys are matched after removing spaces and
 * upper-casing, so `nvidia` and `NVDA` land together.
 */
const SYMBOL_ALIASES = {
  삼성전자: '005930.KS',
  삼성: '005930.KS',
  SK하이닉스: '000660.KS',
  하이닉스: '000660.KS',
  현대차: '005380.KS',
  현대자동차: '005380.KS',
  기아: '000270.KS',
  기아차: '000270.KS',
  카카오: '035720.KS',
  네이버: '035420.KS',
  NAVER: '035420.KS',
  LG에너지솔루션: '373220.KS',
  삼성바이오로직스: '207940.KS',
  삼성바이오: '207940.KS',
  셀트리온: '068270.KS',
  포스코: '005490.KS',
  POSCO홀딩스: '005490.KS',
  삼성SDI: '006400.KS',
  LG화학: '051910.KS',
  현대모비스: '012330.KS',
  HLB: '028300.KQ',
  에이치엘비: '028300.KQ',
  에코프로: '086520.KQ',
  에코프로비엠: '247540.KQ',
  알테오젠: '196170.KQ',
  코스피: '^KS11',
  KOSPI: '^KS11',
  코스닥: '^KQ11',
  KOSDAQ: '^KQ11',
  나스닥: '^IXIC',
  NASDAQ: '^IXIC',
  'S&P500': '^GSPC',
  'S&P': '^GSPC',
  다우: '^DJI',
  다우존스: '^DJI',
  엔비디아: 'NVDA',
  NVIDIA: 'NVDA',
  테슬라: 'TSLA',
  TESLA: 'TSLA',
  애플: 'AAPL',
  APPLE: 'AAPL',
  마이크로소프트: 'MSFT',
  MICROSOFT: 'MSFT',
  구글: 'GOOGL',
  알파벳: 'GOOGL',
  GOOGLE: 'GOOGL',
  아마존: 'AMZN',
  AMAZON: 'AMZN',
  메타: 'META',
  페이스북: 'META',
  인텔: 'INTC',
  INTEL: 'INTC',
  브로드컴: 'AVGO',
  팔란티어: 'PLTR',
  넷플릭스: 'NFLX',
};

/** `삼성전자` → `005930.KS`, `005930` → `005930.KS`, `nvda` → `NVDA`. */
function resolveSymbol(raw) {
  const text = String(raw === null || raw === undefined ? '' : raw)
    .trim()
    .replace(/\s+/g, '');
  if (!text) return '';
  const key = text.toUpperCase();
  const alias = SYMBOL_ALIASES[key];
  if (alias) return alias;
  // A bare six-digit KRX code: KOSPI first, KOSDAQ when Yahoo has no such KOSPI
  // stock (see fetchYahooQuote).
  if (/^\d{6}$/.test(key)) return `${key}.KS`;
  return key;
}

/* 📍 지금 있는 곳 (1.1.2) — 폰(MacroDroid)이 올린 GPS 좌표 → 안경 앱 */
/** 하루면 충분하다: 하루 지난 좌표는 지금 있는 곳이 아니다. */
const LOCATION_TTL_SECONDS = 24 * 60 * 60;
const MAX_LOCATION_BYTES = 4 * 1024;
const MAX_LABEL_LENGTH = 80;

/* 💬 중요 알림 (1.1.0) — MacroDroid → 여기 → 안경 */
const NOTIFY_TTL_SECONDS = 120;
const MAX_NOTIFY_QUEUE = 5;
const MAX_NOTIFY_BYTES = 16 * 1024;
const MAX_NOTIFY_TITLE = 160;
const MAX_NOTIFY_TEXT = 900;
const MAX_NOTIFY_APP = 40;

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Relay-Token',
  'Access-Control-Max-Age': '86400',
  'Access-Control-Expose-Headers': 'Content-Type, Content-Length, X-Relay-Store, X-Quote-Cache',
};

/* ------------------------------------------------------------------ utils */

function sha(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex').slice(0, 16);
}

const TRUTHY = new Set(['1', 'true', 'yes', 'on', 'y']);

function flag(url, name) {
  const v = url.searchParams.get(name);
  return v !== null && TRUTHY.has(String(v).toLowerCase());
}

function clampInt(value, min, max, fallback) {
  const n = Number.parseInt(String(value === null || value === undefined ? '' : value), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function round(value, digits) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function yahooBase() {
  return String(process.env.TXDENTON_YAHOO_BASE || 'https://query1.finance.yahoo.com').replace(/\/+$/, '');
}

function fxBase() {
  return String(process.env.TXDENTON_FX_BASE || 'https://open.er-api.com').replace(/\/+$/, '');
}

function sniffMime(buf, fallback) {
  if (buf && buf.length >= 12) {
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
    if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
    if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return 'image/gif';
  }
  return fallback || 'image/jpeg';
}

function safeMime(value) {
  const m = String(value || '').split(';')[0].trim().toLowerCase();
  return /^image\/[a-z0-9.+-]+$/.test(m) ? m : '';
}

/* ------------------------------------------------------------- responses */

function setBaseHeaders(res) {
  for (const [k, v] of Object.entries(CORS_HEADERS)) res.setHeader(k, v);
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
}

function sendJson(req, res, status, payload, extra) {
  const body = JSON.stringify(payload);
  for (const [k, v] of Object.entries(extra || {})) res.setHeader(k, v);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(body));
  if (req.method === 'HEAD') res.end();
  else res.end(body);
}

function sendText(req, res, status, body) {
  const text = String(body);
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(text));
  if (req.method === 'HEAD') res.end();
  else res.end(text);
}

function sendBinary(req, res, status, buf, mime) {
  res.statusCode = status;
  res.setHeader('Content-Type', mime || 'application/octet-stream');
  res.setHeader('Content-Length', buf.length);
  if (req.method === 'HEAD') res.end();
  else res.end(buf);
}

function fail(req, res, status, error, message, extra) {
  sendJson(req, res, status, { ok: false, error, message }, extra);
}

/* --------------------------------------------------------------- storage */

function resolveKv() {
  const url = String(process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '').trim();
  const token = String(process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '').trim();
  if (!url || !token) return null;
  return { url: url.replace(/\/+$/, ''), token };
}

async function kvCommand(cfg, args) {
  const res = await fetch(cfg.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
    // KV 응답이 몇 초 늦어도 창(120초) 안에서는 문제없지만, 무한 대기는 막는다.
    signal: AbortSignal.timeout(8000),
  });
  const raw = await res.text();
  let data = null;
  try {
    data = raw ? JSON.parse(raw) : null;
  } catch {
    data = null;
  }
  if (!res.ok || (data && data.error)) {
    const detail = data && data.error ? data.error : String(raw).slice(0, 160);
    const err = new Error(`kv ${args[0]} ${res.status}: ${detail}`);
    err.kv = true;
    throw err;
  }
  return data ? data.result : null;
}

/* ------------------------------ in-memory + /tmp fallback (no KV needed) */

const LOCAL = new Map();
const TMP_DIR = process.env.TXDENTON_RELAY_TMP || os.tmpdir();
/** 1.1.0: the quote cache and the notification queues, for a relay with no KV. */
const LOCAL_QUOTES = new Map();
const LOCAL_NOTIFY = new Map();
/** 1.2.0: 카테고리별 뉴스 캐시(메모리, 5분 신선도). */
const LOCAL_NEWS = new Map();

function localFile(token) {
  return path.join(TMP_DIR, `txdenton-relay-${sha(token)}.json`);
}

function pruneLocal() {
  const now = Date.now();
  for (const [key, entry] of LOCAL) {
    const armedAlive = Number(entry.armed) > now;
    const photoAlive = entry.photo && Number(entry.photo.expiresAt) > now;
    const locationAlive = entry.location && Number(entry.location.expiresAt) > now;
    if (!armedAlive && !photoAlive && !locationAlive) LOCAL.delete(key);
  }
}

function localEntry(token) {
  const key = sha(token);
  const cached = LOCAL.get(key);
  if (cached) return cached;
  const entry = { armed: null, photo: null, location: null };
  try {
    const parsed = JSON.parse(fs.readFileSync(localFile(token), 'utf8'));
    if (parsed && typeof parsed === 'object') {
      const armed = Number(parsed.armed);
      if (Number.isFinite(armed) && armed > 0) entry.armed = armed;
      if (parsed.photo && typeof parsed.photo === 'object') entry.photo = parsed.photo;
      if (parsed.location && typeof parsed.location === 'object') entry.location = parsed.location;
    }
  } catch {
    /* no state yet */
  }
  LOCAL.set(key, entry);
  if (LOCAL.size > 200) pruneLocal();
  return entry;
}

function localSave(token, entry) {
  LOCAL.set(sha(token), entry);
  try {
    fs.writeFileSync(localFile(token), JSON.stringify(entry));
  } catch {
    /* /tmp 읽기 전용이어도 메모리 저장으로 계속 동작 */
  }
}

const localOps = {
  kind: 'local',
  warnings: [],
  async getArmed(token) {
    const entry = localEntry(token);
    const armed = Number(entry.armed);
    if (!armed) return null;
    if (armed <= Date.now()) {
      entry.armed = null;
      localSave(token, entry);
      return null;
    }
    return armed;
  },
  async setArmed(token, expiresAt) {
    const entry = localEntry(token);
    entry.armed = expiresAt;
    localSave(token, entry);
  },
  async clearArmed(token) {
    const entry = localEntry(token);
    if (entry.armed) {
      entry.armed = null;
      localSave(token, entry);
    }
  },
  async getPhoto(token) {
    const entry = localEntry(token);
    const photo = entry.photo;
    if (!photo) return null;
    if (Number(photo.expiresAt) && Number(photo.expiresAt) <= Date.now()) {
      entry.photo = null;
      localSave(token, entry);
      return null;
    }
    return photo;
  },
  async setPhoto(token, photo) {
    const entry = localEntry(token);
    entry.photo = photo;
    localSave(token, entry);
  },
  async clearPhoto(token) {
    const entry = localEntry(token);
    if (entry.photo) {
      entry.photo = null;
      localSave(token, entry);
    }
  },
  // 📈 시세 캐시는 프로세스 메모리에만 둔다(1분이면 충분하고, 디스크에 남길 값이 아니다).
  async getQuote(key) {
    const row = LOCAL_QUOTES.get(key);
    if (!row) return null;
    if (Date.now() - Number(row.at) > QUOTE_TTL_SECONDS * 1000) {
      LOCAL_QUOTES.delete(key);
      return null;
    }
    return row;
  },
  async setQuote(key, row) {
    if (LOCAL_QUOTES.size > 50) LOCAL_QUOTES.clear();
    LOCAL_QUOTES.set(key, row);
  },
  // 📰 뉴스는 공개 헤드라인이라 token 없이 카테고리별로 5분만 재사용한다.
  async getNews(key) {
    const row = LOCAL_NEWS.get(key);
    if (!row) return null;
    if (Date.now() - Number(row.at) > NEWS_KEEP_SECONDS * 1000) {
      LOCAL_NEWS.delete(key);
      return null;
    }
    return row;
  },
  async setNews(key, row) {
    if (LOCAL_NEWS.size > 40) LOCAL_NEWS.clear();
    LOCAL_NEWS.set(key, row);
  },
  // 📍 위치는 좌표 두 개와 이름 하나뿐이라 armed/photo 와 같은 /tmp 파일에 둔다.
  async getLocation(token) {
    const entry = localEntry(token);
    const loc = entry.location;
    if (!loc || typeof loc !== 'object') return null;
    if (Number(loc.expiresAt) <= Date.now()) {
      entry.location = null;
      localSave(token, entry);
      return null;
    }
    return loc;
  },
  async setLocation(token, loc) {
    const entry = localEntry(token);
    entry.location = loc;
    localSave(token, entry);
  },
  // 💬 알림은 120초짜리 메모리 큐. 서버리스 인스턴스가 바뀌면 사라질 수 있다.
  async getNotify(token) {
    const key = sha(token);
    const row = LOCAL_NOTIFY.get(key);
    if (!row || Date.now() - Number(row.at) > NOTIFY_TTL_SECONDS * 1000) {
      LOCAL_NOTIFY.delete(key);
      return [];
    }
    return Array.isArray(row.items) ? row.items : [];
  },
  async setNotify(token, items) {
    const key = sha(token);
    if (!items.length) {
      LOCAL_NOTIFY.delete(key);
      return;
    }
    LOCAL_NOTIFY.set(key, { at: Date.now(), items });
  },
};

/* ------------------------------------------------ Upstash / Vercel KV REST */

function kvOps(cfg) {
  const warnings = [];
  const armedKey = (token) => `txdenton:${sha(token)}:armed`;
  const photoKey = (token) => `txdenton:${sha(token)}:photo`;
  const quoteKey = (key) => `txdenton:quote:${key}`;
  const newsKey = (key) => `txdenton:news:${key}`;
  const notifyKey = (token) => `txdenton:notify:${sha(token)}`;
  // 토큰은 비밀이라 키 이름에도 그대로 쓰지 않는다(다른 action 과 같은 sha).
  const locationKey = (token) => `txdenton:loc:${sha(token)}`;

  async function guard(label, kvCall, fallback) {
    try {
      return await kvCall();
    } catch (err) {
      warnings.push(`${label}: ${err && err.message ? err.message : String(err)}`);
      return fallback();
    }
  }

  return {
    kind: 'kv',
    warnings,
    async getArmed(token) {
      return guard(
        'getArmed',
        async () => {
          const value = await kvCommand(cfg, ['GET', armedKey(token)]);
          const expiresAt = Number(value);
          if (!Number.isFinite(expiresAt) || expiresAt <= 0) return null;
          if (expiresAt <= Date.now()) {
            await kvCommand(cfg, ['DEL', armedKey(token)]);
            return null;
          }
          return expiresAt;
        },
        () => localOps.getArmed(token),
      );
    },
    async setArmed(token, expiresAt) {
      const ttl = Math.max(1, Math.ceil((expiresAt - Date.now()) / 1000));
      return guard(
        'setArmed',
        () => kvCommand(cfg, ['SET', armedKey(token), String(expiresAt), 'EX', ttl]),
        () => localOps.setArmed(token, expiresAt),
      );
    },
    async clearArmed(token) {
      return guard(
        'clearArmed',
        () => kvCommand(cfg, ['DEL', armedKey(token)]),
        () => localOps.clearArmed(token),
      );
    },
    async getPhoto(token) {
      return guard(
        'getPhoto',
        async () => {
          const raw = await kvCommand(cfg, ['GET', photoKey(token)]);
          if (raw === null || raw === undefined) return null;
          let photo = null;
          try {
            photo = typeof raw === 'string' ? JSON.parse(raw) : raw;
          } catch {
            return null;
          }
          if (!photo || typeof photo !== 'object') return null;
          if (Number(photo.expiresAt) && Number(photo.expiresAt) <= Date.now()) return null;
          return photo;
        },
        () => localOps.getPhoto(token),
      );
    },
    async setPhoto(token, photo) {
      const ttl = Math.max(1, Math.ceil((photo.expiresAt - Date.now()) / 1000));
      return guard(
        'setPhoto',
        () => kvCommand(cfg, ['SET', photoKey(token), JSON.stringify(photo), 'EX', ttl]),
        () => localOps.setPhoto(token, photo),
      );
    },
    async clearPhoto(token) {
      return guard(
        'clearPhoto',
        () => kvCommand(cfg, ['DEL', photoKey(token)]),
        () => localOps.clearPhoto(token),
      );
    },
    async getQuote(key) {
      return guard(
        'getQuote',
        async () => {
          const raw = await kvCommand(cfg, ['GET', quoteKey(key)]);
          if (raw === null || raw === undefined) return null;
          let row = null;
          try {
            row = typeof raw === 'string' ? JSON.parse(raw) : raw;
          } catch {
            return null;
          }
          if (!row || typeof row !== 'object') return null;
          if (Date.now() - Number(row.at) > QUOTE_TTL_SECONDS * 1000) return null;
          return row;
        },
        () => localOps.getQuote(key),
      );
    },
    async setQuote(key, row) {
      return guard(
        'setQuote',
        () => kvCommand(cfg, ['SET', quoteKey(key), JSON.stringify(row), 'EX', QUOTE_TTL_SECONDS]),
        () => localOps.setQuote(key, row),
      );
    },
    async getNews(key) {
      return guard(
        'getNews',
        async () => {
          const raw = await kvCommand(cfg, ['GET', newsKey(key)]);
          if (raw === null || raw === undefined) return null;
          let row = null;
          try {
            row = typeof raw === 'string' ? JSON.parse(raw) : raw;
          } catch {
            return null;
          }
          if (!row || typeof row !== 'object') return null;
          return row;
        },
        () => localOps.getNews(key),
      );
    },
    async setNews(key, row) {
      return guard(
        'setNews',
        () =>
          kvCommand(cfg, ['SET', newsKey(key), JSON.stringify(row), 'EX', NEWS_KEEP_SECONDS]),
        () => localOps.setNews(key, row),
      );
    },
    async getLocation(token) {
      return guard(
        'getLocation',
        async () => {
          const raw = await kvCommand(cfg, ['GET', locationKey(token)]);
          if (raw === null || raw === undefined) return null;
          let loc = null;
          try {
            loc = typeof raw === 'string' ? JSON.parse(raw) : raw;
          } catch {
            return null;
          }
          if (!loc || typeof loc !== 'object') return null;
          if (Number(loc.expiresAt) <= Date.now()) return null;
          return loc;
        },
        () => localOps.getLocation(token),
      );
    },
    async setLocation(token, loc) {
      return guard(
        'setLocation',
        () => kvCommand(cfg, ['SET', locationKey(token), JSON.stringify(loc), 'EX', LOCATION_TTL_SECONDS]),
        () => localOps.setLocation(token, loc),
      );
    },
    async getNotify(token) {
      return guard(
        'getNotify',
        async () => {
          const raw = await kvCommand(cfg, ['GET', notifyKey(token)]);
          if (raw === null || raw === undefined) return [];
          let row = null;
          try {
            row = typeof raw === 'string' ? JSON.parse(raw) : raw;
          } catch {
            return [];
          }
          if (!row || typeof row !== 'object') return [];
          if (Date.now() - Number(row.at) > NOTIFY_TTL_SECONDS * 1000) return [];
          return Array.isArray(row.items) ? row.items : [];
        },
        () => localOps.getNotify(token),
      );
    },
    async setNotify(token, items) {
      return guard(
        'setNotify',
        () =>
          items.length
            ? kvCommand(cfg, ['SET', notifyKey(token), JSON.stringify({ at: Date.now(), items }), 'EX', NOTIFY_TTL_SECONDS])
            : kvCommand(cfg, ['DEL', notifyKey(token)]),
        () => localOps.setNotify(token, items),
      );
    },
  };
}

function openStore() {
  const cfg = resolveKv();
  return cfg ? kvOps(cfg) : localOps;
}

/* ---------------------------------------------------------------- request */

function parseUrl(req) {
  // Vercel 이 req.url 을 그대로 주므로 절대 주소로 감싸 파싱한다.
  return new URL(req.url || '/', 'http://relay.local');
}

function tokenFrom(req, url) {
  const fromQuery = url.searchParams.get('token');
  if (fromQuery && fromQuery.trim()) return fromQuery.trim();
  const header = req.headers['x-relay-token'];
  if (typeof header === 'string' && header.trim()) return header.trim();
  const auth = req.headers.authorization;
  if (typeof auth === 'string') {
    const m = /^Bearer\s+(.+)$/i.exec(auth);
    if (m && m[1].trim()) return m[1].trim();
  }
  return '';
}

async function readBody(req, limit) {
  if (req.body !== undefined && req.body !== null) {
    if (Buffer.isBuffer(req.body)) return req.body;
    if (typeof req.body === 'string') return Buffer.from(req.body);
    if (typeof req.body === 'object') return Buffer.from(JSON.stringify(req.body));
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > limit) {
      const err = new Error('payload_too_large');
      err.status = 413;
      throw err;
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

async function readJson(req, limit) {
  const buf = await readBody(req, limit);
  if (!buf.length) return null;
  try {
    const parsed = JSON.parse(buf.toString('utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function boundaryOf(contentType) {
  const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(String(contentType || ''));
  return m ? (m[1] || m[2] || '').trim() : '';
}

/** 아주 작은 multipart/form-data 파서 (사진 한 장 + 짧은 필드용). */
function parseMultipart(buf, boundary) {
  const parts = [];
  if (!boundary) return parts;
  const delimiter = Buffer.from(`--${boundary}`);
  let cursor = buf.indexOf(delimiter);
  if (cursor < 0) return parts;
  while (cursor >= 0) {
    let start = cursor + delimiter.length;
    if (buf.slice(start, start + 2).toString('latin1') === '--') break;
    if (buf.slice(start, start + 2).toString('latin1') === '\r\n') start += 2;
    const next = buf.indexOf(delimiter, start);
    if (next < 0) break;
    let end = next;
    if (end >= 2 && buf.slice(end - 2, end).toString('latin1') === '\r\n') end -= 2;
    const part = buf.slice(start, end);
    const headerEnd = part.indexOf('\r\n\r\n');
    if (headerEnd >= 0) {
      const headers = part.slice(0, headerEnd).toString('utf8');
      const body = part.slice(headerEnd + 4);
      parts.push({ headers, body });
    }
    cursor = next;
  }
  return parts;
}

function dispositionName(headers) {
  const m = /name="([^"]*)"/i.exec(headers);
  return m ? m[1] : '';
}

function dispositionFilename(headers) {
  const m = /filename="([^"]*)"/i.exec(headers);
  return m ? m[1] : '';
}

function partContentType(headers) {
  const m = /content-type:\s*([^\r\n]+)/i.exec(headers);
  return m ? m[1].trim() : '';
}

/** base64 / data URL 문자열 → { mime, buffer, dataUrl } */
function decodeImageText(value, fallbackMime) {
  if (typeof value !== 'string') return null;
  let text = value.trim();
  if (!text) return null;
  let mime = fallbackMime || '';
  const dataUrl = /^data:([^;,]+)?(?:;[^,]*)?,/i.exec(text);
  if (dataUrl) {
    mime = safeMime(dataUrl[1]) || mime;
    text = text.slice(dataUrl[0].length);
  }
  const clean = text.replace(/\s+/g, '');
  if (!clean || !/^[A-Za-z0-9+/=_-]+$/.test(clean)) return null;
  const buf = Buffer.from(clean.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  if (!buf.length) return null;
  return { mime: sniffMime(buf, mime), buffer: buf };
}

/**
 * 요청 본문을 사진 한 장으로 해석한다.
 * 지원: 원시 바이너리(image/jpeg, image/png …), JSON { imageBase64 | image | dataUrl | photo },
 *       multipart/form-data, application/x-www-form-urlencoded
 */
function extractImage(req, url, body) {
  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  const fallbackMime = safeMime(contentType) || (url.searchParams.get('mime') || '');

  if (contentType.includes('application/json') || contentType.includes('text/plain')) {
    let parsed = null;
    try {
      parsed = JSON.parse(body.toString('utf8'));
    } catch {
      parsed = null;
    }
    if (parsed && typeof parsed === 'object') {
      const value = parsed.imageBase64 || parsed.image || parsed.dataUrl || parsed.photo || parsed.base64;
      const decoded = decodeImageText(value, fallbackMime);
      if (!decoded) return { error: 'imageBase64 (base64 문자열) 가 필요합니다.' };
      return decoded;
    }
    // JSON 이 아니라 평범한 base64 문자열 본문도 받아 준다.
    const decoded = decodeImageText(body.toString('utf8'), fallbackMime);
    if (decoded) return decoded;
    // content-type 만 잘못 붙은 원본 이미지도 받아 준다.
    if (sniffMime(body, '') && body.length) return { mime: sniffMime(body, fallbackMime), buffer: body };
    return { error: '본문을 JSON { imageBase64 } 또는 base64 문자열로 보내 주세요.' };
  }

  if (contentType.includes('multipart/form-data')) {
    const boundary = boundaryOf(req.headers['content-type']);
    const parts = parseMultipart(body, boundary);
    if (!parts.length) return { error: 'multipart 본문에서 사진을 찾지 못했습니다.' };
    const preferred = parts.find((p) => dispositionFilename(p.headers) || safeMime(partContentType(p.headers)));
    const field = parts.find((p) => ['imagebase64', 'image', 'photo', 'file', 'dataurl'].includes(dispositionName(p.headers).toLowerCase()));
    const chosen = preferred || field || parts[0];
    if (chosen && chosen.body.length) {
      if (!dispositionFilename(chosen.headers) && !safeMime(partContentType(chosen.headers))) {
        const decoded = decodeImageText(chosen.body.toString('utf8'), fallbackMime);
        if (decoded) return decoded;
      }
      const mime = sniffMime(chosen.body, safeMime(partContentType(chosen.headers)) || fallbackMime);
      return { mime, buffer: chosen.body };
    }
    return { error: 'multipart 본문이 비어 있습니다.' };
  }

  if (contentType.includes('application/x-www-form-urlencoded')) {
    const params = new URLSearchParams(body.toString('utf8'));
    const value = params.get('imageBase64') || params.get('image') || params.get('dataUrl');
    const decoded = decodeImageText(value, fallbackMime);
    if (decoded) return decoded;
    // type 만 urlencoded 로 붙은 원본 이미지도 받아 준다.
    if (body.length && sniffMime(body, '')) return { mime: sniffMime(body, fallbackMime), buffer: body };
    return { error: 'imageBase64 필드가 필요합니다.' };
  }

  if (!body.length) return { error: '사진 본문이 비어 있습니다.' };
  return { mime: sniffMime(body, fallbackMime), buffer: body };
}

/* ---------------------------------------------------------------- actions */

async function handleHealth(req, res, store) {
  sendJson(
    req,
    res,
    200,
    {
      ok: true,
      service: SERVICE,
      kv: store.kind === 'kv',
      store: store.kind,
      version: VERSION,
      limits: {
        maxPhotoBytes: MAX_PHOTO_BYTES,
        photoTtlSeconds: PHOTO_TTL_SECONDS,
        defaultArmSeconds: DEFAULT_ARM_SECONDS,
        quoteTtlSeconds: QUOTE_TTL_SECONDS,
        notifyTtlSeconds: NOTIFY_TTL_SECONDS,
        locationTtlSeconds: LOCATION_TTL_SECONDS,
        // 이 값이 있으면 news 액션이 있다는 뜻 — 앱의 “중계 확인”이 이걸 본다.
        newsTtlSeconds: NEWS_TTL_SECONDS,
        newsCats: Object.keys(NEWS_CATS),
        // 1.3.0: 위젯이 있는 빌드인지 확인하는 값.
        widgetSeconds: WIDGET_CACHE_SECONDS,
        widgetWeatherTtlSeconds: WIDGET_WEATHER_TTL_SECONDS,
        // 1.4.0: 버스·지하철 실시간 도착(Even Transit)이 있는 빌드인지 확인하는 값.
        transitTtlSeconds: TRANSIT_TTL_SECONDS,
        transitMaxArrivals: TRANSIT_MAX_ARRIVALS,
        // 1.5.0: 국내 동네 가게 이름 찾기(Even Navi 1.1.1)가 있는 빌드인지 확인하는 값.
        placeTtlSeconds: PLACE_TTL_SECONDS,
        placeMaxLimit: PLACE_MAX_LIMIT,
        // 1.6.0: 티맵 보행자 경로(Even Navi 1.1.3)가 있는 빌드인지 확인하는 값.
        walkTtlSeconds: WALK_TTL_SECONDS,
        walkProvider: tmapAppKey() ? 'tmap' : 'none',
      },
      now: new Date().toISOString(),
    },
    { 'X-Relay-Store': store.kind },
  );
}

async function handleArm(req, res, store, token, url) {
  const bodyNote = await readJson(req, 8 * 1024).catch(() => null);
  const wanted = url.searchParams.get('seconds') || url.searchParams.get('ttl') || (bodyNote && bodyNote.seconds);
  const seconds = clampInt(wanted, 5, MAX_ARM_SECONDS, DEFAULT_ARM_SECONDS);
  const expiresAt = Date.now() + seconds * 1000;
  await store.setArmed(token, expiresAt);
  sendJson(
    req,
    res,
    200,
    { ok: true, armed: 1, expiresAt, seconds, store: store.kind },
    { 'X-Relay-Store': store.kind },
  );
}

async function handleDisarm(req, res, store, token) {
  await store.clearArmed(token);
  sendJson(req, res, 200, { ok: true, armed: 0, store: store.kind }, { 'X-Relay-Store': store.kind });
}

async function handlePoll(req, res, store, token, url) {
  const armedUntil = await store.getArmed(token);
  const armed = armedUntil !== null;
  const format = String(url.searchParams.get('format') || '').trim().toLowerCase();
  const wantJson = format === 'json' || format === '1' || flag(url, 'json');
  if (!wantJson) {
    sendText(req, res, 200, armed ? '1' : '0');
    return;
  }
  const photo = await store.getPhoto(token);
  sendJson(
    req,
    res,
    200,
    {
      ok: true,
      armed,
      hasPhoto: photo !== null,
      expiresAt: armed ? armedUntil : null,
      remainingMs: armed ? Math.max(0, armedUntil - Date.now()) : 0,
      store: store.kind,
    },
    { 'X-Relay-Store': store.kind },
  );
}

async function handlePhotoPost(req, res, store, token, url) {
  let body;
  try {
    body = await readBody(req, MAX_PHOTO_BYTES + 64 * 1024);
  } catch (err) {
    if (err && err.status === 413) {
      fail(req, res, 413, 'photo_too_large', `사진은 ${Math.round(MAX_PHOTO_BYTES / (1024 * 1024))}MB 까지입니다.`);
      return;
    }
    throw err;
  }

  const armedUntil = await store.getArmed(token);
  const forced = flag(url, 'force');
  if (armedUntil === null && !forced) {
    fail(req, res, 409, 'not_armed', '먼저 ?action=arm 으로 사진 대기 상태를 켜 주세요. (강제로 올리려면 &force=1)');
    return;
  }

  const image = extractImage(req, url, body);
  if (!image || image.error) {
    fail(req, res, 400, 'bad_photo', (image && image.error) || '사진을 읽지 못했습니다.');
    return;
  }
  if (image.buffer.length > MAX_PHOTO_BYTES) {
    fail(req, res, 413, 'photo_too_large', `사진은 ${Math.round(MAX_PHOTO_BYTES / (1024 * 1024))}MB 까지입니다.`);
    return;
  }

  const mime = image.mime || 'image/jpeg';
  const createdAt = new Date().toISOString();
  const photo = {
    dataUrl: `data:${mime};base64,${image.buffer.toString('base64')}`,
    mime,
    size: image.buffer.length,
    createdAt,
    expiresAt: Date.now() + PHOTO_TTL_SECONDS * 1000,
  };

  await store.setPhoto(token, photo);
  await store.clearArmed(token);

  sendJson(
    req,
    res,
    200,
    {
      ok: true,
      hasPhoto: true,
      size: photo.size,
      mime,
      createdAt,
      expiresAt: photo.expiresAt,
      store: store.kind,
      ...(store.warnings.length ? { warnings: store.warnings.slice() } : {}),
    },
    { 'X-Relay-Store': store.kind },
  );
}

async function handlePhotoGet(req, res, store, token, url) {
  const photo = await store.getPhoto(token);
  const consume = flag(url, 'consume');
  if (!photo) {
    sendJson(req, res, 200, { ok: true, hasPhoto: false }, { 'X-Relay-Store': store.kind });
    return;
  }

  if (flag(url, 'raw')) {
    const base64 = String(photo.dataUrl).replace(/^data:[^,]*,/, '');
    const buf = Buffer.from(base64, 'base64');
    if (consume) await store.clearPhoto(token);
    sendBinary(req, res, 200, buf, photo.mime || 'image/jpeg');
    return;
  }

  const payload = {
    ok: true,
    hasPhoto: true,
    dataUrl: photo.dataUrl,
    mime: photo.mime || 'image/jpeg',
    size: photo.size || 0,
    createdAt: photo.createdAt || null,
    expiresAt: photo.expiresAt || null,
    ageMs: photo.createdAt ? Math.max(0, Date.now() - Date.parse(photo.createdAt)) : null,
    store: store.kind,
  };
  if (consume) await store.clearPhoto(token);
  sendJson(req, res, 200, payload, { 'X-Relay-Store': store.kind });
}

/* ------------------------------------------------------- 📈 시세 (quotes) */

/**
 * `?symbols=` → symbols. Empty means the four the dashboard starts with
 * (삼성전자 · HLB · 엔비디아 · 코스피). Up to MAX_SYMBOLS, deduplicated.
 */
function parseSymbols(raw) {
  const requested = String(raw === null || raw === undefined ? '' : raw).trim();
  const list = requested
    ? requested
        .split(/[\s,]+/)
        .filter(Boolean)
        .map((s) => resolveSymbol(s))
    : DEFAULT_SYMBOLS.slice();
  const symbols = [];
  const seen = new Set();
  for (const symbol of list) {
    if (!SYMBOL_PATTERN.test(symbol)) {
      return { error: 'bad_symbol', message: `symbol 형식이 올바르지 않습니다: ${symbol}` };
    }
    if (seen.has(symbol)) continue;
    seen.add(symbol);
    symbols.push(symbol);
  }
  if (!symbols.length) return { error: 'bad_symbol', message: 'symbol 이 필요합니다.' };
  if (symbols.length > MAX_SYMBOLS) {
    return { error: 'too_many_symbols', message: `시세는 한 번에 ${MAX_SYMBOLS}종목까지 볼 수 있어요.` };
  }
  return { symbols };
}

/**
 * One quote from Yahoo's chart endpoint, in the shape the app draws.
 *
 * A bare six-digit code arrives here as `005930.KS`; a KOSDAQ code such as
 * `028300.KS` has no KOSPI stock behind it, so that one is retried as `.KQ`
 * (1.1.1). The answer keeps the symbol that was asked for, so the app's list
 * still matches its own row.
 */
async function fetchYahooQuote(symbol) {
  try {
    return await fetchYahooQuoteAt(symbol, symbol);
  } catch (err) {
    if (!/^\d{6}\.KS$/.test(symbol)) throw err;
    return fetchYahooQuoteAt(symbol.replace(/\.KS$/, '.KQ'), symbol);
  }
}

async function fetchYahooQuoteAt(yahooSymbol, symbol) {
  const url = `${yahooBase()}/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?range=1d&interval=1d`;
  const res = await fetch(url, {
    headers: {
      // Yahoo answers 401 to a request with no browser-like agent.
      'User-Agent': 'Mozilla/5.0 (compatible; txdenton-relay/1.1; +https://txdenton.vercel.app)',
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(QUOTE_FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`yahoo ${res.status}`);
  const data = await res.json();
  const result = data && data.chart && Array.isArray(data.chart.result) ? data.chart.result[0] : null;
  const meta = result && result.meta;
  if (!meta) throw new Error('yahoo empty result');
  const price = Number(meta.regularMarketPrice);
  if (!Number.isFinite(price) || price <= 0) throw new Error('yahoo no price');
  const previous = Number(meta.chartPreviousClose ?? meta.previousClose);
  let change = Number(meta.regularMarketChange);
  if (!Number.isFinite(change)) change = Number.isFinite(previous) && previous > 0 ? price - previous : NaN;
  let changePercent = Number(meta.regularMarketChangePercent);
  if (!Number.isFinite(changePercent)) {
    changePercent = Number.isFinite(previous) && previous > 0 ? ((price - previous) / previous) * 100 : NaN;
  }
  return {
    symbol,
    label:
      SYMBOL_LABELS[symbol] ||
      SYMBOL_LABELS[yahooSymbol] ||
      String(meta.shortName || meta.symbol || symbol).trim() ||
      symbol,
    name: String(meta.longName || meta.shortName || '').trim() || null,
    currency: String(meta.currency || '').toUpperCase() || null,
    price: round(price, 2),
    change: Number.isFinite(change) ? round(change, 4) : null,
    changePercent: Number.isFinite(changePercent) ? round(changePercent, 2) : null,
    marketTime: Number.isFinite(Number(meta.regularMarketTime))
      ? new Date(Number(meta.regularMarketTime) * 1000).toISOString()
      : null,
    ok: true,
  };
}

/**
 * USD/KRW, VND/KRW and (1.4.6) JPY/KRW from exchangerate-api's free endpoint (no
 * key). Queried with KRW as the base: one call gives every number the wearer
 * lives on. The yen is optional — a day the source has no JPY leaves the left
 * box's 엔 line empty rather than failing the whole snapshot.
 */
async function fetchFx() {
  const res = await fetch(`${fxBase()}/v6/latest/KRW`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(QUOTE_FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`fx ${res.status}`);
  const data = await res.json();
  const rates = data && data.rates;
  const usd = Number(rates && rates.USD);
  const vnd = Number(rates && rates.VND);
  const jpy = Number(rates && rates.JPY);
  if (!Number.isFinite(usd) || !Number.isFinite(vnd) || usd <= 0 || vnd <= 0) {
    throw new Error('fx rates missing');
  }
  return {
    usdKrw: round(1 / usd, 2),
    vndKrw: round(1 / vnd, 4),
    vnd100Krw: round(100 / vnd, 2),
    jpy100Krw: Number.isFinite(jpy) && jpy > 0 ? round(100 / jpy, 2) : null,
    base: 'KRW',
    source: 'open.er-api.com',
    updatedAt: new Date().toISOString(),
  };
}

/**
 * 시세와 환율을 한 번에 받아 60초 캐시에 넣는다. 앱의 `?action=quote` 와
 * 안경 홈 위젯의 `?action=widget` 이 같은 길을 쓴다.
 *
 * payload 가 null 이면 시세도 환율도 하나도 받지 못한 것 — 부르는 쪽이 502 로
 * 답한다(위젯은 그때 지난 성공 값을 그대로 둔다).
 */
async function loadQuoteSnapshot(store, symbols, skipCache) {
  const key = sha(symbols.join(','));
  const now = Date.now();

  if (!skipCache) {
    const cached = await store.getQuote(key);
    if (cached && cached.payload) {
      return { payload: cached.payload, cached: true, ageMs: Math.max(0, now - Number(cached.at)) };
    }
  }

  const [settled, fxResult] = await Promise.all([
    Promise.allSettled(symbols.map((symbol) => fetchYahooQuote(symbol))),
    fetchFx().then(
      (value) => ({ ok: true, value }),
      (err) => ({ ok: false, error: err }),
    ),
  ]);
  const quotes = settled.map((row, index) => {
    if (row.status === 'fulfilled') return row.value;
    const symbol = symbols[index];
    return {
      symbol,
      label: SYMBOL_LABELS[symbol] || symbol,
      currency: null,
      price: null,
      change: null,
      changePercent: null,
      ok: false,
      error: 'quote_unavailable',
    };
  });
  const live = quotes.filter((quote) => quote.ok).length;
  if (!live && !fxResult.ok) {
    return { payload: null, cached: false, ageMs: 0 };
  }

  const payload = {
    ok: true,
    quotes,
    fx: fxResult.ok ? fxResult.value : null,
    updatedAt: new Date().toISOString(),
    cached: false,
    partial: live !== quotes.length || !fxResult.ok,
    ...(fxResult.ok ? {} : { fxError: 'fx_unavailable' }),
    store: store.kind,
  };
  if (live) await store.setQuote(key, { at: now, payload });
  return { payload, cached: false, ageMs: 0 };
}

async function handleQuote(req, res, store, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    fail(req, res, 405, 'method_not_allowed', 'quote 는 GET 으로 호출해 주세요.');
    return;
  }
  const parsed = parseSymbols(url.searchParams.get('symbols'));
  if (parsed.error) {
    fail(req, res, 400, parsed.error, parsed.message);
    return;
  }

  const result = await loadQuoteSnapshot(store, parsed.symbols, flag(url, 'nocache'));
  if (!result.payload) {
    fail(
      req,
      res,
      502,
      'upstream_failed',
      '시세와 환율을 모두 받지 못했어요. 잠시 뒤 다시 시도해 주세요.',
      { 'X-Relay-Store': store.kind },
    );
    return;
  }

  const body = result.cached
    ? { ...result.payload, cached: true, ageMs: result.ageMs }
    : { ...result.payload, cached: false };
  sendJson(req, res, 200, body, {
    'X-Relay-Store': store.kind,
    'X-Quote-Cache': result.cached ? 'hit' : 'miss',
  });
}

/* -------------------------------------------------- 📊 홈 위젯 (widget) */

/**
 * 이븐 홈 대시보드(Dashboard)의 위젯이 5분마다 부르는 줄(1.3.0).
 *
 * Even Hub 위젯은 `widget/layout.json` 에 적은 글자 칸(containerName)에
 * `widget/manifest.json` 의 responseMap 이 가리키는 값을 채운다. 그래서 위젯은
 * 앱 코드를 한 줄도 돌리지 않고, 여기서 만든 한 줄짜리 글자를 그대로 받아 쓴다.
 * 숫자·날짜·날씨 말바꾸기는 모두 이 서버가 한다(위젯은 필드 치환만 한다).
 *
 * 형식은 앱 대쉬보드와 같다 — `삼성전자 55,200 ▼1.3%`, `다낭 맑음 30°`,
 * `달러 1,325원 100동 5.09원` — 그리고 한 줄을 UTF-8 32바이트 안으로 맞춘다
 * (위젯이 첫 화면에서 읽을 수 있는 초기 글자 한도).
 */
const WIDGET_SYMBOLS = ['005930.KS', '028300.KQ', 'NVDA', '^KS11'];
const WIDGET_CACHE_SECONDS = 60;
const WIDGET_WEATHER_TTL_SECONDS = 600;
const WIDGET_WEATHER_TIMEOUT_MS = 6000;
/** 위젯이 보여 주는 곳 — 경민담우님이 머무는 다낭. */
const WIDGET_PLACE = { label: '다낭', lat: 16.0544, lon: 108.2472, timezone: 'Asia/Ho_Chi_Minh' };
/** 하늘은 10분이면 충분하고, Open-Meteo 를 5분마다 깨우지 않는다. */
const LOCAL_WIDGET_WEATHER = new Map();

/** 앱(weather.ts)과 같은 WMO 코드 → 한 낱말. */
const WIDGET_SKY = [
  { codes: [0], short: '맑음' },
  { codes: [1], short: '대체로 맑음' },
  { codes: [2], short: '구름 조금' },
  { codes: [3], short: '흐림' },
  { codes: [45, 48], short: '안개' },
  { codes: [51, 53, 55, 56, 57], short: '이슬비' },
  { codes: [61], short: '약한 비' },
  { codes: [63], short: '비' },
  { codes: [65], short: '강한 비' },
  { codes: [66, 67], short: '어는 비' },
  { codes: [71], short: '약한 눈' },
  { codes: [73], short: '눈' },
  { codes: [75], short: '강한 눈' },
  { codes: [77], short: '눈 알갱이' },
  { codes: [80], short: '약한 소나기' },
  { codes: [81], short: '소나기' },
  { codes: [82], short: '강한 소나기' },
  { codes: [85, 86], short: '눈 소나기' },
  { codes: [95], short: '천둥번개' },
  { codes: [96, 99], short: '뇌우와 우박' },
];

function widgetSky(code) {
  const row = WIDGET_SKY.find((entry) => entry.codes.includes(Number(code)));
  return row ? row.short : '';
}

const KO_WEEKDAY = { Sun: '일', Mon: '월', Tue: '화', Wed: '수', Thu: '목', Fri: '금', Sat: '토' };

/** `12.15 (화)` 와 `11:26` — 다낭 시간(UTC+7)으로. */
function widgetClock(nowMs) {
  const at = new Date(Number.isFinite(nowMs) ? nowMs : Date.now());
  let parts = [];
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone: WIDGET_PLACE.timezone,
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(at);
  } catch {
    parts = [];
  }
  const get = (type) => {
    const row = parts.find((part) => part.type === type);
    return row ? row.value : '';
  };
  const month = Number(get('month'));
  const day = Number(get('day'));
  if (!Number.isFinite(month) || !Number.isFinite(day)) {
    return {
      date: `${at.getUTCMonth() + 1}.${at.getUTCDate()}`,
      time: `${String(at.getUTCHours()).padStart(2, '0')}:${String(at.getUTCMinutes()).padStart(2, '0')}`,
    };
  }
  const weekday = KO_WEEKDAY[get('weekday')] || '';
  const hour = get('hour') === '24' ? '00' : get('hour');
  return {
    date: `${month}.${day}${weekday ? ` (${weekday})` : ''}`,
    time: `${hour}:${get('minute')}`,
  };
}

/** 테스트와 로컬 점검이 진짜 Open-Meteo 대신 자기 서버를 보게 하는 문. */
function weatherBase() {
  return String(process.env.TXDENTON_WEATHER_BASE || 'https://api.open-meteo.com').replace(/\/+$/, '');
}

function widgetWeatherUrl(place = WIDGET_PLACE) {
  return (
    `${weatherBase()}/v1/forecast?latitude=${place.lat}&longitude=${place.lon}` +
    '&current=temperature_2m,relative_humidity_2m,weather_code' +
    '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max' +
    `&timezone=${encodeURIComponent(place.timezone)}&forecast_days=1`
  );
}

function numberOf(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/** 지금 기온과 오늘의 최저·최고·비 확률, 다낭 기준. 10분은 기억한다. */
async function fetchWidgetWeather(nowMs = Date.now(), skipCache = false) {
  const hit = LOCAL_WIDGET_WEATHER.get('danang');
  if (!skipCache && hit && nowMs - Number(hit.at) < WIDGET_WEATHER_TTL_SECONDS * 1000) return hit.value;

  const res = await fetch(widgetWeatherUrl(), {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(WIDGET_WEATHER_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`open-meteo ${res.status}`);
  const data = await res.json();
  const current = data && data.current;
  const daily = data && data.daily;
  const tempC = Number(current && current.temperature_2m);
  if (!Number.isFinite(tempC)) throw new Error('open-meteo empty current');

  const first = (list) => (Array.isArray(list) ? list[0] : undefined);
  const value = {
    place: WIDGET_PLACE.label,
    tempC: Math.round(tempC),
    humidity: Math.round(numberOf(current.relative_humidity_2m, 0)),
    code: Math.round(numberOf(current.weather_code, -1)),
    minC: Math.round(numberOf(first(daily && daily.temperature_2m_min), tempC)),
    maxC: Math.round(numberOf(first(daily && daily.temperature_2m_max), tempC)),
    rain: Math.round(numberOf(first(daily && daily.precipitation_probability_max), 0)),
    observedAt: String((current && current.time) || ''),
  };
  LOCAL_WIDGET_WEATHER.set('danang', { at: nowMs, value });
  if (LOCAL_WIDGET_WEATHER.size > 8) LOCAL_WIDGET_WEATHER.clear();
  return value;
}

/** `1,325` / `2,480.54` — 앱의 groupNumber 와 같은 꼴. */
function widgetGroup(value, digits) {
  if (!Number.isFinite(value)) return '—';
  const fixed = Math.abs(value).toFixed(digits);
  const [whole, frac] = fixed.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${value < 0 ? '-' : ''}${frac ? `${grouped}.${frac}` : grouped}`;
}

/** `55,200` / `$135.20` / `2,480.54` — 통화 그대로(앱 formatPriceCompact). */
function widgetPrice(quote) {
  const price = Number(quote && quote.price);
  if (!Number.isFinite(price)) return '—';
  const symbol = String((quote && quote.symbol) || '');
  const currency = String((quote && quote.currency) || '').toUpperCase();
  if (symbol.startsWith('^')) return widgetGroup(price, 2);
  if (currency === 'USD') return `$${widgetGroup(price, 2)}`;
  return widgetGroup(price, price >= 1000 ? 0 : 2);
}

/** `▲1.3%` / `▼5.9%` / `0.0%` — 앱 arrowPercent 와 같은 꼴. */
function widgetArrow(percent) {
  const n = Number(percent);
  if (!Number.isFinite(n)) return '';
  const rounded = Math.round(n * 10) / 10;
  if (rounded === 0) return '0.0%';
  return `${rounded > 0 ? '▲' : '▼'}${Math.abs(rounded).toFixed(1)}%`;
}

/**
 * 위젯이 그릴 줄. 카드는 네 줄(세 종목 + 날씨·환율), 펼친 뷰는 여덟 줄
 * (시각, 네 종목, 하늘·습도, 오늘 기온, 환율). 없는 값은 빼고 이어 붙인다.
 * 한 칸은 UTF-8 32바이트까지라, 긴 하늘 이름(구름 조금)이 오면 지레 이름을
 * 줄이지 않고 후보를 차례로 재어 들어가는 첫 줄을 쓴다.
 */
const WIDGET_LINE_BYTES = 32;

function fitWidgetLine(candidates) {
  for (const candidate of candidates) {
    const text = String(candidate || '').trim();
    if (text && Buffer.byteLength(text, 'utf8') <= WIDGET_LINE_BYTES) return text;
  }
  return String(candidates[candidates.length - 1] || '').trim();
}

function buildWidgetLines(quotes, fx, weather, nowMs) {
  const bySymbol = new Map((Array.isArray(quotes) ? quotes : []).map((q) => [q.symbol, q]));
  const quoteLine = (symbol) => {
    const quote = bySymbol.get(symbol);
    const label = String((quote && quote.label) || SYMBOL_LABELS[symbol] || symbol).trim();
    if (!quote || quote.ok === false || !Number.isFinite(Number(quote.price))) return `${label} —`;
    const arrow = widgetArrow(quote.changePercent);
    return `${label} ${widgetPrice(quote)}${arrow ? ` ${arrow}` : ''}`;
  };

  const clock = widgetClock(nowMs);
  const temp = weather && Number.isFinite(Number(weather.tempC)) ? `${weather.tempC}°` : '';
  const sky = weather && weather.code >= 0 ? widgetSky(weather.code) : '';
  const place = (weather && weather.place) || WIDGET_PLACE.label;
  const usd = fx && Number.isFinite(Number(fx.usdKrw)) ? widgetGroup(Number(fx.usdKrw), 0) : '';
  const vnd = fx && Number.isFinite(Number(fx.vnd100Krw)) ? widgetGroup(Number(fx.vnd100Krw), 2) : '';

  const cardWeather = weather ? [place, temp].filter(Boolean).join(' ').trim() : '';
  const fullWeather = weather ? [place, sky, temp].filter(Boolean).join(' ').trim() : '';
  const cardFx = vnd ? `100동 ${vnd}원` : '';
  const humidity = weather && Number.isFinite(Number(weather.humidity)) ? `습도 ${weather.humidity}%` : '';
  const expWeather = humidity
    ? fitWidgetLine([
        [fullWeather, humidity].filter(Boolean).join(' '),
        [sky, temp, humidity].filter(Boolean).join(' '),
        fullWeather,
      ])
    : fullWeather;
  const expToday =
    weather && Number.isFinite(Number(weather.minC)) && Number.isFinite(Number(weather.maxC))
      ? `오늘 ${weather.minC}~${weather.maxC}°${Number.isFinite(Number(weather.rain)) ? ` 비 ${weather.rain}%` : ''}`
      : '';
  const expFx = fitWidgetLine([
    [usd ? `달러 ${usd}원` : '', cardFx].filter(Boolean).join(' '),
    usd ? `달러 ${usd}원` : '',
    cardFx,
  ]);

  return {
    cardLine1: quoteLine(WIDGET_SYMBOLS[0]),
    cardLine2: quoteLine(WIDGET_SYMBOLS[1]),
    cardLine3: quoteLine(WIDGET_SYMBOLS[2]),
    cardLine4:
      fitWidgetLine([
        [cardWeather, cardFx].filter(Boolean).join(' · '),
        cardWeather,
        cardFx,
      ]) || '—',
    expLine1: `시세 ${clock.date} ${clock.time}`.trim(),
    expLine2: quoteLine(WIDGET_SYMBOLS[0]),
    expLine3: quoteLine(WIDGET_SYMBOLS[1]),
    expLine4: quoteLine(WIDGET_SYMBOLS[2]),
    expLine5: quoteLine(WIDGET_SYMBOLS[3]),
    expLine6: expWeather || '—',
    expLine7: expToday || '—',
    expLine8: expFx || '—',
  };
}

async function handleWidget(req, res, store, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    fail(req, res, 405, 'method_not_allowed', 'widget 은 GET 으로 호출해 주세요.');
    return;
  }
  const skipCache = flag(url, 'nocache');
  const [quotesResult, weatherResult] = await Promise.all([
    loadQuoteSnapshot(store, WIDGET_SYMBOLS, skipCache),
    fetchWidgetWeather(Date.now(), skipCache).then(
      (value) => ({ ok: true, value }),
      (err) => ({ ok: false, error: err }),
    ),
  ]);

  const snapshot = quotesResult.payload;
  if (!snapshot && !weatherResult.ok) {
    // 위젯은 마지막 성공 값을 그대로 둔다(2xx 가 아닌 응답은 갱식하지 않는다).
    fail(
      req,
      res,
      502,
      'upstream_failed',
      '시세와 날씨를 모두 받지 못했어요. 잠시 뒤 다시 시도해 주세요.',
      { 'X-Relay-Store': store.kind },
    );
    return;
  }

  const lines = buildWidgetLines(
    snapshot ? snapshot.quotes : [],
    snapshot ? snapshot.fx : null,
    weatherResult.ok ? weatherResult.value : null,
    Date.now(),
  );
  const payload = {
    ok: true,
    ...lines,
    updatedAt: new Date().toISOString(),
    quotesAt: snapshot ? snapshot.updatedAt : null,
    partial: !snapshot || !weatherResult.ok || snapshot.partial === true,
    ...(snapshot ? {} : { quoteError: 'quotes_unavailable' }),
    ...(weatherResult.ok ? {} : { weatherError: 'weather_unavailable' }),
    store: store.kind,
  };
  sendJson(req, res, 200, payload, { 'X-Relay-Store': store.kind, 'X-Widget-Cache': quotesResult.cached ? 'hit' : 'miss' });
}

/* ------------------------------------------------------- 📰 뉴스 (news) */

/** 테스트가 진짜 구글 뉴스 대신 자기 서버를 보게 하는 문. */
function newsBase() {
  return String(process.env.TXDENTON_NEWS_BASE || 'https://news.google.com').replace(/\/+$/, '');
}

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** `&amp;` `&#39;` `&#x2018;` 같은 것을 글자로 되돌린다(한 번만). */
function decodeEntities(text) {
  return String(text === null || text === undefined ? '' : text).replace(
    /&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g,
    (whole, name) => {
      if (name.charAt(0) === '#') {
        const hex = name.charAt(1) === 'x' || name.charAt(1) === 'X';
        const code = Number.parseInt(hex ? name.slice(2) : name.slice(1), hex ? 16 : 10);
        if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return whole;
        try {
          return String.fromCodePoint(code);
        } catch {
          return whole;
        }
      }
      const value = NAMED_ENTITIES[name.toLowerCase()];
      return value === undefined ? whole : value;
    },
  );
}

/** 제어문자와 여러 칸 공백을 한 칸으로: 안경에 줄바꿈이 엉키지 않게. */
function tidyText(text) {
  return String(text)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/[\s\u00A0]+/g, ' ')
    .trim();
}

/** 제목·링크처럼 태그가 없어야 하는 값: CDATA 를 풀고 엔티티를 되돌린다. */
function rssText(raw) {
  let text = String(raw === null || raw === undefined ? '' : raw);
  const cdata = /<!\[CDATA\[([\s\S]*?)\]\]>/.exec(text);
  if (cdata) text = cdata[1];
  return tidyText(decodeEntities(text));
}

/** description 은 두 번 감싸여 온다(`&lt;ol&gt;...`): 태그를 살려 두고 엔티티만 푼다. */
function rssHtml(raw) {
  let text = String(raw === null || raw === undefined ? '' : raw);
  const cdata = /<!\[CDATA\[([\s\S]*?)\]\]>/.exec(text);
  if (cdata) text = cdata[1];
  return decodeEntities(text);
}

function rssField(block, name) {
  const re = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`, 'i');
  const m = re.exec(block);
  return m ? m[1] : '';
}

/** 같은 사건을 다룬 다른 매체 헤드라인을 비교할 때 쓰는 열쇠. */
function titleKey(title) {
  return String(title)
    .replace(/[\s]/g, '')
    .replace(/[.,'"“”‘’·…!?\[\]()<>|~-]/g, '')
    .toLowerCase();
}

/** 구글 뉴스 제목은 "제목 - 출처" 꼴이다. 마지막 ' - ' 뒤가 출처. */
function splitTitleSource(raw) {
  const text = rssText(raw);
  const at = text.lastIndexOf(' - ');
  const tail = at >= 0 ? text.slice(at + 3).trim() : '';
  // 출처는 짧다. 제목 안의 ' - ' ("국회 - 여야")는 꼬리표가 아니다.
  if (at >= 2 && tail && tail.length <= 30) {
    return { title: text.slice(0, at).trim(), source: tail };
  }
  return { title: text, source: '' };
}

function pubDateToIso(raw) {
  const text = rssText(raw);
  if (!text) return null;
  const at = new Date(text);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

/**
 * description 안의 `<ol><li>` 는 같은 사건을 다룬 다른 매체 헤드라인 목록이다.
 * 구글 뉴스 RSS 에는 본문이 없어서, 안경의 '핵심 3줄'은 이 헤드라인들로 채운다
 * (앱에 Groq/Gemini 키를 넣으면 이 3줄을 AI가 한 번 더 줄여 준다).
 */
function relatedFromDescription(html, mainTitle) {
  const out = [];
  const seen = new Set([titleKey(mainTitle)]);
  const parts = String(html || '').split(/<li\b[^>]*>/i).slice(1);
  for (const part of parts) {
    const anchor = /<a\b[^>]*>([\s\S]*?)<\/a>/i.exec(part);
    if (!anchor) continue;
    const title = tidyText(decodeEntities(anchor[1].replace(/<[^>]*>/g, ' ')));
    if (!title) continue;
    const key = titleKey(title);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const href = /href="([^"]+)"/i.exec(anchor[0]);
    const source = /<font\b[^>]*>([\s\S]*?)<\/font>/i.exec(part);
    out.push({
      title,
      source: source ? tidyText(decodeEntities(source[1])) : '',
      link: href ? decodeEntities(href[1]) : '',
    });
    if (out.length >= NEWS_SUMMARY_LINES) break;
  }
  return out;
}

/** RSS XML → 앱이 그리는 기사 목록(상위 limit 건). */
function parseGoogleNewsRss(xml, limit) {
  const items = [];
  const seen = new Set();
  const re = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let match;
  while ((match = re.exec(String(xml || ''))) !== null) {
    const block = match[1];
    const parsed = splitTitleSource(rssField(block, 'title'));
    if (!parsed.title) continue;
    const key = titleKey(parsed.title);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const related = relatedFromDescription(rssHtml(rssField(block, 'description')), parsed.title);
    const link = rssText(rssField(block, 'link'));
    if (!link) continue;
    items.push({
      title: parsed.title,
      source: parsed.source || (related[0] && related[0].source) || '구글 뉴스',
      publishedAt: pubDateToIso(rssField(block, 'pubDate')),
      link,
      summary: related.map((row) => row.title).join('\n'),
      related,
      summaryFrom: related.length ? 'feed' : null,
    });
    if (items.length >= limit) break;
  }
  return items;
}

/** 한국어 토막에 자주 붙는 조사·어미(비교는 앞에서부터 두 번까지). */
const NEWS_PARTICLE = /(에서|에게|으로|부터|까지|보다|처럼|이다|합니다|했다|한다|이며|에는|에도|이나|거나|[이가은는을를의에로와과도만])$/;
/**
 * 동사·형용사 꼴(…다, …요, …는데). 이런 낱말은 어느 기사에나 나와서("불붙었다",
 * "경쟁") 같은 사건의 표시가 되지 못한다. 검색어·비교 낱말에서 뺀다.
 */
const NEWS_VERB = /(다|요|까|죠|는데|지만|면서|라고|라는|하게)$/;

/**
 * 제목을 검색·비교용 낱말로 나눈다. 기호를 지우고, 꼬리 조사를 떼고, 두 글자 이상만.
 * "애플이" 와 "애플" 이 같은 낱말로 보이게 하는 것이 목적이다.
 */
function newsTokens(text) {
  const raw = String(text || '')
    .replace(/["'“”‘’\[\]()<>·…,。!?]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const out = [];
  const seen = new Set();
  for (const word of raw) {
    const token = word.replace(NEWS_PARTICLE, '').replace(NEWS_PARTICLE, '');
    if (token.length < 2 || NEWS_VERB.test(token) || seen.has(token)) continue;
    seen.add(token);
    out.push(token);
    if (out.length >= 6) break;
  }
  return out;
}

/** 두 제목이 같은 사건인지 재는 점수: 겹치는 낱말 수. */
function newsOverlap(tokens, title) {
  let score = 0;
  for (const token of tokens) if (String(title).includes(token)) score += 1;
  return score;
}

/**
 * 한 기사의 "같은 사건 다른 매체" 기사를 구글 뉴스 검색으로 찾는다.
 * 구글의 토픽 피드(특히 IT·테크)는 description 에 관련 목록을 주지 않는 일이
 * 많아서, 그런 기사만 이 길로 3줄을 채운다.
 */
async function searchRelatedHeadlines(title) {
  const tokens = newsTokens(title);
  const query = tokens.slice(0, NEWS_SEARCH_TOKENS).join(' ');
  if (!query) return [];
  const url = `${newsBase()}/rss/search?hl=ko&gl=KR&ceid=KR:ko&q=${encodeURIComponent(query)}`;
  const res = await fetch(url, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36',
      Accept: 'application/rss+xml, application/xml;q=0.9, text/xml;q=0.8',
      'Accept-Language': 'ko-KR,ko;q=0.9',
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(NEWS_SEARCH_TIMEOUT_MS),
  });
  if (!res.ok) return [];
  const rows = parseGoogleNewsRss(await res.text(), 12);
  const own = titleKey(title);
  return rows
    .filter((row) => titleKey(row.title) !== own)
    // 검색은 낱말 하나만 겹치는 엉뚱한 기사도 섞어 준다("경쟁", "불붙었다").
    // 낱말 두 개 이상 겹치는 것만 같은 사건으로 보고, 많이 겹치는 순서로 쓴다.
    .map((row) => ({ row, score: newsOverlap(tokens, row.title) }))
    .filter((entry) => entry.score >= 2)
    .sort((a, b) => b.score - a.score)
    .slice(0, NEWS_SUMMARY_LINES)
    .map(({ row }) => ({ title: row.title, source: row.source, link: row.link }));
}

/** 관련 목록이 없는 기사만 검색으로 3줄을 채운다(한 건이 실패해도 나머지는 나간다). */
async function enrichRelated(items) {
  await Promise.all(
    items.map(async (item) => {
      if (item.related.length >= NEWS_SUMMARY_LINES) return;
      try {
        const rows = await searchRelatedHeadlines(item.title);
        if (!rows.length) return;
        const seen = new Set(item.related.map((row) => titleKey(row.title)));
        for (const row of rows) {
          const key = titleKey(row.title);
          if (!key || seen.has(key)) continue;
          seen.add(key);
          item.related.push(row);
          if (item.related.length >= NEWS_SUMMARY_LINES) break;
        }
        if (item.related.length) {
          item.summary = item.related.map((row) => row.title).join('\n');
          item.summaryFrom = item.summaryFrom || 'search';
        }
      } catch (err) {
        // eslint-disable-next-line no-console
        console.warn('[txdenton-relay] news search', err && err.message ? err.message : err);
      }
    }),
  );
}

/**
 * `?action=news&cat=<top|economy|tech|society>[&limit=10][&nocache=1]`
 *
 * 공개 헤드라인만 담아 token 이 필요 없다. 5분은 같은 응답을 재사용하고, 그
 * 사이 구글 뉴스가 죽으면 6시간까지는 지난 헤드라인을 `stale: true` 로 준다.
 */
async function handleNews(req, res, store, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    fail(req, res, 405, 'method_not_allowed', 'news 는 GET 으로 호출해 주세요.');
    return;
  }
  const requested = String(url.searchParams.get('cat') || 'top')
    .trim()
    .toLowerCase();
  const cat = Object.prototype.hasOwnProperty.call(NEWS_CATS, requested) ? requested : '';
  if (!cat) {
    fail(
      req,
      res,
      400,
      'bad_category',
      `cat 은 ${Object.keys(NEWS_CATS).join(' · ')} 중 하나여야 합니다.`,
    );
    return;
  }
  const limit = clampInt(url.searchParams.get('limit'), 1, NEWS_MAX_LIMIT, NEWS_DEFAULT_LIMIT);
  const key = `${cat}:${limit}`;
  const now = Date.now();
  const age = (row) => Math.max(0, now - Number(row && row.at));

  if (!flag(url, 'nocache')) {
    const cached = await store.getNews(key);
    if (cached && cached.payload && age(cached) <= NEWS_TTL_SECONDS * 1000) {
      sendJson(
        req,
        res,
        200,
        { ...cached.payload, cached: true, ageMs: age(cached) },
        { 'X-Relay-Store': store.kind, 'X-News-Cache': 'hit' },
      );
      return;
    }
  }

  let items = [];
  try {
    const feedUrl = `${newsBase()}${NEWS_CATS[cat].path}`;
    const upstream = await fetch(feedUrl, {
      headers: {
        // 구글 뉴스는 브라우저 같은 UA 가 없으면 빈 피드를 준다.
        'User-Agent':
          'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36',
        Accept: 'application/rss+xml, application/xml;q=0.9, text/xml;q=0.8',
        'Accept-Language': 'ko-KR,ko;q=0.9',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(NEWS_FETCH_TIMEOUT_MS),
    });
    if (!upstream.ok) throw new Error(`google news ${upstream.status}`);
    items = parseGoogleNewsRss(await upstream.text(), limit);
    if (!items.length) throw new Error('google news empty');
    // 토픽 피드가 관련 목록을 주지 않은 기사는 검색으로 3줄을 채운다.
    await enrichRelated(items);
  } catch (err) {
    items = [];
    // eslint-disable-next-line no-console
    console.warn('[txdenton-relay] news', cat, err && err.message ? err.message : err);
  }

  if (!items.length) {
    const stale = await store.getNews(key);
    if (stale && stale.payload && Array.isArray(stale.payload.items) && stale.payload.items.length) {
      sendJson(
        req,
        res,
        200,
        {
          ...stale.payload,
          cached: true,
          stale: true,
          ageMs: age(stale),
          warning: '구글 뉴스에 잠깐 연결하지 못해 지난 헤드라인을 보여 줍니다.',
        },
        { 'X-Relay-Store': store.kind, 'X-News-Cache': 'stale' },
      );
      return;
    }
    fail(
      req,
      res,
      502,
      'news_unavailable',
      '뉴스를 받지 못했어요. 잠시 뒤 다시 시도해 주세요.',
      { 'X-Relay-Store': store.kind },
    );
    return;
  }

  const payload = {
    ok: true,
    cat,
    label: NEWS_CATS[cat].label,
    items,
    count: items.length,
    source: 'Google News',
    updatedAt: new Date().toISOString(),
    cached: false,
    store: store.kind,
  };
  await store.setNews(key, { at: now, payload });
  sendJson(req, res, 200, payload, { 'X-Relay-Store': store.kind, 'X-News-Cache': 'miss' });
}

/* ------------------------------------------------ 💬 중요 알림 (notify) */

function cleanNotifyText(value, max) {
  if (typeof value !== 'string') return '';
  const text = value.replace(/\u0000/g, '').replace(/\r\n/g, '\n').trim();
  return text.length > max ? text.slice(0, max) : text;
}

/**
 * `?action=notify&token=…` — the line MacroDroid posts (JSON, a form, or plain
 * text whose first line is the title). The item waits up to two minutes for the
 * app to collect it; a burst of up to five arrives in order.
 */
async function handleNotify(req, res, store, token, url) {
  if (req.method !== 'POST' && req.method !== 'GET') {
    fail(req, res, 405, 'method_not_allowed', 'notify 는 POST(또는 GET)로 보내 주세요.');
    return;
  }

  let body = {};
  if (req.method === 'POST') {
    let raw;
    try {
      raw = (await readBody(req, MAX_NOTIFY_BYTES)).toString('utf8');
    } catch (err) {
      if (err && err.status === 413) {
        fail(req, res, 413, 'notification_too_large', '알림 본문이 너무 커요(16KB 까지).');
        return;
      }
      throw err;
    }
    const contentType = String(req.headers['content-type'] || '').toLowerCase();
    if (contentType.includes('application/json')) {
      try {
        const parsed = JSON.parse(raw);
        body = parsed && typeof parsed === 'object' ? parsed : {};
      } catch {
        fail(req, res, 400, 'bad_notification', 'JSON 본문을 읽지 못했습니다.');
        return;
      }
    } else if (contentType.includes('application/x-www-form-urlencoded')) {
      body = Object.fromEntries(new URLSearchParams(raw));
    } else if (raw.trim()) {
      // Plain text: the first line is the title, the rest the message
      // (MacroDroid's “send body” request, with no format to choose).
      const lines = raw.split('\n');
      body = { title: lines[0], text: lines.slice(1).join('\n') };
    }
  }
  const query = (name) => url.searchParams.get(name);
  const title = cleanNotifyText(body.title ?? query('title'), MAX_NOTIFY_TITLE);
  const text = cleanNotifyText(body.text ?? body.body ?? query('text') ?? query('body'), MAX_NOTIFY_TEXT);
  const app = cleanNotifyText(body.app ?? body.appName ?? query('app'), MAX_NOTIFY_APP) || '알림';
  if (!title && !text) {
    fail(req, res, 400, 'empty_notification', 'title 또는 text 가 필요합니다.');
    return;
  }

  const item = { id: crypto.randomUUID(), app, title, text, at: new Date().toISOString() };
  const queue = await store.getNotify(token);
  const next = [...queue, item].slice(-MAX_NOTIFY_QUEUE);
  await store.setNotify(token, next);
  sendJson(
    req,
    res,
    200,
    {
      ok: true,
      id: item.id,
      queued: next.length,
      expiresInSeconds: NOTIFY_TTL_SECONDS,
      store: store.kind,
      ...(store.warnings.length ? { warnings: store.warnings.slice() } : {}),
    },
    { 'X-Relay-Store': store.kind },
  );
}

/** `?action=notify_poll&token=…` — the oldest unseen notification, and it is consumed. */
async function handleNotifyPoll(req, res, store, token) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    fail(req, res, 405, 'method_not_allowed', 'notify_poll 은 GET 으로 호출해 주세요.');
    return;
  }
  const queue = await store.getNotify(token);
  const notification = queue[0] || null;
  if (!notification) {
    sendJson(req, res, 200, { ok: true, notification: null, pending: 0, store: store.kind }, { 'X-Relay-Store': store.kind });
    return;
  }
  const rest = queue.slice(1);
  await store.setNotify(token, rest);
  sendJson(
    req,
    res,
    200,
    { ok: true, notification, pending: rest.length, store: store.kind },
    { 'X-Relay-Store': store.kind },
  );
}

/* ------------------------------------------------- 📍 지금 있는 곳 (1.1.2) */
// MacroDroid 는 GET 한 줄로도, 앱은 JSON 한 덩이로도 좌표를 올릴 수 있습니다.
//   GET  ?action=location&token=…&lat=16.0544&lon=108.2472   → 저장
//   GET  ?action=location&token=…                            → 읽기 (hasLocation)
//   POST ?action=location&token=…  { lat, lon, accuracy, label }
// 역지오코딩은 하지 않습니다: 이 함수는 의존성 없이 빠르게 답하고, 동네 이름은
// 앱이 좌표로 직접(Nominatim) 한 번만 찾습니다.

/**
 * A coordinate as it arrives (number, JSON string, query string). `null` means
 * "not sent", `NaN` means "sent but not a number" — two different answers.
 * `Number('')` is 0, so an empty value must be caught before that.
 */
function coordValue(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
  const text = String(raw).trim();
  if (!text) return null;
  if (!/^[-+]?\d+(?:\.\d+)?$/.test(text)) return NaN;
  return Number(text);
}

function cleanLabel(value) {
  if (typeof value !== 'string') return '';
  const text = value
    .replace(/[\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > MAX_LABEL_LENGTH ? text.slice(0, MAX_LABEL_LENGTH) : text;
}

async function handleLocation(req, res, store, token, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'POST') {
    fail(req, res, 405, 'method_not_allowed', 'location 은 GET 이나 POST 로 보내 주세요.');
    return;
  }

  let body = {};
  if (req.method === 'POST') {
    let raw;
    try {
      raw = (await readBody(req, MAX_LOCATION_BYTES)).toString('utf8');
    } catch (err) {
      if (err && err.status === 413) {
        fail(req, res, 413, 'location_too_large', '좌표 본문이 너무 커요(4KB 까지).');
        return;
      }
      throw err;
    }
    const contentType = String(req.headers['content-type'] || '').toLowerCase();
    if (contentType.includes('application/json')) {
      try {
        const parsed = JSON.parse(raw);
        body = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
      } catch {
        fail(req, res, 400, 'bad_location', 'JSON 본문을 읽지 못했습니다.');
        return;
      }
    } else if (raw.trim()) {
      // application/x-www-form-urlencoded, or MacroDroid 의 평범한 본문.
      body = Object.fromEntries(new URLSearchParams(raw));
    }
  }

  const read = (name) => {
    const fromBody = body[name];
    if (fromBody !== undefined && fromBody !== null && String(fromBody).trim() !== '') return fromBody;
    return url.searchParams.get(name);
  };

  const lat = coordValue(read('lat'));
  const lon = coordValue(read('lon'));

  // 좌표가 없으면 "지금 어디야?"에 답한다.
  if (lat === null && lon === null) {
    const loc = await store.getLocation(token);
    if (!loc) {
      sendJson(req, res, 200, { ok: true, hasLocation: false, store: store.kind }, { 'X-Relay-Store': store.kind });
      return;
    }
    const updatedAt = Number(loc.updatedAt);
    sendJson(
      req,
      res,
      200,
      {
        ok: true,
        hasLocation: true,
        lat: loc.lat,
        lon: loc.lon,
        accuracy: loc.accuracy === undefined ? null : loc.accuracy,
        label: loc.label || null,
        updatedAt: new Date(updatedAt).toISOString(),
        ageMs: Math.max(0, Date.now() - updatedAt),
        store: store.kind,
      },
      { 'X-Relay-Store': store.kind },
    );
    return;
  }

  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    fail(req, res, 400, 'bad_location', 'lat 과 lon 을 숫자로 함께 보내 주세요. (예: ?lat=16.0544&lon=108.2472)');
    return;
  }
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    fail(req, res, 400, 'bad_location', 'lat 은 -90~90, lon 은 -180~180 사이여야 합니다.');
    return;
  }

  const accRaw = coordValue(read('accuracy') ?? read('acc'));
  const accuracy = Number.isFinite(accRaw) && accRaw >= 0 && accRaw <= 1000000 ? round(accRaw, 1) : null;
  const label = cleanLabel(read('label') || body.label);
  const now = Date.now();
  const row = {
    lat: round(lat, 6),
    lon: round(lon, 6),
    accuracy,
    label: label || null,
    updatedAt: now,
    expiresAt: now + LOCATION_TTL_SECONDS * 1000,
  };
  await store.setLocation(token, row);

  sendJson(
    req,
    res,
    200,
    {
      ok: true,
      lat: row.lat,
      lon: row.lon,
      ...(accuracy === null ? {} : { accuracy }),
      ...(label ? { label } : {}),
      updatedAt: new Date(now).toISOString(),
      ttlSeconds: LOCATION_TTL_SECONDS,
      store: store.kind,
      ...(store.warnings.length ? { warnings: store.warnings.slice() } : {}),
    },
    { 'X-Relay-Store': store.kind },
  );
}

/* ---------------------------------------------------------------- handler */

/* ══════════════════════════════════════════════ 🚌 버스·지하철 (1.4.0 → 1.4.1)
 *
 *   Even Transit 이 읽는 실시간 도착. 셋 다 키가 없다.
 *     · 서울 버스   m.bus.go.kr 모바일 — 정류소 도착(getStationByUid) · 근처 정류소(getStationByPos)
 *     · 지하철       서울 열린데이터광장 realtimeStationArrival (k-skill-proxy 경유, 키 없음)
 *     · 지방 버스   daero(TAGO) — 서울 밖 도시의 버스. 실시간이 없는 도시는 enabled=false
 *   정류소·역 이름 검색과 "내 주변" 은 daero 의 GTFS 색인(전국 22만 정류소)을 쓴다.
 *   사용자가 공공데이터포털 TAGO 키를 넣으면 그 키로 TAGO 를 직접 부른다(선택).
 *
 *   왜 중계를 거치나: m.bus.go.kr·k-skill-proxy·daero 모두 CORS 를 열어 주지 않아
 *   안경 앱(WebView)이 직접 부를 수 없다. 공개 자료라 token 은 필요 없다.
 *
 *   ?action=transit&op=search&q=강남역            → 정류소·역 후보
 *   ?action=transit&op=near&lat=37.49&lon=127.02  → 내 주변 정류소·역(도보 초)
 *   ?action=transit&op=arrive&kind=bus&id=BS_1100_102000104&lat=..&lon=..&name=서울역
 *   ?action=transit&op=arrive&kind=bus&arsId=22339&stId=121000262
 *   ?action=transit&op=arrive&kind=bus&cityCode=21&nodeId=BSB509950000[&key=TAGO키]
 *   ?action=transit&op=arrive&kind=subway&station=강남
 *
 *   1.4.1: 지방 정류소의 도시 코드를 정류소 ID 앞 세 글자에서 알아낸다(KJB=광주 24 …). 접두어를
 *   여러 시·군이 같이 쓰면 좌표로 가까운 도시부터 묻는다. BS_3651_510560 처럼 GTFS 피드 ID 만
 *   있는 정류소는 이름·좌표로 실시간을 주는 BS_TAGO_ 정류소를 찾아 붙인다(빈 "missing_stop" 대신).
 */

const TRANSIT_TTL_SECONDS = 15;
/** 캐시가 지나도 잠깐의 장애에는 지난 값을 돌려준다(안경이 빈 화면이 되지 않게). */
const TRANSIT_KEEP_SECONDS = 10 * 60;
const TRANSIT_FETCH_TIMEOUT_MS = 8000;
const TRANSIT_MAX_ARRIVALS = 8;
const TRANSIT_SEARCH_LIMIT = 12;
const TRANSIT_DEFAULT_RADIUS = 500;
const TRANSIT_MAX_RADIUS = 1000;
/** m.bus.go.kr 은 브라우저 같은 UA 가 없으면 빈 답을 준다. */
const TRANSIT_UA =
  'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

/** TAGO 정류소 ID 앞 세 글자 → [도시 코드, 짧은 이름].
 *
 *  공공데이터포털 「전국 버스정류장 위치정보」의 정류장번호·도시코드(2024-10-28 판)를 그대로 옮겼다.
 *  도시 코드는 시·군 단위다 — 시·도 단위(예: 경기 31, 강원 32)로 물으면 TAGO 가 빈 답을 준다.
 *  서울은 m.bus.go.kr 을 먼저 쓰지만, TAGO 접두어(SEL)로 오는 정류소도 있어 함께 둔다. */
const TAGO_CITY = {
  ASB: [34040, '아산'], BEB: [33320, '보은'],
  BSB: [21, '부산'], CAB: [34010, '천안'],
  CCB: [32010, '춘천'], CGB: [37390, '칠곡'],
  CHB: [33020, '충주'], CJB: [33010, '청주'],
  CWB: [38010, '창원'], DGB: [22, '대구'],
  DJB: [25, '대전'], GCB: [37030, '김천'],
  GHB: [38070, '김해'], GJB: [38090, '거제'],
  GMB: [37050, '구미'], GOB: [34020, '공주'],
  GRB: [34070, '계룡'], GSB: [36320, '곡성'],
  GUB: [35020, '군산'], GYB: [37100, '경산'],
  HPB: [36430, '함평'], ICB: [23, '인천'],
  JCB: [33030, '제천'], JEB: [39, '제주'],
  JJB: [38030, '진주'], JUB: [35010, '전주'],
  KJB: [24, '광주'], KUB: [37020, '경주'],
  KYB: [36060, '광양'], MYB: [38080, '밀양'],
  NJB: [36040, '나주'], NWB: [35050, '남원'],
  OCB: [33330, '옥천'], PHB: [37010, '포항'],
  SAB: [38060, '사천'], SCB: [36030, '순천'],
  SJB: [12, '세종'], SSB: [34050, '서산'],
  USB: [26, '울산'], WJB: [32020, '원주'],
  YCB: [37070, '영천'], YEB: [36020, '여수'],
  YSB: [38100, '양산'], SEL: [11, '서울'],
};

/** 앞 세 글자를 여러 시·군이 같이 쓰는 곳(경기 GGB, 충남·전북·경북 일부 등).
 *  도시 코드가 시·군마다 달라 접두어만으로는 알 수 없으니, 정류소 좌표에서 가까운 도시부터 고른다.
 *  한 줄 = [도시 코드, 이름, 그 도시 정류소들의 중심 위도·경도]. */
const TAGO_CITY_GROUPS = {
  ADB: [
    [37040, '안동', 36.591, 128.711], [37400, '예천', 36.645, 128.423],
  ],
  CNB: [
    [34370, '예산', 36.674, 126.776], [34360, '홍성', 36.574, 126.636],
    [34040, '아산', 36.804, 126.995], [34030, '보령', 36.468, 126.542],
    [34350, '청양', 36.503, 126.82], [34380, '태안', 36.795, 126.757],
    [34050, '서산', 36.787, 126.47], [34020, '공주', 36.497, 127.161],
  ],
  GGB: [
    [11, '서울', 37.54, 126.988], [31240, '화성', 37.173, 126.916],
    [31190, '용인', 37.252, 127.177], [23, '인천', 37.519, 126.637],
    [31100, '고양', 37.665, 126.823], [31200, '파주', 37.805, 126.796],
    [31070, '평택', 37.018, 127.017], [31130, '남양주', 37.658, 127.219],
    [31260, '양주', 37.823, 127.016], [31010, '수원', 37.277, 127.009],
    [31020, '성남', 37.408, 127.128], [31220, '안성', 37.03, 127.281],
    [31250, '광주', 37.382, 127.271], [31090, '안산', 37.307, 126.794],
    [31230, '김포', 37.655, 126.646], [31210, '이천', 37.235, 127.474],
    [31150, '시흥', 37.383, 126.771], [31320, '여주', 37.303, 127.613],
    [31270, '포천', 37.916, 127.218], [31050, '부천', 37.501, 126.787],
    [31380, '양평', 37.51, 127.535], [31370, '가평', 37.794, 127.461],
    [31040, '안양', 37.397, 126.937], [31030, '의정부', 37.74, 127.063],
    [31350, '연천', 38.057, 127.041], [31180, '하남', 37.534, 127.194],
    [31140, '오산', 37.16, 127.058], [31160, '군포', 37.35, 126.935],
    [31060, '광명', 37.453, 126.87], [31170, '의왕', 37.362, 126.981],
    [31080, '동두천', 37.906, 127.063], [31120, '구리', 37.608, 127.135],
    [31110, '과천', 37.433, 126.999], [33370, '음성', 36.975, 127.603],
    [32310, '홍천', 37.717, 127.926], [22, '대구', 35.897, 128.622],
    [32020, '원주', 37.388, 127.973], [33020, '충주', 37.009, 127.911],
    [32010, '춘천', 37.865, 127.712], [25, '대전', 36.341, 127.379],
    [34010, '천안', 36.817, 127.177], [26, '울산', 35.534, 129.272],
    [37080, '상주', 36.43, 128.107], [37040, '안동', 36.591, 128.711],
    [34020, '공주', 36.497, 127.161], [32340, '평창', 37.433, 128.466],
    [33310, '청원', 36.655, 127.444], [32320, '횡성', 37.484, 128.02],
    [37050, '구미', 36.084, 128.385], [33380, '단양', 37.005, 128.369],
    [36060, '광양', 34.954, 127.608], [33030, '제천', 37.09, 128.174],
    [33350, '진천', 36.877, 127.456], [37020, '경주', 35.834, 129.232],
    [32030, '강릉', 37.779, 128.868], [32360, '철원', 38.211, 127.334],
    [37090, '문경', 36.654, 128.176], [34040, '아산', 36.804, 126.995],
    [35011, '전주', 35.855, 127.094], [35310, '완주', 35.88, 127.121],
    [21, '부산', 35.171, 129.037], [33010, '청주', 36.628, 127.437],
    [34390, '당진', 36.893, 126.67], [37010, '포항', 36.05, 129.355],
    [37320, '의성', 36.358, 128.602], [37030, '김천', 36.086, 128.106],
    [38070, '김해', 35.236, 128.841], [37330, '청송', 36.381, 129.028],
    [35040, '정읍', 35.613, 126.882], [37370, '고령', 35.739, 128.305],
    [37060, '영주', 36.842, 128.608], [33360, '괴산', 36.788, 127.8],
    [35370, '고창', 35.446, 126.614], [37070, '영천', 35.983, 128.91],
    [37420, '울진', 36.916, 129.384], [34060, '논산', 36.194, 127.133],
    [35030, '익산', 36.018, 127.06], [35060, '김제', 35.809, 126.891],
    [35350, '임실', 35.591, 127.248], [38100, '양산', 35.374, 129.093],
    [36450, '장성', 35.31, 126.761], [34320, '연기', 36.557, 127.282],
    [34360, '홍성', 36.574, 126.636], [35020, '군산', 35.963, 126.739],
    [37310, '군위', 36.171, 128.627], [38400, '합천', 35.556, 128.147],
    [34030, '보령', 36.468, 126.542], [37400, '예천', 36.645, 128.423],
    [38060, '사천', 35.02, 128.066], [37410, '봉화', 36.909, 128.85],
    [38010, '창원', 35.208, 128.648], [38020, '마산', 35.24, 128.573],
    [38330, '창녕', 35.511, 128.481], [38320, '함안', 35.299, 128.43],
    [32330, '영월', 37.188, 128.488], [32410, '양양', 38.041, 128.636],
    [34340, '서천', 36.114, 126.673], [34050, '서산', 36.787, 126.47],
    [35050, '남원', 35.435, 127.416], [36420, '무안', 34.959, 126.425],
    [36430, '함평', 35.119, 126.547], [32040, '동해', 37.547, 129.099],
    [37380, '성주', 35.912, 128.258], [32390, '인제', 37.939, 128.222],
    [37390, '칠곡', 36.042, 128.419], [38380, '함양', 35.54, 127.737],
    [34330, '부여', 36.243, 126.872], [36020, '여수', 34.73, 127.661],
    [36030, '순천', 34.946, 127.48], [36440, '영광', 35.311, 126.539],
    [33320, '보은', 36.468, 127.679], [33330, '옥천', 36.312, 127.622],
    [33340, '영동', 36.173, 127.804], [34370, '예산', 36.674, 126.776],
    [35380, '부안', 35.687, 126.688], [37340, '영양', 36.672, 129.12],
    [37350, '영덕', 36.487, 129.332], [38360, '하동', 35.098, 127.795],
    [36040, '나주', 35.038, 126.748], [37100, '경산', 35.858, 128.64],
    [38080, '밀양', 35.48, 128.762], [38030, '진주', 35.193, 128.113],
    [38390, '거창', 35.719, 127.917], [32060, '속초', 38.202, 128.59],
    [36330, '구례', 35.23, 127.488], [33390, '증평', 36.8, 127.598],
    [37360, '청도', 35.668, 128.746], [38310, '의령', 35.388, 128.293],
    [32070, '삼척', 37.241, 129.088], [32350, '정선', 37.225, 128.697],
    [36010, '목포', 34.83, 126.439], [36310, '담양', 35.315, 126.984],
    [36400, '해남', 34.545, 126.519], [36410, '영암', 34.81, 126.631],
    [36460, '완도', 34.322, 126.783], [36470, '진도', 34.456, 126.25],
    [35320, '진안', 35.81, 127.426], [35340, '장수', 35.69, 127.545],
    [34350, '청양', 36.503, 126.82], [36350, '고흥', 34.627, 127.312],
    [36390, '강진', 34.638, 126.768], [38040, '진해', 35.145, 128.662],
    [38350, '남해', 34.829, 127.939], [32050, '태백', 37.159, 128.992],
    [38340, '고성', 35.017, 128.299],
  ],
  MPB: [
    [36010, '목포', 34.83, 126.439], [36410, '영암', 34.81, 126.631],
    [36420, '무안', 34.959, 126.425],
  ],
  TSB: [
    [34390, '당진', 36.893, 126.67], [35060, '김제', 35.809, 126.891],
    [37080, '상주', 36.43, 128.107], [35040, '정읍', 35.613, 126.882],
    [36400, '해남', 34.545, 126.519], [34060, '논산', 36.194, 127.133],
    [34330, '부여', 36.243, 126.872], [32310, '홍천', 37.717, 127.926],
    [35370, '고창', 35.446, 126.614], [37320, '의성', 36.358, 128.602],
    [37090, '문경', 36.654, 128.176], [36350, '고흥', 34.627, 127.312],
    [37060, '영주', 36.842, 128.608], [35380, '부안', 35.687, 126.688],
    [36450, '장성', 35.31, 126.761], [33360, '괴산', 36.788, 127.8],
    [33370, '음성', 36.975, 127.603], [33340, '영동', 36.173, 127.804],
    [38400, '합천', 35.556, 128.147], [38320, '함안', 35.299, 128.43],
    [38050, '통영', 34.86, 128.404], [36380, '장흥', 34.648, 126.932],
    [37420, '울진', 36.916, 129.384], [38340, '고성', 35.017, 128.299],
    [38390, '거창', 35.719, 127.917], [38310, '의령', 35.388, 128.293],
    [37380, '성주', 35.912, 128.258], [38360, '하동', 35.098, 127.795],
    [38380, '함양', 35.54, 127.737], [33350, '진천', 36.877, 127.456],
    [32330, '영월', 37.188, 128.488], [38330, '창녕', 35.511, 128.481],
    [37410, '봉화', 36.909, 128.85], [35350, '임실', 35.591, 127.248],
    [38350, '남해', 34.829, 127.939], [35320, '진안', 35.81, 127.426],
    [36480, '신안', 34.9, 126.158], [37310, '군위', 36.171, 128.627],
    [35360, '순창', 35.409, 127.123], [37360, '청도', 35.668, 128.746],
    [36460, '완도', 34.322, 126.783], [37370, '고령', 35.739, 128.305],
    [36470, '진도', 34.456, 126.25], [32050, '태백', 37.159, 128.992],
    [38370, '산청', 35.408, 127.928], [33380, '단양', 37.005, 128.369],
    [35330, '무주', 35.959, 127.692], [32410, '양양', 38.041, 128.636],
    [36330, '구례', 35.23, 127.488], [32360, '철원', 38.211, 127.334],
    [35340, '장수', 35.69, 127.545], [32070, '삼척', 37.241, 129.088],
    [37430, '울릉', 37.506, 130.872], [36440, '영광', 35.311, 126.539],
    [32390, '인제', 37.939, 128.222], [32350, '정선', 37.225, 128.697],
    [32060, '속초', 38.202, 128.59], [32340, '평창', 37.433, 128.466],
    [35030, '익산', 36.018, 127.06], [32030, '강릉', 37.779, 128.868],
    [32380, '양구', 38.022, 128.056],
  ],
  YDB: [
    [37350, '영덕', 36.487, 129.332], [37340, '영양', 36.672, 129.12],
    [37330, '청송', 36.381, 129.028],
  ],
};

/** 서울 지하철 호선 이름(subwayId). 모르는 값은 숫자만 남겨 "1077호선" 처럼 쓰지 않는다. */
const SUBWAY_LINES = {
  1001: '1호선',
  1002: '2호선',
  1003: '3호선',
  1004: '4호선',
  1005: '5호선',
  1006: '6호선',
  1007: '7호선',
  1008: '8호선',
  1009: '9호선',
  1061: '중앙선',
  1063: '경의중앙',
  1065: '공항철도',
  1067: '경춘선',
  1071: '수인분당',
  1075: '신분당',
  1077: '신림선',
  1081: '경강선',
  1091: '서해선',
  1092: 'GTX-A',
};

function transitBase(kind) {
  const env = {
    seoul: 'TXDENTON_TRANSIT_SEOUL_BASE',
    tago: 'TXDENTON_TRANSIT_TAGO_BASE',
    subway: 'TXDENTON_TRANSIT_SUBWAY_BASE',
    data: 'TXDENTON_TRANSIT_DATA_BASE',
  }[kind];
  const fallback = {
    seoul: 'http://m.bus.go.kr',
    tago: 'https://daero.duckdns.org',
    subway: 'https://k-skill-proxy.nomadamas.org',
    data: 'https://apis.data.go.kr',
  }[kind];
  return String((env && process.env[env]) || fallback).replace(/\/+$/, '');
}

/** 이 프로세스 안의 작은 캐시 — 같은 정류소를 15초 안에 다시 부르지 않는다. */
const TRANSIT_CACHE = new Map();

function transitCacheGet(key) {
  const row = TRANSIT_CACHE.get(key);
  if (!row) return null;
  const ttl = row.ok ? TRANSIT_TTL_SECONDS : 20;
  if (Date.now() - row.at > ttl * 1000) return null;
  return row.payload;
}

function transitCacheStale(key) {
  const row = TRANSIT_CACHE.get(key);
  if (!row || !row.ok) return null;
  if (Date.now() - row.at > TRANSIT_KEEP_SECONDS * 1000) return null;
  return row.payload;
}

function transitCacheSet(key, payload, ok) {
  TRANSIT_CACHE.set(key, { at: Date.now(), payload, ok });
  if (TRANSIT_CACHE.size > 300) {
    const old = [...TRANSIT_CACHE.entries()]
      .sort((a, b) => a[1].at - b[1].at)
      .slice(0, 100);
    for (const [k] of old) TRANSIT_CACHE.delete(k);
  }
}

async function transitGetJson(target, headers) {
  const res = await fetch(target, {
    headers: { 'User-Agent': TRANSIT_UA, Accept: 'application/json', ...(headers || {}) },
    redirect: 'follow',
    signal: AbortSignal.timeout(TRANSIT_FETCH_TIMEOUT_MS),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`upstream ${res.status}`);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('upstream not json');
  }
}

function transitNumber(raw, min, max) {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return n;
}

/** "3분후[2번째 전]" 같은 버스 도착 문구 → 초·남은 정거장. */
function transitParseEta(raw) {
  const text = String(raw === null || raw === undefined ? '' : raw).replace(/\s+/g, '');
  if (!text) return { etaSec: null, stops: null, state: '' };
  const stopMatch = text.match(/\[(\d+)번째전\]/);
  const stops = stopMatch ? Number(stopMatch[1]) : null;
  if (/운행종료|금일운행종료/.test(text)) return { etaSec: null, stops, state: 'end' };
  if (/출발대기/.test(text)) return { etaSec: 0, stops: 0, state: 'wait' };
  if (/곧도착|진입|^도착/.test(text)) return { etaSec: 30, stops: stops === null ? 0 : stops, state: 'soon' };
  const min = text.match(/(\d+)분/);
  if (min) return { etaSec: Number(min[1]) * 60, stops, state: 'moving' };
  const sec = text.match(/(\d+)초/);
  if (sec) return { etaSec: Number(sec[1]), stops, state: 'moving' };
  return { etaSec: null, stops, state: '' };
}

/** 초 → 안경에 쓸 짧은 말. */
function transitEtaLabel(etaSec, state) {
  if (state === 'end') return '운행 종료';
  if (state === 'wait') return '출발 대기';
  if (etaSec === null || etaSec === undefined) return '';
  const sec = Number(etaSec);
  if (!Number.isFinite(sec)) return '';
  if (sec <= 30) return '곧 도착';
  const min = Math.round(sec / 60);
  if (min <= 0) return '곧 도착';
  if (min >= 60) {
    const h = Math.floor(min / 60);
    const m = min % 60;
    return m ? `${h}시간 ${m}분 후` : `${h}시간 후`;
  }
  return `${min}분 후`;
}

function transitSortArrivals(list) {
  return list.slice().sort((a, b) => {
    const x = a.etaSec === null || a.etaSec === undefined ? Number.MAX_SAFE_INTEGER : Number(a.etaSec);
    const y = b.etaSec === null || b.etaSec === undefined ? Number.MAX_SAFE_INTEGER : Number(b.etaSec);
    return x - y;
  });
}

function transitLimit(list) {
  return transitSortArrivals(list).slice(0, TRANSIT_MAX_ARRIVALS);
}

/** 정류소 ID 앞 세 글자가 가리키는 도시 후보 — 좌표가 있으면 가까운 도시부터, 없으면 많은 정류소 순. */
function transitCityCandidates(nodeId, lat, lon) {
  const prefix = String(nodeId || '').trim().slice(0, 3).toUpperCase();
  if (!prefix) return [];
  const one = TAGO_CITY[prefix];
  if (one) return [{ code: one[0], name: one[1] }];
  const group = TAGO_CITY_GROUPS[prefix];
  if (!group) return [];
  const hasPos = Number.isFinite(lat) && Number.isFinite(lon);
  const list = group.map(([code, name, atLat, atLon]) => ({
    code,
    name,
    dist: hasPos ? transitMeters(lat, lon, atLat, atLon) : 0,
  }));
  if (hasPos) list.sort((a, b) => a.dist - b.dist);
  return list;
}

/** 도시 코드 → 짧은 이름(광주·수원). 앱이 보낸 cityCode 의 이름을 다시 채울 때 쓴다. */
function transitCityName(code) {
  const want = Number(code);
  if (!Number.isFinite(want)) return '';
  for (const one of Object.values(TAGO_CITY)) {
    if (one[0] === want) return one[1];
  }
  for (const group of Object.values(TAGO_CITY_GROUPS)) {
    for (const [groupCode, name] of group) {
      if (groupCode === want) return name;
    }
  }
  return '';
}

/** daero 색인의 정류소 한 줄 → 앱이 쓰는 모양.
 *  near 응답에는 좌표가 없다(이름·도보 초만) — 좌표는 있는 것만 넣고, 도시를 가릴 때는 at(내 위치)을 쓴다. */
function transitStopItem(row, at) {
  if (!row || typeof row !== 'object') return null;
  const id = String(row.stopId || '').trim();
  const name = tidyText(String(row.name || ''));
  const lat = Number(row.lat);
  const lon = Number(row.lon);
  if (!id || !name) return null;
  const hasPos = Number.isFinite(lat) && Number.isFinite(lon);
  const atLat = !hasPos && at && Number.isFinite(Number(at.lat)) ? Number(at.lat) : null;
  const atLon = !hasPos && at && Number.isFinite(Number(at.lon)) ? Number(at.lon) : null;
  let kind = 'bus';
  let region = '';
  let cityCode = null;
  let nodeId = '';
  let stId = '';
  if (id.startsWith('RS_')) {
    kind = 'subway';
  } else if (id.startsWith('BS_1100_')) {
    region = '서울';
    stId = id.slice('BS_1100_'.length);
  } else if (id.startsWith('BS_TAGO_')) {
    nodeId = id.slice('BS_TAGO_'.length);
    // 광주(KJB)처럼 앞 세 글자가 도시를 가리킨다 — 도시 코드를 채워 두면 앱이 그대로 도착을 묻는다.
    const city = transitCityCandidates(nodeId, hasPos ? lat : atLat, hasPos ? lon : atLon)[0];
    if (city) {
      region = city.name;
      cityCode = city.code;
    }
  } else if (id.startsWith('BS_')) {
    // BS_3651_510560 은 광주 GTFS 피드, BS_KOTI_HWA_2004 는 KOTI 자료 — 실시간을 주는 쪽은 BS_TAGO_ 다.
    // 여기서는 stId 만 남기고, 도착은 이름·좌표로 TAGO 정류소를 찾아 묻는다(transitResolveStop).
    const parts = id.split('_');
    if (parts.length === 3 && /^\d+$/.test(parts[1]) && /^\d+$/.test(parts[2])) stId = parts[2];
  }
  const walk = Number(row.walkSec);
  return {
    kind,
    id,
    name,
    ...(hasPos ? { lat, lon } : {}),
    region,
    ...(stId ? { stId } : {}),
    ...(nodeId ? { nodeId } : {}),
    ...(cityCode ? { cityCode } : {}),
    ...(Number.isFinite(walk) && walk >= 0 ? { walkSec: Math.round(walk) } : {}),
  };
}

function transitFail(req, res, status, error, message) {
  fail(req, res, status, error, message, { 'X-Relay-Transit': 'error' });
}

/** daero 색인에는 한 정류소가 여러 피드로 겹쳐 들어 있다(광주역(동) = BS_3651_510560 ·
 *  BS_KOTI_HWA_2004 · BS_TAGO_KJB90). 이름과 자리가 같은 것들 중 실시간 도착을 주는
 *  BS_TAGO_ 쪽만 남긴다 — 안경 목록이 같은 이름 세 줄로 차지 않게. */
function transitDedupeStops(items) {
  const realtime = items.filter((item) => item.kind === 'bus' && item.nodeId && item.lat !== undefined);
  if (!realtime.length) return items;
  return items.filter((item) => {
    if (item.kind !== 'bus' || item.nodeId || item.lat === undefined) return true;
    return !realtime.some(
      (other) => other.name === item.name && transitMeters(item.lat, item.lon, other.lat, other.lon) <= 40,
    );
  });
}

/** 이름·자리로 실시간 도착을 주는 TAGO 정류소를 찾는다.
 *
 *  BS_3651_510560 같은 GTFS 피드 ID 만으로는 cityCode·nodeId 를 알 수 없어 도착을 물을 수 없다.
 *  같은 이름을 색인에서 다시 찾아 250m 안의 BS_TAGO_ 정류소를 고른다(광주역(동) → KJB90).
 */
async function transitResolveStop(name, lat, lon) {
  const query = tidyText(String(name || '')).trim();
  if (!query) return null;
  let items = [];
  try {
    items = await transitSearch(query, { lat, lon });
  } catch {
    return null;
  }
  const hasPos = Number.isFinite(lat) && Number.isFinite(lon);
  let best = null;
  for (const item of items) {
    if (item.kind !== 'bus' || !item.nodeId) continue;
    if (!hasPos) return { nodeId: item.nodeId, name: item.name };
    if (item.lat === undefined) continue;
    const dist = transitMeters(lat, lon, item.lat, item.lon);
    if (dist > 250) continue;
    if (!best || dist < best.dist) best = { nodeId: item.nodeId, name: item.name, dist };
  }
  return best;
}

/**
 * 정류소·역 이름 검색 — daero 의 전국 GTFS 색인(무료·키 없음).
 *
 * GTFS 의 지하철역 이름에는 끝의 "역"이 없다("강남역" ✗, "강남" ✓). 그래서 "강남역"으로
 * 찾으면 버스 정류소만 잔뜩 나오고 정작 강남역이 빠진다 — 끝의 "역"을 뗀 이름으로 한 번 더
 * 찾아 두 목록을 합친다. 이름이 정확히 같은 것 → 역 → 나머지 순으로 놓는다.
 */
async function transitSearch(query, opts = {}) {
  const bare = String(query).replace(/\s*역$/, '').trim();
  // 색인은 낱말 단위라 정류소 이름을 통째로 넣으면 비어 오기도 한다("강남역8번출구").
  // 뒤를 조금씩 줄여 가며 찾되, 결과가 나오면 거기서 멈춘다(보통 1~2번).
  const attempts = [];
  const add = (name) => {
    const text = tidyText(String(name || ''));
    if (text.length >= 2 && !attempts.includes(text)) attempts.push(text);
  };
  add(query);
  add(bare);
  let shorter = String(query).trim();
  for (let i = 0; i < 3 && shorter.length > 3; i += 1) {
    shorter = shorter.slice(0, -2).trim();
    add(shorter);
    if (shorter.endsWith('역')) add(shorter.replace(/역$/, ''));
  }

  // 역 이름으로 한 번 직접 물어 존재를 확인한다(수도권만 답한다).
  const stationName = bare || String(query).trim();
  const stationProbe =
    stationName.length <= 12 ? transitSubwayRows(stationName).catch(() => []) : Promise.resolve([]);

  const byId = new Map();
  for (const name of attempts.slice(0, 4)) {
    const url = new URL(`${transitBase('tago')}/api/plan/search`);
    url.searchParams.set('q', name);
    url.searchParams.set('limit', String(TRANSIT_SEARCH_LIMIT));
    let rows = [];
    try {
      rows = await transitGetJson(url.toString());
    } catch {
      rows = [];
    }
    for (const raw of Array.isArray(rows) ? rows : []) {
      const item = transitStopItem(raw);
      if (!item || byId.has(item.id)) continue;
      byId.set(item.id, item);
    }
    if (byId.size) break;
  }

  const here = opts.lat !== null && opts.lat !== undefined && opts.lon !== null && opts.lon !== undefined;
  const items = transitDedupeStops([...byId.values()]);

  // 지하철역 — 색인이 안 줬으면 도착 API 로 확인한 것을 맨 앞에 놓는다(호선까지).
  const rows = await stationProbe;
  const found = rows.length ? tidyText(String(rows[0].statnNm || stationName)) : '';
  if (found && !items.some((item) => item.kind === 'subway' && item.name === found)) {
    const lines = [];
    for (const row of rows) {
      const line = SUBWAY_LINES[String(row.subwayId || '').trim()];
      if (line && !lines.includes(line)) lines.push(line);
    }
    items.unshift({
      kind: 'subway',
      id: `SUBWAY_${found}`,
      name: found,
      region: '수도권',
      ...(lines.length ? { lines } : {}),
    });
  }

  if (here) {
    for (const item of items) {
      if (item.lat === undefined) continue;
      item.distance = Math.round(transitMeters(opts.lat, opts.lon, item.lat, item.lon));
    }
  }

  const score = (item) => {
    if (item.name === query) return 0;
    if (bare && item.name === bare) return 1;
    if (item.kind === 'subway') return 2;
    if (item.name.startsWith(query)) return 3;
    return 4;
  };
  const rank = (item) => (item.distance === undefined ? 1e9 : item.distance);
  return items
    .sort((a, b) => score(a) - score(b) || rank(a) - rank(b))
    .slice(0, TRANSIT_SEARCH_LIMIT + 4);
}

function transitMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (v) => (v * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** 내 주변 정류소·역 — 서울 버스(좌표·ARS 번호까지)와 daero(전국 색인)를 합친다. */
async function transitNear(lat, lon, radius) {
  const seoulUrl = new URL(`${transitBase('seoul')}/mBus/bus/getStationByPos.bms`);
  seoulUrl.searchParams.set('tmX', String(lon));
  seoulUrl.searchParams.set('tmY', String(lat));
  seoulUrl.searchParams.set('radius', String(Math.min(radius, 500)));
  const daeroUrl = new URL(`${transitBase('tago')}/api/plan/near`);
  daeroUrl.searchParams.set('lat', String(lat));
  daeroUrl.searchParams.set('lon', String(lon));
  daeroUrl.searchParams.set('radius', String(radius));

  const [seoulJson, daeroRows] = await Promise.all([
    transitGetJson(seoulUrl.toString()).catch(() => null),
    transitGetJson(daeroUrl.toString()).catch(() => null),
  ]);

  const items = [];
  const seoulStops = new Set();
  const seoulRows = Array.isArray(seoulJson && seoulJson.resultList) ? seoulJson.resultList : [];
  for (const row of seoulRows) {
    const stationId = String((row && row.stationId) || '').trim();
    const name = tidyText(String((row && row.stationNm) || ''));
    const arsId = String((row && row.arsId) || '').trim();
    const gx = Number(row.gpsX);
    const gy = Number(row.gpsY);
    if (!stationId || !name) continue;
    seoulStops.add(stationId);
    const dist = Number(row.dist);
    items.push({
      kind: 'bus',
      id: `BS_1100_${stationId}`,
      name,
      ...(Number.isFinite(gx) && Number.isFinite(gy) ? { lat: gy, lon: gx } : {}),
      region: '서울',
      stId: stationId,
      ...(arsId && arsId !== '0' ? { arsId } : { noArs: true }),
      ...(Number.isFinite(dist) ? { walkSec: Math.round(dist / 1.2) } : {}),
    });
  }

  const seoulIds = items.map((item) => item.id);
  for (const raw of Array.isArray(daeroRows) ? daeroRows : []) {
    // near 응답에는 좌표가 없다 — 도시를 가릴 때는 내 위치를 쓴다.
    const item = transitStopItem(raw, { lat, lon });
    if (!item) continue;
    // 이미 서울 정류소로 받은 것은 좌표까지 있는 쪽을 남긴다.
    if (item.stId && seoulStops.has(item.stId)) continue;
    items.push(item);
  }
  // 가까운 순 — 서울 정류소는 거리(m)를 도보 초로 바꿔 두었으므로 같은 잣대로 줄 세운다.
  const walk = (item) => (item.walkSec === undefined ? 1e9 : item.walkSec);
  items.sort((a, b) => walk(a) - walk(b));
  return seoulIds.length || items.length ? items : [];
}

/** 서울 정류소의 ARS 번호 — 근처 좌표에서 같은 정류소 ID 를 찾아 뽑는다. */
async function transitSeoulArsId(stId, lat, lon, name) {
  if (!stId || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const url = new URL(`${transitBase('seoul')}/mBus/bus/getStationByPos.bms`);
  url.searchParams.set('tmX', String(lon));
  url.searchParams.set('tmY', String(lat));
  url.searchParams.set('radius', '1000');
  const json = await transitGetJson(url.toString());
  const rows = Array.isArray(json && json.resultList) ? json.resultList : [];
  const want = String(stId).trim();
  const exact = rows.find((row) => String(row && row.stationId) === want);
  const byName =
    !exact && name
      ? rows.find((row) => tidyText(String(row.stationNm || '')).startsWith(String(name).slice(0, 6)))
      : null;
  const hit = exact || byName;
  if (!hit) return null;
  const arsId = String(hit.arsId || '').trim();
  if (!arsId || arsId === '0') return null;
  return { arsId, stId: String(hit.stationId || want), name: tidyText(String(hit.stationNm || name || '')) };
}

/** 서울 버스 도착 — m.bus.go.kr 의 정류소 도착(키 없음, 정류소의 모든 노선). */
async function transitSeoulBus(arsId, stId) {
  const url = new URL(`${transitBase('seoul')}/mBus/bus/getStationByUid.bms`);
  url.searchParams.set('arsId', String(arsId));
  const json = await transitGetJson(url.toString());
  const code = json && json.error ? String(json.error.errorCode || '') : '';
  if (code && code !== '0000') throw new Error(`seoul ${code}`);
  const rows = Array.isArray(json && json.resultList) ? json.resultList : [];
  // ARS 번호는 다른 도시에서 다시 쓰인다 — 정류소 ID 가 있으면 그 정류소만 남긴다.
  const atStop = stId ? rows.filter((row) => String(row && row.stId) === String(stId)) : [];
  const use = atStop.length ? atStop : rows;
  const stopName = use.length ? tidyText(String(use[0].stNm || '')) : '';
  const seen = new Set();
  const arrivals = [];
  for (const row of use) {
    const route = tidyText(String((row && row.rtNm) || ''));
    if (!route || seen.has(route)) continue;
    const eta = transitParseEta(row.arrmsg1);
    if (eta.state === 'end') continue;
    seen.add(route);
    arrivals.push({
      kind: 'bus',
      route,
      dir: tidyText(String(row.stationNm1 || row.adirection || '')),
      etaSec: eta.etaSec,
      etaText: transitEtaLabel(eta.etaSec, eta.state),
      stops: eta.stops,
      last: String(row.isLast1) === '1',
      secondText: tidyText(String(row.arrmsg2 || '')),
      routeType: String(row.routeType || ''),
    });
  }
  return { stopName, arrivals: transitLimit(arrivals) };
}

/** 지방 버스 도착 — daero 가 TAGO 를 대신 불러 준다(도시별 실시간 BIS). */
async function transitTagoBus(cityCode, nodeId) {
  const url = new URL(`${transitBase('tago')}/api/realtime`);
  url.searchParams.set('cityCode', String(cityCode));
  url.searchParams.set('nodeId', String(nodeId));
  const json = await transitGetJson(url.toString());
  const rows = Array.isArray(json && json.arrivals) ? json.arrivals : [];
  const seen = new Set();
  const arrivals = [];
  for (const row of rows) {
    const route = tidyText(String((row && row.routeNo) || ''));
    if (!route || seen.has(route)) continue;
    seen.add(route);
    const etaSec = Number(row.etaSec);
    const stops = Number(row.stopsLeft);
    arrivals.push({
      kind: 'bus',
      route,
      dir: '',
      etaSec: Number.isFinite(etaSec) ? etaSec : null,
      etaText: transitEtaLabel(Number.isFinite(etaSec) ? etaSec : null, Number.isFinite(etaSec) ? 'moving' : ''),
      stops: Number.isFinite(stops) ? stops : null,
      last: false,
      routeType: tidyText(String((row && row.routeType) || '')),
    });
  }
  return { stopName: '', enabled: json && json.enabled !== false, arrivals: transitLimit(arrivals) };
}

/** 공공데이터포털 TAGO 키로 직접 — 사용자가 키를 넣었을 때만(선택). */
async function transitTagoDirect(cityCode, nodeId, key) {
  const url = new URL(
    `${transitBase('data')}/1613000/ArvlInfoInqireService/getSttnAcctoArvlPrearngeInfoList`,
  );
  url.searchParams.set('serviceKey', key);
  url.searchParams.set('cityCode', String(cityCode));
  url.searchParams.set('nodeId', String(nodeId));
  url.searchParams.set('numOfRows', '12');
  url.searchParams.set('pageNo', '1');
  url.searchParams.set('_type', 'json');
  const json = await transitGetJson(url.toString());
  const body = json && json.response && json.response.body ? json.response.body : null;
  const items = body && body.items ? body.items.item : null;
  const rows = Array.isArray(items) ? items : items ? [items] : [];
  const arrivals = rows.map((row) => {
    const etaSec = Number(row.arrtime);
    const stops = Number(row.arrprevstationcnt);
    return {
      kind: 'bus',
      route: tidyText(String(row.routeno || '')),
      dir: tidyText(String(row.routeid ? '' : '')),
      etaSec: Number.isFinite(etaSec) ? etaSec : null,
      etaText: transitEtaLabel(Number.isFinite(etaSec) ? etaSec : null, 'moving'),
      stops: Number.isFinite(stops) ? stops : null,
      last: false,
      routeType: tidyText(String(row.routetp || '')),
    };
  });
  return { stopName: '', enabled: true, arrivals: transitLimit(arrivals.filter((a) => a.route)) };
}

/** 지하철 도착 — 서울 열린데이터광장(수도권). 역 이름으로 바로 묻는다.
 *  자료의 역 이름에는 끝의 "역"이 없다("서울역" ✗, "서울" ✓) — 한 번 더 시도한다. */
async function transitSubwayRows(station) {
  const url = new URL(`${transitBase('subway')}/v1/seoul-subway/arrival`);
  url.searchParams.set('stationName', station);
  const json = await transitGetJson(url.toString());
  return Array.isArray(json && json.realtimeArrivalList) ? json.realtimeArrivalList : [];
}

async function transitSubway(station) {
  const tries = [station];
  const trimmed = String(station).replace(/\s*역$/, '').trim();
  if (trimmed && trimmed !== station) tries.push(trimmed);
  let rows = [];
  for (const name of tries) {
    try {
      rows = await transitSubwayRows(name);
    } catch {
      rows = [];
    }
    if (rows.length) break;
  }
  const arrivals = [];
  for (const row of rows) {
    const line = SUBWAY_LINES[String(row.subwayId || '').trim()] || `${String(row.subwayId || '').slice(-2)}호선`;
    const trainLine = tidyText(String(row.trainLineNm || ''));
    const head = trainLine.split('-')[0] ? tidyText(trainLine.split('-')[0]) : '';
    const dir = head || tidyText(String(row.bstatnNm || ''));
    const rawSec = Number(row.barvlDt);
    const eta = transitParseEta(row.arvlMsg2);
    const arrived = String(row.arvlCd || '') === '1';
    const etaSec = arrived ? 0 : Number.isFinite(rawSec) ? rawSec : eta.etaSec;
    arrivals.push({
      kind: 'subway',
      route: line,
      dir,
      etaSec,
      etaText: arrived ? '도착' : eta.etaSec !== null ? tidyText(String(row.arvlMsg2 || '')) : transitEtaLabel(etaSec, ''),
      stops: null,
      last: String(row.lstcarAt || '') === '1',
      where: tidyText(String(row.arvlMsg3 || '')),
      updn: tidyText(String(row.updnLine || '')),
      trainKind: tidyText(String(row.btrainSttus || '')),
      receivedAt: tidyText(String(row.recptnDt || '')),
    });
  }
  return { arrivals: transitLimit(arrivals) };
}

async function handleTransit(req, res, store, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    transitFail(req, res, 405, 'method_not_allowed', 'transit 은 GET 으로 호출해 주세요.');
    return;
  }
  const op = String(url.searchParams.get('op') || 'arrive').trim().toLowerCase();
  const q = String(url.searchParams.get('q') || url.searchParams.get('station') || '').trim();
  const lat = transitNumber(url.searchParams.get('lat'), -90, 90);
  const lon = transitNumber(url.searchParams.get('lon'), -180, 180);

  if (op === 'search' || op === 'find') {
    if (!q) {
      transitFail(req, res, 400, 'missing_query', 'q(정류소·역 이름)가 필요합니다.');
      return;
    }
    const key = `search:${q}:${lat === null ? '' : lat.toFixed(3)}:${lon === null ? '' : lon.toFixed(3)}`;
    const hit = transitCacheGet(key);
    if (hit) {
      sendJson(req, res, 200, { ...hit, cached: true }, { 'X-Relay-Transit': 'hit' });
      return;
    }
    try {
      const items = await transitSearch(q, { lat, lon });
      const payload = {
        ok: true,
        op: 'search',
        query: q,
        items,
        count: items.length,
        source: 'daero GTFS 색인',
        updatedAt: new Date().toISOString(),
      };
      transitCacheSet(key, payload, true);
      sendJson(req, res, 200, payload, { 'X-Relay-Transit': 'miss' });
    } catch (err) {
      transitTransitUpstreamFail(req, res, key, 'search', err);
    }
    return;
  }

  if (op === 'near') {
    if (lat === null || lon === null) {
      transitFail(req, res, 400, 'missing_position', 'lat·lon 이 필요합니다.');
      return;
    }
    const radius = transitNumber(url.searchParams.get('radius'), 50, TRANSIT_MAX_RADIUS) || TRANSIT_DEFAULT_RADIUS;
    const key = `near:${lat.toFixed(3)}:${lon.toFixed(3)}:${radius}`;
    const hit = transitCacheGet(key);
    if (hit) {
      sendJson(req, res, 200, { ...hit, cached: true }, { 'X-Relay-Transit': 'hit' });
      return;
    }
    try {
      const items = await transitNear(lat, lon, radius);
      const payload = {
        ok: true,
        op: 'near',
        lat,
        lon,
        radius,
        items,
        count: items.length,
        source: 'daero GTFS 색인',
        updatedAt: new Date().toISOString(),
      };
      transitCacheSet(key, payload, true);
      sendJson(req, res, 200, payload, { 'X-Relay-Transit': 'miss' });
    } catch (err) {
      transitTransitUpstreamFail(req, res, key, 'near', err);
    }
    return;
  }

  if (op !== 'arrive') {
    transitFail(req, res, 400, 'unknown_op', `알 수 없는 op 입니다: ${op} (search · near · arrive)`);
    return;
  }

  const kind = String(url.searchParams.get('kind') || '').trim().toLowerCase();
  const id = String(url.searchParams.get('id') || '').trim();
  const name = String(url.searchParams.get('name') || '').trim();
  const arsId = String(url.searchParams.get('arsId') || '').trim();
  const stIdParam = String(url.searchParams.get('stId') || '').trim();
  const nodeId = String(url.searchParams.get('nodeId') || '').trim();
  // TAGO 도시 코드는 시·군 단위다(광주 24 · 수원 31010) — 두 자리로 자르면 경기·강원이 통째로 빠진다.
  const cityCodeParam = transitNumber(url.searchParams.get('cityCode'), 1, 99999);
  const userKey = String(url.searchParams.get('key') || '').trim();

  const isSubway = kind === 'subway' || id.startsWith('RS_') || (!kind && !!q && !id && !arsId);

  if (isSubway) {
    const station = tidyText(name || q || '');
    if (!station) {
      transitFail(req, res, 400, 'missing_station', 'station(역 이름)이 필요합니다.');
      return;
    }
    const key = `subway:${station}`;
    const hit = transitCacheGet(key);
    if (hit) {
      sendJson(req, res, 200, { ...hit, cached: true }, { 'X-Relay-Transit': 'hit' });
      return;
    }
    try {
      const { arrivals } = await transitSubway(station);
      const payload = {
        ok: true,
        op: 'arrive',
        kind: 'subway',
        stop: { id, name: station, kind: 'subway' },
        arrivals,
        count: arrivals.length,
        source: '서울 열린데이터광장 실시간 도착',
        ...(arrivals.length ? {} : { note: '지금 도착 예정인 열차가 없습니다(운행 시간이 아닐 수 있어요).' }),
        updatedAt: new Date().toISOString(),
      };
      transitCacheSet(key, payload, arrivals.length > 0);
      sendJson(req, res, 200, payload, { 'X-Relay-Transit': 'miss' });
    } catch (err) {
      transitTransitUpstreamFail(req, res, key, 'subway', err);
    }
    return;
  }

  // ── 버스 ────────────────────────────────────────────────────────────────
  // 서울은 ARS 번호로만 판단한다. 예전에는 stId 만 보고 서울로 갔는데, 지방 정류소도 stId 를
  // 함께 보내와(BS_3651_510560) 서울 버스 API 로 새는 바람에 "정류소를 찾지 못했습니다"가 났다.
  const isSeoul =
    !!arsId || id.startsWith('BS_1100_') || (!!stIdParam && !nodeId && !id && !cityCodeParam);
  let tagoNode = nodeId || (id.startsWith('BS_TAGO_') ? id.slice('BS_TAGO_'.length) : '');
  let stopName = name;

  if (!isSeoul && !tagoNode) {
    if (!id && !stIdParam) {
      transitFail(req, res, 400, 'missing_stop', 'id · arsId · nodeId 중 하나가 필요합니다.');
      return;
    }
    // 실시간을 주는 것은 BS_TAGO_ 정류소뿐 — 같은 이름·자리로 한 번 찾아 본다.
    const found = await transitResolveStop(name, lat, lon);
    if (!found) {
      transitFail(
        req,
        res,
        404,
        'no_realtime_stop',
        '이 정류소는 실시간 도착을 주지 않습니다. 이름으로 다시 찾거나 다른 정류소를 골라 주세요.',
      );
      return;
    }
    tagoNode = found.nodeId;
    stopName = stopName || found.name;
  }

  const cityList = cityCodeParam
    ? [{ code: cityCodeParam, name: transitCityName(cityCodeParam) }]
    : isSeoul
      ? []
      : transitCityCandidates(tagoNode, lat, lon);
  let tagoCity = cityList.length ? cityList[0].code : null;

  const cacheKey = isSeoul
    ? `bus:seoul:${arsId || stIdParam || id}:${stIdParam}`
    : `bus:tago:${cityList.map((city) => city.code).join('.')}:${tagoNode}:${userKey ? 'k' : ''}`;
  const hit = transitCacheGet(cacheKey);
  if (hit) {
    // 같은 TAGO 정류소를 다른 ID·이름으로 불렀을 수 있다(BS_3651_510560 과 BS_KOTI_HWA_2004 는
    // 같은 자리다). 지난 답에서는 도착 정보만 빌리고, 정류소 표시는 이번 요청 것을 쓴다.
    const echoed = hit.stop
      ? { ...hit.stop, ...(id ? { id } : {}), ...(stopName ? { name: stopName } : {}) }
      : hit.stop;
    sendJson(
      req,
      res,
      200,
      { ...hit, ...(echoed ? { stop: echoed } : {}), cached: true },
      { 'X-Relay-Transit': 'hit' },
    );
    return;
  }

  try {
    let stopArsId = arsId;
    let stopStId = stIdParam || (id.startsWith('BS_1100_') ? id.slice('BS_1100_'.length) : '');
    let result = null;
    let source = '';

    if (isSeoul) {
      if (!stopArsId) {
        const resolved = await transitSeoulArsId(stopStId, lat, lon, name);
        if (!resolved) {
          transitFail(
            req,
            res,
            404,
            'stop_not_found',
            '이 정류소의 ARS 번호를 찾지 못했습니다. 위치를 갱신하거나 "내 주변"에서 다시 골라 주세요.',
          );
          return;
        }
        stopArsId = resolved.arsId;
        stopStId = resolved.stId || stopStId;
        stopName = stopName || resolved.name;
      }
      result = await transitSeoulBus(stopArsId, stopStId);
      source = '서울시 버스정보(m.bus.go.kr)';
    } else if (userKey && tagoCity) {
      result = await transitTagoDirect(tagoCity, tagoNode, userKey);
      source = '공공데이터포털 TAGO(내 키)';
    } else {
      if (!cityList.length) {
        transitFail(
          req,
          res,
          404,
          'no_realtime_city',
          '이 정류소의 도시 코드를 알 수 없습니다. cityCode 를 함께 보내 주세요.',
        );
        return;
      }
      // 접두어를 여러 시·군이 같이 쓰는 곳(GGB·TSB …)은 가까운 도시부터 몇 곳만 물어 본다 —
      // 엉뚱한 도시 코드로 물으면 TAGO 가 조용히 빈 답을 주기 때문이다.
      for (const city of cityList.slice(0, 3)) {
        const tried = await transitTagoBus(city.code, tagoNode);
        if (!result) {
          result = tried;
          tagoCity = city.code;
        }
        if (tried.arrivals.length) {
          result = tried;
          tagoCity = city.code;
          break;
        }
      }
      source = 'daero TAGO 실시간 도착';
    }

    const arrivals = result.arrivals || [];
    const payload = {
      ok: true,
      op: 'arrive',
      kind: 'bus',
      stop: {
        id,
        kind: 'bus',
        name: tidyText(result.stopName || stopName || ''),
        ...(stopArsId ? { arsId: stopArsId } : {}),
        ...(stopStId ? { stId: stopStId } : {}),
        ...(tagoCity ? { cityCode: tagoCity } : {}),
        ...(tagoNode ? { nodeId: tagoNode } : {}),
      },
      arrivals,
      count: arrivals.length,
      source,
      ...(arrivals.length
        ? {}
        : {
            note:
              result.enabled === false
                ? '이 도시는 실시간 버스 도착을 주지 않습니다.'
                : '지금 도착 예정인 버스가 없습니다(운행 시간이 아닐 수 있어요).',
          }),
      updatedAt: new Date().toISOString(),
    };
    transitCacheSet(cacheKey, payload, true);
    sendJson(req, res, 200, payload, { 'X-Relay-Transit': 'miss' });
  } catch (err) {
    transitTransitUpstreamFail(req, res, cacheKey, 'arrive', err);
  }
}

/** 원천이 잠깐 죽어도 지난 값을 보여 준다 — 안경이 "정보 없음"으로 굳지 않게. */
function transitTransitUpstreamFail(req, res, key, op, err) {
  // eslint-disable-next-line no-console
  console.warn('[txdenton-relay] transit', op, err && err.message ? err.message : err);
  const stale = transitCacheStale(key);
  if (stale) {
    sendJson(
      req,
      res,
      200,
      { ...stale, cached: true, stale: true, warning: '실시간 자료에 잠깐 닿지 못해 지난 값을 보여 줍니다.' },
      { 'X-Relay-Transit': 'stale' },
    );
    return;
  }
  transitFail(req, res, 502, 'transit_unavailable', '실시간 도착 정보를 받지 못했어요. 잠시 뒤 다시 시도해 주세요.');
}

/* ══════════════════════════════════════════════ 🏪 국내 상호 찾기 (1.5.0)
 *
 *   ?action=place&q=티파라치[&lat=35.1498&lon=126.8427][&limit=10][&nocache=1]
 *   → { ok, query, center, count, places:[{ name, address, roadAddress, jibunAddress,
 *        lat, lon, kind, category, tel, distance }], source:'Kakao Map', updatedAt }
 *
 *   왜 필요한가: Even Navi 는 목적지를 Photon·Nominatim(둘 다 무료·키 없음)으로 찾는데,
 *   둘 다 한국 동네 가게 이름의 색인이 거의 없다. "티파라치"(광주 치평동 카페)를 넣으면
 *   아무것도 못 찾는다. 카카오맵이 자기 지도 화면에서 쓰는 검색(map.daum)은 키 없이 열려
 *   있어서, 여기서 대신 불러 JSON 으로 바꿔 준다(무료·키 없음·token 없음).
 *
 *   카카오는 한국 안의 장소만 안다. 해외 목적지는 빈 목록을 돌려주고, 앱은 그대로
 *   Photon·Nominatim 결과를 쓴다(해외가 한국 API 때문에 느려지지 않게) — 그래서 이 액션이
 *   실패해도 앱은 조용히 계속 간다.
 */

const PLACE_TTL_SECONDS = 600;
const PLACE_FETCH_TIMEOUT_MS = 7000;
const PLACE_DEFAULT_LIMIT = 10;
const PLACE_MAX_LIMIT = 20;
const PLACE_MAX_QUERY_CHARS = 80;
/** 캐시는 인스턴스 메모리에만 둔다(공개 검색 결과라 저장소까지 갈 필요가 없다). */
const PLACE_CACHE_MAX = 200;
const placeCache = new Map();

/** 카카오맵 검색 주소(테스트에서는 TXDENTON_KAKAO_PLACE_BASE 로 가짜 서버를 가리킨다). */
function kakaoPlaceBase() {
  return String(
    process.env.TXDENTON_KAKAO_PLACE_BASE || 'https://search.map.kakao.com/mapsearch/map.daum',
  ).replace(/\/+$/, '');
}

function kakaoPlaceUrl(query) {
  const params = new URLSearchParams({ q: query, msFlag: 'A', sort: '0', page: '1' });
  return `${kakaoPlaceBase()}?${params.toString()}`;
}

function placeMeters(center, lat, lon) {
  if (!center) return undefined;
  return Math.round(transitMeters(center.lat, center.lon, lat, lon));
}

/**
 * 카카오 지도 검색의 답 → 장소 목록.
 *   place[]  : 가게·시설(도로명 new_address, 지번 address, 좌표 lat/lon, 업종 last_cate_name)
 *   address[]: 주소만 걸린 결과("마륵로 116" 같은 질의) — 도로명 addr
 */
function parseKakaoPlaces(json, limit = PLACE_DEFAULT_LIMIT, center = null) {
  const out = [];
  const rows = Array.isArray(json && json.place) ? json.place : [];
  for (const row of rows) {
    if (out.length >= limit) break;
    if (!row || typeof row !== 'object') continue;
    const lat = Number(row.lat);
    const lon = Number(row.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    const name = tidyText(row.name === null || row.name === undefined ? '' : row.name).slice(0, 80);
    if (!name) continue;
    const road = tidyText(row.new_address === null || row.new_address === undefined ? '' : row.new_address).slice(0, 80);
    const jibun = tidyText(row.address === null || row.address === undefined ? '' : row.address).slice(0, 80);
    const category = [row.cate_name_depth1, row.cate_name_depth2, row.cate_name_depth3]
      .map((v) => tidyText(v === null || v === undefined ? '' : v))
      .filter(Boolean)
      .join(' · ');
    const kind = tidyText(row.last_cate_name || row.cate_name_depth3 || '');
    const tel = tidyText(row.tel === null || row.tel === undefined ? '' : row.tel).slice(0, 30);
    out.push({
      name,
      // 안내에는 도로명 주소를 먼저 쓴다(지번은 따로 담아 둔다).
      address: road || jibun,
      ...(road ? { roadAddress: road } : {}),
      ...(jibun && jibun !== road ? { jibunAddress: jibun } : {}),
      lat: round(lat, 7),
      lon: round(lon, 7),
      kind: kind || '가게',
      ...(category ? { category } : {}),
      ...(tel ? { tel } : {}),
      ...(row.confirmid ? { id: String(row.confirmid) } : {}),
      source: 'kakao',
      ...(center ? { distance: placeMeters(center, lat, lon) } : {}),
    });
  }
  const addrs = Array.isArray(json && json.address) ? json.address : [];
  for (const row of addrs) {
    if (out.length >= limit) break;
    if (!row || typeof row !== 'object') continue;
    const lat = Number(row.lat);
    const lon = Number(row.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    const label = tidyText(row.addr === null || row.addr === undefined ? '' : row.addr).slice(0, 80);
    if (!label) continue;
    if (out.some((p) => p.name === label || p.address === label)) continue;
    out.push({
      name: label,
      address: label,
      roadAddress: label,
      lat: round(lat, 7),
      lon: round(lon, 7),
      kind: '주소',
      source: 'kakao',
      ...(center ? { distance: placeMeters(center, lat, lon) } : {}),
    });
  }
  return out;
}

async function handlePlace(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    fail(req, res, 405, 'method_not_allowed', 'place 는 GET 으로 호출해 주세요.');
    return;
  }
  const rawQuery = url.searchParams.get('q');
  const q = tidyText(rawQuery === null || rawQuery === undefined ? '' : rawQuery).slice(0, PLACE_MAX_QUERY_CHARS);
  if (!q) {
    fail(req, res, 400, 'missing_query', 'q 에 찾을 가게 이름을 넣어 주세요. 예) ?action=place&q=티파라치');
    return;
  }
  const lat = Number(url.searchParams.get('lat'));
  const lon = Number(url.searchParams.get('lon'));
  const center =
    Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180
      ? { lat, lon }
      : null;
  const limit = clampInt(url.searchParams.get('limit'), 1, PLACE_MAX_LIMIT, PLACE_DEFAULT_LIMIT);
  const key = `${q.toLowerCase()}|${center ? `${center.lat.toFixed(3)},${center.lon.toFixed(3)}` : '-'}|${limit}`;
  const now = Date.now();
  const age = (row) => Math.max(0, now - Number(row && row.at));

  if (!flag(url, 'nocache')) {
    const hit = placeCache.get(key);
    if (hit && hit.payload && age(hit) <= PLACE_TTL_SECONDS * 1000) {
      sendJson(
        req,
        res,
        200,
        { ...hit.payload, cached: true, ageMs: age(hit) },
        { 'X-Relay-Place': 'hit' },
      );
      return;
    }
  }

  let places = null;
  try {
    const upstream = await fetch(kakaoPlaceUrl(q), {
      headers: {
        // 카카오맵 화면과 같은 UA — 빈 답이나 406 을 피한다.
        'User-Agent':
          'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
        Accept: 'application/json, text/plain;q=0.9, */*;q=0.8',
        'Accept-Language': 'ko-KR,ko;q=0.9,en;q=0.6',
        Referer: 'https://map.kakao.com/',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(PLACE_FETCH_TIMEOUT_MS),
    });
    if (!upstream.ok) throw new Error(`kakao place ${upstream.status}`);
    places = parseKakaoPlaces(await upstream.json(), limit, center);
  } catch (err) {
    places = null;
    // eslint-disable-next-line no-console
    console.warn('[txdenton-relay] place', q, err && err.message ? err.message : err);
  }

  // 카카오에 닿지 못했을 때만 실패다. "그런 가게가 없다"는 정상 답(빈 목록)이다.
  if (!places) {
    const stale = placeCache.get(key);
    if (stale && stale.payload) {
      sendJson(
        req,
        res,
        200,
        {
          ...stale.payload,
          cached: true,
          stale: true,
          ageMs: age(stale),
          warning: '국내 상호 검색에 잠깐 닿지 못해 지난 값을 보여 줍니다.',
        },
        { 'X-Relay-Place': 'stale' },
      );
      return;
    }
    fail(req, res, 502, 'place_unavailable', '국내 상호 검색에 닿지 못했어요. 잠시 뒤 다시 시도해 주세요.', {
      'X-Relay-Place': 'error',
    });
    return;
  }

  const payload = {
    ok: true,
    query: q,
    center,
    count: places.length,
    places,
    source: 'Kakao Map',
    updatedAt: new Date().toISOString(),
    cached: false,
  };
  placeCache.set(key, { at: now, payload });
  if (placeCache.size > PLACE_CACHE_MAX) {
    for (const oldest of placeCache.keys()) {
      placeCache.delete(oldest);
      if (placeCache.size <= PLACE_CACHE_MAX) break;
    }
  }
  sendJson(req, res, 200, payload, { 'X-Relay-Place': 'miss' });
}

/* ══════════════════════════════════════ 🚶 티맵 보행자 경로 (1.6.0)
 *
 *   GET ?action=walk&startLat=35.1462&startLng=126.8441&endLat=35.1537&endLng=126.8496
 *       [&startName=티파라치][&endName=서부경찰서][&nocache=1]
 *   → { ok, provider:'tmap', start, end, totalDistance, totalTime,
 *       steps:[{ turnType, description, name, distance, time, lat, lon }],
 *       geometry:[[lng,lat],...], source:'TMAP pedestrian', updatedAt }
 *
 *   왜 중계를 거치나: TMAP appKey 는 비밀이라 안경 앱(웹뷰)에 넣을 수 없다. 키는
 *   Vercel 환경변수 TMAP_APP_KEY 에만 두고, 여기서 SK open API 를 대신 부른다.
 *   TMAP 보행자 API 는 startName·endName 이 필수라(없으면 400 '필수 파라메터가 없습니다.')
 *   중계가 이름 없는 호출에 '출발지'·'도착지'를 채워 보낸다(1.6.1).
 *   TMAP Free 는 보행자 경로 1,000건/일이고 한도를 넘으면 429 로 막힌다(0원).
 *   그때도 앱이 멈추지 않도록 실패는 모두 ok:false 로 답하고, 앱은 무료 도보
 *   (routing.openstreetmap.de/routed-foot)로 넘어간다.
 *
 *   키가 없으면(tmap_not_configured) 절대 밖으로 나가지 않고 그대로 알린다.
 */

const WALK_TTL_SECONDS = 60;
const WALK_FETCH_TIMEOUT_MS = 7000;
/** 같은 코너를 다시 계산할 때(엔진 전환·재시도) 하루 한도를 아끼는 캐시. */
const WALK_CACHE_MAX = 100;
const walkCache = new Map();

/** 테스트에서는 TXDENTON_TMAP_BASE 로 가짜 서버를 가리킨다. */
function tmapBase() {
  return String(process.env.TXDENTON_TMAP_BASE || 'https://apis.openapi.sk.com').replace(/\/+$/, '');
}

function tmapAppKey() {
  return String(process.env.TMAP_APP_KEY || '').trim();
}

function tmapCoordinate(value, limit) {
  // 빈 값은 0 이 아니라 "없음"이다(Number(null) === 0 에 속지 않는다).
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || Math.abs(n) > limit) return null;
  return n;
}

function tmapPoint(feature) {
  const p =
    feature && feature.properties && typeof feature.properties === 'object' ? feature.properties : {};
  const coords =
    feature && feature.geometry && Array.isArray(feature.geometry.coordinates)
      ? feature.geometry.coordinates
      : null;
  if (!coords || coords.length < 2) return null;
  const lon = tmapCoordinate(coords[0], 180);
  const lat = tmapCoordinate(coords[1], 90);
  if (lon === null || lat === null) return null;
  return { lon, lat, p };
}

/**
 * TMAP 보행자 GeoJSON(FeatureCollection) → 우리가 쓰는 모양.
 *
 *   Point      : 회전 지점(turnType, description, name)
 *   LineString : 그 지점에서 다음 지점까지의 길(distance, time, name)
 *
 *   TMAP 은 회전의 distance·time 을 LineString 쪽에 담는다(Point 에는 없을 때가
 *   많다). 그래서 Point 의 index 와 같은 LineString 들의 거리·시간을 더해 회전
 *   하나의 구간 길이로 삼는다.
 */
function parseTmapPedestrian(json) {
  const features = Array.isArray(json && json.features) ? json.features : [];
  if (!features.length) return null;

  const geometry = [];
  const steps = [];

  // 실제 응답은 feature 마다 index 가 1씩 늘고(Point 0, LineString 1, Point 2, …),
  // 한 회전(Point) 뒤에 그 회전에서 다음 회전까지의 LineString 이 한 개 이상 붙는다.
  // 그래서 index 로 짝을 맞추지 않고 순서대로 읽는다 — LineString 은 바로 앞 Point 의
  // 구간 길이·시간·도로명이다. (Point 의 name 은 '일로빌딩' 같은 landmark 이름이다.)
  for (const feature of features) {
    if (!feature || typeof feature !== 'object') continue;
    const kind = feature.geometry && feature.geometry.type;
    const props = feature.properties && typeof feature.properties === 'object' ? feature.properties : {};
    if (kind === 'LineString') {
      const coords = Array.isArray(feature.geometry.coordinates) ? feature.geometry.coordinates : [];
      for (const pair of coords) {
        const lon = tmapCoordinate(Array.isArray(pair) ? pair[0] : null, 180);
        const lat = tmapCoordinate(Array.isArray(pair) ? pair[1] : null, 90);
        if (lon === null || lat === null) continue;
        const last = geometry[geometry.length - 1];
        // 이어 붙이는 자리의 같은 점은 한 번만.
        if (last && last[0] === round(lon, 7) && last[1] === round(lat, 7)) continue;
        geometry.push([round(lon, 7), round(lat, 7)]);
      }
      const step = steps[steps.length - 1];
      if (step) {
        const d = Number(props.distance);
        const t = Number(props.time);
        step.distance += Number.isFinite(d) ? Math.max(0, d) : 0;
        step.time += Number.isFinite(t) ? Math.max(0, t) : 0;
        const road = tidyText(props.name === null || props.name === undefined ? '' : props.name).slice(0, 60);
        if (!step.name && road) step.name = road;
      }
      continue;
    }
    if (kind === 'Point') {
      const point = tmapPoint(feature);
      if (!point) continue;
      const turnType = Number(point.p.turnType);
      const ownD = Number(point.p.distance);
      const ownT = Number(point.p.time);
      steps.push({
        ...(Number.isFinite(turnType) ? { turnType } : {}),
        description: tidyText(
          point.p.description === null || point.p.description === undefined ? '' : point.p.description,
        ).slice(0, 120),
        // 도로명은 뒤따르는 LineString 이 채운다(없으면 빈 문자열).
        name: '',
        distance: Number.isFinite(ownD) ? Math.max(0, ownD) : 0,
        time: Number.isFinite(ownT) ? Math.max(0, ownT) : 0,
        lat: round(point.lat, 7),
        lon: round(point.lon, 7),
      });
    }
  }

  if (!steps.length) return null;

  const head = (features[0] && features[0].properties) || {};
  let totalDistance = Number(head.totalDistance);
  let totalTime = Number(head.totalTime);
  if (!Number.isFinite(totalDistance) || totalDistance <= 0) {
    totalDistance = steps.reduce((sum, s) => sum + s.distance, 0);
  }
  if (!Number.isFinite(totalTime) || totalTime <= 0) {
    totalTime = steps.reduce((sum, s) => sum + s.time, 0);
  }

  return {
    totalDistance: Math.round(totalDistance),
    totalTime: Math.round(totalTime),
    // 화면·테스트에 쓰는 값은 정수로.
    steps: steps.map((s) => ({ ...s, distance: Math.round(s.distance), time: Math.round(s.time) })),
    geometry,
  };
}

async function handleWalk(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    fail(req, res, 405, 'method_not_allowed', 'walk 는 GET 으로 호출해 주세요.');
    return;
  }
  const startLat = tmapCoordinate(url.searchParams.get('startLat'), 90);
  const startLng = tmapCoordinate(url.searchParams.get('startLng'), 180);
  const endLat = tmapCoordinate(url.searchParams.get('endLat'), 90);
  const endLng = tmapCoordinate(url.searchParams.get('endLng'), 180);
  if (startLat === null || startLng === null || endLat === null || endLng === null) {
    fail(
      req,
      res,
      400,
      'missing_coordinates',
      'startLat·startLng·endLat·endLng 를 모두 넣어 주세요. 예) ?action=walk&startLat=35.1462&startLng=126.8441&endLat=35.1537&endLng=126.8496',
    );
    return;
  }
  // TMAP 보행자 경로는 startName·endName 이 필수다. 비우면 400 '필수 파라메터가 없습니다.'
  // 가 오므로 이름이 없을 때는 '출발지'·'도착지'를 채워 보낸다(좌표만 아는 앱 호출도 통과).
  const startName = tidyText(url.searchParams.get('startName') || '').slice(0, 60) || '출발지';
  const endName = tidyText(url.searchParams.get('endName') || '').slice(0, 60) || '도착지';
  const start = { lat: round(startLat, 7), lon: round(startLng, 7), name: startName };
  const end = { lat: round(endLat, 7), lon: round(endLng, 7), name: endName };

  const key = `${start.lat},${start.lon}|${end.lat},${end.lon}`;
  const now = Date.now();
  if (!flag(url, 'nocache')) {
    const hit = walkCache.get(key);
    if (hit && now - hit.at <= WALK_TTL_SECONDS * 1000) {
      sendJson(req, res, 200, { ...hit.payload, cached: true, ageMs: now - hit.at }, { 'X-Relay-Walk': 'hit' });
      return;
    }
  }

  const appKey = tmapAppKey();
  if (!appKey) {
    sendJson(
      req,
      res,
      200,
      {
        ok: false,
        error: 'tmap_not_configured',
        message: '티맵 키가 중계에 아직 없습니다. Vercel 환경변수 TMAP_APP_KEY 를 넣어 주세요.',
      },
      { 'X-Relay-Walk': 'unconfigured' },
    );
    return;
  }

  const body = {
    startX: String(start.lon),
    startY: String(start.lat),
    endX: String(end.lon),
    endY: String(end.lat),
    startName,
    endName,
    reqCoordType: 'WGS84GEO',
    resCoordType: 'WGS84GEO',
  };

  let parsed = null;
  let failure = null;
  try {
    const upstream = await fetch(`${tmapBase()}/tmap/routes/pedestrian?version=1`, {
      method: 'POST',
      headers: {
        appKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(WALK_FETCH_TIMEOUT_MS),
    });
    if (!upstream.ok) {
      // TMAP 은 { error: { code, message } } 로 이유를 알려 준다.
      let detail = '';
      try {
        const errJson = await upstream.json();
        detail = tidyText((errJson && errJson.error && errJson.error.message) || '').slice(0, 120);
      } catch {
        /* 본문이 JSON 이 아닐 수 있다 */
      }
      failure = {
        status: upstream.status,
        error:
          upstream.status === 429
            ? 'tmap_quota'
            : upstream.status === 401 || upstream.status === 403
              ? 'tmap_unauthorized'
              : 'tmap_unavailable',
        message:
          upstream.status === 429
            ? '티맵 무료 한도(보행자 경로 1,000건/일)를 넘었어요. 무료 도보로 안내합니다.'
            : upstream.status === 401 || upstream.status === 403
              ? '티맵 키가 거절되었어요. 무료 도보로 안내합니다.'
              : `티맵 경로를 받지 못했어요(${upstream.status}). 무료 도보로 안내합니다.`,
        ...(detail ? { detail } : {}),
      };
    } else {
      parsed = parseTmapPedestrian(await upstream.json());
      if (!parsed) {
        failure = { status: 502, error: 'tmap_empty', message: '티맵이 빈 경로를 주었어요. 무료 도보로 안내합니다.' };
      }
    }
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn('[txdenton-relay] walk', err && err.message ? err.message : err);
    failure = { status: 502, error: 'tmap_unavailable', message: '티맵 경로를 받지 못했어요. 무료 도보로 안내합니다.' };
  }

  if (!parsed) {
    sendJson(
      req,
      res,
      200,
      { ok: false, provider: 'tmap', start, end, ...failure },
      { 'X-Relay-Walk': 'error' },
    );
    return;
  }

  const payload = {
    ok: true,
    provider: 'tmap',
    start,
    end,
    totalDistance: parsed.totalDistance,
    totalTime: parsed.totalTime,
    steps: parsed.steps,
    geometry: parsed.geometry,
    source: 'TMAP pedestrian',
    updatedAt: new Date().toISOString(),
    cached: false,
  };
  walkCache.set(key, { at: now, payload });
  if (walkCache.size > WALK_CACHE_MAX) {
    for (const oldest of walkCache.keys()) {
      walkCache.delete(oldest);
      if (walkCache.size <= WALK_CACHE_MAX) break;
    }
  }
  sendJson(req, res, 200, payload, { 'X-Relay-Walk': 'miss' });
}

module.exports = async function handler(req, res) {
  setBaseHeaders(res);

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Content-Length', '0');
    res.end();
    return;
  }

  const url = parseUrl(req);
  const action = String(url.searchParams.get('action') || '').trim().toLowerCase();
  const store = openStore();

  try {
    if (!action) {
      sendJson(req, res, 200, {
        ok: true,
        service: SERVICE,
        version: VERSION,
        kv: store.kind === 'kv',
        actions: {
          health: 'GET  ?action=health',
          arm: 'POST ?action=arm&token=...&seconds=120',
          disarm: 'POST ?action=disarm&token=...',
          poll: 'GET  ?action=poll&token=...            → "1" / "0"  (JSON: &format=json)',
          'photo (POST)': 'POST ?action=photo&token=...      (raw image/*, JSON { imageBase64 }, multipart)',
          'photo (GET)': 'GET  ?action=photo&token=...      (&consume=1, &raw=1)',
          quote:
            'GET  ?action=quote&symbols=005930.KS,028300.KQ,NVDA,^KS11  → { quotes, fx }  (60초 캐시, 기본값 있음)',
          notify: 'POST ?action=notify&token=...     (JSON { title, text, app } · form · text/plain)',
          notify_poll: 'GET  ?action=notify_poll&token=... → { notification }  (받은 알림은 사라짐)',
          location:
            'GET  ?action=location&token=...&lat=16.0544&lon=108.2472[&label=]  → 좌표 저장 · 좌표 없이 부르면 지금 저장된 위치',
          news:
            'GET  ?action=news&cat=top|economy|tech|society[&limit=10][&nocache=1]  → { items }  (5분 캐시)',
          widget:
            'GET  ?action=widget                                    → { cardLine1..4, expLine1..8 }  (안경 홈 대시보드 위젯 · 시세·날씨·환율)',
          transit:
            'GET  ?action=transit&op=search|near|arrive            → 버스·지하철 실시간 도착(무료·키 없음, 15초 캐시)',
          place:
            'GET  ?action=place&q=티파라치[&lat=35.1498&lon=126.8427][&limit=10]  → 국내 상호·주소 찾기(무료·키 없음, 10분 캐시)',
          walk:
            'GET  ?action=walk&startLat=..&startLng=..&endLat=..&endLng=..[&startName=][&endName=]  → 티맵 보행자 경로(키는 서버에만, 1분 캐시)',
        },
      });
      return;
    }

    const token = tokenFrom(req, url);

    if (action === 'health') {
      await handleHealth(req, res, store);
      return;
    }

    // 시세·뉴스·위젯·버스도착·국내상호는 공개 자료라 token 없이도 읽을 수 있다. 나머지는 모두 token 이 방 이름이다.
    if (
      action !== 'quote' &&
      action !== 'news' &&
      action !== 'widget' &&
      action !== 'transit' &&
      action !== 'place' &&
      action !== 'walk'
    ) {
      if (!token) {
        fail(req, res, 400, 'missing_token', 'token 이 필요합니다. ?token=... 또는 X-Relay-Token 헤더로 6자 이상 보내 주세요.');
        return;
      }
      if (token.length < MIN_TOKEN_LENGTH) {
        fail(req, res, 400, 'token_too_short', `token 은 ${MIN_TOKEN_LENGTH}자 이상이어야 합니다.`);
        return;
      }
      if (token.length > MAX_TOKEN_LENGTH) {
        fail(req, res, 400, 'token_too_long', `token 은 ${MAX_TOKEN_LENGTH}자 이하여야 합니다.`);
        return;
      }
    }

    switch (action) {
      case 'arm': {
        if (req.method !== 'POST') {
          fail(req, res, 405, 'method_not_allowed', 'arm 은 POST 로 호출해 주세요.');
          return;
        }
        await handleArm(req, res, store, token, url);
        return;
      }
      case 'disarm': {
        if (req.method !== 'POST') {
          fail(req, res, 405, 'method_not_allowed', 'disarm 은 POST 로 호출해 주세요.');
          return;
        }
        await handleDisarm(req, res, store, token);
        return;
      }
      case 'poll': {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          fail(req, res, 405, 'method_not_allowed', 'poll 은 GET 으로 호출해 주세요.');
          return;
        }
        await handlePoll(req, res, store, token, url);
        return;
      }
      case 'photo': {
        if (req.method === 'POST') {
          await handlePhotoPost(req, res, store, token, url);
          return;
        }
        if (req.method === 'GET' || req.method === 'HEAD') {
          await handlePhotoGet(req, res, store, token, url);
          return;
        }
        fail(req, res, 405, 'method_not_allowed', 'photo 는 POST 로 올리고 GET 으로 받습니다.');
        return;
      }
      // 📈 시세는 token 이 필요 없다(공개 시세·환율만 담고, 누구의 것도 아니다).
      case 'quote': {
        await handleQuote(req, res, store, url);
        return;
      }
      case 'notify': {
        await handleNotify(req, res, store, token, url);
        return;
      }
      case 'notify_poll':
      case 'notifypoll': {
        await handleNotifyPoll(req, res, store, token);
        return;
      }
      case 'location': {
        await handleLocation(req, res, store, token, url);
        return;
      }
      // 📰 뉴스도 token 이 필요 없다(공개 헤드라인).
      case 'news': {
        await handleNews(req, res, store, url);
        return;
      }
      // 📊 안경 홈 위젯도 공개 시세·날씨·환율만 담는다.
      case 'widget': {
        await handleWidget(req, res, store, url);
        return;
      }
      // 🚌 버스·지하철 실시간 도착도 공개 자료다(서울 버스·수도권 지하철·지방 TAGO).
      case 'transit': {
        await handleTransit(req, res, store, url);
        return;
      }
      // 🏪 국내 동네 가게 이름도 공개 자료다(카카오맵이 지도 화면에서 쓰는 검색).
      case 'place': {
        await handlePlace(req, res, url);
        return;
      }
      // 🚶 티맵 보행자 경로 — 키는 이 서버의 환경변수에만 있고 응답에는 담지 않는다.
      case 'walk': {
        await handleWalk(req, res, url);
        return;
      }
      default:
        fail(req, res, 400, 'unknown_action', `알 수 없는 action 입니다: ${action}`, {
          'X-Relay-Store': store.kind,
        });
    }
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('[txdenton-relay]', err && err.stack ? err.stack : err);
    if (!res.headersSent) {
      fail(req, res, 500, 'server_error', err && err.message ? err.message : 'relay error');
    } else {
      try {
        res.end();
      } catch {
        /* already closed */
      }
    }
  }
};

// Vercel 이 함수 설정을 읽을 때 참고할 수 있도록 남겨 둔다.
module.exports.config = { api: { bodyParser: false } };
module.exports.MAX_PHOTO_BYTES = MAX_PHOTO_BYTES;
