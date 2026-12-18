/*
 * FastTrack Radar — browser UI
 */
(function () {
  'use strict';

  var C = window.FTRCore;
  var I = window.FTR_I18N;
  var CFG = window.FTR_CONFIG || {};

  var LANG_LOCALE = { ko: 'ko-KR', en: 'en-GB', ja: 'ja-JP', zh: 'zh-CN', fr: 'fr-FR', es: 'es-ES', de: 'de-DE' };
  var VERDICT_CLASS = { smooth: 'smooth', moderate: 'moderate', busy: 'busy', veryBusy: 'veryBusy' };
  var CITY_LANG_INDEX = {};
  C.LANGS.forEach(function (l, i) { CITY_LANG_INDEX[l] = i; });

  var state = {
    lang: 'en',
    airport: 'DAD',
    date: '',
    flightQuery: '',
    hourFilter: null,
    selectedKey: null,
    data: null,        // { airport, date, source, flights, reason }
    analysis: null,    // core.analyzeFlights() result
    loading: true,
    error: null,
    visible: 12,
    apiStatus: 'unknown' // unknown | online | offline
  };

  var $ = function (id) { return document.getElementById(id); };

  // ---------------------------------------------------------------------------
  // i18n helpers
  // ---------------------------------------------------------------------------
  function t(key, vars) {
    var dict = I.I18N[state.lang] || I.I18N.en;
    var s = (dict && dict[key]);
    if (s == null) s = I.I18N.en[key];
    if (s == null) s = key;
    if (vars) {
      Object.keys(vars).forEach(function (k) { s = s.replace(new RegExp('\\{\\{' + k + '\\}\\}', 'g'), vars[k]); });
    }
    return s;
  }

  function loc() { return LANG_LOCALE[state.lang] || 'en-GB'; }
  function fmtNum(n) { try { return new Intl.NumberFormat(loc()).format(n); } catch (e) { return String(n); } }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function airport() { return C.AIRPORTS[state.airport]; }
  function cityLabel(code) {
    var c = C.CITIES[code];
    if (!c) return code || '';
    return c[CITY_LANG_INDEX[state.lang]] || c[0] || code;
  }
  function apCity(ap) { return ap.city[state.lang] || ap.city.en; }
  function apName(ap) { return ap.name[state.lang] || ap.name.en; }
  function countryName(code) {
    var c = C.COUNTRIES[code];
    return c ? (c[state.lang] || c.en) : code;
  }

  function dateObj(dateStr) {
    var p = dateStr.split('-').map(Number);
    return new Date(Date.UTC(p[0], p[1] - 1, p[2], 12, 0, 0));
  }
  function fmtDateLong(dateStr) {
    try {
      return new Intl.DateTimeFormat(loc(), { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(dateObj(dateStr));
    } catch (e) { return dateStr; }
  }
  function fmtWeekday(dateStr) {
    try { return new Intl.DateTimeFormat(loc(), { weekday: 'short', timeZone: 'UTC' }).format(dateObj(dateStr)); }
    catch (e) { return ''; }
  }
  function fmtMonthDay(dateStr) {
    try { return new Intl.DateTimeFormat(loc(), { month: 'numeric', day: 'numeric', timeZone: 'UTC' }).format(dateObj(dateStr)); }
    catch (e) { return dateStr.slice(5); }
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function todayAtAirport() { return C.dateInTz(airport().tz); }
  function ensureValidDate() {
    var today = todayAtAirport();
    if (!C.isValidDateStr(state.date)) { state.date = today; return; }
    var d = C.diffDays(today, state.date);
    if (d < 0 || d > C.MAX_DAYS_AHEAD) state.date = today;
  }

  // ---------------------------------------------------------------------------
  // URL + SEO
  // ---------------------------------------------------------------------------
  function setMeta(attr, name, value) {
    var el = document.head.querySelector('meta[' + attr + '="' + name + '"]');
    if (!el) { el = document.createElement('meta'); el.setAttribute(attr, name); document.head.appendChild(el); }
    el.setAttribute('content', value);
  }
  function setLink(rel, hreflang, href) {
    var sel = 'link[rel="' + rel + '"]' + (hreflang ? '[hreflang="' + hreflang + '"]' : '');
    var el = document.head.querySelector(sel);
    if (!el) {
      el = document.createElement('link'); el.setAttribute('rel', rel);
      if (hreflang) el.setAttribute('hreflang', hreflang);
      document.head.appendChild(el);
    }
    el.setAttribute('href', href);
  }

  function baseUrl() { return location.origin + location.pathname; }

  function syncUrl() {
    var p = new URLSearchParams();
    p.set('airport', state.airport);
    p.set('lang', state.lang);
    if (state.date) p.set('date', state.date);
    if (state.flightQuery) p.set('flight', state.flightQuery);
    if (state.hourFilter != null) p.set('hour', String(state.hourFilter));
    try { history.replaceState(null, '', location.pathname + '?' + p.toString() + location.hash); } catch (e) {}
  }

  function updateSeo() {
    var ap = airport();
    var title = apName(ap) + ' (' + ap.iata + ') — ' + t('meta.title');
    document.title = title;
    setMeta('name', 'description', apName(ap) + ' (' + ap.iata + ', ' + apCity(ap) + ') — ' + t('meta.desc'));
    setMeta('property', 'og:title', title);
    setMeta('property', 'og:description', t('meta.desc'));
    setMeta('property', 'og:locale', loc().replace('-', '_'));
    setMeta('property', 'og:url', baseUrl() + '?airport=' + ap.iata + '&lang=' + state.lang);
    var canonical = baseUrl() + '?airport=' + ap.iata + (state.lang !== 'en' ? '&lang=' + state.lang : '');
    setLink('canonical', null, canonical);
    I.LANGS.forEach(function (l) {
      setLink('alternate', C.htmlLang(l), baseUrl() + '?airport=' + ap.iata + (l !== 'en' ? '&lang=' + l : ''));
    });
    setLink('alternate', 'x-default', baseUrl() + '?airport=' + ap.iata);
    document.documentElement.lang = C.htmlLang(state.lang);
    if (window.FTR_ADSENSE && CFG.adsenseClient) {
      // AdSense loader is only injected once an approved publisher ID exists.
    }
    // FAQ structured data for the active language
    var ld = $('ldFaq');
    if (ld) {
      var items = [];
      for (var i = 1; i <= 5; i++) {
        items.push({
          '@type': 'Question',
          name: t('faq.q' + i),
          acceptedAnswer: { '@type': 'Answer', text: t('faq.a' + i) }
        });
      }
      ld.textContent = JSON.stringify({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: items });
    }
  }

  // ---------------------------------------------------------------------------
  // Data loading: /api/arrivals (Vercel serverless) → local deterministic demo fallback
  // ---------------------------------------------------------------------------
  function localDemo(airportCode, dateStr) {
    return {
      airport: airportCode, date: dateStr, source: 'demo', reason: 'static',
      flights: C.generateDemoFlights(airportCode, dateStr)
    };
  }

  function apiUrl(airportCode, dateStr) {
    var base = CFG.apiBase ? String(CFG.apiBase).replace(/\/+$/, '') + '/' : '';
    return base + 'api/arrivals?airport=' + encodeURIComponent(airportCode) + '&date=' + encodeURIComponent(dateStr);
  }

  function fetchWithTimeout(url, ms) {
    if (typeof fetch !== 'function') return Promise.reject(new Error('no fetch'));
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, ms);
    return fetch(url, { signal: ctrl ? ctrl.signal : undefined, headers: { 'Accept': 'application/json' } })
      .then(function (r) { clearTimeout(timer); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .catch(function (e) { clearTimeout(timer); throw e; });
  }

  function normalizeFlight(f) {
    var minutes = typeof f.minutes === 'number' ? f.minutes : C.parseTimeToMinutes(f.time);
    if (minutes == null) minutes = 0;
    var seats = (typeof f.seats === 'number' && f.seats > 0) ? f.seats : C.seatsForAircraft(f.aircraft);
    return {
      flight: String(f.flight || '').trim(),
      airline: f.airline || String(f.flight || '').split(' ')[0],
      origin: String(f.origin || '').toUpperCase(),
      minutes: minutes,
      time: f.time || C.fmtTime(minutes),
      aircraft: f.aircraft || '',
      seats: seats
    };
  }

  function applyPayload(payload) {
    state.data = payload;
    var raw = (payload.flights || []).map(normalizeFlight);
    state.analysis = C.analyzeFlights(raw, airport());
    state.loading = false;
    state.error = null;
    // keep selection if that flight still exists
    if (state.selectedKey && selectedIndex() < 0) state.selectedKey = null;
    state.visible = 12;
    render();
  }

  function loadFlights() {
    var code = state.airport, date = state.date;
    ensureValidDate();
    date = state.date;
    state.loading = true;
    state.error = null;
    render();

    if (state.apiStatus === 'offline') {
      applyPayload(localDemo(code, date));
      return;
    }

    fetchWithTimeout(apiUrl(code, date), 6000).then(function (j) {
      if (!j || j.airport !== code || j.date !== date || !Array.isArray(j.flights)) throw new Error('bad payload');
      state.apiStatus = 'online';
      if (code !== state.airport || date !== state.date) return;
      applyPayload(j);
    }).catch(function () {
      state.apiStatus = 'offline';
      if (code !== state.airport || date !== state.date) return;
      applyPayload(localDemo(code, date));
    });
  }

  // ---------------------------------------------------------------------------
  // Selection & filtering
  // ---------------------------------------------------------------------------
  function flightKey(f) { return f.flight + '|' + f.time; }

  function selectedIndex() {
    var a = state.analysis;
    if (!a || !a.flights.length) return -1;
    if (state.selectedKey) {
      for (var i = 0; i < a.flights.length; i++) if (flightKey(a.flights[i]) === state.selectedKey) return i;
    }
    return a.peakIdx != null ? a.peakIdx : 0;
  }

  function normQuery(q) { return String(q || '').toLowerCase().replace(/[\s\-]/g, ''); }

  function filteredEntries() {
    var a = state.analysis;
    if (!a) return [];
    var q = normQuery(state.flightQuery);
    var out = [];
    for (var i = 0; i < a.flights.length; i++) {
      var f = a.flights[i];
      if (state.hourFilter != null && Math.floor(f.minutes / 60) !== state.hourFilter) continue;
      if (q) {
        var hay = normQuery(f.flight + ' ' + f.origin + ' ' + (C.CITIES[f.origin] ? C.CITIES[f.origin][0] : '') + ' ' + cityLabel(f.origin));
        if (hay.indexOf(q) === -1) continue;
      }
      out.push({ idx: i, f: f });
    }
    return out;
  }

  function selectFromFilter() {
    var entries = filteredEntries();
    if (!entries.length) return;
    var q = normQuery(state.flightQuery);
    var chosen = null;
    if (q) {
      for (var i = 0; i < entries.length; i++) {
        if (normQuery(entries[i].f.flight) === q) { chosen = entries[i]; break; }
      }
      if (!chosen) chosen = entries[0];
    } else if (state.hourFilter != null) {
      chosen = entries[0];
      for (var j = 1; j < entries.length; j++) if (entries[j].f.windowSeats > chosen.f.windowSeats) chosen = entries[j];
    }
    if (chosen) state.selectedKey = flightKey(chosen.f);
  }

  // ---------------------------------------------------------------------------
  // Rendering
  // ---------------------------------------------------------------------------
  function fillStaticTexts() {
    document.querySelectorAll('[data-i18n]').forEach(function (el) {
      el.textContent = t(el.getAttribute('data-i18n'));
    });
    document.querySelectorAll('[data-i18n-ph]').forEach(function (el) {
      el.setAttribute('placeholder', t(el.getAttribute('data-i18n-ph')));
    });
    document.querySelectorAll('[data-i18n-aria]').forEach(function (el) {
      el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria')));
    });
  }

  function renderLangSelect() {
    var sel = $('langSelect');
    sel.innerHTML = I.LANGS.map(function (l) {
      return '<option value="' + l + '">' + esc(I.LANG_NAMES[l]) + '</option>';
    }).join('');
    sel.value = state.lang;
  }

  function renderAirportSelect() {
    var sel = $('airportSelect');
    var groups = {}, order = [];
    Object.keys(C.AIRPORTS).forEach(function (code) {
      var ap = C.AIRPORTS[code];
      if (!groups[ap.country]) { groups[ap.country] = []; order.push(ap.country); }
      groups[ap.country].push(ap);
    });
    sel.innerHTML = order.map(function (cc) {
      var opts = groups[cc].map(function (ap) {
        return '<option value="' + ap.iata + '">' + esc(apCity(ap)) + ' (' + ap.iata + ') · ' + esc(apName(ap)) + '</option>';
      }).join('');
      return '<optgroup label="' + esc(countryName(cc)) + '">' + opts + '</optgroup>';
    }).join('');
    sel.value = state.airport;
  }

  function renderHourSelect() {
    var sel = $('hourSelect');
    var html = '<option value="">' + esc(t('form.timeAny')) + '</option>';
    for (var h = 0; h < 24; h++) {
      html += '<option value="' + h + '">' + pad2(h) + ':00–' + pad2(h) + ':59</option>';
    }
    sel.innerHTML = html;
    sel.value = state.hourFilter == null ? '' : String(state.hourFilter);
  }

  function renderDayChips() {
    var today = todayAtAirport();
    var wrapEl = $('dayChips');
    var sc = wrapEl.scrollLeft;
    var html = '';
    for (var i = 0; i <= C.MAX_DAYS_AHEAD; i++) {
      var d = C.addDays(today, i);
      var label = i === 0 ? t('form.day0') : (i === 1 ? t('form.day1') : fmtWeekday(d));
      var active = d === state.date;
      html += '<button type="button" class="chip' + (active ? ' active' : '') + '" role="tab" aria-selected="' + (active ? 'true' : 'false') + '" data-date="' + d + '">' +
        '<span class="chip-top">' + esc(label) + '</span><span class="chip-date">' + esc(fmtMonthDay(d)) + '</span></button>';
    }
    wrapEl.innerHTML = html;
    wrapEl.scrollLeft = sc;
  }

  function renderBanner() {
    var el = $('modeBanner');
    if (!state.data) { el.hidden = true; return; }
    if (state.data.source === 'demo') {
      el.className = 'banner banner-demo';
      el.innerHTML = '<span class="banner-dot"></span><span>' + esc(t('demo.banner')) + '</span>';
    } else {
      el.className = 'banner banner-live';
      el.innerHTML = '<span class="banner-dot"></span><span>' + esc(t('live.banner')) + '</span>';
    }
    el.hidden = false;
  }

  function verdictClass(v) { return VERDICT_CLASS[v] || 'moderate'; }

  function renderSummary() {
    var a = state.analysis;
    var el = $('summaryStrip');
    if (!a) { el.innerHTML = ''; return; }
    var ap = airport();
    var peakHour = '';
    var best = { score: -1, hour: null };
    a.hourly.forEach(function (h) { if (h.count > 0 && h.score > best.score) { best = h; } });
    if (best.hour != null) peakHour = pad2(best.hour) + ':00–' + pad2((best.hour + 1) % 24) + ':00';
    var items = [
      { label: t('result.flights'), value: fmtNum(a.totalFlights) },
      { label: t('result.seats'), value: fmtNum(a.totalSeats) },
      { label: t('result.peak'), value: peakHour || '—' }
    ];
    el.innerHTML = '<div class="summary-head"><span class="summary-ap">' + esc(apCity(ap)) + ' · ' + ap.iata + '</span>' +
      '<span class="summary-date">' + esc(fmtDateLong(state.date)) + '</span></div>' +
      '<div class="summary-grid">' + items.map(function (it) {
        return '<div class="summary-item"><span>' + esc(it.label) + '</span><strong>' + esc(it.value) + '</strong></div>';
      }).join('') + '</div>';
  }

  function renderRec() {
    var el = $('recSection');
    var a = state.analysis;
    if (!a) { el.innerHTML = '<div class="skeleton"></div>'; return; }
    if (!a.flights.length) {
      el.innerHTML = '<div class="empty-state">' + esc(t('rec.noFlights')) + '</div>';
      return;
    }
    var idx = selectedIndex();
    var f = a.flights[idx];
    if (!f || idx < 0) { el.innerHTML = '<div class="empty-state">' + esc(t('rec.noFlights')) + '</div>'; return; }
    var v = f.verdict, vc = verdictClass(v);
    var ap = airport();
    var links = C.affiliateLinks(ap, state.lang, CFG.affiliateIds || {});
    var isPeak = (idx === a.peakIdx);
    var scoreStyle = '--score:' + f.score + ';';

    el.className = 'card rec-card verdict-' + vc;
    el.innerHTML =
      '<div class="rec-head">' +
        '<span class="eyebrow">' + esc(t('rec.eyebrow')) + '</span>' +
        '<span class="rec-context">' + esc(isPeak ? t('rec.busiest') : t('rec.selected')) + '</span>' +
      '</div>' +
      '<div class="rec-body">' +
        '<div class="dial" style="' + scoreStyle + '" role="img" aria-label="' + esc(t('rec.score') + ' ' + f.score + ' / 100') + '">' +
          '<div class="dial-inner"><span class="dial-num">' + f.score + '</span><span class="dial-sub">/ 100</span></div>' +
        '</div>' +
        '<div class="rec-main">' +
          '<div class="verdict-row">' +
            '<span class="chip-verdict chip-' + vc + '">' + esc(t('verdict.' + v)) + '</span>' +
            '<span class="badge-' + vc + '">' + esc(t('badge.' + v)) + '</span>' +
          '</div>' +
          '<p class="rec-advice">' + esc(t('advice.' + v)) + '</p>' +
          '<p class="rec-flight"><span class="plane">✈</span> <strong>' + esc(f.flight) + '</strong> · ' +
            esc(cityLabel(f.origin)) + ' (' + esc(f.origin) + ') · ' + esc(f.time) + ' · ' + esc(f.aircraft) + ' (' + f.seats + ')</p>' +
        '</div>' +
      '</div>' +
      '<div class="stat-grid">' +
        '<div class="stat"><span>' + esc(t('rec.wait')) + '</span><strong>~' + f.waitMin + ' ' + esc(t('rec.min')) + '</strong></div>' +
        '<div class="stat"><span>' + esc(t('rec.window')) + '</span><strong>' + f.windowCount + ' ' + esc(t('rec.unitFlights')) + ' · ' + fmtNum(f.windowSeats) + ' ' + esc(t('rec.unitPax')) + '</strong></div>' +
        '<div class="stat"><span>' + esc(t('rec.capacity')) + '</span><strong>' + fmtNum(ap.capacity) + ' ' + esc(t('rec.unitPerHour')) + '</strong></div>' +
      '</div>' +
      '<div class="booking">' +
        '<div class="booking-head"><h3>' + esc(t('booking.title')) + '</h3><p>' + esc(t('booking.sub')) + '</p></div>' +
        '<div class="booking-btns">' +
          '<a class="book-btn book-klook" target="_blank" rel="noopener sponsored nofollow" href="' + esc(links.klook) + '">' + esc(t('booking.klook')) + ' <span aria-hidden="true">↗</span></a>' +
          '<a class="book-btn book-gyg" target="_blank" rel="noopener sponsored nofollow" href="' + esc(links.getyourguide) + '">' + esc(t('booking.gyg')) + ' <span aria-hidden="true">↗</span></a>' +
          '<a class="book-btn book-trip" target="_blank" rel="noopener sponsored nofollow" href="' + esc(links.tripcom) + '">' + esc(t('booking.tripcom')) + ' <span aria-hidden="true">↗</span></a>' +
        '</div>' +
        '<p class="fine">' + esc(t('booking.note')) + '</p>' +
      '</div>';
  }

  function renderChart() {
    var el = $('chartSection');
    var a = state.analysis;
    if (!a) { el.innerHTML = ''; return; }
    var bars = a.hourly.map(function (h) {
      var vc = verdictClass(h.verdict);
      var pct = h.count ? Math.max(6, h.score) : 2;
      var active = state.hourFilter === h.hour;
      var aria = pad2(h.hour) + ':00 · ' + t('chart.flights', { n: h.count }) + ' · ' + h.score;
      return '<button type="button" class="bar-col' + (active ? ' active' : '') + (h.count ? '' : ' empty') + '" data-hour="' + h.hour + '" ' +
        'aria-pressed="' + (active ? 'true' : 'false') + '" aria-label="' + esc(aria) + '" title="' + esc(aria) + '">' +
        '<span class="bar bar-' + vc + '" style="height:' + pct + '%"></span>' +
        '<span class="bar-lab">' + (h.hour % 3 === 0 ? pad2(h.hour) : '') + '</span></button>';
    }).join('');
    el.innerHTML =
      '<div class="card-head"><h2>' + esc(t('chart.title')) + '</h2><p>' + esc(t('chart.hint')) + '</p></div>' +
      '<div class="chart" role="group" aria-label="' + esc(t('chart.title')) + '">' + bars + '</div>' +
      '<div class="legend">' +
        '<span class="lg lg-smooth"><i></i>' + esc(t('verdict.smooth')) + '</span>' +
        '<span class="lg lg-moderate"><i></i>' + esc(t('verdict.moderate')) + '</span>' +
        '<span class="lg lg-busy"><i></i>' + esc(t('verdict.busy')) + '</span>' +
        '<span class="lg lg-veryBusy"><i></i>' + esc(t('verdict.veryBusy')) + '</span>' +
        (state.hourFilter != null ? '<button type="button" class="link-btn" id="clearHourBtn">' + esc(t('chart.clear')) + '</button>' : '') +
      '</div>';
  }

  function renderFlights() {
    var el = $('flightsSection');
    var a = state.analysis;
    if (!a) { el.innerHTML = ''; return; }
    var entries = filteredEntries();
    var total = entries.length;
    var selIdx = selectedIndex();
    var shown = entries.slice(0, state.visible);
    var rows = shown.map(function (en) {
      var f = en.f, vc = verdictClass(f.verdict);
      var sel = en.idx === selIdx;
      var meta = f.time + ' · ' + f.aircraft + ' (' + f.seats + ') · ' + f.windowCount + ' ' + t('rec.unitFlights') + ' · ' + fmtNum(f.windowSeats) + ' ' + t('rec.unitPax');
      return '<button type="button" class="flight-row' + (sel ? ' selected' : '') + '" data-idx="' + en.idx + '" data-meta="' + esc(meta) + '" aria-pressed="' + (sel ? 'true' : 'false') + '">' +
        '<span class="fr-main"><strong>' + esc(f.flight) + '</strong><span class="fr-origin">' + esc(cityLabel(f.origin)) + ' (' + esc(f.origin) + ')</span></span>' +
        '<span class="fr-time">' + esc(f.time) + '</span>' +
        '<span class="fr-ac"><span class="fr-ac-name">' + esc(f.aircraft) + '</span><span class="fr-seats">' + f.seats + '</span></span>' +
        '<span class="fr-overlap">' + f.windowCount + ' ' + esc(t('rec.unitFlights')) + ' · ' + fmtNum(f.windowSeats) + '</span>' +
        '<span class="fr-score"><span class="score-pill pill-' + vc + '">' + f.score + '</span><span class="fr-verdict">' + esc(t('verdict.' + f.verdict)) + '</span></span>' +
      '</button>';
    }).join('');

    el.innerHTML =
      '<div class="card-head"><h2>' + esc(t('flights.title')) + '</h2><p>' + esc(t('flights.hint')) + '</p></div>' +
      '<div class="flights-head" aria-hidden="true">' +
        '<span>' + esc(t('flights.col.flight')) + '</span><span>' + esc(t('flights.col.time')) + '</span><span>' + esc(t('flights.col.aircraft')) + '</span>' +
        '<span>' + esc(t('flights.col.overlap')) + '</span><span>' + esc(t('flights.col.verdict')) + '</span>' +
      '</div>' +
      (total ? '<div class="flights-list" role="list">' + rows + '</div>' : '<div class="empty-state">' + esc(t('flights.empty')) + '</div>') +
      (total > shown.length ? '<div class="more-wrap"><button type="button" class="btn btn-ghost" id="moreBtn">' + esc(t('flights.more')) + ' (' + (total - shown.length) + ')</button></div>' : '') +
      (total ? '<p class="fine showing">' + esc(t('flights.showing', { shown: shown.length, total: total })) + '</p>' : '');
  }

  function renderHowFaq() {
    $('howSection').innerHTML =
      '<h2>' + esc(t('how.title')) + '</h2>' +
      '<div class="how-grid">' +
        '<div class="how-step"><div class="how-num">1</div><h3>' + esc(t('how.s1t').replace(/^1\.\s*/, '')) + '</h3><p>' + esc(t('how.s1d')) + '</p></div>' +
        '<div class="how-step"><div class="how-num">2</div><h3>' + esc(t('how.s2t').replace(/^2\.\s*/, '')) + '</h3><p>' + esc(t('how.s2d')) + '</p></div>' +
        '<div class="how-step"><div class="how-num">3</div><h3>' + esc(t('how.s3t').replace(/^3\.\s*/, '')) + '</h3><p>' + esc(t('how.s3d')) + '</p></div>' +
      '</div>';

    var faqHtml = '<h2>' + esc(t('faq.title')) + '</h2>';
    for (var i = 1; i <= 5; i++) {
      faqHtml += '<details class="faq-item"' + (i === 1 ? ' open' : '') + '><summary>' + esc(t('faq.q' + i)) + '</summary><p>' + esc(t('faq.a' + i)) + '</p></details>';
    }
    $('faqSection').innerHTML = faqHtml;
  }

  function renderStatus() {
    var el = $('statusLine');
    if (state.loading) {
      el.hidden = false;
      el.innerHTML = '<span class="spinner" aria-hidden="true"></span>' + esc(t('status.loading'));
    } else if (state.error) {
      el.hidden = false;
      el.textContent = t('status.error');
    } else {
      el.hidden = true;
      el.textContent = '';
    }
  }

  function renderLoadingSkeleton() {
    if (!state.loading) return;
    // keep previous results dimmed while loading a new date/airport
    document.body.classList.add('is-loading');
  }

  function render() {
    renderLoadingSkeleton();
    document.body.classList.toggle('is-loading', state.loading);
    fillStaticTexts();
    renderAirportSelect();
    renderHourSelect();
    renderDayChips();
    renderBanner();
    renderStatus();
    renderSummary();
    renderRec();
    renderChart();
    renderFlights();
    renderHowFaq();
    updateSeo();
    $('flightInput').value = state.flightQuery;
    $('clearBtn').hidden = !(state.flightQuery || state.hourFilter != null || state.selectedKey);
  }

  // ---------------------------------------------------------------------------
  // Events
  // ---------------------------------------------------------------------------
  function onLangChange(v) {
    if (!I.LANG_NAMES[v]) return;
    state.lang = v;
    try { localStorage.setItem('ftr_lang', v); } catch (e) {}
    syncUrl();
    render();
  }

  function onAirportChange(v) {
    if (!C.AIRPORTS[v]) return;
    state.airport = v;
    state.selectedKey = null;
    ensureValidDate();
    syncUrl();
    loadFlights();
  }

  function onDateChange(d) {
    if (!C.isValidDateStr(d)) return;
    state.date = d;
    state.selectedKey = null;
    syncUrl();
    loadFlights();
  }

  function onFlightInput(v) {
    state.flightQuery = v;
    state.selectedKey = null;
    selectFromFilter();
    state.visible = 12;
    syncUrl();
    render();
  }

  function onHourChange(v) {
    state.hourFilter = (v === '' || v == null) ? null : parseInt(v, 10);
    state.selectedKey = null;
    selectFromFilter();
    state.visible = 12;
    syncUrl();
    render();
  }

  function bindEvents() {
    $('langSelect').addEventListener('change', function (e) { onLangChange(e.target.value); });
    $('airportSelect').addEventListener('change', function (e) { onAirportChange(e.target.value); });
    $('hourSelect').addEventListener('change', function (e) { onHourChange(e.target.value); });

    var flightTimer = null;
    $('flightInput').addEventListener('input', function (e) {
      var v = e.target.value;
      clearTimeout(flightTimer);
      flightTimer = setTimeout(function () { onFlightInput(v); }, 180);
    });

    $('dayChips').addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('.chip') : null;
      if (btn && btn.getAttribute('data-date')) onDateChange(btn.getAttribute('data-date'));
    });

    $('checkBtn').addEventListener('click', function () {
      if (state.apiStatus === 'offline') state.apiStatus = 'unknown'; // allow retry when connection may be back
      loadFlights();
      var target = $('recSection');
      if (target && target.scrollIntoView) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    $('clearBtn').addEventListener('click', function () {
      state.flightQuery = ''; state.hourFilter = null; state.selectedKey = null; state.visible = 12;
      syncUrl(); render();
    });

    $('chartSection').addEventListener('click', function (e) {
      var clear = e.target.closest ? e.target.closest('#clearHourBtn') : null;
      if (clear) { onHourChange(''); return; }
      var bar = e.target.closest ? e.target.closest('.bar-col') : null;
      if (!bar) return;
      var h = parseInt(bar.getAttribute('data-hour'), 10);
      if (state.analysis && state.analysis.hourly[h] && state.analysis.hourly[h].count === 0) return;
      onHourChange(state.hourFilter === h ? '' : String(h));
    });

    $('flightsSection').addEventListener('click', function (e) {
      var more = e.target.closest ? e.target.closest('#moreBtn') : null;
      if (more) { state.visible += 24; render(); return; }
      var row = e.target.closest ? e.target.closest('.flight-row') : null;
      if (!row || !state.analysis) return;
      var idx = parseInt(row.getAttribute('data-idx'), 10);
      var f = state.analysis.flights[idx];
      if (!f) return;
      state.selectedKey = flightKey(f);
      syncUrl();
      render();
      var rec = $('recSection');
      if (rec && rec.scrollIntoView && window.innerWidth < 900) rec.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  // ---------------------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------------------
  function readParams() {
    var p = new URLSearchParams(location.search);
    var langParam = p.get('lang');
    var saved = null;
    try { saved = localStorage.getItem('ftr_lang'); } catch (e) {}
    var nav = (navigator.languages && navigator.languages[0]) || navigator.language || 'en';
    var navShort = String(nav).toLowerCase().split('-')[0];
    if (langParam && I.LANG_NAMES[langParam]) state.lang = langParam;
    else if (saved && I.LANG_NAMES[saved]) state.lang = saved;
    else if (I.LANG_NAMES[navShort]) state.lang = navShort;
    else state.lang = 'en';

    var ap = (p.get('airport') || '').toUpperCase();
    state.airport = C.AIRPORTS[ap] ? ap : 'DAD';

    var d = p.get('date');
    state.date = C.isValidDateStr(d) ? d : todayAtAirport();
    ensureValidDate();

    var fl = p.get('flight');
    if (fl) state.flightQuery = fl;
    var hr = p.get('hour');
    if (hr != null && hr !== '' && /^\d{1,2}$/.test(hr) && +hr >= 0 && +hr <= 23) state.hourFilter = parseInt(hr, 10);
  }

  function init() {
    readParams();
    renderLangSelect();
    bindEvents();
    render();          // instant paint with skeleton/labels
    loadFlights();     // API or local deterministic demo
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
