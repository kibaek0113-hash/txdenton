#!/usr/bin/env node
/**
 * api/relay.js 자체 점검 스크립트.
 *
 *   node scripts/test-relay.mjs
 *
 * ① KV 환경변수가 없을 때(메모리 + /tmp 저장) 전체 흐름
 *      arm → poll("1") → photo POST → poll("0") → photo GET(consume=1) → photo GET(hasPhoto:false)
 * ② 가짜 Upstash REST 서버를 띄워 KV 저장 경로도 같은 흐름으로 검증
 * ③ 경계 조건: 토큰 없음/짧음, 강제 업로드, 4MB 초과, 대기 만료, 토큰 분리, multipart, raw 이미지
 *   1.1.0 추가: ?action=quote (기본 종목·한국어 이름·60초 캐시·실패 처리) 과
 *      ?action=notify / notify_poll (JSON·form·text, 순서, 소비, 토큰 분리, 120초 보관)
 *   1.1.2 추가: ?action=location (GET·POST 좌표 저장·읽기, 범위 검증, 24시간 TTL, 토큰 분리)
 *      Yahoo/환율은 진짜 인터넷을 부르지 않는다: TXDENTON_YAHOO_BASE · TXDENTON_FX_BASE 로
 *      이 스크립트가 띄운 가짜 서버를 가리킨다.
 *   1.4.0 추가: ?action=transit (서울 버스 도착 · 수도권 지하철 · TAGO 지방 버스, 15초 캐시)
 *      — TXDENTON_TRANSIT_* 로 가짜 원천을 가리킨다.
 *   1.2.0 추가: ?action=news (카테고리 4개 · 제목/출처/시각/링크/3줄 · 5분 캐시 · 토큰 없이 ·
 *      구글이 죽으면 지난 헤드라인) — TXDENTON_NEWS_BASE 로 가짜 구글 뉴스를 가리킨다.
 *   1.6.0 추가: ?action=walk (티맵 보행자 경로 — 키는 서버 환경변수에만, 1분 캐시,
 *      한도·키 오류는 ok:false 로 답해 앱이 무료 도보로 넘어가게) — TXDENTON_TMAP_BASE.
 *   1.6.1: 티맵이 요구하는 startName·endName 을 중계가 채운다 — 이름 없는 호출은
 *      '출발지'·'도착지'를 보내고, 가짜 티맵도 실제처럼 없으면 400 을 준다.
 */

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// 테스트가 /tmp 를 어지럽히지 않도록 저장 폴더를 따로 준다.
process.env.TXDENTON_RELAY_TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-test-'));

const handler = require('../api/relay.js');

let passed = 0;
const failures = [];

function ok(name, detail) {
  passed += 1;
  console.log(`  ✓ ${name}${detail ? ` — ${detail}` : ''}`);
}

async function check(name, fn) {
  try {
    const detail = await fn();
    ok(name, typeof detail === 'string' ? detail : undefined);
  } catch (err) {
    failures.push({ name, err });
    console.log(`  ✗ ${name}\n      ${err && err.message ? err.message : err}`);
  }
}

/* ------------------------------------------------------------ local server */

function startRelay() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      Promise.resolve(handler(req, res)).catch((err) => {
        res.statusCode = 500;
        res.end(String(err && err.stack ? err.stack : err));
      });
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

async function call(base, query, { method = 'GET', headers = {}, body } = {}) {
  const res = await fetch(`${base}/api/relay${query}`, { method, headers, body });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, text, json };
}

/* ------------------------------------------------------ fake Upstash REST */

function startMockKv() {
  const store = new Map(); // key -> { value, exp }
  const commands = [];
  const alive = (row) => !row || (row.exp && row.exp <= Date.now());

  const server = http.createServer(async (req, res) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      raw += chunk;
    });
    await once(req, 'end');
    const send = (status, payload) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
    };
    if (req.headers.authorization !== 'Bearer test-kv-token') {
      send(401, { error: 'Unauthorized' });
      return;
    }
    let cmd;
    try {
      cmd = JSON.parse(raw);
    } catch {
      send(400, { error: 'invalid command body' });
      return;
    }
    if (!Array.isArray(cmd)) {
      send(400, { error: 'command must be a JSON array' });
      return;
    }
    commands.push(cmd[0]);
    const [name, key, value, ...rest] = cmd;
    const upper = String(name).toUpperCase();
    if (upper === 'GET') {
      const row = store.get(key);
      if (!row || alive(row)) {
        store.delete(key);
        send(200, { result: null });
        return;
      }
      send(200, { result: row.value });
      return;
    }
    if (upper === 'SET') {
      let ttl = null;
      const exIndex = rest.findIndex((x) => String(x).toUpperCase() === 'EX');
      if (exIndex >= 0) ttl = Number(rest[exIndex + 1]);
      store.set(key, { value: String(value), exp: ttl ? Date.now() + ttl * 1000 : null });
      send(200, { result: 'OK' });
      return;
    }
    if (upper === 'DEL') {
      const had = store.delete(key);
      send(200, { result: had ? 1 : 0 });
      return;
    }
    if (upper === 'EXISTS') {
      const row = store.get(key);
      send(200, { result: row && !alive(row) ? 1 : 0 });
      return;
    }
    send(400, { error: `unsupported command ${name}` });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () =>
      resolve({ server, store, commands, url: `http://127.0.0.1:${server.address().port}` }),
    );
  });
}

/* -------------------------------------------------------------- test data */

const JPEG = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]),
  Buffer.from('txdenton-relay-test-payload'),
  Buffer.from([0xff, 0xd9]),
]);

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('txdenton-relay-png'),
]);

function multipartBody(boundary, filename, contentType, data) {
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="photo"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`,
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return Buffer.concat([head, data, tail]);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* --------------------------------------------------------- ① local (no KV) */

async function testLocalMode(base) {
  console.log('\n[1] KV 없이 동작 (메모리 + /tmp)');
  const token = 'localtoken01';

  await check('OPTIONS 프리플라이트 → 204 + CORS 헤더', async () => {
    const r = await call(base, '', { method: 'OPTIONS' });
    assert.equal(r.status, 204);
    assert.equal(r.headers.get('access-control-allow-origin'), '*');
    assert.match(r.headers.get('access-control-allow-methods'), /GET/);
    assert.match(r.headers.get('access-control-allow-methods'), /POST/);
    assert.match(r.headers.get('access-control-allow-headers'), /X-Relay-Token/);
    return 'allow-headers: ' + r.headers.get('access-control-allow-headers');
  });

  await check('action 없음 → 사용법 JSON', async () => {
    const r = await call(base, '');
    assert.equal(r.status, 200);
    assert.equal(r.json.service, 'txdenton-relay');
    assert.ok(r.json.actions && r.json.actions.arm);
    return 'service=' + r.json.service;
  });

  await check('health → ok, kv:false', async () => {
    const r = await call(base, '?action=health');
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, true);
    assert.equal(r.json.kv, false);
    assert.equal(r.headers.get('access-control-allow-origin'), '*');
    return `store=${r.json.store}`;
  });

  await check('토큰 없음 → 400 missing_token', async () => {
    const r = await call(base, '?action=poll');
    assert.equal(r.status, 400);
    assert.equal(r.json.error, 'missing_token');
    return r.json.message;
  });

  await check('짧은 토큰 → 400 token_too_short', async () => {
    const r = await call(base, '?action=poll&token=abc');
    assert.equal(r.status, 400);
    assert.equal(r.json.error, 'token_too_short');
  });

  await check('arm 전 poll → "0"', async () => {
    const r = await call(base, `?action=poll&token=${token}`);
    assert.equal(r.status, 200);
    assert.equal(r.text, '0');
    assert.match(r.headers.get('content-type'), /text\/plain/);
    return 'body=' + JSON.stringify(r.text);
  });

  let armedAt = 0;
  await check('arm (POST) → armed:1, expiresAt ≈ +120s', async () => {
    const before = Date.now();
    const r = await call(base, `?action=arm&token=${token}`, { method: 'POST' });
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, true);
    assert.equal(r.json.armed, 1);
    assert.ok(r.json.expiresAt > before + 100_000 && r.json.expiresAt < before + 130_000);
    armedAt = r.json.expiresAt;
    return `expiresAt=${new Date(r.json.expiresAt).toISOString()} (${r.json.seconds}s)`;
  });

  await check('arm 후 poll → "1"', async () => {
    const r = await call(base, `?action=poll&token=${token}`);
    assert.equal(r.text, '1');
    return 'body="1"';
  });

  await check('poll &format=json → armed:true, hasPhoto:false', async () => {
    const r = await call(base, `?action=poll&token=${token}&format=json`);
    assert.equal(r.json.armed, true);
    assert.equal(r.json.hasPhoto, false);
    assert.equal(r.json.expiresAt, armedAt);
    return JSON.stringify({ armed: r.json.armed, hasPhoto: r.json.hasPhoto });
  });

  await check('arm 은 GET 으로 호출하면 405', async () => {
    const r = await call(base, `?action=arm&token=${token}`);
    assert.equal(r.status, 405);
  });

  await check('photo POST (raw image/jpeg) → ok, size', async () => {
    const r = await call(base, `?action=photo&token=${token}`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/jpeg' },
      body: JPEG,
    });
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, true);
    assert.equal(r.json.size, JPEG.length);
    assert.equal(r.json.hasPhoto, true, `unexpected: ${r.text}`);
    return `size=${r.json.size}, mime=${r.json.mime}`;
  });

  await check('사진을 올리고 나면 poll → "0" (armed 해제)', async () => {
    const r = await call(base, `?action=poll&token=${token}`);
    assert.equal(r.text, '0');
  });

  await check('photo GET → dataUrl / createdAt / hasPhoto', async () => {
    const r = await call(base, `?action=photo&token=${token}`);
    assert.equal(r.status, 200);
    assert.equal(r.json.hasPhoto, true);
    assert.ok(r.json.dataUrl.startsWith('data:image/jpeg;base64,'), r.json.dataUrl?.slice(0, 40));
    assert.ok(r.json.createdAt && !Number.isNaN(Date.parse(r.json.createdAt)));
    const decoded = Buffer.from(r.json.dataUrl.replace(/^data:[^,]*,/, ''), 'base64');
    assert.deepEqual(decoded, JPEG);
    return `createdAt=${r.json.createdAt}, size=${r.json.size}`;
  });

  await check('photo GET &raw=1 → 원본 바이트 그대로', async () => {
    const res = await fetch(`${base}/api/relay?action=photo&token=${token}&raw=1`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /image\/jpeg/);
    const got = Buffer.from(await res.arrayBuffer());
    assert.deepEqual(got, JPEG);
    return `${got.length} bytes`;
  });

  await check('사진은 consume 하지 않으면 계속 남아 있음', async () => {
    const r = await call(base, `?action=photo&token=${token}`);
    assert.equal(r.json.hasPhoto, true);
  });

  await check('armed 아닌 상태의 photo POST → 409 not_armed', async () => {
    const r = await call(base, `?action=photo&token=${token}`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/jpeg' },
      body: JPEG,
    });
    assert.equal(r.status, 409);
    assert.equal(r.json.error, 'not_armed');
    return r.json.message;
  });

  await check('force=1 이면 armed 없이도 업로드', async () => {
    const r = await call(base, `?action=photo&token=${token}&force=1`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageBase64: PNG.toString('base64') }),
    });
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, true);
    assert.equal(r.json.mime, 'image/png');
  });

  await check('data: URL 형태의 base64 도 허용', async () => {
    const r = await call(base, `?action=photo&token=${token}&force=1`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataUrl: `data:image/png;base64,${PNG.toString('base64')}` }),
    });
    assert.equal(r.status, 200);
    assert.equal(r.json.mime, 'image/png');
  });

  await check('photo GET &consume=1 → 받은 뒤 삭제, 다음 GET 은 hasPhoto:false', async () => {
    const first = await call(base, `?action=photo&token=${token}&consume=1`);
    assert.equal(first.json.hasPhoto, true);
    const second = await call(base, `?action=photo&token=${token}&consume=1`);
    assert.equal(second.status, 200);
    assert.equal(second.json.ok, true);
    assert.equal(second.json.hasPhoto, false);
    assert.equal(second.json.dataUrl, undefined);
    return '첫 GET true → 두 번째 GET false';
  });

  await check('multipart/form-data 업로드', async () => {
    const boundary = '----txdentonTestBoundary123';
    const arm = await call(base, `?action=arm&token=multipart01`, { method: 'POST' });
    assert.equal(arm.status, 200);
    const r = await call(base, `?action=photo&token=multipart01`, {
      method: 'POST',
      headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
      body: multipartBody(boundary, 'shot.jpg', 'image/jpeg', JPEG),
    });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.size, JPEG.length);
    const got = await fetch(`${base}/api/relay?action=photo&token=multipart01&raw=1`);
    assert.deepEqual(Buffer.from(await got.arrayBuffer()), JPEG);
    return `size=${r.json.size}`;
  });

  await check('4MB 초과 → 413 photo_too_large', async () => {
    await call(base, `?action=arm&token=bigphoto01`, { method: 'POST' });
    const big = Buffer.alloc(4 * 1024 * 1024 + 1024, 0x41);
    const r = await call(base, `?action=photo&token=bigphoto01`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/jpeg' },
      body: big,
    });
    assert.equal(r.status, 413);
    assert.equal(r.json.error, 'photo_too_large');
    return `${big.length} bytes → 413`;
  });

  await check('빈 본문/이상한 JSON → 400 bad_photo', async () => {
    await call(base, `?action=arm&token=badphoto01`, { method: 'POST' });
    const r = await call(base, `?action=photo&token=badphoto01`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nothing: true }),
    });
    assert.equal(r.status, 400);
    assert.equal(r.json.error, 'bad_photo');
  });

  await check('arm 은 초 단위로 만료 (5초 창 → 5.4초 뒤 "0")', async () => {
    const arm = await call(base, `?action=arm&token=expire01&seconds=5`, { method: 'POST' });
    assert.equal(arm.status, 200);
    assert.equal(arm.json.seconds, 5);
    assert.ok(arm.json.expiresAt <= Date.now() + 5_100, `expiresAt=${arm.json.expiresAt}`);
    const now = await call(base, `?action=poll&token=expire01`);
    assert.equal(now.text, '1');
    await sleep(5400);
    const later = await call(base, `?action=poll&token=expire01`);
    assert.equal(later.text, '0');
  });

  await check('disarm → 즉시 "0"', async () => {
    await call(base, `?action=arm&token=disarm01`, { method: 'POST' });
    const on = await call(base, `?action=poll&token=disarm01`);
    assert.equal(on.text, '1');
    const off = await call(base, `?action=disarm&token=disarm01`, { method: 'POST' });
    assert.equal(off.status, 200);
    assert.equal(off.json.armed, 0);
    const after = await call(base, `?action=poll&token=disarm01`);
    assert.equal(after.text, '0');
  });

  await check('토큰별 상태 분리 (A arm → B poll "0")', async () => {
    await call(base, `?action=arm&token=isolationA`, { method: 'POST' });
    const a = await call(base, `?action=poll&token=isolationA`);
    const b = await call(base, `?action=poll&token=isolationB`);
    assert.equal(a.text, '1');
    assert.equal(b.text, '0');
  });

  await check('X-Relay-Token 헤더로 토큰 전달', async () => {
    await call(base, `?action=arm&token=headertoken01`, { method: 'POST' });
    const r = await fetch(`${base}/api/relay?action=poll`, { headers: { 'X-Relay-Token': 'headertoken01' } });
    assert.equal(await r.text(), '1');
    const bearer = await fetch(`${base}/api/relay?action=poll`, {
      headers: { Authorization: 'Bearer headertoken01' },
    });
    assert.equal(await bearer.text(), '1');
  });

  await check('arm 에 JSON 본문 { seconds } / 헤더 토큰도 동작', async () => {
    const r = await call(base, '?action=arm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Relay-Token': 'jsonbody01' },
      body: JSON.stringify({ seconds: 45 }),
    });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.seconds, 45);
    const poll = await fetch(`${base}/api/relay?action=poll`, { headers: { 'X-Relay-Token': 'jsonbody01' } });
    assert.equal(await poll.text(), '1');
    return `seconds=${r.json.seconds}`;
  });

  await check('content-type 만 잘못 붙은 raw 이미지도 업로드', async () => {
    await call(base, `?action=arm&token=mislabel01`, { method: 'POST' });
    const r = await call(base, `?action=photo&token=mislabel01`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: JPEG,
    });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.size, JPEG.length);
  });

  await check('알 수 없는 action → 400 unknown_action', async () => {
    const r = await call(base, `?action=nope&token=${token}`);
    assert.equal(r.status, 400);
    assert.equal(r.json.error, 'unknown_action');
  });

  await check('/tmp 파일로도 상태가 남음 (새 프로세스 흉내)', async () => {
    await call(base, `?action=arm&token=tmpfile01`, { method: 'POST' });
    const file = path.join(process.env.TXDENTON_RELAY_TMP, `txdenton-relay-${shaOf('tmpfile01')}.json`);
    assert.ok(fs.existsSync(file), file);
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.ok(Number(saved.armed) > Date.now());
    return path.basename(file);
  });
}

function shaOf(token) {
  return require('node:crypto').createHash('sha256').update(token).digest('hex').slice(0, 16);
}

/* ------------------------------------------------------------- ② KV mode */

async function testKvMode(base, mock) {
  console.log('\n[2] Upstash / Vercel KV REST 경로');
  const previous = {
    url: process.env.UPSTASH_REDIS_REST_URL,
    token: process.env.UPSTASH_REDIS_REST_TOKEN,
  };
  process.env.UPSTASH_REDIS_REST_URL = mock.url;
  process.env.UPSTASH_REDIS_REST_TOKEN = 'test-kv-token';
  const commandsBefore = mock.commands.length;

  try {
    await check('health → kv:true', async () => {
      const r = await call(base, '?action=health');
      assert.equal(r.json.kv, true);
      assert.equal(r.headers.get('x-relay-store'), 'kv');
      return 'store=kv';
    });

    await check('뉴스 캐시도 KV 에 쌓인다(인스턴스가 바뀌어도 유지)', async () => {
      const path = '/rss/headlines/section/topic/NATION';
      const before = mock.commands.length;
      const first = await call(base, '?action=news&cat=society&limit=7&nocache=1');
      assert.equal(first.status, 200, first.text);
      assert.equal(first.json.store, 'kv');
      assert.equal(first.json.items.length, 7);
      const second = await call(base, '?action=news&cat=society&limit=7');
      assert.equal(second.headers.get('x-news-cache'), 'hit');
      assert.ok(mock.commands.length > before, 'KV 에 아무것도 쓰지 않았다');
      assert.ok([...mock.store.keys()].some((key) => key.startsWith('txdenton:news:')), 'news 키가 없다');
      void path;
      return 'KV 캐시 hit';
    });

    await check('KV 로 arm → poll "1" → photo POST → photo GET', async () => {
      const token = 'kvmode01';
      const arm = await call(base, `?action=arm&token=${token}`, { method: 'POST' });
      assert.equal(arm.status, 200);
      assert.equal(arm.json.store, 'kv', JSON.stringify(arm.json));
      assert.equal(mock.store.size > 0, true, 'KV 저장소가 비어 있음');

      const poll = await call(base, `?action=poll&token=${token}`);
      assert.equal(poll.text, '1');

      const up = await call(base, `?action=photo&token=${token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'image/jpeg' },
        body: JPEG,
      });
      assert.equal(up.status, 200, up.text);
      assert.equal(up.json.store, 'kv');

      const after = await call(base, `?action=poll&token=${token}&format=json`);
      assert.equal(after.json.armed, false);
      assert.equal(after.json.hasPhoto, true);

      const got = await call(base, `?action=photo&token=${token}&consume=1`);
      assert.equal(got.json.hasPhoto, true);
      const decoded = Buffer.from(got.json.dataUrl.replace(/^data:[^,]*,/, ''), 'base64');
      assert.deepEqual(decoded, JPEG);

      const gone = await call(base, `?action=photo&token=${token}`);
      assert.equal(gone.json.hasPhoto, false);
      return `KV 명령 ${mock.commands.length - commandsBefore}회`;
    });

    await check('KV 값에 남은 사진은 다른 인스턴스(새 요청)에서도 보임', async () => {
      const token = 'kvcross01';
      await call(base, `?action=arm&token=${token}`, { method: 'POST' });
      await call(base, `?action=photo&token=${token}&force=1`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageBase64: PNG.toString('base64') }),
      });
      const keys = [...mock.store.keys()].filter((k) => k.includes(shaOf(token)));
      assert.ok(keys.length >= 1, 'KV key 없음: ' + JSON.stringify(keys));
      const got = await call(base, `?action=photo&token=${token}&raw=1`);
      assert.equal(got.status, 200);
      return keys.sort().join(', ');
    });

    await check('KV 에 알림을 두고 poll 이 소비한다 (120초 TTL)', async () => {
      const token = 'kvnotify01';
      const post = await call(base, `?action=notify&token=${token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: '엄마', text: '밥 먹었니', app: '카카오톡' }),
      });
      assert.equal(post.status, 200, post.text);
      assert.equal(post.json.store, 'kv');
      const key = `txdenton:notify:${shaOf(token)}`;
      assert.ok(mock.store.has(key), [...mock.store.keys()].join(', '));
      const row = JSON.parse(mock.store.get(key).value);
      assert.equal(row.items.length, 1);
      assert.ok(mock.store.get(key).exp - Date.now() > 100_000, 'TTL 이 120초가 아님');

      const poll = await call(base, `?action=notify_poll&token=${token}`);
      assert.equal(poll.json.notification.title, '엄마');
      const again = await call(base, `?action=notify_poll&token=${token}`);
      assert.equal(again.json.notification, null);
      assert.equal(mock.store.has(key), false, '받은 알림이 KV 에 남아 있음');
      return key;
    });

    await check('KV 에 시세를 60초 캐시한다', async () => {
      const first = await call(base, '?action=quote&symbols=000660.KS&nocache=1');
      assert.equal(first.status, 200, first.text);
      assert.equal(first.json.store, 'kv');
      const key = `txdenton:quote:${shaOf('000660.KS')}`;
      assert.ok(mock.store.has(key), [...mock.store.keys()].join(', '));
      assert.ok(mock.store.get(key).exp - Date.now() > 50_000, 'TTL 이 60초가 아님');

      const second = await call(base, '?action=quote&symbols=000660.KS');
      assert.equal(second.json.cached, true);
      assert.equal(second.json.quotes[0].label, 'SK하이닉스');
      return key;
    });

    await check('KV 에 위치를 24시간 보관하고, 지난 좌표는 없는 것으로 본다', async () => {
    const token = 'kvlocation01';
    const post = await call(base, `?action=location&token=${token}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lat: 16.0544, lon: 108.2472, label: '미케비치' }),
    });
    assert.equal(post.status, 200, post.text);
    assert.equal(post.json.store, 'kv');
    const key = `txdenton:loc:${shaOf(token)}`;
    assert.ok(mock.store.has(key), [...mock.store.keys()].join(', '));
    const row = mock.store.get(key);
    assert.equal(JSON.parse(row.value).label, '미케비치');
    assert.ok(row.exp - Date.now() > 23.9 * 3600 * 1000, 'TTL 이 24시간이 아님');

    const got = await call(base, `?action=location&token=${token}`);
    assert.equal(got.json.hasLocation, true);
    assert.equal(got.json.lat, 16.0544);
    assert.equal(got.json.store, 'kv');

    // 하루가 지난 좌표: 저장된 expiresAt 만 과거로 바꿔 본다.
    const stale = { ...JSON.parse(row.value), expiresAt: Date.now() - 1000 };
    mock.store.set(key, { value: JSON.stringify(stale), exp: row.exp });
    const gone = await call(base, `?action=location&token=${token}`);
    assert.equal(gone.json.hasLocation, false, '지난 좌표가 남아 있음');
    return key;
  });

  await check('KV 서버가 죽어도 요청은 살아 있음 (로컬로 폴백)', async () => {
      process.env.UPSTASH_REDIS_REST_URL = 'http://127.0.0.1:1';
      const r = await call(base, '?action=health');
      assert.equal(r.status, 200);
      assert.equal(r.json.kv, true); // 설정은 되어 있음(kv:true) — 저장은 폴백
      const arm = await call(base, `?action=arm&token=kvdown01`, { method: 'POST' });
      assert.equal(arm.status, 200);
      assert.equal(arm.json.ok, true);
      assert.ok(Array.isArray(arm.json.warnings) === false); // arm 응답에는 경고가 없어도 된다
      const poll = await call(base, `?action=poll&token=kvdown01`);
      assert.equal(poll.status, 200);
      // KV 실패 → 로컬 저장으로 폴백했으므로 값은 살아 있다.
      assert.equal(poll.text, '1');
      return 'KV 장애 → 로컬 폴백으로 arm/poll 유지';
    });
  } finally {
    if (previous.url === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
    else process.env.UPSTASH_REDIS_REST_URL = previous.url;
    if (previous.token === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
    else process.env.UPSTASH_REDIS_REST_TOKEN = previous.token;
  }

  await check('KV 환경변수를 지우면 다시 kv:false', async () => {
    const r = await call(base, '?action=health');
    assert.equal(r.json.kv, false);
  });
}

/* -------------------------------------------------- fake Yahoo + FX prices */

const QUOTE_PRICES = {
  '005930.KS': { currency: 'KRW', price: 55200, prev: 55900, short: 'SamsungElec', long: 'Samsung Electronics Co., Ltd.' },
  '028300.KQ': { currency: 'KRW', price: 26950, prev: 28150, short: 'HLB', long: 'HLB Co., Ltd.' },
  NVDA: { currency: 'USD', price: 135.2, prev: 137.7, short: 'NVIDIA', long: 'NVIDIA Corporation' },
  '^KS11': { currency: 'KRW', price: 2480.54, prev: 2498, short: 'KOSPI', long: 'KOSPI Composite Index' },
  '000660.KS': { currency: 'KRW', price: 250000, prev: 253000, short: 'SKHynix', long: 'SK hynix Inc.' },
  AAPL: { currency: 'USD', price: 280.1, prev: 278.9, short: 'Apple', long: 'Apple Inc.' },
};

function startMockUpstream() {
  const hits = [];
  /** 위젯 테스트가 날씨만 죽일 수 있도록 문을 둔다. */
  const state = { failWeather: false, weather: null };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://upstream.local');
    hits.push(url.pathname);
    const send = (status, payload) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
    };
    // Open-Meteo 모양 그대로: current + daily(하루).
    if (url.pathname === '/v1/forecast') {
      if (state.failWeather) {
        send(500, { error: true, reason: 'mock weather down' });
        return;
      }
      state.weather = {
        latitude: 16.0544,
        longitude: 108.2472,
        timezone: 'Asia/Ho_Chi_Minh',
        current: {
          time: '2026-12-15T11:00',
          temperature_2m: 29.6,
          relative_humidity_2m: 72,
          weather_code: 2,
        },
        daily: {
          weather_code: [2],
          temperature_2m_max: [31.8],
          temperature_2m_min: [24.4],
          precipitation_probability_max: [20],
        },
      };
      send(200, state.weather);
      return;
    }
    const chart = /^\/v8\/finance\/chart\/(.+)$/.exec(url.pathname);
    if (chart) {
      const symbol = decodeURIComponent(chart[1]);
      const row = QUOTE_PRICES[symbol];
      if (!row) {
        send(404, { chart: { result: null, error: { code: 'Not Found', description: 'No data found' } } });
        return;
      }
      send(200, {
        chart: {
          result: [
            {
              meta: {
                symbol,
                currency: row.currency,
                regularMarketPrice: row.price,
                chartPreviousClose: row.prev,
                regularMarketChange: row.price - row.prev,
                regularMarketChangePercent: ((row.price - row.prev) / row.prev) * 100,
                regularMarketTime: 1796970612,
                shortName: row.short,
                longName: row.long,
              },
            },
          ],
        },
      });
      return;
    }
    if (url.pathname === '/v6/latest/KRW') {
      send(200, {
        result: 'success',
        base_code: 'KRW',
        rates: { KRW: 1, USD: 0.000755, VND: 19.66, JPY: 0.1086 },
      });
      return;
    }
    send(404, { error: 'not found' });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () =>
      resolve({ server, hits, state, url: `http://127.0.0.1:${server.address().port}` }),
    );
  });
}

/* --------------------------------------------------- fake Google News RSS */

function escapeXml(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** 진짜 구글 뉴스처럼 "제목 - 출처", description 안에 <ol><li> 관련 헤드라인. */
function newsFeedXml(prefix, count, relatedCount = 4) {
  const items = [];
  for (let i = 0; i < count; i++) {
    const lis = (relatedCount ? [1, 2, 3, 4].slice(0, relatedCount) : [])
      .map(
        (n) =>
          `<li><a href="https://news.google.com/rss/articles/R${i}${n}?oc=5" target="_blank">${prefix} 관련 헤드라인 ${i + 1}-${n}</a>&nbsp;&nbsp;<font color="#6f6f6f">매체${n}</font></li>`,
      )
      .join('');
    const title = `${prefix} 헤드라인 ${i + 1}`;
    items.push(
      `<item><title>${escapeXml(title)} - ${prefix}일보</title>` +
        `<link>https://news.google.com/rss/articles/A${i}?oc=5</link>` +
        `<guid isPermaLink="false">A${i}</guid>` +
        `<pubDate>Sun, 13 Dec 2026 0${i % 10}:0${i % 6}:00 GMT</pubDate>` +
        `<description>${
          // 관련 목록이 없을 때의 진짜 모양: 링크 하나만 온다(토픽 피드, 특히 IT·테크).
          lis
            ? escapeXml(`<ol>${lis}</ol>`)
            : escapeXml(`<a href="https://news.google.com/rss/articles/A${i}?oc=5" target="_blank">${title}</a>&nbsp;&nbsp;<font color="#6f6f6f">${prefix}일보</font>`)
        }</description></item>`,
    );
  }
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>${prefix} - Google 뉴스</title><link>https://news.google.com/?hl=ko&amp;gl=KR&amp;ceid=KR:ko</link>${items.join('')}</channel></rss>`;
}

const NEWS_PATHS = {
  '/rss': '주요',
  '/rss/headlines/section/topic/BUSINESS': '경제',
  // IT·테크 피드는 설명에 관련 목록을 주지 않는다(검색 보충 테스트용).
  '/rss/headlines/section/topic/TECHNOLOGY': '테크',
  '/rss/headlines/section/topic/NATION': '사회',
};

/** 검색 결과: 같은 사건을 다룬 다른 매체 헤드라인 + 낱말만 겹치는 엉뚱한 기사. */
function newsSearchXml(query) {
  const items = [1, 2, 3, 4, 5, 6].map((n) => {
    // 5·6번은 검색어와 한 낱말도 겹치지 않는 다른 사건(걸러져야 한다).
    const title = n > 4 ? `전혀 다른 사건 기사 ${n}` : `${query} 관련 다른 매체 ${n}`;
    return (
      `<item><title>${escapeXml(title)} - 다른매체${n}</title>` +
      `<link>https://news.google.com/rss/articles/S${n}?oc=5</link>` +
      `<pubDate>Sun, 13 Dec 2026 09:0${n}:00 GMT</pubDate>` +
      `<description>${escapeXml(`<a href="https://news.google.com/rss/articles/S${n}?oc=5">${title}</a>`)}</description></item>`
    );
  });
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>${escapeXml(query)} - Google 뉴스</title>${items.join('')}</channel></rss>`;
}

function startMockNews() {
  const hits = [];
  const searches = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://news.local');
    if (url.pathname === '/rss/search') {
      const query = url.searchParams.get('q') || '';
      hits.push('/rss/search');
      searches.push(query);
      res.writeHead(200, { 'Content-Type': 'application/rss+xml; charset=utf-8' });
      res.end(newsSearchXml(query));
      return;
    }
    const prefix = NEWS_PATHS[url.pathname];
    hits.push(url.pathname);
    if (!prefix) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/rss+xml; charset=utf-8' });
    // 테크만 관련 목록 없이(검색 보충이 필요한 경우) 준다.
    res.end(newsFeedXml(prefix, 24, prefix === '테크' ? 0 : 4));
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () =>
      resolve({ server, hits, searches, url: `http://127.0.0.1:${server.address().port}` }),
    );
  });
}

/* ----------------------------------------------- ③ quote (KV 없이) */

async function testQuoteLocal(base, upstream) {
  console.log('\n[3] ?action=quote (가짜 Yahoo · 환율)');
  // 환율 호출도 hits 에 섞이므로 Yahoo 차트 요청만 센다.
  const chartHits = () => upstream.hits.filter((path) => path.includes('/v8/finance/chart/')).length;

  await check('기본값 = 삼성전자 · HLB · 엔비디아 · 코스피, 한국어 이름 + 달러·동 환율', async () => {
    const r = await call(base, '?action=quote&nocache=1');
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.ok, true);
    assert.deepEqual(
      r.json.quotes.map((q) => q.symbol),
      ['005930.KS', '028300.KQ', 'NVDA', '^KS11'],
    );
    assert.deepEqual(
      r.json.quotes.map((q) => q.label),
      ['삼성전자', 'HLB', '엔비디아', '코스피'],
    );
    for (const q of r.json.quotes) {
      assert.equal(q.ok, true, JSON.stringify(q));
      assert.ok(q.price > 0);
      assert.ok(q.currency);
    }
    assert.equal(r.json.quotes[0].price, 55200);
    assert.equal(r.json.quotes[2].currency, 'USD');
    assert.ok(Math.abs(r.json.fx.usdKrw - 1324.5) < 0.1, String(r.json.fx.usdKrw));
    assert.ok(Math.abs(r.json.fx.vnd100Krw - 5.09) < 0.01, String(r.json.fx.vnd100Krw));
    // 1.4.6: the left box's optional 엔 line.
    assert.ok(Math.abs(r.json.fx.jpy100Krw - 920.81) < 0.05, String(r.json.fx.jpy100Krw));
    assert.equal(r.json.fx.base, 'KRW');
    assert.ok(!Number.isNaN(Date.parse(r.json.updatedAt)));
    assert.equal(r.json.cached, false);
    assert.equal(r.json.partial, false);
    assert.equal(r.headers.get('x-quote-cache'), 'miss');
    return `usdKrw=${r.json.fx.usdKrw}, vnd100Krw=${r.json.fx.vnd100Krw}`;
  });

  await check('symbols= 로 종목을 고른다 (이름은 한국어, 없으면 심볼)', async () => {
    const r = await call(base, '?action=quote&symbols=aapl,000660.ks');
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(
      r.json.quotes.map((q) => q.symbol),
      ['AAPL', '000660.KS'],
    );
    assert.deepEqual(
      r.json.quotes.map((q) => q.label),
      ['애플', 'SK하이닉스'],
    );
    return r.json.quotes.map((q) => `${q.label} ${q.price}`).join(', ');
  });

  await check('1.1.1: 이름·코드만 보내도 종목을 찾는다 (삼성전자 · nvda · 코스피)', async () => {
    const names = encodeURIComponent('삼성전자,nvda,코스피');
    const r = await call(base, `?action=quote&symbols=${names}&nocache=1`);
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(
      r.json.quotes.map((q) => q.symbol),
      ['005930.KS', 'NVDA', '^KS11'],
    );
    assert.deepEqual(
      r.json.quotes.map((q) => q.label),
      ['삼성전자', '엔비디아', '코스피'],
    );
    assert.equal(r.json.quotes[0].price, 55200);
    return r.json.quotes.map((q) => `${q.label} ${q.price}`).join(', ');
  });

  await check('1.1.1: 6자리 코드는 KOSPI → 없으면 KOSDAQ(.KQ)로 다시 찾는다', async () => {
    const r = await call(base, '?action=quote&symbols=028300&nocache=1');
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.quotes[0].symbol, '028300.KS', '앱의 줄과 맞도록 요청한 심볼 그대로');
    assert.equal(r.json.quotes[0].ok, true, JSON.stringify(r.json.quotes[0]));
    assert.equal(r.json.quotes[0].label, 'HLB');
    assert.equal(r.json.quotes[0].price, 26950);
    return '028300 → 028300.KS 실패 → 028300.KQ 가격';
  });

  await check('1.1.1: 모르는 한글 이름은 400 bad_symbol (조용히 엉뚱한 종목을 그리지 않는다)', async () => {
    const r = await call(base, `?action=quote&symbols=${encodeURIComponent('없는종목')}`);
    assert.equal(r.status, 400);
    assert.equal(r.json.error, 'bad_symbol');
  });

  await check('60초 캐시: 두 번째 호출은 upstream 을 부르지 않는다', async () => {
    const before = chartHits();
    const r = await call(base, '?action=quote&symbols=aapl,000660.ks');
    assert.equal(r.json.cached, true);
    assert.equal(chartHits(), before, '캐시인데 Yahoo 를 다시 불렀음');
    assert.equal(r.headers.get('x-quote-cache'), 'hit');
    assert.ok(Number(r.json.ageMs) >= 0);
    return `ageMs=${r.json.ageMs}`;
  });

  await check('nocache=1 은 캐시를 건너뛰고 새로 받는다', async () => {
    const before = chartHits();
    const r = await call(base, '?action=quote&symbols=aapl,000660.ks&nocache=1');
    assert.equal(r.json.cached, false);
    assert.equal(chartHits(), before + 2, `Yahoo 요청 ${chartHits() - before}회`);
  });

  await check('모르는 심볼만 실패하고 나머지는 산다 (partial)', async () => {
    const r = await call(base, '?action=quote&symbols=ZZZZ,NVDA&nocache=1');
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.ok, true);
    assert.equal(r.json.partial, true);
    assert.equal(r.json.quotes[0].ok, false);
    assert.equal(r.json.quotes[0].price, null);
    assert.equal(r.json.quotes[0].label, 'ZZZZ');
    assert.equal(r.json.quotes[1].ok, true);
    return `ZZZZ ok=${r.json.quotes[0].ok}, NVDA ok=${r.json.quotes[1].ok}`;
  });

  await check('이상한 심볼 → 400 bad_symbol', async () => {
    const r = await call(base, '?action=quote&symbols=BAD%2FSYM');
    assert.equal(r.status, 400);
    assert.equal(r.json.error, 'bad_symbol');
  });

  await check('종목이 너무 많으면 → 400 too_many_symbols', async () => {
    const many = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'].join(',');
    const r = await call(base, `?action=quote&symbols=${many}`);
    assert.equal(r.status, 400);
    assert.equal(r.json.error, 'too_many_symbols');
  });

  await check('upstream 이 모두 죽으면 → 502 upstream_failed', async () => {
    const yahoo = process.env.TXDENTON_YAHOO_BASE;
    const fx = process.env.TXDENTON_FX_BASE;
    process.env.TXDENTON_YAHOO_BASE = 'http://127.0.0.1:1';
    process.env.TXDENTON_FX_BASE = 'http://127.0.0.1:1';
    try {
      const r = await call(base, '?action=quote&symbols=TSLA&nocache=1');
      assert.equal(r.status, 502, r.text);
      assert.equal(r.json.ok, false);
      assert.equal(r.json.error, 'upstream_failed');
    } finally {
      process.env.TXDENTON_YAHOO_BASE = yahoo;
      process.env.TXDENTON_FX_BASE = fx;
    }
  });

  await check('quote 는 POST 로 부르면 405', async () => {
    const r = await call(base, '?action=quote', { method: 'POST' });
    assert.equal(r.status, 405);
  });
}

/* ------------------------------------------------------ ④ 위젯 (KV 없이) */

const WIDGET_KEYS = [
  'cardLine1',
  'cardLine2',
  'cardLine3',
  'cardLine4',
  'expLine1',
  'expLine2',
  'expLine3',
  'expLine4',
  'expLine5',
  'expLine6',
  'expLine7',
  'expLine8',
];

async function testWidgetLocal(base, upstream) {
  console.log('\n[4] ?action=widget (안경 홈 대시보드 위젯 · 가짜 시세·날씨)');
  const chartHits = () => upstream.hits.filter((path) => path.includes('/v8/finance/chart/')).length;
  const env = {
    yahoo: process.env.TXDENTON_YAHOO_BASE,
    fx: process.env.TXDENTON_FX_BASE,
    weather: process.env.TXDENTON_WEATHER_BASE,
  };
  const restore = () => {
    process.env.TXDENTON_YAHOO_BASE = env.yahoo;
    process.env.TXDENTON_FX_BASE = env.fx;
    process.env.TXDENTON_WEATHER_BASE = env.weather;
  };

  await check('token 없이 200 · 카드 네 줄(삼전·HLB·엔비디아·날씨+환율) · 펼친 뷰 여덟 줄', async () => {
    const r = await call(base, '?action=widget&nocache=1');
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.ok, true);
    for (const key of WIDGET_KEYS) assert.equal(typeof r.json[key], 'string', `${key} 없음`);
    assert.equal(r.json.cardLine1, '삼성전자 55,200 \u25BC1.2%');
    assert.equal(r.json.cardLine2, 'HLB 26,950 \u25BC4.3%');
    assert.equal(r.json.cardLine3, '엔비디아 $135.20 \u25BC1.8%');
    assert.equal(r.json.cardLine4, '다낭 30° · 100동 5.09원');
    assert.match(r.json.expLine1, /^시세 \d{1,2}\.\d{1,2} \([일월화수목금토]\) \d{2}:\d{2}$/);
    assert.equal(r.json.expLine5, '코스피 2,480.54 \u25BC0.7%');
    assert.equal(r.json.expLine6, '구름 조금 30° 습도 72%');
    assert.equal(r.json.expLine7, '오늘 24~32° 비 20%');
    assert.equal(r.json.expLine8, '달러 1,325원 100동 5.09원');
    assert.equal(r.json.partial, false);
    assert.equal(r.headers.get('x-widget-cache'), 'miss');
    return r.json.cardLine1;
  });

  await check('위젯 한 줄은 UTF-8 32바이트 이하 (첫 화면 글자 한도)', async () => {
    const r = await call(base, '?action=widget');
    assert.equal(r.status, 200, r.text);
    for (const key of WIDGET_KEYS) {
      const bytes = Buffer.byteLength(r.json[key], 'utf8');
      assert.ok(bytes <= 32, `${key} ${bytes}바이트: ${r.json[key]}`);
    }
    return WIDGET_KEYS.map((key) => `${key}=${Buffer.byteLength(r.json[key], 'utf8')}`).join(' ');
  });

  await check('60초 시세 캐시를 함께 쓴다 (Yahoo 를 다시 부르지 않는다)', async () => {
    const before = chartHits();
    const r = await call(base, '?action=widget');
    assert.equal(r.status, 200, r.text);
    assert.equal(r.headers.get('x-widget-cache'), 'hit');
    assert.equal(chartHits(), before, '캐시인데 Yahoo 를 다시 불렀음');
  });

  await check('날씨가 죽어도 시세·환율로 200 (partial · 날씨 줄은 —)', async () => {
    upstream.state.failWeather = true;
    try {
      const r = await call(base, '?action=widget&nocache=1');
      assert.equal(r.status, 200, r.text);
      assert.equal(r.json.partial, true);
      assert.equal(r.json.weatherError, 'weather_unavailable');
      assert.equal(r.json.cardLine1, '삼성전자 55,200 \u25BC1.2%');
      assert.equal(r.json.cardLine4, '100동 5.09원');
      assert.equal(r.json.expLine6, '—');
      assert.equal(r.json.expLine7, '—');
      return r.json.cardLine4;
    } finally {
      upstream.state.failWeather = false;
    }
  });

  await check('시세도 날씨도 죽으면 502 (안경은 지난 성공 값을 그대로 둔다)', async () => {
    process.env.TXDENTON_YAHOO_BASE = 'http://127.0.0.1:1';
    process.env.TXDENTON_FX_BASE = 'http://127.0.0.1:1';
    process.env.TXDENTON_WEATHER_BASE = 'http://127.0.0.1:1';
    try {
      const r = await call(base, '?action=widget&nocache=1');
      assert.equal(r.status, 502, r.text);
      assert.equal(r.json.error, 'upstream_failed');
    } finally {
      restore();
    }
  });

  await check('widget 은 POST 로 부르면 405', async () => {
    const r = await call(base, '?action=widget', { method: 'POST' });
    assert.equal(r.status, 405);
  });
}

/* ------------------------------------------------------ ⑤ 뉴스 (KV 없이) */

async function testNewsLocal(base, news) {
  console.log('\n[5] ?action=news (가짜 구글 뉴스 · 4카테고리 · 5분 캐시)');
  const feedHits = () => news.hits.length;

  await check('경제: 10건, 제목·출처·시각·링크·3줄이 모두 채워진다', async () => {
    const r = await call(base, '?action=news&cat=economy&nocache=1');
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.ok, true);
    assert.equal(r.json.cat, 'economy');
    assert.equal(r.json.label, '경제·증시');
    assert.equal(r.json.items.length, 10);
    const first = r.json.items[0];
    assert.equal(first.title, '경제 헤드라인 1');
    assert.equal(first.source, '경제일보');
    assert.equal(first.link, 'https://news.google.com/rss/articles/A0?oc=5');
    assert.equal(first.publishedAt, '2026-12-13T00:00:00.000Z');
    assert.equal(first.summary.split('\n').length, 3, first.summary);
    assert.equal(first.related[0].title, '경제 관련 헤드라인 1-1');
    assert.equal(first.related[0].source, '매체1');
    assert.equal(r.headers.get('x-news-cache'), 'miss');
    // CORS: 안경 앱(WebView)이 직접 읽을 수 있어야 한다.
    assert.equal(r.headers.get('access-control-allow-origin'), '*');
    return `${r.json.items.length}건 · ${first.summary.split('\n').length}줄`;
  });

  await check('같은 요청은 5분 캐시를 쓴다(구글을 다시 부르지 않는다)', async () => {
    const before = feedHits();
    const r = await call(base, '?action=news&cat=economy');
    assert.equal(r.headers.get('x-news-cache'), 'hit');
    assert.equal(r.json.cached, true);
    assert.ok(Number(r.json.ageMs) >= 0);
    assert.equal(feedHits(), before, '캐시인데 구글을 또 불렀다');
  });

  await check('nocache=1 은 캐시를 건넌다', async () => {
    const before = feedHits();
    const r = await call(base, '?action=news&cat=economy&nocache=1');
    assert.equal(r.headers.get('x-news-cache'), 'miss');
    assert.equal(feedHits(), before + 1);
  });

  await check('카테고리마다 다른 피드(주요·경제·테크·사회)', async () => {
    const seen = [];
    for (const cat of ['top', 'tech', 'society']) {
      const r = await call(base, `?action=news&cat=${cat}&nocache=1`);
      assert.equal(r.status, 200, r.text);
      seen.push(`${cat}:${r.json.items[0].title}`);
    }
    assert.ok(seen[0].startsWith('top:주요 헤드라인'), seen.join(' / '));
    assert.ok(seen[1].startsWith('tech:테크 헤드라인'), seen.join(' / '));
    assert.ok(seen[2].startsWith('society:사회 헤드라인'), seen.join(' / '));
    return seen.join(' · ');
  });

  await check('limit 을 지키고 20건을 넘기지 않는다', async () => {
    const three = await call(base, '?action=news&cat=tech&limit=3&nocache=1');
    assert.equal(three.json.items.length, 3);
    const many = await call(base, '?action=news&cat=tech&limit=99&nocache=1');
    assert.equal(many.json.items.length, 20);
    return `3 / ${many.json.items.length}`;
  });

  await check('관련 목록이 없는 기사는 구글 검색으로 3줄을 채운다(IT·테크)', async () => {
    const before = news.searches.length;
    const r = await call(base, '?action=news&cat=tech&limit=3&nocache=1');
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.items.length, 3);
    for (const item of r.json.items) {
      assert.equal(item.related.length, 3, item.title);
      assert.equal(item.summary.split('\n').length, 3);
      assert.equal(item.summaryFrom, 'search');
      // 낱말이 겹치지 않는 엉뚱한 검색 결과는 3줄에 넣지 않는다.
      assert.ok(item.related.every((row) => row.title.startsWith('테크')), item.summary);
    }
    assert.ok(news.searches.length >= before + 3, `검색 ${news.searches.length - before}회`);
    // 검색어는 제목 앞쪽 낱말(기호를 지운 것)이다.
    assert.ok(news.searches[news.searches.length - 1].includes('테크'), news.searches.slice(-1)[0]);
    return `${r.json.items.length}건 · 검색 ${news.searches.length - before}회`;
  });

  await check('피드가 준 3줄은 그대로 쓰고, 검색을 더 부르지 않는다', async () => {
    const before = news.searches.length;
    const r = await call(base, '?action=news&cat=economy&limit=2&nocache=1');
    assert.equal(r.json.items[0].summaryFrom, 'feed');
    assert.equal(news.searches.length, before);
  });

  await check('token 없이 부를 수 있다(공개 헤드라인)', async () => {
    const r = await call(base, '?action=news&cat=top');
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, true);
  });

  await check('모르는 카테고리는 400 bad_category', async () => {
    const r = await call(base, '?action=news&cat=vietnam');
    assert.equal(r.status, 400);
    assert.equal(r.json.error, 'bad_category');
    assert.ok(r.json.message.includes('top'), r.json.message);
  });

  await check('news 는 POST 로 부르면 405', async () => {
    const r = await call(base, '?action=news&cat=top', { method: 'POST' });
    assert.equal(r.status, 405);
  });

  await check('구글이 죽어도 지난 헤드라인을 stale:true 로 준다', async () => {
    const good = process.env.TXDENTON_NEWS_BASE;
    process.env.TXDENTON_NEWS_BASE = 'http://127.0.0.1:1';
    try {
      const r = await call(base, '?action=news&cat=society&nocache=1');
      assert.equal(r.status, 200, r.text);
      assert.equal(r.json.ok, true);
      assert.equal(r.json.stale, true);
      assert.ok(r.json.items.length > 0);
      assert.equal(r.headers.get('x-news-cache'), 'stale');
      assert.ok(r.json.warning.includes('지난'), r.json.warning);
      return `${r.json.items.length}건 stale`;
    } finally {
      process.env.TXDENTON_NEWS_BASE = good;
    }
  });

  await check('캐시도 없고 구글도 죽으면 502 news_unavailable', async () => {
    const good = process.env.TXDENTON_NEWS_BASE;
    process.env.TXDENTON_NEWS_BASE = 'http://127.0.0.1:1';
    try {
      const r = await call(base, '?action=news&cat=top&limit=17');
      assert.equal(r.status, 502, r.text);
      assert.equal(r.json.error, 'news_unavailable');
    } finally {
      process.env.TXDENTON_NEWS_BASE = good;
    }
  });

  await check('뿌리 문서에 news 가 적혀 있다', async () => {
    const r = await call(base, '');
    assert.ok(r.json.actions.news, JSON.stringify(r.json.actions));
    assert.ok(r.json.version, r.json.version);
  });
}

/* --------------------------------------- ④ notify / notify_poll (KV 없이) */

function postNotification(base, token, body, contentType = 'application/json') {
  return call(base, `?action=notify&token=${token}`, {
    method: 'POST',
    headers: { 'Content-Type': contentType },
    body,
  });
}

async function testNotifyLocal(base) {
  console.log('\n[4] ?action=notify · notify_poll (MacroDroid → 안경)');
  const token = 'notifytoken01';

  await check('토큰 없음 → 400 missing_token (알림은 비밀이 있어야 한다)', async () => {
    const r = await call(base, '?action=notify');
    assert.equal(r.status, 400);
    assert.equal(r.json.error, 'missing_token');
  });

  await check('JSON 알림 → 저장, poll 이 받아 가면 사라짐', async () => {
    const post = await postNotification(base, token, JSON.stringify({ title: '엄마', text: '밥은 먹었니?', app: '카카오톡' }));
    assert.equal(post.status, 200, post.text);
    assert.equal(post.json.ok, true);
    assert.equal(post.json.queued, 1);
    assert.ok(post.json.id);
    assert.equal(post.json.expiresInSeconds, 120);

    const first = await call(base, `?action=notify_poll&token=${token}`);
    assert.equal(first.status, 200);
    assert.equal(first.json.ok, true);
    assert.equal(first.json.notification.title, '엄마');
    assert.equal(first.json.notification.text, '밥은 먹었니?');
    assert.equal(first.json.notification.app, '카카오톡');
    assert.equal(first.json.notification.id, post.json.id);
    assert.ok(!Number.isNaN(Date.parse(first.json.notification.at)));
    assert.equal(first.json.pending, 0);

    const second = await call(base, `?action=notify_poll&token=${token}`);
    assert.equal(second.json.notification, null);
    return 'title=' + first.json.notification.title;
  });

  await check('form 과 text/plain 본문도 받는다', async () => {
    const form = await postNotification(base, token, 'title=배송&text=도착했어요&app=문자', 'application/x-www-form-urlencoded');
    assert.equal(form.status, 200, form.text);
    const got = await call(base, `?action=notify_poll&token=${token}`);
    assert.equal(got.json.notification.title, '배송');
    assert.equal(got.json.notification.app, '문자');

    const text = await postNotification(base, token, '회의\n3시로 바뀌었어요', 'text/plain');
    assert.equal(text.status, 200, text.text);
    const got2 = await call(base, `?action=notify_poll&token=${token}`);
    assert.equal(got2.json.notification.title, '회의');
    assert.equal(got2.json.notification.text, '3시로 바뀌었어요');
    assert.equal(got2.json.notification.app, '알림');
    return 'form + text 둘 다 통과';
  });

  await check('GET 으로도 보낼 수 있다 (?title=&text=&app=)', async () => {
    const r = await call(base, `?action=notify&token=${token}&title=${encodeURIComponent('은행')}&text=${encodeURIComponent('입금 10만원')}&app=${encodeURIComponent('문자')}`);
    assert.equal(r.status, 200, r.text);
    const got = await call(base, `?action=notify_poll&token=${token}`);
    assert.equal(got.json.notification.title, '은행');
    assert.equal(got.json.notification.text, '입금 10만원');
  });

  await check('빈 알림 → 400 empty_notification', async () => {
    const r = await postNotification(base, token, JSON.stringify({}));
    assert.equal(r.status, 400);
    assert.equal(r.json.error, 'empty_notification');
    const onlySpaces = await postNotification(base, token, JSON.stringify({ title: '   ', text: '  ' }));
    assert.equal(onlySpaces.status, 400);
  });

  await check('여러 개는 보낸 순서대로, 최근 5 개만 남는다', async () => {
    const many = 'notifyqueue01';
    for (let i = 1; i <= 6; i++) {
      const r = await postNotification(base, many, JSON.stringify({ title: `알림${i}`, text: `${i}번째` }));
      assert.equal(r.status, 200, r.text);
    }
    const titles = [];
    for (let i = 0; i < 5; i++) {
      const r = await call(base, `?action=notify_poll&token=${many}`);
      titles.push(r.json.notification.title);
    }
    assert.deepEqual(titles, ['알림2', '알림3', '알림4', '알림5', '알림6']);
    const empty = await call(base, `?action=notify_poll&token=${many}`);
    assert.equal(empty.json.notification, null);
    return titles.join(' → ');
  });

  await check('토큰이 다르면 알림도 다르다', async () => {
    await postNotification(base, 'notifyA0001', JSON.stringify({ title: 'A에게' }));
    const b = await call(base, '?action=notify_poll&token=notifyB0001');
    assert.equal(b.json.notification, null);
    const a = await call(base, '?action=notify_poll&token=notifyA0001');
    assert.equal(a.json.notification.title, 'A에게');
  });

  await check('notify_poll 은 POST 로 부르면 405', async () => {
    const r = await call(base, `?action=notify_poll&token=${token}`, { method: 'POST' });
    assert.equal(r.status, 405);
  });
}

/* --------------------------------------- ⑤ location / 지금 있는 곳 (KV 없이) */

async function testLocationLocal(base) {
  console.log('\n[5] ?action=location (MacroDroid · 폰 → 안경 앱)');
  const token = 'location0001';

  await check('토큰 없음 → 400 missing_token', async () => {
    const r = await call(base, '?action=location&lat=16.05&lon=108.24');
    assert.equal(r.status, 400);
    assert.equal(r.json.error, 'missing_token');
  });

  await check('좌표 없이 부르면 hasLocation:false', async () => {
    const r = await call(base, `?action=location&token=${token}`);
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.ok, true);
    assert.equal(r.json.hasLocation, false);
    return 'store=' + r.json.store;
  });

  await check('GET 좌표 → 저장 (lat · lon · updatedAt + 24시간 TTL)', async () => {
    const before = Date.now();
    const r = await call(base, `?action=location&token=${token}&lat=16.0544&lon=108.2472`);
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.ok, true);
    assert.equal(r.json.lat, 16.0544);
    assert.equal(r.json.lon, 108.2472);
    assert.equal(r.json.ttlSeconds, 86400);
    const at = Date.parse(r.json.updatedAt);
    assert.ok(at >= before - 1000 && at <= Date.now() + 1000, r.json.updatedAt);
    return r.json.updatedAt;
  });

  await check('다시 부르면 지금 저장된 위치 + ageMs', async () => {
    const r = await call(base, `?action=location&token=${token}`);
    assert.equal(r.json.hasLocation, true, r.text);
    assert.equal(r.json.lat, 16.0544);
    assert.equal(r.json.lon, 108.2472);
    assert.ok(Number(r.json.ageMs) >= 0);
    assert.ok(Date.parse(r.json.updatedAt));
    return `ageMs=${r.json.ageMs}`;
  });

  await check('폼/평문 본문도 받는다 (lat=…&lon=…&label=…)', async () => {
    const r = await call(base, `?action=location&token=${token}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'lat=16.0611&lon=108.2444&label=%EB%AF%B8%EC%BC%80%EB%B9%84%EC%B9%98',
    });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.lat, 16.0611);
    assert.equal(r.json.label, '미케비치');
    const got = await call(base, `?action=location&token=${token}`);
    assert.equal(got.json.lat, 16.0611);
    assert.equal(got.json.label, '미케비치');
    return 'label=' + got.json.label;
  });

  await check('POST JSON { lat, lon, accuracy, label }', async () => {
    const r = await call(base, `?action=location&token=${token}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lat: 16.0544, lon: 108.2472, accuracy: 24.5, label: '  다낭   미케비치  ' }),
    });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.accuracy, 24.5);
    assert.equal(r.json.label, '다낭 미케비치');
    const got = await call(base, `?action=location&token=${token}`);
    assert.equal(got.json.accuracy, 24.5);
    assert.equal(got.json.label, '다낭 미케비치');
    return `accuracy=${got.json.accuracy}, label=${got.json.label}`;
  });

  await check('위도·경도 범위를 벗어나면 400 bad_location', async () => {
    for (const q of ['lat=91&lon=0', 'lat=0&lon=-181', 'lat=-91&lon=0']) {
      const r = await call(base, `?action=location&token=${token}&${q}`);
      assert.equal(r.status, 400, `${q} → ${r.status}`);
      assert.equal(r.json.error, 'bad_location');
    }
    return '91 · -181 · -91 모두 거절';
  });

  await check('숫자가 아니거나 한쪽만 있으면 400 bad_location', async () => {
    const nan = await call(base, `?action=location&token=${token}&lat=abc&lon=1`);
    assert.equal(nan.status, 400);
    assert.equal(nan.json.error, 'bad_location');
    const half = await call(base, `?action=location&token=${token}&lat=16.05`);
    assert.equal(half.status, 400);
    assert.equal(half.json.error, 'bad_location');
    const empty = await call(base, `?action=location&token=${token}&lat=&lon=`);
    assert.equal(empty.json.hasLocation, true, '빈 값은 "안 보냄"으로 읽고 저장된 위치를 돌려준다');
  });

  await check('이상한 좌표는 저장된 위치를 덮어쓰지 않는다', async () => {
    const bad = await call(base, `?action=location&token=${token}&lat=200&lon=0`);
    assert.equal(bad.status, 400);
    const got = await call(base, `?action=location&token=${token}`);
    assert.equal(got.json.lat, 16.0544);
    return 'bad POST 뒤에도 16.0544';
  });

  await check('토큰이 다르면 위치도 다르다', async () => {
    const other = await call(base, '?action=location&token=location0002');
    assert.equal(other.json.hasLocation, false);
    await call(base, '?action=location&token=location0002&lat=10.77&lon=106.69');
    const mine = await call(base, `?action=location&token=${token}`);
    assert.equal(mine.json.lat, 16.0544);
    const theirs = await call(base, '?action=location&token=location0002');
    assert.equal(theirs.json.lat, 10.77);
  });

  await check('/tmp 에 24시간짜리로 남는다 (새 프로세스 흉내)', async () => {
    const file = path.join(process.env.TXDENTON_RELAY_TMP, `txdenton-relay-${shaOf('location0003')}.json`);
    await call(base, '?action=location&token=location0003&lat=16.05&lon=108.24', { method: 'POST' });
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(saved.location.lat, 16.05);
    const left = Number(saved.location.expiresAt) - Date.now();
    assert.ok(left > 23.9 * 3600 * 1000 && left <= 24 * 3600 * 1000, String(left));
    return `expiresAt +${Math.round(left / 3600000)}시간`;
  });

  await check('location 은 PUT 으로 부르면 405', async () => {
    const r = await call(base, `?action=location&token=${token}`, { method: 'PUT' });
    assert.equal(r.status, 405);
  });
}

/* --------------------------------------------------- fake transit upstream */

function startMockTransit() {
  const hits = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://transit.local');
    hits.push(url.pathname);
    const send = (payload, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(payload));
    };

    // ── 서울 버스 (m.bus.go.kr 모바일) ────────────────────────────────────
    if (url.pathname === '/seoul/mBus/bus/getStationByPos.bms') {
      send({
        error: { errorCode: '0000' },
        resultList: [
          { stationId: '121000262', arsId: '22339', stationNm: '강남역8번출구', gpsX: '127.0268', gpsY: '37.4975', dist: '66' },
          { stationId: '121900088', arsId: '22388', stationNm: '강남역9번출구', gpsX: '127.0265', gpsY: '37.4977', dist: '40' },
          { stationId: '277102911', arsId: '0', stationNm: '강남역10번출구(미정차)', gpsX: '127.0270', gpsY: '37.4985', dist: '79' },
        ],
      });
      return;
    }
    if (url.pathname === '/seoul/mBus/bus/getStationByUid.bms') {
      const arsId = url.searchParams.get('arsId');
      if (arsId !== '22339') {
        send({ error: { errorCode: '1002', errorMessage: '없는 정류소' } });
        return;
      }
      send({
        error: { errorCode: '0000' },
        resultList: [
          {
            stId: '121000262',
            stNm: '강남역8번출구',
            arsId: '22339',
            rtNm: 'N61',
            stationNm1: '남부터미널',
            adirection: '강남역',
            arrmsg1: '9분후[6번째 전]',
            arrmsg2: '29분17초후[20번째 전]',
            isLast1: '0',
            routeType: '15',
          },
          {
            stId: '121000262',
            stNm: '강남역8번출구',
            arsId: '22339',
            rtNm: '360',
            stationNm1: ' ',
            adirection: '강남역',
            arrmsg1: '곧 도착',
            arrmsg2: '',
            isLast1: '1',
            routeType: '3',
          },
          {
            stId: '121000262',
            stNm: '강남역8번출구',
            arsId: '22339',
            rtNm: '360',
            stationNm1: '',
            adirection: '강남역',
            arrmsg1: '15분후[12번째 전]',
            arrmsg2: '',
            isLast1: '0',
            routeType: '3',
          },
          {
            stId: '121000262',
            stNm: '강남역8번출구',
            arsId: '22339',
            rtNm: '143',
            stationNm1: '정릉',
            adirection: '강남역',
            arrmsg1: '운행종료',
            arrmsg2: '',
            isLast1: '0',
            routeType: '3',
          },
          // 다른 도시의 같은 ARS 번호 — 정류소 ID 로 걸러져야 한다.
          {
            stId: '221000178',
            stNm: '구리역7번출구',
            arsId: '22339',
            rtNm: '1남양주',
            stationNm1: '구리역',
            adirection: '강변역',
            arrmsg1: '3분후[2번째 전]',
            isLast1: '0',
            routeType: '8',
          },
        ],
      });
      return;
    }

    // ── daero (전국 GTFS 색인 · TAGO 실시간) ─────────────────────────────
    if (url.pathname === '/tago/api/plan/search') {
      // 실제 색인처럼: '강남역' 으로는 버스 정류소만, '강남' 으로는 지하철역이 나온다.
      const q = url.searchParams.get('q');
      if (q === '강남역') {
        send([
          { stopId: 'BS_1100_121000262', name: '강남역8번출구', lat: 37.4975, lon: 127.0268 },
          { stopId: 'BS_TAGO_BSB509950000', name: '부산역', lat: 35.1155, lon: 129.04 },
        ]);
        return;
      }
      if (q === '강남') {
        send([
          { stopId: 'RS_ACC1_S-1-0222', name: '강남', lat: 37.4979, lon: 127.0276 },
          { stopId: 'RS_ACC4_014445', name: '부산', lat: 35.1152, lon: 129.0397 },
        ]);
        return;
      }
      // 광주: 같은 자리에 GTFS 피드(BS_3651_)·KOTI(BS_KOTI_)·TAGO 가 겹쳐 있다 — 실제 색인 그대로.
      if (q === '광주역') {
        send([
          { stopId: 'BS_3651_510560', name: '광주역(동)', lat: 35.163947, lon: 126.909817 },
          { stopId: 'BS_KOTI_HWA_2004', name: '광주역(동)', lat: 35.163947, lon: 126.909703 },
          { stopId: 'BS_TAGO_KJB90', name: '광주역(동)', lat: 35.16394722, lon: 126.90970278 },
          { stopId: 'BS_TAGO_KJB116', name: '광주역(남)', lat: 35.16312862, lon: 126.9067131 },
        ]);
        return;
      }
      // 광주역(동) — GTFS 피드 ID 만 가진 정류소를 이름으로 다시 찾을 때 쓰인다.
      if (q === '광주역(동)') {
        send([
          { stopId: 'BS_3651_510560', name: '광주역(동)', lat: 35.163947, lon: 126.909817 },
          { stopId: 'BS_KOTI_HWA_2004', name: '광주역(동)', lat: 35.163947, lon: 126.909703 },
          { stopId: 'BS_TAGO_KJB90', name: '광주역(동)', lat: 35.16394722, lon: 126.90970278 },
        ]);
        return;
      }
      // 경기: 앞 세 글자(GGB)를 여러 시·군이 같이 쓴다 — 좌표로 가까운 도시부터 물어야 한다.
      if (q === '경계정류장') {
        send([{ stopId: 'BS_TAGO_GGB999000001', name: '경계정류장', lat: 37.5, lon: 127.09 }]);
        return;
      }
      send([]);
      return;
    }
    if (url.pathname === '/tago/api/plan/near') {
      send([
        { stopId: 'RS_ACC1_S-1-0222', prefix: 'RS', name: '강남', walkSec: 3 },
        { stopId: 'BS_1100_121000262', prefix: 'BS', name: '강남역', walkSec: 66 },
        { stopId: 'BS_TAGO_BSB509950000', prefix: 'BS', name: '부산역', walkSec: 109 },
      ]);
      return;
    }
    if (url.pathname === '/tago/api/realtime') {
      const cityCode = url.searchParams.get('cityCode');
      const nodeId = url.searchParams.get('nodeId');
      if (cityCode === '22') {
        send({ enabled: false, cityCode, nodeId, count: 0, arrivals: [] });
        return;
      }
      // 서울은 TAGO 실시간이 없다 — 도시 코드 11 로 물으면 빈 답(경기 정류소의 첫 후보로 흔히 나온다).
      if (cityCode === '11') {
        send({ enabled: true, cityCode, nodeId, count: 0, arrivals: [] });
        return;
      }
      // 경기 경계 정류소: 하남(31180)으로 물어야만 답한다.
      if (nodeId === 'GGB999000001') {
        if (cityCode !== '31180') {
          send({ enabled: true, cityCode, nodeId, count: 0, arrivals: [] });
          return;
        }
        send({
          enabled: true,
          cityCode,
          nodeId,
          count: 1,
          arrivals: [{ routeNo: '77', routeType: '일반버스', stopsLeft: 3, etaSec: 240, etaMin: 4 }],
        });
        return;
      }
      send({
        enabled: true,
        cityCode,
        nodeId: url.searchParams.get('nodeId'),
        count: 2,
        arrivals: [
          { routeNo: '1003', routeType: '일반버스', stopsLeft: 8, etaSec: 990, etaMin: 17 },
          { routeNo: '1004(심야)', routeType: '일반버스', stopsLeft: 4, etaSec: 320, etaMin: 5 },
        ],
      });
      return;
    }

    // ── 서울 열린데이터광장 실시간 지하철 (k-skill-proxy) ───────────────
    if (url.pathname === '/subway/v1/seoul-subway/arrival') {
      const station = url.searchParams.get('stationName');
      // 자료에는 끝의 '역'이 없다 — '서울역' 은 500, '서울' 은 값이 온다(실제와 같게).
      if (station === '서울역') {
        send({ status: 500, code: 'INFO-200', message: '해당하는 데이터가 없습니다.' }, 500);
        return;
      }
      if (station === '서울') {
        send({
          errorMessage: { code: 'INFO-000' },
          realtimeArrivalList: [
            {
              subwayId: '1001',
              updnLine: '상행',
              trainLineNm: '소요산행 - 남영방면',
              arvlMsg2: '3분 후',
              arvlMsg3: '시청',
              barvlDt: '180',
              arvlCd: '99',
              lstcarAt: '1',
            },
          ],
        });
        return;
      }
      if (station !== '강남') {
        send({ errorMessage: { code: 'INFO-200' }, realtimeArrivalList: null });
        return;
      }
      send({
        errorMessage: { code: 'INFO-000' },
        realtimeArrivalList: [
          {
            subwayId: '1002',
            updnLine: '외선',
            trainLineNm: '삼성행 - 역삼방면',
            bstatnNm: '삼성',
            arvlMsg2: '7분 후',
            arvlMsg3: '사당',
            barvlDt: '420',
            arvlCd: '99',
            btrainSttus: '일반',
            lstcarAt: '0',
            recptnDt: '2026-12-16 01:07:40',
          },
          {
            subwayId: '1077',
            updnLine: '상행',
            trainLineNm: '신사행 - 신논현방면',
            bstatnNm: '신사',
            arvlMsg2: '강남 도착',
            arvlMsg3: '강남',
            barvlDt: '0',
            arvlCd: '1',
            btrainSttus: '일반',
            lstcarAt: '0',
            recptnDt: '2026-12-16 01:07:41',
          },
        ],
      });
      return;
    }

    // ── 공공데이터포털 TAGO 직접(사용자 키) ──────────────────────────────
    if (url.pathname === '/data/1613000/ArvlInfoInqireService/getSttnAcctoArvlPrearngeInfoList') {
      if (url.searchParams.get('serviceKey') !== 'USER-TAGO-KEY') {
        send({ response: { header: { resultCode: '30' }, body: {} } });
        return;
      }
      send({
        response: {
          header: { resultCode: '00' },
          body: {
            items: {
              item: [
                { routeno: 51, arrtime: 240, arrprevstationcnt: 3, routetp: '일반버스' },
                { routeno: 77, arrtime: 600, arrprevstationcnt: 7, routetp: '일반버스' },
              ],
            },
          },
        },
      });
      return;
    }

    send({ error: 'not found' }, 404);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () =>
      resolve({ server, hits, url: `http://127.0.0.1:${server.address().port}` }),
    );
  });
}

/* --------------------------------------------------- 🚌 버스·지하철 도착 */

async function testTransitLocal(base, transit) {
  console.log('\n[6] ?action=transit (가짜 서울버스 · 지하철 · TAGO)');
  const transitHits = () => transit.hits.length;

  await check("op=search: '강남역' 으로 찾아도 지하철역 '강남' 이 함께 나온다", async () => {
    const r = await call(base, `?action=transit&op=search&q=${encodeURIComponent('강남역')}&lat=37.4979&lon=127.0276`);
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.ok, true);
    // 색인('강남역')은 버스 정류소만 주고, 역은 도착 API 로 확인해 맨 앞에 붙인다.
    assert.equal(r.json.items.length, 3);
    assert.equal(r.json.items[0].kind, 'subway');
    assert.equal(r.json.items[0].name, '강남');
    assert.deepEqual(r.json.items[0].lines, ['2호선', '신림선']);
    const seoul = r.json.items.find((item) => item.id === 'BS_1100_121000262');
    assert.equal(seoul.stId, '121000262');
    assert.equal(seoul.region, '서울');
    assert.equal(typeof seoul.distance, 'number');
    const busan = r.json.items.find((item) => item.id === 'BS_TAGO_BSB509950000');
    assert.equal(busan.cityCode, 21);
    assert.equal(busan.region, '부산');
    return `${r.json.items.length}곳 (역 먼저)`;
  });

  await check("op=search: 색인에 없어도 역 이름으로 확인해 호선까지 보여 준다(서울역 → 서울)", async () => {
    const r = await call(base, `?action=transit&op=search&q=${encodeURIComponent('서울역')}`);
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.items.length, 1);
    const station = r.json.items[0];
    assert.equal(station.kind, 'subway');
    assert.equal(station.name, '서울');
    assert.deepEqual(station.lines, ['1호선']);
    return `${station.name} ${station.lines.join('·')}`;
  });

  await check('op=near: 서울 정류소(좌표·ARS)와 지방 정류소를 함께 준다', async () => {
    const r = await call(base, '?action=transit&op=near&lat=37.4979&lon=127.0276&radius=500');
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.ok, true);
    const ids = r.json.items.map((item) => item.id);
    assert.ok(ids.includes('BS_1100_121000262'), ids.join(','));
    assert.ok(ids.includes('BS_TAGO_BSB509950000'), ids.join(','));
    const seoul = r.json.items.find((item) => item.id === 'BS_1100_121000262');
    assert.equal(seoul.arsId, '22339');
    assert.equal(seoul.lat, 37.4975);
    // ARS 번호가 없는 정류소는 그렇다고 표시한다.
    const noArs = r.json.items.find((item) => item.stId === '277102911');
    assert.equal(noArs.noArs, true);
    // 같은 정류소를 두 번 넣지 않는다.
    assert.equal(ids.filter((id) => id === 'BS_1100_121000262').length, 1);
    return `${r.json.items.length}곳`;
  });

  await check('op=arrive 서울 버스: 같은 ARS 의 다른 도시 정류소는 걸러지고, 노선마다 한 줄', async () => {
    const r = await call(base, '?action=transit&op=arrive&kind=bus&arsId=22339&stId=121000262&name=' + encodeURIComponent('강남역8번출구'));
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.ok, true);
    assert.equal(r.json.kind, 'bus');
    assert.equal(r.json.stop.arsId, '22339');
    const routes = r.json.arrivals.map((a) => a.route);
    assert.deepEqual(routes, ['360', 'N61'], routes.join(','));
    assert.equal(r.json.arrivals[0].etaText, '곧 도착');
    assert.equal(r.json.arrivals[0].last, true);
    assert.equal(r.json.arrivals[1].stops, 6);
    assert.equal(r.json.arrivals[1].etaText, '9분 후');
    assert.equal(r.json.arrivals[1].dir, '남부터미널');
    assert.equal(r.json.source, '서울시 버스정보(m.bus.go.kr)');
    return routes.join(' · ');
  });

  await check('op=arrive 서울 버스: ARS 번호가 없으면 위치로 한 번 찾아 온다', async () => {
    const r = await call(
      base,
      '?action=transit&op=arrive&kind=bus&id=BS_1100_121000262&lat=37.4975&lon=127.0268',
    );
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.stop.arsId, '22339');
    assert.equal(r.json.stop.name, '강남역8번출구');
    assert.ok(r.json.arrivals.length > 0);
    return `ARS ${r.json.stop.arsId}`;
  });

  await check('op=arrive 서울 버스: ARS 를 못 찾으면 404 와 안내', async () => {
    const r = await call(base, '?action=transit&op=arrive&kind=bus&id=BS_1100_999999999&lat=37.4975&lon=127.0268');
    assert.equal(r.status, 404, r.text);
    assert.equal(r.json.ok, false);
    assert.ok(r.json.message.includes('ARS'), r.json.message);
  });

  await check('op=arrive 지하철: 호선 이름·행선지·도착 문구', async () => {
    const r = await call(base, `?action=transit&op=arrive&kind=subway&station=${encodeURIComponent('강남')}`);
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.kind, 'subway');
    const lines = r.json.arrivals.map((a) => a.route);
    assert.deepEqual(lines, ['신림선', '2호선'], lines.join(','));
    const first = r.json.arrivals[0];
    assert.equal(first.etaText, '도착');
    assert.equal(first.etaSec, 0);
    const second = r.json.arrivals[1];
    assert.equal(second.dir, '삼성행');
    assert.equal(second.etaSec, 420);
    assert.equal(second.where, '사당');
    return lines.join(' · ');
  });

  await check("op=arrive 지하철: '서울역' 처럼 '역'이 붙으면 한 번 더 시도한다", async () => {
    const r = await call(base, `?action=transit&op=arrive&kind=subway&station=${encodeURIComponent('서울역')}`);
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.arrivals.length, 1);
    assert.equal(r.json.arrivals[0].route, '1호선');
    assert.equal(r.json.arrivals[0].dir, '소요산행');
    assert.equal(r.json.arrivals[0].last, true);
    return '서울역 → 서울';
  });

  await check('op=arrive 지하철: 도착하는 열차가 없으면 빈 목록과 안내', async () => {
    const r = await call(base, `?action=transit&op=arrive&kind=subway&station=${encodeURIComponent('부산역')}`);
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(r.json.arrivals, []);
    assert.ok(r.json.note.includes('열차가 없습니다'), r.json.note);
  });

  await check('op=arrive 지방 버스(TAGO): 노선·남은 정거장', async () => {
    const r = await call(base, '?action=transit&op=arrive&kind=bus&id=BS_TAGO_BSB509950000');
    assert.equal(r.status, 200, r.text);
    const routes = r.json.arrivals.map((a) => a.route);
    assert.deepEqual(routes, ['1004(심야)', '1003'], routes.join(','));
    assert.equal(r.json.arrivals[0].stops, 4);
    assert.equal(r.json.source, 'daero TAGO 실시간 도착');
    return routes.join(' · ');
  });

  await check('op=search 광주: KJB 접두어로 도시 코드 24(광주)를 채우고, 같은 자리 GTFS 중복은 TAGO 쪽만 남긴다', async () => {
    const r = await call(base, `?action=transit&op=search&q=${encodeURIComponent('광주역')}`);
    assert.equal(r.status, 200, r.text);
    const ids = r.json.items.map((item) => item.id);
    const nam = r.json.items.find((item) => item.id === 'BS_TAGO_KJB116');
    assert.equal(nam.cityCode, 24, JSON.stringify(nam));
    assert.equal(nam.region, '광주');
    assert.equal(nam.nodeId, 'KJB116');
    const dong = r.json.items.find((item) => item.id === 'BS_TAGO_KJB90');
    assert.equal(dong.cityCode, 24);
    // 같은 이름·같은 자리의 BS_3651_ · BS_KOTI_ 사본은 TAGO 것이 있으면 빠진다.
    assert.ok(!ids.includes('BS_3651_510560'), ids.join(','));
    assert.ok(!ids.includes('BS_KOTI_HWA_2004'), ids.join(','));
    return `${ids.length}곳 · 광주역(남) cityCode 24`;
  });

  await check('op=arrive 광주: cityCode 없이 BS_TAGO_KJB116 만 보내도 24 로 물어 본다', async () => {
    const r = await call(base, '?action=transit&op=arrive&kind=bus&id=BS_TAGO_KJB116');
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.ok, true, r.text);
    assert.equal(r.json.stop.cityCode, 24);
    assert.equal(r.json.stop.nodeId, 'KJB116');
    assert.equal(r.json.source, 'daero TAGO 실시간 도착');
    assert.ok(r.json.arrivals.length > 0);
    return `${r.json.arrivals.length}줄 · cityCode ${r.json.stop.cityCode}`;
  });

  await check('op=arrive 광주: BS_3651_510560 은 서울로 새지 않고, 이름·좌표로 TAGO 정류소(KJB90)를 찾아 쓴다', async () => {
    const before = transitHits();
    const r = await call(
      base,
      '?action=transit&op=arrive&kind=bus&id=BS_3651_510560&stId=510560&name=' +
        encodeURIComponent('광주역(동)') +
        '&lat=35.163947&lon=126.909817',
    );
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.ok, true, r.text);
    assert.equal(r.json.stop.nodeId, 'KJB90');
    assert.equal(r.json.stop.cityCode, 24);
    assert.equal(r.json.source, 'daero TAGO 실시간 도착');
    assert.ok(r.json.arrivals.length > 0);
    const hits = transit.hits.slice(before);
    assert.ok(!hits.includes('/seoul/mBus/bus/getStationByUid.bms'), hits.join(','));
    return `KJB90 · cityCode 24`;
  });

  await check('op=arrive: 실시간을 주지 않는 정류소는 missing_stop 이 아니라 안내(404)', async () => {
    const r = await call(base, '?action=transit&op=arrive&kind=bus&id=BS_3651_999999&stId=999999');
    assert.equal(r.status, 404, r.text);
    assert.equal(r.json.ok, false);
    assert.equal(r.json.error, 'no_realtime_stop');
    assert.ok(r.json.message.includes('실시간'), r.json.message);
  });

  await check('op=arrive: 모르는 접두어는 도시 코드를 알 수 없다고 말한다', async () => {
    const r = await call(base, '?action=transit&op=arrive&kind=bus&id=BS_TAGO_XXX000001');
    assert.equal(r.status, 404, r.text);
    assert.equal(r.json.error, 'no_realtime_city');
  });

  await check('op=arrive 경기: 접두어(GGB)가 여러 시·군에 쓰이면 가까운 도시부터 물어 답이 오는 곳을 쓴다', async () => {
    const r = await call(
      base,
      '?action=transit&op=arrive&kind=bus&id=BS_TAGO_GGB999000001&lat=37.5&lon=127.09',
    );
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.ok, true, r.text);
    // 첫 후보 서울(11)은 빈 답 — 다음 후보 하남(31180)이 답한다.
    assert.equal(r.json.stop.cityCode, 31180);
    assert.deepEqual(r.json.arrivals.map((a) => a.route), ['77']);
    return `cityCode ${r.json.stop.cityCode}`;
  });

  await check('op=arrive 지방 버스: 실시간이 없는 도시는 그렇게 말한다', async () => {
    const r = await call(base, '?action=transit&op=arrive&kind=bus&cityCode=22&nodeId=DGB123456789');
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(r.json.arrivals, []);
    assert.ok(r.json.note.includes('실시간'), r.json.note);
  });

  await check('op=arrive 지방 버스: 사용자 TAGO 키가 있으면 직접 묻는다', async () => {
    const r = await call(base, '?action=transit&op=arrive&kind=bus&cityCode=21&nodeId=BSB509950000&key=USER-TAGO-KEY');
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.source, '공공데이터포털 TAGO(내 키)');
    const routes = r.json.arrivals.map((a) => a.route);
    assert.deepEqual(routes, ['51', '77'], routes.join(','));
    assert.equal(r.json.arrivals[0].etaSec, 240);
    return routes.join(' · ');
  });

  await check('같은 정류소를 다시 부르면 15초 캐시로 답한다(원천은 한 번만)', async () => {
    const url = '?action=transit&op=arrive&kind=bus&arsId=22339&stId=121000262';
    const first = await call(base, url);
    assert.equal(first.status, 200, first.text);
    assert.equal(first.json.cached, true, '앞 테스트에서 받아 둔 값이 캐시에 있어야 한다');
    const before = transitHits();
    const second = await call(base, url);
    assert.equal(second.status, 200, second.text);
    assert.equal(second.json.cached, true);
    assert.equal(transitHits(), before, '캐시가 살아 있으면 원천을 다시 부르지 않는다');
    assert.deepEqual(second.json.arrivals.map((a) => a.route), first.json.arrivals.map((a) => a.route));
    return '원천 1회';
  });

  await check('op 가 틀리면 400, 정류소가 없으면 400', async () => {
    const bad = await call(base, '?action=transit&op=nope');
    assert.equal(bad.status, 400);
    assert.equal(bad.json.error, 'unknown_op');
    const none = await call(base, '?action=transit&op=arrive&kind=bus');
    assert.equal(none.status, 400);
    assert.equal(none.json.error, 'missing_stop');
  });

  await check('transit 은 token 없이 GET 만', async () => {
    const post = await call(base, '?action=transit&op=search&q=강남', { method: 'POST' });
    assert.equal(post.status, 405);
  });

  await check('health 가 transit 이 있다는 값을 알려 준다', async () => {
    const r = await call(base, '?action=health');
    assert.equal(r.status, 200);
    assert.equal(r.json.limits.transitTtlSeconds, 15);
    assert.equal(r.json.limits.transitMaxArrivals, 8);
  });
}

/* --------------------------------------------------- fake Kakao place upstream */

function startMockPlace() {
  const hits = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://place.local');
    const q = url.searchParams.get('q') || '';
    hits.push(q);
    const send = (payload, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(payload));
    };
    if (q === '티파라치') {
      send({
        place_totalcount: 2,
        place: [
          {
            confirmid: '21534333',
            name: '티파라치',
            lat: 35.14615209,
            lon: 126.84410966,
            address: '전남광주통합특별시 서구 치평동 1306-10 1층',
            new_address: '전남광주통합특별시 서구 마륵로 116',
            last_cate_name: '커피전문점',
            cate_name_depth1: '음식점',
            cate_name_depth2: '카페',
            cate_name_depth3: '커피전문점',
            tel: '',
          },
          {
            confirmid: '27543553',
            name: '티파라치 운암점',
            lat: 35.17579808,
            lon: 126.87379425,
            address: '전남광주통합특별시 북구 운암동 860',
            new_address: '전남광주통합특별시 북구 동운로213번길 32',
            last_cate_name: '카페',
            tel: '062-529-5720',
          },
          // 좌표가 없는 줄은 버려야 한다.
          { name: '좌표없음', last_cate_name: '카페' },
        ],
        address: [
          {
            docid: 'N413730349',
            addr: '전남광주통합특별시 서구 마륵로 116',
            lat: 35.146150285812,
            lon: 126.844108233988,
          },
        ],
      });
      return;
    }
    if (q === '마륵로 116') {
      send({
        place: [],
        address: [{ addr: '전남광주통합특별시 서구 마륵로 116', lat: 35.14615, lon: 126.84411 }],
      });
      return;
    }
    if (q === '없는가게') {
      send({ place: [], address: [] });
      return;
    }
    if (q === '망가진') {
      send({ error: 'boom' }, 500);
      return;
    }
    send({ place: [], address: [] });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () =>
      resolve({ server, hits, url: `http://127.0.0.1:${server.address().port}` }),
    );
  });
}

/* --------------------------------------------------- 🏪 국내 상호(카카오맵) */

async function testPlaceLocal(base, place) {
  console.log('\n[7] ?action=place (가짜 카카오맵 검색)');
  const placeHits = () => place.hits.length;
  const search = (q, extra = '') => `?action=place&q=${encodeURIComponent(q)}${extra}`;

  await check('q=티파라치 → 이름·도로명 주소·좌표·업종', async () => {
    const r = await call(base, search('티파라치', '&lat=35.1498&lon=126.8427'));
    assert.equal(r.status, 200, r.text);
    assert.equal(r.headers.get('x-relay-place'), 'miss');
    const first = r.json.places[0];
    assert.equal(first.name, '티파라치');
    assert.equal(first.roadAddress, '전남광주통합특별시 서구 마륵로 116');
    assert.equal(first.address, '전남광주통합특별시 서구 마륵로 116');
    assert.match(first.jibunAddress, /치평동 1306-10/);
    assert.equal(first.kind, '커피전문점');
    assert.equal(first.lat, 35.1461521);
    assert.equal(first.lon, 126.8441097);
    assert.ok(first.distance > 300 && first.distance < 600, String(first.distance));
    assert.equal(r.json.places.length, 2, '좌표 없는 줄은 빠지고, 같은 주소의 address 줄은 겹쳐서 하나');
    assert.equal(r.json.places[1].tel, '062-529-5720');
    return `${first.name} ${first.distance}m`;
  });

  await check('같은 검색은 10분 캐시로 답한다(카카오는 한 번만)', async () => {
    const url = search('티파라치', '&lat=35.1498&lon=126.8427');
    const before = placeHits();
    const again = await call(base, url);
    assert.equal(again.status, 200, again.text);
    assert.equal(again.json.cached, true);
    assert.equal(again.headers.get('x-relay-place'), 'hit');
    assert.equal(placeHits(), before, '캐시가 살아 있으면 원천을 다시 부르지 않는다');
    const fresh = await call(base, search('티파라치', '&lat=35.1498&lon=126.8427&nocache=1'));
    assert.equal(fresh.json.cached, false);
    assert.equal(placeHits(), before + 1);
    return '캐시 적중 + nocache 1회 호출';
  });

  await check('가게가 없으면 실패가 아니라 빈 목록(200)', async () => {
    const r = await call(base, search('없는가게', '&lat=35.1498&lon=126.8427'));
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.ok, true);
    assert.equal(r.json.count, 0);
    assert.deepEqual(r.json.places, []);
  });

  await check('주소만 걸린 질의는 kind=주소로 돌려준다', async () => {
    const r = await call(base, search('마륵로 116', '&lat=35.1498&lon=126.8427'));
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.places[0].kind, '주소');
    assert.match(r.json.places[0].address, /마륵로 116/);
    return r.json.places[0].name;
  });

  await check('카카오가 죽으면 502 place_unavailable', async () => {
    const r = await call(base, search('망가진'));
    assert.equal(r.status, 502, r.text);
    assert.equal(r.json.error, 'place_unavailable');
  });

  await check('q 가 없으면 400, POST 는 405 (token 은 필요 없다)', async () => {
    const none = await call(base, '?action=place');
    assert.equal(none.status, 400);
    assert.equal(none.json.error, 'missing_query');
    const post = await call(base, search('티파라치'), { method: 'POST' });
    assert.equal(post.status, 405);
  });

  await check('health 가 place 가 있다는 값을 알려 준다', async () => {
    const r = await call(base, '?action=health');
    assert.equal(r.status, 200);
    assert.equal(r.json.limits.placeTtlSeconds, 600);
    assert.equal(r.json.limits.placeMaxLimit, 20);
  });
}

/* ------------------------------------------------- 🚶 티맵 보행자 경로 */

/**
 * 진짜 SK open API 를 부르지 않는다. TMAP 보행자 응답(GeoJSON FeatureCollection)의
 * 모양을 그대로 흉내 낸다 — Point(회전) 다음에 LineString(그 회전에서 다음 회전까지의 길).
 * appKey 헤더가 맞지 않으면 401, endLat=0 이면 429(하루 한도),
 * startName·endName 이 없으면 400(필수 파라메터) 을 준다.
 */
function startMockTmap() {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      raw += chunk;
    });
    await once(req, 'end');
    const send = (payload, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(payload));
    };
    let body = null;
    try {
      body = raw ? JSON.parse(raw) : null;
    } catch {
      body = null;
    }
    calls.push({ method: req.method, url: req.url, appKey: req.headers.appkey || req.headers.appKey, body });
    if (req.method !== 'POST' || !/\/tmap\/routes\/pedestrian/.test(String(req.url))) {
      send({ error: { code: 'BAD_REQUEST', message: 'wrong endpoint' } }, 400);
      return;
    }
    if ((req.headers.appkey || req.headers.appKey) !== 'test-tmap-key') {
      send({ error: { code: 'UNAUTHORIZED', message: 'invalid appKey' } }, 401);
      return;
    }
    if (body && Number(body.endY) === 0) {
      send({ error: { code: 'QUOTA_EXCEEDED', message: 'daily quota exceeded' } }, 429);
      return;
    }
    // 진짜 TMAP 은 startName·endName 이 없으면 400 '필수 파라메터가 없습니다.' 를 준다.
    // 중계가 이름 없는 호출에 기본값을 채우는지 이 검사로 잡는다(1.6.1).
    if (!body || !body.startName || !body.endName) {
      send({ error: { code: 'PARAMETER_REQUIRED', message: '필수 파라메터가 없습니다.' } }, 400);
      return;
    }
    // 실제 TMAP 응답의 모양: feature 마다 index 가 1씩 늘고(Point 0 · LineString 1 · Point 2 …),
    // Point 의 name 은 '일로빌딩' 같은 landmark 이름이며, 한 구간이 LineString 여러 개로 쪼개진다.
    if (body && body.endName === '실제모양') {
      send({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [126.8440863, 35.1462048] },
            properties: { index: 0, turnType: 200, pointType: 'SP', name: '', description: '마륵로를 따라 72m 이동', totalDistance: 300, totalTime: 260 },
          },
          {
            type: 'Feature',
            geometry: { type: 'LineString', coordinates: [[126.8440863, 35.1462048], [126.8433114, 35.1459992]] },
            properties: { index: 1, lineIndex: 0, name: '마륵로', distance: 72, time: 83 },
          },
          {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [126.8433114, 35.1459992] },
            properties: { index: 2, turnType: 213, pointType: 'GP', name: '일로빌딩', description: '보행자도로를 따라 23m 이동' },
          },
          {
            type: 'Feature',
            geometry: { type: 'LineString', coordinates: [[126.8433114, 35.1459992], [126.8432364, 35.1461992]] },
            properties: { index: 3, lineIndex: 0, name: '보행자도로', distance: 23, time: 15 },
          },
          {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [126.8432364, 35.1461992] },
            properties: { index: 4, turnType: 11, pointType: 'GP', name: '', description: '상무공원로를 따라 205m 이동' },
          },
          {
            type: 'Feature',
            geometry: { type: 'LineString', coordinates: [[126.8432364, 35.1461992], [126.8431891, 35.1478601]] },
            properties: { index: 5, lineIndex: 0, name: '마륵로', distance: 2, time: 1 },
          },
          {
            type: 'Feature',
            geometry: { type: 'LineString', coordinates: [[126.8431891, 35.1478601], [126.8426304, 35.1479531]] },
            properties: { index: 6, lineIndex: 1, name: '상무공원로', distance: 203, time: 180 },
          },
          {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [126.8426304, 35.1479531] },
            properties: { index: 7, turnType: 201, pointType: 'EP', name: '도착지', description: '도착' },
          },
        ],
      });
      return;
    }
    send({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [126.8441097, 35.1461521] },
          properties: {
            totalDistance: 1180,
            totalTime: 880,
            index: 0,
            pointIndex: 0,
            turnType: 200,
            pointType: 'SP',
            description: '출발지',
          },
        },
        {
          type: 'Feature',
          geometry: {
            type: 'LineString',
            coordinates: [
              [126.8441097, 35.1461521],
              [126.8452, 35.1474],
            ],
          },
          properties: { index: 0, lineIndex: 0, name: '마륵로', distance: 420, time: 310, roadType: 2 },
        },
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [126.8452, 35.1474] },
          properties: { index: 1, pointIndex: 1, turnType: 12, pointType: 'GP', description: '좌회전' },
        },
        {
          type: 'Feature',
          geometry: {
            type: 'LineString',
            coordinates: [
              [126.8452, 35.1474],
              [126.8466, 35.1492],
              [126.8481, 35.1511],
            ],
          },
          properties: { index: 1, lineIndex: 0, name: '상무대로', distance: 510, time: 370, roadType: 2 },
        },
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [126.8481, 35.1511] },
          properties: { index: 2, pointIndex: 2, turnType: 211, pointType: 'GP', description: '횡단보도' },
        },
        {
          type: 'Feature',
          geometry: {
            type: 'LineString',
            coordinates: [
              [126.8481, 35.1511],
              [126.8491, 35.1526],
            ],
          },
          properties: { index: 2, lineIndex: 0, name: '', distance: 250, time: 200, roadType: 3 },
        },
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [126.8491, 35.1526] },
          properties: { index: 3, pointIndex: 3, turnType: 201, pointType: 'EP', description: '도착지' },
        },
      ],
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () =>
      resolve({ server, calls, url: `http://127.0.0.1:${server.address().port}` }),
    );
  });
}

async function testWalkLocal(base, tmap) {
  console.log('\n[8] ?action=walk (가짜 티맵 보행자 경로)');
  const walk = (extra) =>
    `?action=walk&startLat=35.1461521&startLng=126.8441097&endLat=35.1526&endLng=126.8491&startName=${encodeURIComponent('티파라치')}&endName=${encodeURIComponent('서부경찰서')}${extra || ''}`;
  const hits = () => tmap.calls.length;

  process.env.TMAP_APP_KEY = 'test-tmap-key';

  await check('ok: 거리·시간·회전·선을 정규화해 준다', async () => {
    const r = await call(base, walk('&nocache=1'));
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.ok, true, r.text);
    assert.equal(r.json.provider, 'tmap');
    assert.equal(r.json.totalDistance, 1180);
    assert.equal(r.json.totalTime, 880);
    assert.equal(r.json.steps.length, 4);
    assert.equal(r.json.steps[0].turnType, 200);
    assert.equal(r.json.steps[1].turnType, 12);
    // 회전 Step 의 name 은 그 회전에서 걷기 시작하는 길 이름(LineString 의 name)이다.
    assert.equal(r.json.steps[1].name, '상무대로');
    // Point 에 distance 가 없으면 그 index 의 LineString 거리를 그 구간 길이로 쓴다.
    assert.equal(r.json.steps[0].distance, 420);
    assert.equal(r.json.steps[1].distance, 510);
    assert.equal(r.json.steps[2].distance, 250);
    assert.equal(r.json.steps[2].turnType, 211);
    assert.equal(r.json.steps[3].turnType, 201);
    assert.equal(r.json.steps[3].lat, 35.1526);
    assert.ok(r.json.geometry.length >= 4, `geometry ${r.json.geometry.length}`);
    assert.deepEqual(r.json.geometry[0], [126.8441097, 35.1461521]);
    assert.equal(r.json.start.name, '티파라치');
    assert.equal(r.json.end.name, '서부경찰서');
    return `${r.json.totalDistance}m · ${r.json.totalTime}초 · ${r.json.steps.length}회전`;
  });

  await check('이름이 없으면 startName·endName 을 채워 보낸다(티맵 400 필수 파라메터 방지)', async () => {
    const bare =
      '?action=walk&startLat=35.1461521&startLng=126.8441097&endLat=35.1526&endLng=126.8491&nocache=1';
    const r = await call(base, bare);
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.ok, true, r.text);
    assert.equal(r.json.provider, 'tmap');
    assert.equal(r.json.start.name, '출발지');
    assert.equal(r.json.end.name, '도착지');
    const bareBody = tmap.calls[tmap.calls.length - 1].body;
    assert.equal(bareBody.startName, '출발지');
    assert.equal(bareBody.endName, '도착지');

    // 한쪽만 준 경우에는 준 이름을 그대로, 빈 쪽만 기본값을 채운다.
    const half = await call(
      base,
      `?action=walk&startLat=35.1461521&startLng=126.8441097&endLat=35.1526&endLng=126.8491&endName=${encodeURIComponent('서부경찰서')}&nocache=1`,
    );
    assert.equal(half.json.ok, true, half.text);
    const halfBody = tmap.calls[tmap.calls.length - 1].body;
    assert.equal(halfBody.startName, '출발지');
    assert.equal(halfBody.endName, '서부경찰서');

    // 공백만 준 이름은 빈 이름으로 보고 기본값을 채운다.
    const blank = await call(
      base,
      `?action=walk&startLat=35.1461521&startLng=126.8441097&endLat=35.1526&endLng=126.8491&startName=${encodeURIComponent('   ')}&nocache=1`,
    );
    assert.equal(blank.json.ok, true, blank.text);
    assert.equal(tmap.calls[tmap.calls.length - 1].body.startName, '출발지');
    return '기본값 출발지·도착지 · 한쪽만 줘도 채움 · 공백도 기본값';
  });

  await check('appKey 는 헤더로만 나가고 응답에는 없다', async () => {
    const last = tmap.calls[tmap.calls.length - 1];
    assert.equal(last.appKey, 'test-tmap-key');
    assert.ok(last.body && last.body.startX && last.body.startY && last.body.endX && last.body.endY);
    assert.equal(last.body.reqCoordType, 'WGS84GEO');
    assert.equal(last.body.resCoordType, 'WGS84GEO');
    const r = await call(base, walk('&nocache=1'));
    assert.ok(!r.text.includes('test-tmap-key'), '응답 본문에 키가 있어서는 안 된다');
    return 'POST 본문 startX/startY · appKey 헤더 · 응답에 키 없음';
  });

  await check('같은 구간은 1분 캐시(티맵 하루 1,000건을 아낀다)', async () => {
    const before = hits();
    const again = await call(base, walk(''));
    assert.equal(again.status, 200, again.text);
    assert.equal(again.json.ok, true);
    assert.equal(again.json.cached, true);
    assert.equal(again.headers.get('x-relay-walk'), 'hit');
    assert.equal(hits(), before, '캐시가 살아 있으면 티맵을 다시 부르지 않는다');
    const fresh = await call(base, walk('&nocache=1'));
    assert.equal(fresh.json.cached, false);
    assert.equal(hits(), before + 1);
    return '캐시 적중 + nocache 1회 호출';
  });

  await check('키가 없으면 tmap_not_configured (밖으로 나가지 않는다)', async () => {
    const saved = process.env.TMAP_APP_KEY;
    delete process.env.TMAP_APP_KEY;
    try {
      const before = hits();
      const r = await call(base, walk('&nocache=1'));
      assert.equal(r.status, 200, r.text);
      assert.equal(r.json.ok, false);
      assert.equal(r.json.error, 'tmap_not_configured');
      assert.equal(hits(), before, '키가 없으면 티맵을 부르지 않는다');
    } finally {
      process.env.TMAP_APP_KEY = saved;
    }
  });

  await check('한도 초과(429)는 ok:false tmap_quota — 앱이 무료 도보로 넘어간다', async () => {
    const r = await call(
      base,
      '?action=walk&startLat=35.1461521&startLng=126.8441097&endLat=0&endLng=126.8491&nocache=1',
    );
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.ok, false);
    assert.equal(r.json.error, 'tmap_quota');
    assert.equal(r.json.provider, 'tmap');
  });

  await check('실제 응답 모양(Point 뒤 LineString·여러 줄 구간·landmark 이름)도 읽는다', async () => {
    const r = await call(
      base,
      `?action=walk&startLat=35.1461521&startLng=126.8441097&endLat=35.1507969&endLng=126.84211&endName=${encodeURIComponent('실제모양')}&nocache=1`,
    );
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.ok, true, r.text);
    assert.equal(r.json.steps.length, 4);
    // Point 의 distance 가 없어도 바로 뒤 LineString(72m)이 그 구간 길이다.
    assert.equal(r.json.steps[0].distance, 72);
    assert.equal(r.json.steps[0].name, '마륵로');
    // landmark 이름('일로빌딩')은 도로명을 덮지 않는다.
    assert.equal(r.json.steps[1].name, '보행자도로');
    // 한 구간이 LineString 두 개면 거리를 더한다(2 + 203).
    assert.equal(r.json.steps[2].distance, 205);
    assert.equal(r.json.steps[2].name, '마륵로');
    assert.equal(r.json.totalDistance, 300);
    return '구간 거리 합 · 도로명 · landmark 무시';
  });

  await check('좌표가 빠지면 400, POST 는 405, token 은 필요 없다', async () => {
    const none = await call(base, '?action=walk&startLat=35.1');
    assert.equal(none.status, 400);
    assert.equal(none.json.error, 'missing_coordinates');
    const post = await call(base, walk(''), { method: 'POST' });
    assert.equal(post.status, 405);
  });

  await check('health 가 walk 가 있다는 값을 알려 준다', async () => {
    const r = await call(base, '?action=health');
    assert.equal(r.status, 200);
    assert.equal(r.json.limits.walkTtlSeconds, 60);
    assert.equal(r.json.limits.walkProvider, 'tmap');
  });
}

/* -------------------------------------------------------------------- run */

const relay = await startRelay();
const base = `http://127.0.0.1:${relay.address().port}`;
const mock = await startMockKv();
const upstream = await startMockUpstream();
const news = await startMockNews();
const transit = await startMockTransit();
const place = await startMockPlace();
const tmap = await startMockTmap();
// 시세 테스트는 이 스크립트가 띄운 가짜 Yahoo/환율 서버만 본다.
process.env.TXDENTON_YAHOO_BASE = upstream.url;
process.env.TXDENTON_FX_BASE = upstream.url;
// 위젯의 날씨도 진짜 Open-Meteo 를 부르지 않는다.
process.env.TXDENTON_WEATHER_BASE = upstream.url;
// 뉴스도 진짜 구글을 부르지 않는다.
process.env.TXDENTON_NEWS_BASE = news.url;
// 버스·지하철도 진짜 m.bus.go.kr · daero · k-skill-proxy 를 부르지 않는다.
process.env.TXDENTON_TRANSIT_SEOUL_BASE = `${transit.url}/seoul`;
process.env.TXDENTON_TRANSIT_TAGO_BASE = `${transit.url}/tago`;
process.env.TXDENTON_TRANSIT_SUBWAY_BASE = `${transit.url}/subway`;
process.env.TXDENTON_TRANSIT_DATA_BASE = `${transit.url}/data`;
// 국내 상호도 진짜 카카오맵을 부르지 않는다.
process.env.TXDENTON_KAKAO_PLACE_BASE = place.url;
// 티맵 보행자 경로도 진짜 SK open API 를 부르지 않는다.
process.env.TXDENTON_TMAP_BASE = tmap.url;
process.env.TMAP_APP_KEY = 'test-tmap-key';

console.log('txdenton relay 자체 점검');
console.log(`relay: ${base}/api/relay`);
console.log(`upstream mock: ${upstream.url}`);

try {
  await testLocalMode(base);
  await testQuoteLocal(base, upstream);
  await testWidgetLocal(base, upstream);
  await testNewsLocal(base, news);
  await testTransitLocal(base, transit);
  await testPlaceLocal(base, place);
  await testWalkLocal(base, tmap);
  await testNotifyLocal(base);
  await testLocationLocal(base);
  await testKvMode(base, mock);
} finally {
  relay.close();
  mock.server.close();
  upstream.server.close();
  news.server.close();
  transit.server.close();
  place.server.close();
  tmap.server.close();
  fs.rmSync(process.env.TXDENTON_RELAY_TMP, { recursive: true, force: true });
}

console.log('');
if (failures.length) {
  console.log(`실패 ${failures.length}건 / 통과 ${passed}건`);
  for (const f of failures) console.log(` - ${f.name}: ${f.err && f.err.message ? f.err.message : f.err}`);
  process.exitCode = 1;
} else {
  console.log(`전부 통과: ${passed}건`);
}
