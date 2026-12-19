<script type="application/json" def>
{
  "navigationBarTitleText": "FastTrack Radar",
  "target": "_current",
  "description": "FastTrack Radar airport congestion card. Use this whenever the user asks how busy an airport is, how long the security or immigration queue is, how early to arrive before a flight, or about departure/arrival congestion at an airport. Shows today's departure security congestion (with the recommended arrival time before departure) and arrival immigration congestion for the airport, estimated from that airport's scheduled flights for its local date, plus live departure-hall wait for Korean airports, live TSA security wait for US airports, and recent traveler field reports.",
  "schema": {
    "data": {
      "type": "object",
      "properties": {
        "airport": {
          "type": "string",
          "minLength": 1,
          "description": "The airport the user asks about: a 3-letter IATA code (ICN, DAD, JFK, BKK, SIN) or the city/airport name in any language (Incheon, Da Nang, 다낭, 岘港, ダナン). Required."
        },
        "direction": {
          "type": "string",
          "enum": ["departure", "arrival"],
          "description": "Optional. Use 'departure' when the user asks about security, check-in or leaving; use 'arrival' when they ask about immigration, passport control or landing. Omit to show both departure and arrival."
        }
      },
      "required": ["airport"]
    }
  }
}
</script>

<script setup>
import FTR from '../../lib/ftr.js';
import { pickLang, stringsFor, fmt, durationText } from '../../lib/i18n.js';

function normalizeDirection(input) {
  var s = String(input == null ? '' : input).trim().toLowerCase();
  if (!s) return '';
  if (s === 'arrival' || s === 'arrivals' || s === 'arrive' || s === '입국' || s === '도착' || s === '入境' || s === '到着' || s === '入国') return 'arrival';
  if (s === 'departure' || s === 'departures' || s === 'depart' || s === '출국' || s === '출발' || s === '出境' || s === '出发' || s === '出発') return 'departure';
  return '';
}

function speak(text) {
  if (!text) return;
  try {
    if (typeof speechSynthesis === 'undefined' || typeof SpeechSynthesisUtterance === 'undefined') return;
    var u = new SpeechSynthesisUtterance(text);
    u.rate = 1.0;
    u.pitch = 1.0;
    u.volume = 1.0;
    speechSynthesis.speak(u, 'enqueue');
  } catch (e) {
    console.warn('[FastTrackRadar] speech failed', e && e.message);
  }
}

function barsFor(level, total) {
  var n = total || 5;
  var out = [];
  for (var i = 1; i <= n; i++) out.push(i <= level);
  return out;
}

export default {
  data: {
    lang: 'en',
    t: stringsFor('en'),
    phase: 'loading',
    query: '',
    code: '',
    name: '',
    city: '',
    country: '',
    clockHm: '',
    dirs: [],
    sourceLine: '',
    linkText: '',
    errorText: '',
    errorHint: ''
  },

  onLoad(query) {
    var q = query || {};
    var lang = pickLang();
    var t = stringsFor(lang);
    this._lang = lang;
    this._t = t;
    this._direction = normalizeDirection(q.direction);
    this._input = String(q.airport == null ? '' : q.airport).trim();
    this._runToken = (this._runToken || 0) + 1;
    this.setData({
      lang: lang,
      t: t,
      query: this._input,
      phase: 'loading',
      code: '',
      name: '',
      city: '',
      country: '',
      dirs: [],
      sourceLine: '',
      linkText: ''
    });
    this.load(true);
  },

  onUnload() {
    this._runToken = (this._runToken || 0) + 1;
  },

  retry() {
    if (this.data.phase === 'loading') return;
    this._runToken = (this._runToken || 0) + 1;
    this.setData({ phase: 'loading' });
    this.load(false);
  },

  async load(allowSpeak) {
    var token = this._runToken;
    var lang = this._lang || 'en';
    var t = this._t || stringsFor(lang);

    if (!this._input) {
      this.setData({
        phase: 'notfound',
        errorText: t.askAirport,
        errorHint: t.notFoundHint
      });
      if (allowSpeak) speak(t.askAirport);
      return;
    }

    try {
      var report = await FTR.loadReport(this._input, this._direction, lang);
      if (token !== this._runToken) return;

      if (!report.ok) {
        if (report.reason === 'notfound') {
          this.setData({
            phase: 'notfound',
            errorText: fmt(t.notFound, { q: report.input }),
            errorHint: t.notFoundHint
          });
          if (allowSpeak) speak(t.notFoundHint);
        } else {
          this.setData({ phase: 'error', errorText: t.failed, errorHint: t.failedHint });
          if (allowSpeak) speak(t.failed);
        }
        return;
      }

      var view = FTR.buildView(report, lang, t);
      var ap = report.ap;

      if (!view.dirs.length) {
        if (view.allFailed) {
          this.setData({ phase: 'error', errorText: t.failed, errorHint: t.failedHint });
          if (allowSpeak) speak(t.failed);
        } else {
          this.setData({
            phase: 'nodata',
            code: report.code,
            city: FTR.localName(ap, 'city', lang),
            name: FTR.localName(ap, 'name', lang),
            country: FTR.countryName(ap.country, lang),
            errorText: t.noFlights,
            errorHint: fmt(t.missing, { code: report.code.toLowerCase() }),
            linkText: fmt(t.link, { code: report.code.toLowerCase() })
          });
          if (allowSpeak) speak(t.noFlights);
        }
        return;
      }

      for (var i = 0; i < view.dirs.length; i++) {
        view.dirs[i].bars = barsFor(view.dirs[i].level, 5);
      }

      var sourceLine;
      if (view.source === 'demo') {
        sourceLine = t.demo;
      } else {
        sourceLine = fmt(t.estFrom, { n: view.flights }) + ' · ' + fmt(t.updated, { hm: report.clock.hm });
      }

      this.setData({
        phase: 'ready',
        code: report.code,
        name: FTR.localName(ap, 'name', lang),
        city: FTR.localName(ap, 'city', lang),
        country: FTR.countryName(ap.country, lang),
        clockHm: report.clock.hm,
        dirs: view.dirs,
        sourceLine: sourceLine,
        linkText: fmt(t.link, { code: report.code.toLowerCase() })
      });

      if (allowSpeak) {
        var speech = FTR.speechText(report.code, ap, view.dirs, lang, t);
        speak(speech);
      }
    } catch (err) {
      if (token !== this._runToken) return;
      console.warn('[FastTrackRadar] load failed', err && err.message);
      this.setData({ phase: 'error', errorText: t.failed, errorHint: t.failedHint });
      if (allowSpeak) speak(t.failed);
    }
  }
};
</script>

<page>
  <view class="wrap">
    <view class="topbar">
      <text class="brand">{{ t.brand }}</text>
      <text class="code" ink:if="{{ code }}">{{ code }}</text>
    </view>

    <view class="divider"></view>

    <!-- loading -->
    <view class="state" ink:if="{{ phase === 'loading' }}">
      <text class="state-main">{{ t.loading }}</text>
    </view>

    <!-- not found / no airport given -->
    <view class="state" ink:elif="{{ phase === 'notfound' }}">
      <text class="state-main">{{ errorText }}</text>
      <text class="state-sub">{{ errorHint }}</text>
      <button class="btn" bindtap="retry">{{ t.retry }}</button>
    </view>

    <!-- network or data error -->
    <view class="state" ink:elif="{{ phase === 'error' }}">
      <text class="state-main">{{ errorText }}</text>
      <text class="state-sub">{{ errorHint }}</text>
      <button class="btn" bindtap="retry">{{ t.retry }}</button>
    </view>

    <!-- airport resolved, no flights for the date -->
    <view class="state" ink:elif="{{ phase === 'nodata' }}">
      <text class="name">{{ name }}</text>
      <text class="state-main">{{ errorText }}</text>
      <text class="state-sub">{{ errorHint }}</text>
      <text class="link">{{ linkText }}</text>
    </view>

    <!-- result -->
    <view ink:else>
      <view class="head">
        <text class="name">{{ name }}</text>
        <text class="sub">{{ city }} · {{ country }}</text>
      </view>

      <view class="dir" ink:for="{{ dirs }}" ink:key="kind">
        <view class="dir-head">
          <text class="dir-title">{{ item.title }}</text>
          <view class="verdict">
            <text class="verdict-text">{{ item.verdictLabel }}</text>
          </view>
        </view>

        <view class="meter">
          <view class="seg {{ bar ? 'on' : 'off' }}" ink:for="{{ item.bars }}" ink:for-item="bar" ink:key="index"></view>
          <text class="score">{{ item.score }}/100</text>
        </view>

        <view class="line-row">
          <text class="line-main">{{ item.waitText }}</text>
          <text class="line-sub" ink:if="{{ item.bufferText }}">· {{ item.bufferText }}</text>
        </view>

        <text class="live" ink:if="{{ item.live }}">{{ item.live.text }}</text>
        <text class="live" ink:if="{{ item.report }}">{{ item.report.text }}</text>
        <text class="caption" ink:if="{{ item.peakText }}">{{ item.peakText }}</text>
      </view>

      <view class="divider"></view>

      <view class="foot">
        <text class="foot-line">{{ sourceLine }}</text>
        <text class="link">{{ linkText }}</text>
      </view>
    </view>
  </view>
</page>

<style>
.wrap {
  display: flex;
  flex-direction: column;
  width: 100%;
  padding: 12px 16px;
  box-sizing: border-box;
  background-color: #000000;
  color: rgba(64, 255, 94, 0.72);
}

.topbar {
  display: flex;
  flex-direction: row;
  justify-content: space-between;
  align-items: center;
}

.brand {
  font-size: 11px;
  font-weight: 500;
  color: rgba(64, 255, 94, 0.72);
}

.code {
  font-family: monospace;
  font-size: 13px;
  font-weight: 500;
  color: #40ff5e;
}

.divider {
  height: 1px;
  margin-top: 8px;
  margin-bottom: 8px;
  background-color: rgba(64, 255, 94, 0.24);
}

.state {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 4px;
  padding-bottom: 4px;
}

.state-main {
  font-size: 14px;
  line-height: 20px;
  color: #40ff5e;
}

.state-sub {
  font-size: 12px;
  line-height: 17px;
  color: rgba(64, 255, 94, 0.48);
}

.btn {
  align-self: flex-start;
  min-height: 32px;
  margin-top: 4px;
  padding-left: 12px;
  padding-right: 12px;
  font-size: 11px;
  font-weight: 500;
  color: #40ff5e;
  background-color: transparent;
  border: 1px solid rgba(64, 255, 94, 0.48);
  border-radius: 4px;
}

.head {
  display: flex;
  flex-direction: column;
}

.name {
  font-size: 18px;
  font-weight: 500;
  line-height: 22px;
  color: #40ff5e;
}

.sub {
  margin-top: 2px;
  font-size: 11px;
  line-height: 15px;
  color: rgba(64, 255, 94, 0.48);
}

.dir {
  display: flex;
  flex-direction: column;
  margin-top: 10px;
  padding: 8px 10px;
  border: 1px solid rgba(64, 255, 94, 0.24);
  border-radius: 6px;
  background-color: rgba(64, 255, 94, 0.06);
}

.dir-head {
  display: flex;
  flex-direction: row;
  justify-content: space-between;
  align-items: center;
}

.dir-title {
  font-size: 11px;
  font-weight: 500;
  color: rgba(64, 255, 94, 0.72);
}

.verdict {
  padding: 2px 6px;
  border: 1px solid rgba(64, 255, 94, 0.72);
  border-radius: 4px;
}

.verdict-text {
  font-size: 12px;
  font-weight: 500;
  color: #40ff5e;
}

.meter {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 4px;
  margin-top: 6px;
}

.seg {
  width: 26px;
  height: 6px;
  border-radius: 1px;
}

.seg.on {
  background-color: #40ff5e;
}

.seg.off {
  background-color: rgba(64, 255, 94, 0.24);
}

.score {
  margin-left: 6px;
  font-family: monospace;
  font-size: 11px;
  color: rgba(64, 255, 94, 0.48);
}

.line-row {
  display: flex;
  flex-direction: row;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
  margin-top: 6px;
}

.line-main {
  font-size: 14px;
  font-weight: 500;
  line-height: 18px;
  color: #40ff5e;
}

.line-sub {
  font-size: 12px;
  line-height: 18px;
  color: rgba(64, 255, 94, 0.72);
}

.live {
  margin-top: 4px;
  font-size: 11px;
  line-height: 15px;
  color: rgba(64, 255, 94, 0.72);
}

.caption {
  margin-top: 3px;
  font-size: 10px;
  line-height: 14px;
  color: rgba(64, 255, 94, 0.48);
}

.foot {
  display: flex;
  flex-direction: row;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}

.foot-line {
  font-size: 10px;
  line-height: 14px;
  color: rgba(64, 255, 94, 0.48);
}

.link {
  font-family: monospace;
  font-size: 10px;
  line-height: 14px;
  color: rgba(64, 255, 94, 0.72);
}
</style>
