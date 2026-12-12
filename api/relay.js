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
const VERSION = '1.0.0';

const MAX_PHOTO_BYTES = 4 * 1024 * 1024; // 4MB (Vercel 요청 본문 한도 4.5MB)
const PHOTO_TTL_SECONDS = 180;
const DEFAULT_ARM_SECONDS = 120;
const MAX_ARM_SECONDS = 900;
const MIN_TOKEN_LENGTH = 6;
const MAX_TOKEN_LENGTH = 200;

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Relay-Token',
  'Access-Control-Max-Age': '86400',
  'Access-Control-Expose-Headers': 'Content-Type, Content-Length, X-Relay-Store',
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

function localFile(token) {
  return path.join(TMP_DIR, `txdenton-relay-${sha(token)}.json`);
}

function pruneLocal() {
  const now = Date.now();
  for (const [key, entry] of LOCAL) {
    const armedAlive = Number(entry.armed) > now;
    const photoAlive = entry.photo && Number(entry.photo.expiresAt) > now;
    if (!armedAlive && !photoAlive) LOCAL.delete(key);
  }
}

function localEntry(token) {
  const key = sha(token);
  const cached = LOCAL.get(key);
  if (cached) return cached;
  const entry = { armed: null, photo: null };
  try {
    const parsed = JSON.parse(fs.readFileSync(localFile(token), 'utf8'));
    if (parsed && typeof parsed === 'object') {
      const armed = Number(parsed.armed);
      if (Number.isFinite(armed) && armed > 0) entry.armed = armed;
      if (parsed.photo && typeof parsed.photo === 'object') entry.photo = parsed.photo;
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
};

/* ------------------------------------------------ Upstash / Vercel KV REST */

function kvOps(cfg) {
  const warnings = [];
  const armedKey = (token) => `txdenton:${sha(token)}:armed`;
  const photoKey = (token) => `txdenton:${sha(token)}:photo`;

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
      limits: { maxPhotoBytes: MAX_PHOTO_BYTES, photoTtlSeconds: PHOTO_TTL_SECONDS, defaultArmSeconds: DEFAULT_ARM_SECONDS },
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

/* ---------------------------------------------------------------- handler */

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
        },
      });
      return;
    }

    const token = tokenFrom(req, url);

    if (action === 'health') {
      await handleHealth(req, res, store);
      return;
    }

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
