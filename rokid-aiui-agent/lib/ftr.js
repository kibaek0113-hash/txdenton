// FastTrack Radar — data loading + congestion summary for the AIUI agent.
//
// Data sources (public JSON, CORS enabled, served by www.fasttrackradar.com):
//   /api/departures?airport=CODE&date=YYYY-MM-DD   scheduled departures  -> security / check-in model
//   /api/arrivals?airport=CODE&date=YYYY-MM-DD     scheduled arrivals    -> immigration model
//   /api/kr-congestion?airport=CODE                Korean airports live departure-hall data (data.go.kr)
//   /api/tsa-wait?airport=CODE                     US airports TSA security wait (securitywaittimes.com)
//   /api/reports?airport=CODE&mode=arrival|departure   recent traveler field reports (last 6 h)
//
// The 0-100 congestion model is the same code the FastTrack Radar website uses (lib/core.js).

import CORE from './core.js';
import { durationText } from './i18n.js';

export var API_BASE = 'https://www.fasttrackradar.com';
var FETCH_TIMEOUT_MS = 9000;

var AIRPORTS = CORE.AIRPORTS;
var COUNTRY = CORE.COUNTRIES || {};
var KR_AIRPORTS = ['ICN', 'GMP', 'PUS', 'CJU', 'TAE', 'CJJ', 'KWJ', 'MWX', 'RSU', 'YNY'];
var TSA_AIRPORTS = ['JFK', 'LAX', 'SFO', 'BOS', 'HNL', 'LAS', 'ORD', 'SEA', 'DFW'];

function pad2(n) { return n < 10 ? '0' + n : '' + n; }

function fold(s) {
  var t = String(s == null ? '' : s);
  try { t = t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC'); } catch (e) { /* older engine */ }
  return t.toLowerCase().replace(/[^a-z0-9\uac00-\ud7a3\u3040-\u30ff\u4e00-\u9fff]/g, '');
}

function tokensOf(s) {
  var raw = String(s == null ? '' : s);
  try { raw = raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC'); } catch (e) { /* ignore */ }
  return raw.toLowerCase().split(/[^a-z0-9\uac00-\ud7a3\u3040-\u30ff\u4e00-\u9fff]+/).filter(function (w) { return w.length >= 3 || (w.length >= 2 && /[^\x00-\x7f]/.test(w)); });
}

function namesOf(ap) {
  var out = [];
  ['city', 'name'].forEach(function (field) {
    var o = ap[field];
    if (!o) return;
    Object.keys(o).forEach(function (l) { if (o[l]) out.push(String(o[l])); });
  });
  return out;
}

/**
 * Resolve a free-text airport mention ("ICN", "Incheon", "인천", "다낭", "Da Nang", "岘港")
 * to an IATA code from the FastTrack Radar airport table (100+ airports).
 */
export function resolveAirport(input) {
  var code = resolveAirportInner(input);
  if (code) return code;
  // "Incheon Airport", "인천공항", "ダナン空港" → retry without the generic word
  var stripped = String(input == null ? '' : input).trim()
    .replace(/\s*(international\s+airport|intl\.?\s*airport|airport|국제공항|공항|国際空港|空港|国际机场|機場|机场)\s*$/i, '')
    .trim();
  if (stripped && stripped !== String(input == null ? '' : input).trim()) return resolveAirportInner(stripped);
  return null;
}

function resolveAirportInner(input) {
  var raw = String(input == null ? '' : input).trim();
  if (!raw) return null;
  var compact = raw.toUpperCase().replace(/[^A-Z]/g, '');
  if (compact.length === 3 && AIRPORTS[compact]) return compact;

  var codes = Object.keys(AIRPORTS);
  var i, code;

  if (compact.length === 4) {
    for (i = 0; i < codes.length; i++) {
      code = codes[i];
      if (AIRPORTS[code].icao && String(AIRPORTS[code].icao).toUpperCase() === compact) return code;
    }
  }

  // a standalone 3-letter token (e.g. "airport IAD please")
  var words = raw.toUpperCase().split(/[^A-Z]+/);
  for (i = 0; i < words.length; i++) {
    if (words[i].length === 3 && AIRPORTS[words[i]]) return words[i];
  }

  var q = fold(raw);
  if (!q) return null;

  var bestCode = null;
  var bestScore = 99;
  var bestCap = -1;

  for (i = 0; i < codes.length; i++) {
    code = codes[i];
    var ap = AIRPORTS[code];
    var names = namesOf(ap);
    var score = 99;
    for (var j = 0; j < names.length; j++) {
      var f = fold(names[j]);
      if (!f) continue;
      if (f === q) { score = Math.min(score, 0); break; }
    }
    if (score === 99) {
      for (var k = 0; k < names.length; k++) {
        var toks = tokensOf(names[k]);
        for (var t = 0; t < toks.length; t++) {
          if (toks[t] === q) score = Math.min(score, 1);
          else if (q.length >= 4 && toks[t].indexOf(q) === 0) score = Math.min(score, 3);
          else if (q.length >= 4 && toks[t].indexOf(q) >= 0) score = Math.min(score, 4);
        }
        if (score < 99) break;
      }
    }
    if (score === 99) {
      for (var n = 0; n < names.length; n++) {
        var ff = fold(names[n]);
        if (!ff) continue;
        if (q.length >= 3 && ff.indexOf(q) >= 0) score = Math.min(score, 2);
        else if (ff.length >= 4 && q.indexOf(ff) >= 0) score = Math.min(score, 5);
      }
    }
    if (score < bestScore || (score === bestScore && ap.capacity > bestCap)) {
      bestScore = score;
      bestCap = ap.capacity || 0;
      bestCode = code;
    }
  }

  return bestScore < 99 ? bestCode : null;
}

export function localName(ap, field, lang) {
  var o = ap && ap[field];
  if (!o) return '';
  return o[lang] || o.en || '';
}

export function countryName(countryCode, lang) {
  var c = COUNTRY[countryCode];
  if (!c) return countryCode || '';
  return c[lang] || c.en || countryCode || '';
}

/** Airport-local date + clock, falling back to device time when Intl time zones are unavailable. */
export function tzClock(tz) {
  try {
    var f = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false
    });
    var parts = f.formatToParts(new Date());
    var map = {};
    for (var i = 0; i < parts.length; i++) map[parts[i].type] = parts[i].value;
    var hh = Number(map.hour) % 24;
    if (map.year && map.month && map.day && !isNaN(hh)) {
      return {
        date: map.year + '-' + map.month + '-' + map.day,
        minutes: hh * 60 + (Number(map.minute) || 0),
        hm: pad2(hh) + ':' + map.minute
      };
    }
  } catch (e) { /* fall through */ }
  var d = new Date();
  return {
    date: d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()),
    minutes: d.getHours() * 60 + d.getMinutes(),
    hm: pad2(d.getHours()) + ':' + pad2(d.getMinutes())
  };
}

export async function fetchJson(url) {
  var ctrl = null;
  var timer = null;
  try { ctrl = new AbortController(); } catch (e) { ctrl = null; }
  if (ctrl) timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, FETCH_TIMEOUT_MS);
  try {
    var resp = await fetch(url, {
      signal: ctrl ? ctrl.signal : undefined,
      headers: { Accept: 'application/json' }
    });
    if (!resp.ok) {
      var body = '';
      try { body = await resp.text(); } catch (e) { body = ''; }
      var err = new Error('HTTP ' + resp.status);
      err.status = resp.status;
      err.body = body;
      throw err;
    }
    return await resp.json();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function fetchFlights(kind, code, date) {
  var path = kind === 'departure' ? 'departures' : 'arrivals';
  var url = API_BASE + '/api/' + path + '?airport=' + encodeURIComponent(code) + '&date=' + encodeURIComponent(date);
  try {
    return await fetchJson(url);
  } catch (err) {
    // Out-of-range date error names the airport's local "today": retry once with it.
    if (err && err.status === 400 && err.body) {
      var m = /from\s+(\d{4}-\d{2}-\d{2})/.exec(String(err.body));
      if (m && m[1] && m[1] !== date) {
        var url2 = API_BASE + '/api/' + path + '?airport=' + encodeURIComponent(code) + '&date=' + encodeURIComponent(m[1]);
        return await fetchJson(url2);
      }
    }
    throw err;
  }
}

function safe(promise) {
  return promise.then(function (data) {
    return { ok: true, data: data };
  }).catch(function (err) {
    return { ok: false, error: err && err.message ? err.message : 'failed', status: err && err.status };
  });
}

function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }

function withUnit(n, t, lang) {
  return lang === 'en' ? (n + ' ' + t.unit) : (n + t.unit);
}

/** Congestion snapshot for one direction from the scheduled flights of the airport-local date. */
function snapshotFor(kind, payload, ap, clock) {
  var flights = payload && Array.isArray(payload.flights) ? payload.flights : null;
  if (!flights || !flights.length) return null;

  var analysis = kind === 'departure' ? CORE.analyzeDepartures(flights, ap) : CORE.analyzeFlights(flights, ap);
  var hourly = analysis.hourly || [];
  var hour = Math.floor(clock.minutes / 60) % 24;

  // If no flight is scheduled inside the current hour, use the nearest upcoming hour that has one.
  var usedHour = hour;
  if (!hourly[hour] || !hourly[hour].count) {
    for (var step = 1; step <= 12; step++) {
      var h = (hour + step) % 24;
      if (hourly[h] && hourly[h].count) { usedHour = h; break; }
    }
  }
  var hr = hourly[usedHour];
  if (!hr) return null;

  var waitMin;
  var bufferMin = null;
  if (kind === 'departure') {
    waitMin = CORE.securityWaitFromLoad(hr.seats, CORE.securityCapacityOf(ap));
    bufferMin = CORE.arrivalBufferFor(hr.verdict);
  } else {
    waitMin = CORE.waitFromLoad(hr.seats, ap.capacity || 1500);
  }

  // Peak hour of the day (highest score with at least one flight)
  var peakHour = -1;
  var peakScore = -1;
  for (var i = 0; i < hourly.length; i++) {
    if (hourly[i] && hourly[i].count && hourly[i].score > peakScore) {
      peakScore = hourly[i].score;
      peakHour = i;
    }
  }

  return {
    kind: kind,
    verdict: hr.verdict,
    score: hr.score,
    waitMin: waitMin,
    bufferMin: bufferMin,
    shiftHm: usedHour !== hour ? pad2(usedHour) + ':00' : '',
    flightsInHour: hr.count,
    totalFlights: analysis.totalFlights || 0,
    usedHour: usedHour,
    peak: peakHour >= 0 ? { hour: peakHour, hm: pad2(peakHour) + ':00', score: peakScore, verdict: CORE.verdictOf(peakScore) } : null,
    source: String(payload.source || ''),
    date: String(payload.date || clock.date)
  };
}

function verdictLevel(v) {
  if (v === 'veryBusy') return 5;
  if (v === 'busy') return 4;
  if (v === 'moderate') return 2;
  return 1;
}

/** Build the compact live-data line for Korean / US airports. */
function liveFor(code, krRes, tsaRes, lang, t) {
  var out = null;
  var kr = krRes && krRes.ok ? krRes.data : null;
  if (kr && kr.ok && kr.airports && kr.airports[code]) {
    var a = kr.airports[code];
    if (a.kind === 'iiac') {
      var terms = [];
      var tkeys = ['T1', 'T2'];
      var tm = a.terminals || {};
      for (var i = 0; i < tkeys.length; i++) {
        var k = tkeys[i];
        if (tm[k] && tm[k].avgWaitMin != null) {
          terms.push(k + ' ' + withUnit(Math.round(Number(tm[k].avgWaitMin)), t, lang));
        }
      }
      if (terms.length) {
        out = {
          kind: 'iiac',
          text: t.live + ' · ' + terms.join(' · ') + (a.updatedHm ? ' (' + a.updatedHm + ')' : ''),
          avgMin: a.avgWaitMin != null ? Math.round(Number(a.avgWaitMin)) : null
        };
      }
    } else if (a.kind === 'kac') {
      var totalMin = a.processMin && a.processMin.total != null ? Math.round(Number(a.processMin.total)) : null;
      var lvl = a.levels && (a.levels.c || a.levels.all);
      if (totalMin != null) {
        out = {
          kind: 'kac',
          text: t.krKac.replace('{n}', String(totalMin)).replace('{v}', lvl ? (t['v_' + lvl] || lvl) : '-') + (a.updatedHm ? ' (' + a.updatedHm + ')' : ''),
          avgMin: totalMin
        };
      }
    }
  }
  if (!out) {
    var tsa = tsaRes && tsaRes.ok ? tsaRes.data : null;
    if (tsa && tsa.ok && tsa.airport && tsa.airport.iata === code) {
      var d = tsa.airport;
      var badge = d.measurement === 'live' ? t.tsaLive : t.tsaModel;
      var bits = [];
      if (d.standardMin != null) bits.push(withUnit(d.standardMin, t, lang));
      if (d.precheckMin != null) bits.push(t.precheck + ' ' + withUnit(d.precheckMin, t, lang));
      if (bits.length) {
        var utc = d.updatedAt ? String(d.updatedAt).slice(11, 16) : '';
        out = {
          kind: 'tsa',
          text: badge + ' · ' + bits.join(' · ') + (utc ? ' (' + utc + ' UTC)' : ''),
          avgMin: d.standardMin != null ? Number(d.standardMin) : null
        };
      }
    }
  }
  return out;
}

function reportFor(res, lang, t) {
  var p = res && res.ok ? res.data : null;
  if (!p || !p.total) return null;
  var status = String(p.latest || '');
  if (!status) return null;
  return {
    status: status,
    total: p.total,
    text: t.report.replace('{v}', t['r_' + status] || status).replace('{n}', String(p.total))
  };
}

function isEmptyDir(snap) {
  return !snap;
}

/**
 * Load everything needed for the card.
 * Returns:
 *   { ok:true, code, ap, clock, lang, dirs:[...], link, ... }
 *   { ok:false, reason:'notfound'|'error'|'nodata', ... }
 */
export async function loadReport(input, direction, lang) {
  var t = null;
  var code = resolveAirport(input);
  if (!code) return { ok: false, reason: 'notfound', input: String(input == null ? '' : input) };

  var ap = AIRPORTS[code];
  var clock = tzClock(ap.tz);
  var wantDep = direction !== 'arrival';
  var wantArr = direction !== 'departure';
  var isKr = KR_AIRPORTS.indexOf(code) >= 0;
  var isTsa = TSA_AIRPORTS.indexOf(code) >= 0;

  var tasks = [];
  var idx = {};

  function add(name, promise) { idx[name] = tasks.length; tasks.push(safe(promise)); }

  if (wantDep) {
    add('depFlights', fetchFlights('departure', code, clock.date));
    add('depReports', fetchJson(API_BASE + '/api/reports?airport=' + code + '&mode=departure'));
  }
  if (wantArr) {
    add('arrFlights', fetchFlights('arrival', code, clock.date));
    add('arrReports', fetchJson(API_BASE + '/api/reports?airport=' + code + '&mode=arrival'));
  }
  if (isKr) add('kr', fetchJson(API_BASE + '/api/kr-congestion?airport=' + code));
  if (isTsa) add('tsa', fetchJson(API_BASE + '/api/tsa-wait?airport=' + code));

  var results = await Promise.all(tasks);
  function got(name) { return idx[name] != null ? results[idx[name]] : null; }

  return {
    ok: true,
    code: code,
    ap: ap,
    clock: clock,
    lang: lang,
    wantDep: wantDep,
    wantArr: wantArr,
    depFlights: got('depFlights'),
    arrFlights: got('arrFlights'),
    depReports: got('depReports'),
    arrReports: got('arrReports'),
    kr: got('kr'),
    tsa: got('tsa')
  };
}

/**
 * Turn the loaded payload into the flat view model rendered by the page.
 */
export function buildView(report, lang, t) {
  var ap = report.ap;
  var clock = report.clock;
  var dirs = [];
  var failures = 0;
  var attempts = 0;

  if (report.wantDep && report.depFlights) {
    attempts++;
    if (report.depFlights.ok) {
      var dep = snapshotFor('departure', report.depFlights.data, ap, clock);
      if (dep) {
        dep.live = liveFor(report.code, report.kr, report.tsa, lang, t);
        dep.report = reportFor(report.depReports, lang, t);
        dirs.push(decorate(dep, lang, t));
      }
    } else failures++;
  }
  if (report.wantArr && report.arrFlights) {
    attempts++;
    if (report.arrFlights.ok) {
      var arr = snapshotFor('arrival', report.arrFlights.data, ap, clock);
      if (arr) {
        arr.live = null;
        arr.report = reportFor(report.arrReports, lang, t);
        dirs.push(decorate(arr, lang, t));
      }
    } else failures++;
  }

  // Korean live data is departure-hall data: if the user asked only about arrivals, still surface it
  // as a departure-side note only when we have a departure block (see above). Otherwise skip.

  var source = '';
  var flights = 0;
  for (var i = 0; i < dirs.length; i++) {
    if (dirs[i].source === 'demo') { source = 'demo'; break; }
    if (dirs[i].totalFlights) flights = Math.max(flights, dirs[i].totalFlights);
  }

  return {
    dirs: dirs,
    attempts: attempts,
    failures: failures,
    noData: dirs.length === 0 && failures < attempts,
    allFailed: dirs.length === 0 && attempts > 0 && failures === attempts,
    source: source,
    flights: flights
  };
}

function decorate(snap, lang, t) {
  snap.title = snap.kind === 'departure' ? t.dep : t.arr;
  snap.verdictLabel = t['v_' + snap.verdict] || snap.verdict;
  snap.level = verdictLevel(snap.verdict);
  snap.waitText = t.wait.replace('{n}', String(snap.waitMin)) + (snap.shiftHm ? ' · ' + snap.shiftHm : '');
  snap.bufferText = snap.bufferMin != null ? t.arrive.replace('{d}', durationText(snap.bufferMin, lang)) : '';
  snap.peakText = snap.peak ? t.peak.replace('{hm}', snap.peak.hm).replace('{v}', t['v_' + snap.peak.verdict] || snap.peak.verdict) : '';
  snap.demo = snap.source === 'demo';
  return snap;
}

/** Short spoken summary (2–3 sentences) built from the view model. */
export function speechText(code, ap, dirs, lang, t) {
  var city = localName(ap, 'city', lang) || code;
  var parts = [];
  for (var i = 0; i < dirs.length; i++) {
    var d = dirs[i];
    if (d.kind === 'departure') {
      parts.push(t.speechDep
        .replace('{city}', city)
        .replace('{v}', d.verdictLabel)
        .replace('{n}', String(d.waitMin))
        .replace('{d}', durationText(d.bufferMin || 0, lang)));
    } else {
      parts.push(t.speechArr
        .replace('{city}', city)
        .replace('{v}', d.verdictLabel)
        .replace('{n}', String(d.waitMin)));
    }
  }
  if (!parts.length) return '';
  return parts.join(lang === 'ko' || lang === 'ja' ? ' ' : ' ');
}

export default {
  API_BASE: API_BASE,
  resolveAirport: resolveAirport,
  loadReport: loadReport,
  buildView: buildView,
  speechText: speechText,
  localName: localName,
  countryName: countryName
};
