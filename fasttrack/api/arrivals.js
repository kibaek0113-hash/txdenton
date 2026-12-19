/*
 * FastTrack Radar — GET /api/arrivals?airport=DAD&date=YYYY-MM-DD
 *
 * Vercel serverless function (Node 18+, zero dependencies).
 *
 * Data source: AeroDataBox via RapidAPI — set the environment variable
 *   AERODATABOX_API_KEY=<your RapidAPI key subscribed to AeroDataBox>
 * in Vercel → Project → Settings → Environment Variables, then redeploy.
 *
 * Without the key (or if the upstream call fails) the endpoint serves a realistic,
 * deterministic demo schedule for that airport and date, flagged as source:"demo".
 *
 * Caching (so 1,000 visitors trigger ~1 upstream call):
 *   - CDN / edge: Cache-Control s-maxage=28800 (8h) + stale-while-revalidate=86400
 *   - in-memory per warm lambda instance: Map with an 8h TTL
 */
'use strict';

const core = require('../assets/core.js');

const CACHE_TTL_MS = 8 * 60 * 60 * 1000;        // 8 hours per airport+date
const ERROR_TTL_MS = 5 * 60 * 1000;             // 5 minutes for upstream failures
const UPSTREAM_TIMEOUT_MS = 9000;
const RAPIDAPI_HOST = 'aerodatabox.p.rapidapi.com';
const MAX_DAYS_AHEAD = core.MAX_DAYS_AHEAD;

// Warm-instance cache: key -> { expires, body }
const memoryCache = new Map();

function setCacheHeaders(res, ttlSeconds) {
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=' + ttlSeconds + ', stale-while-revalidate=86400');
  res.setHeader('CDN-Cache-Control', 'max-age=' + ttlSeconds);
  res.setHeader('Vercel-CDN-Cache-Control', 'max-age=' + ttlSeconds);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
}

function sendJson(res, status, body, ttlSeconds) {
  setCacheHeaders(res, ttlSeconds);
  res.statusCode = status;
  res.end(JSON.stringify(body));
}

function parseTimeFromLocal(str) {
  // AeroDataBox formats: "2026-12-19 21:40+07:00", "2026-12-19T21:40:00+07:00", "2026-12-19 21:40local"
  const m = /[T ](\d{2}):(\d{2})/.exec(String(str || ''));
  if (!m) return null;
  return { h: parseInt(m[1], 10), m: parseInt(m[2], 10), minutes: (parseInt(m[1], 10) % 24) * 60 + parseInt(m[2], 10) };
}

/**
 * Convert an AeroDataBox "arrivals" array into FastTrack Radar's normalized flight list.
 *
 * Only international arrivals pass through immigration, so domestic flights are dropped:
 * when the arrival airport is known and AeroDataBox supplies departure.airport.countryCode
 * (e.g. "vn") that matches the arrival airport's country (e.g. DAD -> "VN"), the flight
 * is skipped. Flights whose departure country is missing/unknown are kept, so international
 * arrivals with sparse metadata are never dropped.
 */
function mapAeroDataBoxArrivals(arrivals, arrivalIata) {
  const out = [];
  const seen = new Set();
  const arrCountry = arrivalIata ? core.airportCountry(arrivalIata) : '';
  (arrivals || []).forEach((f) => {
    if (!f) return;
    if (f.isCargo) return;
    const status = String(f.status || '');
    if (/cancel|divert/i.test(status)) return;
    const arrival = f.arrival || f.movement || {};
    const departure = f.departure || f.movement || {};
    if (arrCountry) {
      const depCountry = String((departure.airport && departure.airport.countryCode) || '').toUpperCase().trim();
      if (depCountry && depCountry === arrCountry) return; // domestic arrival — no passport control
    }
    const sched = arrival.revisedTime || arrival.scheduledTime || {};
    const timeStr =
      (typeof sched === 'string' ? sched : (sched.local || sched.utc)) ||
      arrival.scheduledTimeLocal ||
      arrival.scheduledTimeUtc ||
      '';
    const t = parseTimeFromLocal(timeStr);
    if (!t) return;
    const number = String(f.number || (f.airline && f.airline.iataCode) || '').trim();
    if (!number) return;
    const key = number + '|' + t.minutes;
    if (seen.has(key)) return; // guard against code-share duplicates
    seen.add(key);
    const acModel = (f.aircraft && (f.aircraft.model || f.aircraft.code)) || '';
    const origin = (departure.airport && (departure.airport.iata || departure.airport.icao)) || '';
    const airline = (f.airline && (f.airline.iataCode || f.airline.name)) || number.split(' ')[0];
    out.push({
      flight: number,
      airline: airline,
      origin: origin,
      minutes: t.minutes,
      time: core.fmtTime(t.minutes),
      aircraft: acModel || 'Aircraft',
      seats: core.seatsForAircraft(acModel)
    });
  });
  out.sort((a, b) => a.minutes - b.minutes || a.flight.localeCompare(b.flight));
  return out;
}

async function fetchAeroDataBoxWindow(iata, date, fromHHmm, toHHmm, apiKey) {
  const from = date + 'T' + fromHHmm;
  const to = date + 'T' + toHHmm;
  const url = 'https://' + RAPIDAPI_HOST + '/flights/airports/iata/' + encodeURIComponent(iata) +
    '/' + from + '/' + to +
    '?direction=Arrival&withLeg=true&withCancelled=false&withCodeshared=false&withCargo=false&withPrivate=false&withLocation=false';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    const resp = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        'X-RapidAPI-Key': apiKey,
        'X-RapidAPI-Host': RAPIDAPI_HOST,
        'Accept': 'application/json'
      }
    });
    if (!resp.ok) {
      const text = await resp.text().catch(() => '');
      throw new Error('AeroDataBox HTTP ' + resp.status + ' ' + text.slice(0, 200));
    }
    return await resp.json();
  } finally {
    clearTimeout(timer);
  }
}

/** AeroDataBox allows at most a 12-hour window, so a full day is two calls (00:00-11:59, 12:00-23:59).
 *  Free/Basic RapidAPI plans limit throughput to 1 req/sec, so we space the two calls sequentially. */
async function fetchAeroDataBoxArrivals(iata, date, apiKey) {
  const morning = await fetchAeroDataBoxWindow(iata, date, '00:00', '11:59', apiKey);
  await new Promise((resolve) => setTimeout(resolve, 1200));
  const evening = await fetchAeroDataBoxWindow(iata, date, '12:00', '23:59', apiKey);
  let arrivals = [];
  [morning, evening].forEach((p) => {
    if (p && Array.isArray(p.arrivals)) arrivals = arrivals.concat(p.arrivals);
  });
  return arrivals;
}

function demoPayload(iata, date, reason) {
  return {
    airport: iata,
    date: date,
    source: 'demo',
    reason: reason || 'demo',
    generatedAt: new Date().toISOString(),
    count: undefined,
    flights: core.generateDemoFlights(iata, date)
  };
}

function validateParams(query) {
  const iata = String(query.airport || '').toUpperCase().trim();
  const date = String(query.date || '').trim();
  if (!core.AIRPORTS[iata]) return { error: 'Unknown airport code. Supported: ' + Object.keys(core.AIRPORTS).join(', '), status: 400 };
  if (!core.isValidDateStr(date) || isNaN(Date.parse(date + 'T00:00:00Z'))) return { error: 'Invalid date. Use YYYY-MM-DD.', status: 400 };
  const today = core.dateInTz(core.AIRPORTS[iata].tz);
  const diff = core.diffDays(today, date);
  if (diff < 0 || diff > MAX_DAYS_AHEAD) {
    return { error: 'Date out of range. Choose a local arrival date from ' + today + ' to ' + core.addDays(today, MAX_DAYS_AHEAD) + '.', status: 400 };
  }
  return { airport: iata, date: date };
}

async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.end();
    return;
  }
  if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { error: 'Method not allowed. Use GET.' }, 0);
    return;
  }

  // Vercel populates req.query; fall back to parsing req.url for local testing / Node servers.
  let query = req.query;
  if (!query || typeof query !== 'object') {
    query = {};
    try {
      const u = new URL(req.url || '/', 'http://localhost');
      u.searchParams.forEach((v, k) => { query[k] = v; });
    } catch (e) { /* ignore */ }
  }

  const v = validateParams(query);
  if (v.error) {
    sendJson(res, v.status, { error: v.error }, 0);
    return;
  }
  const iata = v.airport, date = v.date;
  const cacheKey = iata + '|' + date;
  const now = Date.now();

  const hit = memoryCache.get(cacheKey);
  if (hit && hit.expires > now) {
    sendJson(res, 200, Object.assign({ cached: true }, hit.body), Math.round((hit.expires - now) / 1000));
    return;
  }

  const apiKey = process.env.AERODATABOX_API_KEY;
  if (!apiKey) {
    const body = demoPayload(iata, date, 'no_api_key');
    memoryCache.set(cacheKey, { expires: now + CACHE_TTL_MS, body: body });
    sendJson(res, 200, body, Math.round(CACHE_TTL_MS / 1000));
    return;
  }

  try {
    const arrivals = await fetchAeroDataBoxArrivals(iata, date, apiKey);
    const flights = mapAeroDataBoxArrivals(arrivals, iata);
    if (!flights.length) {
      // Coverage gap for that date/airport: still better to show the demo schedule than an empty screen.
      const body = demoPayload(iata, date, 'no_upstream_flights');
      memoryCache.set(cacheKey, { expires: now + ERROR_TTL_MS, body: body });
      sendJson(res, 200, body, 1800);
      return;
    }
    const body = {
      airport: iata,
      date: date,
      source: 'aerodatabox',
      generatedAt: new Date().toISOString(),
      flights: flights
    };
    memoryCache.set(cacheKey, { expires: now + CACHE_TTL_MS, body: body });
    sendJson(res, 200, body, Math.round(CACHE_TTL_MS / 1000));
  } catch (err) {
    // Upstream error (rate limit, outage, bad key): degrade gracefully to the demo schedule.
    const body = demoPayload(iata, date, 'api_error');
    body.detail = String((err && err.message) || err).slice(0, 240);
    memoryCache.set(cacheKey, { expires: now + ERROR_TTL_MS, body: body });
    sendJson(res, 200, body, 300);
  }
}

module.exports = handler;
module.exports.mapAeroDataBoxArrivals = mapAeroDataBoxArrivals;
module.exports.validateParams = validateParams;
module.exports.demoPayload = demoPayload;
module.exports.fetchAeroDataBoxArrivals = fetchAeroDataBoxArrivals;
module.exports._memoryCache = memoryCache;
module.exports._CACHE_TTL_MS = CACHE_TTL_MS;
