/*
 * FastTrack Radar — shared engine (browser + Node serverless function)
 *  - deterministic demo schedule generator (seeded by airport + date)
 *  - aircraft seat estimation
 *  - congestion scoring (preceding 60-minute arrival window + airport capacity weight)
 *  - hourly summary
 *  - affiliate link builders
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./airports.js'));
  } else {
    root.FTRCore = factory(root.FTR_AIRPORTS);
  }
})(typeof self !== 'undefined' ? self : this, function (DATA) {
  'use strict';

  var AIRPORTS = DATA.AIRPORTS;
  var COUNTRIES = DATA.COUNTRIES;
  var CITIES = DATA.CITIES;
  var LANGS = DATA.LANGS;

  // ---------------------------------------------------------------------------
  // Constants — tune the congestion model here
  // ---------------------------------------------------------------------------
  var WINDOW_MINUTES = 60;      // preceding 60-minute arrival window
  var SCORE_K = 1.6;            // score = 100 * (1 - e^(-load * K)); load = window seats / capacity
  var THRESHOLDS = { busy: 55, veryBusy: 75, moderate: 30 }; // 0-29 smooth, 30-54 moderate, 55-74 busy, 75+ very busy
  var MAX_DAYS_AHEAD = 10;      // today .. +10 days

  // ---------------------------------------------------------------------------
  // Aircraft seat estimation
  // ---------------------------------------------------------------------------
  var AIRCRAFT_CLASSES = {
    narrow: [
      ['Airbus A320', 180], ['Airbus A320neo', 180], ['Airbus A321', 220],
      ['Airbus A321neo', 224], ['Boeing 737-800', 189], ['Boeing 737 MAX 8', 178]
    ],
    mixed: null, // filled below
    wide: [
      ['Airbus A330-300', 290], ['Boeing 787-8', 240], ['Boeing 787-9', 290],
      ['Airbus A350-900', 325], ['Boeing 777-300ER', 368]
    ],
    jumbo: [
      ['Airbus A380-800', 520], ['Boeing 777-300ER', 368], ['Airbus A350-1000', 369]
    ]
  };

  // Map an aircraft model / IATA aircraft code (AeroDataBox) to estimated seats.
  function seatsForAircraft(name) {
    var s = String(name || '').toUpperCase();
    if (!s) return 180;
    if (/A38|A380/.test(s)) return 520;
    if (/B74|747/.test(s)) return 400;
    if (/B77W|777-300|777-31|77W/.test(s)) return 368;
    if (/B772|B77L|777-200|777-2/.test(s)) return 310;
    if (/B789|787-9|B78X|787-10/.test(s)) return 300;
    if (/B788|787-8/.test(s)) return 240;
    if (/A35K|350-1000/.test(s)) return 369;
    if (/A359|350-900|350/.test(s)) return 325;
    if (/A333|A339|A332|A330|330/.test(s)) return 290;
    if (/B763|B764|B767|767/.test(s)) return 250;
    if (/A321|A21N|321/.test(s)) return 220;
    if (/A20N|A319|A320|320|319/.test(s)) return 180;
    if (/B738|B38M|B737|737|73H|73W/.test(s)) return 185;
    if (/A220|BCS|221|223/.test(s)) return 145;
    if (/E190|E195|E290|E295|EMB|190|195/.test(s)) return 110;
    if (/CRJ|CR9|CR7/.test(s)) return 90;
    if (/AT7|ATR|DH8|DASH|Q400|Q300/.test(s)) return 72;
    return 180;
  }

  // ---------------------------------------------------------------------------
  // Deterministic PRNG (seeded by airport + date) — same visitors see same demo day
  // ---------------------------------------------------------------------------
  function hashStr(str) {
    var h = 2166136261 >>> 0;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function pick(rng, arr) { return arr[Math.floor(rng() * arr.length)]; }

  function pickAircraft(clsName, rng) {
    if (clsName === 'mixed') clsName = rng() < 0.62 ? 'narrow' : 'wide';
    var pool = AIRCRAFT_CLASSES[clsName] || AIRCRAFT_CLASSES.narrow;
    var a = pick(rng, pool);
    return { model: a[0], seats: a[1] };
  }

  function pickHourByPattern(pattern, rng) {
    var total = 0, i;
    for (i = 0; i < 24; i++) total += pattern[i];
    var r = rng() * total;
    for (i = 0; i < 24; i++) { r -= pattern[i]; if (r <= 0) return i; }
    return 23;
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function fmtTime(min) { return pad2(Math.floor(min / 60) % 24) + ':' + pad2(min % 60); }
  function parseTimeToMinutes(hhmm) {
    var m = /^(\d{1,2}):(\d{2})/.exec(String(hhmm || ''));
    if (!m) return null;
    return (parseInt(m[1], 10) % 24) * 60 + parseInt(m[2], 10);
  }

  // ---------------------------------------------------------------------------
  // Demo schedule generator
  // ---------------------------------------------------------------------------
  function generateDemoFlights(iata, dateStr) {
    var ap = AIRPORTS[iata];
    if (!ap) return [];
    var rng = mulberry32(hashStr(iata + '|' + dateStr));
    var flights = [];
    var usedNumbers = {};

    ap.routes.forEach(function (route) {
      route.airlines.forEach(function (airline) {
        // daily frequency with tiny variation; occasional cancelled rotation
        var n = Math.floor(route.freq);
        if (rng() < route.freq - n) n++;
        if (rng() < route.freq * 0.22) n++;
        if (n > 0 && rng() < 0.06) n--;
        for (var k = 0; k < n; k++) {
          var ac = pickAircraft(route.aircraft, rng);
          var hour = pickHourByPattern(ap.pattern, rng);
          var minute = Math.floor(rng() * 12) * 5; // :00 .. :55
          var num, flightNo, guard = 0;
          do {
            num = 100 + Math.floor(rng() * 890);
            flightNo = airline + ' ' + num;
            guard++;
          } while (usedNumbers[flightNo] && guard < 12);
          usedNumbers[flightNo] = true;
          flights.push({
            flight: flightNo,
            airline: airline,
            origin: route.origin,
            minutes: hour * 60 + minute,
            time: fmtTime(hour * 60 + minute),
            aircraft: ac.model,
            seats: ac.seats
          });
        }
      });
    });

    flights.sort(function (a, b) {
      return a.minutes - b.minutes || a.flight.localeCompare(b.flight);
    });
    return flights;
  }

  // ---------------------------------------------------------------------------
  // Congestion model
  // ---------------------------------------------------------------------------
  function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }

  function verdictOf(score) {
    if (score >= THRESHOLDS.veryBusy) return 'veryBusy';
    if (score >= THRESHOLDS.busy) return 'busy';
    if (score >= THRESHOLDS.moderate) return 'moderate';
    return 'smooth';
  }

  function scoreFromSeats(seats, capacity) {
    var load = seats / capacity;
    return clamp(Math.round(100 * (1 - Math.exp(-load * SCORE_K))), 0, 100);
  }

  function waitFromLoad(seats, capacity) {
    var load = seats / capacity;
    return clamp(Math.round(5 + load * 52), 5, 90);
  }

  /**
   * Enrich flights with congestion info.
   * For every flight, count arrivals in the preceding 60 minutes (inclusive of itself)
   * and convert the seat load against the airport's immigration capacity weight to a 0-100 score.
   */
  function analyzeFlights(flights, airport) {
    var cap = (airport && airport.capacity) || 1500;
    var sorted = flights.slice().sort(function (a, b) {
      return a.minutes - b.minutes || String(a.flight).localeCompare(String(b.flight));
    });

    var enriched = sorted.map(function (f) {
      var from = f.minutes - WINDOW_MINUTES;
      var count = 0, seats = 0, others = 0;
      for (var j = 0; j < sorted.length; j++) {
        var g = sorted[j];
        if (g.minutes >= from && g.minutes <= f.minutes) {
          count++; seats += g.seats;
          if (g !== f) others++;
        }
      }
      var score = scoreFromSeats(seats, cap);
      return {
        flight: f.flight,
        airline: f.airline || String(f.flight).split(' ')[0],
        origin: f.origin || '',
        time: f.time || fmtTime(f.minutes),
        minutes: f.minutes,
        aircraft: f.aircraft || '',
        seats: f.seats,
        windowCount: count,
        windowOthers: others,
        windowSeats: seats,
        score: score,
        verdict: verdictOf(score),
        waitMin: waitFromLoad(seats, cap)
      };
    });

    // Hourly overview (0-23): passengers arriving within that hour vs capacity weight
    var hourly = [];
    for (var h = 0; h < 24; h++) {
      var c = 0, s = 0;
      for (var i = 0; i < enriched.length; i++) {
        if (enriched[i].minutes >= h * 60 && enriched[i].minutes < h * 60 + 60) { c++; s += enriched[i].seats; }
      }
      var hs = scoreFromSeats(s, cap);
      hourly.push({ hour: h, count: c, seats: s, score: hs, verdict: verdictOf(hs) });
    }

    var peakIdx = 0;
    for (var k = 1; k < enriched.length; k++) {
      if (enriched[k].windowSeats > enriched[peakIdx].windowSeats) peakIdx = k;
    }

    var totalSeats = 0;
    enriched.forEach(function (f) { totalSeats += f.seats; });

    return {
      flights: enriched,
      hourly: hourly,
      peakIdx: enriched.length ? peakIdx : -1,
      totalFlights: enriched.length,
      totalSeats: totalSeats
    };
  }

  // ---------------------------------------------------------------------------
  // Date helpers (airport local date)
  // ---------------------------------------------------------------------------
  function isValidDateStr(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')); }

  /** Uppercase ISO-2 country code of a supported arrival airport ('' if unknown). */
  function airportCountry(iata) {
    var ap = AIRPORTS[String(iata || '').toUpperCase()];
    return (ap && ap.country) ? String(ap.country).toUpperCase() : '';
  }

  function dateInTz(tz, at) {
    var d = at || new Date();
    try {
      var parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit'
      }).formatToParts(d);
      var map = {};
      parts.forEach(function (p) { map[p.type] = p.value; });
      return map.year + '-' + map.month + '-' + map.day;
    } catch (e) {
      return d.toISOString().slice(0, 10);
    }
  }

  function addDays(dateStr, n) {
    var p = dateStr.split('-').map(Number);
    var d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + n));
    return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
  }

  function diffDays(a, b) {
    var pa = a.split('-').map(Number), pb = b.split('-').map(Number);
    return Math.round((Date.UTC(pb[0], pb[1] - 1, pb[2]) - Date.UTC(pa[0], pa[1] - 1, pa[2])) / 86400000);
  }

  // ---------------------------------------------------------------------------
  // Affiliate link builders (placeholder IDs until real affiliate IDs are added in config.js)
  // ---------------------------------------------------------------------------
  var KLOOK_LOCALE = { ko: 'ko-KR', en: 'en-US', ja: 'ja-JP', zh: 'zh-CN', fr: 'fr-FR', es: 'es-ES', de: 'de-DE' };

  function affiliateLinks(airport, lang, ids) {
    ids = ids || {};
    var q = encodeURIComponent(airport.city.en + ' airport fast track');
    var klookAid = ids.klook || 'YOUR_KLOOK_AFFILIATE_ID';
    var gygPid = ids.getyourguide || 'YOUR_GETYOURGUIDE_PARTNER_ID';
    var tripId = ids.tripcom || 'YOUR_TRIPCOM_AFFILIATE_ID';
    return {
      klook: 'https://www.klook.com/' + (KLOOK_LOCALE[lang] || 'en-US') + '/search/result/?query=' + q + '&aid=' + encodeURIComponent(klookAid),
      getyourguide: 'https://www.getyourguide.com/s/?q=' + q + '&partner_id=' + encodeURIComponent(gygPid),
      tripcom: 'https://www.trip.com/activities/search/?keyword=' + q + '&AllianceID=' + encodeURIComponent(tripId) + '&SID=fasttrackradar'
    };
  }

  function htmlLang(lang) {
    return { ko: 'ko', en: 'en', ja: 'ja', zh: 'zh-Hans', fr: 'fr', es: 'es', de: 'de' }[lang] || 'en';
  }

  return {
    LANGS: LANGS, AIRPORTS: AIRPORTS, COUNTRIES: COUNTRIES, CITIES: CITIES,
    WINDOW_MINUTES: WINDOW_MINUTES, MAX_DAYS_AHEAD: MAX_DAYS_AHEAD, THRESHOLDS: THRESHOLDS,
    seatsForAircraft: seatsForAircraft,
    generateDemoFlights: generateDemoFlights,
    analyzeFlights: analyzeFlights,
    verdictOf: verdictOf,
    dateInTz: dateInTz, addDays: addDays, diffDays: diffDays, isValidDateStr: isValidDateStr, airportCountry: airportCountry,
    parseTimeToMinutes: parseTimeToMinutes, fmtTime: fmtTime,
    affiliateLinks: affiliateLinks, htmlLang: htmlLang
  };
});
