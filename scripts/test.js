/*
 * Zero-dependency self-tests for the pure modules (util / epg / settings).
 * Run with: node scripts/test.js
 */
'use strict';

var assert = require('assert');
var util = require('../js/util.js');
var epg = require('../js/epg.js');
var settings = require('../js/settings.js');

var passed = 0;
var failed = 0;
var failures = [];

function check(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ok   ' + name);
  } catch (e) {
    failed++;
    failures.push({ name: name, error: e });
    console.log('  FAIL ' + name + ' — ' + (e && e.message ? e.message : e));
  }
}

function equal(a, b, msg) {
  assert.deepStrictEqual(a, b, msg || ('expected ' + JSON.stringify(a) + ' to equal ' + JSON.stringify(b)));
}

/* ---------- util.parseXmlTime ---------- */

check('parseXmlTime: UTC with offset', function () {
  var got = util.parseXmlTime('20250101120000 +0000');
  var expected = Date.UTC(2025, 0, 1, 12, 0, 0);
  equal(got, expected, 'UTC with +0000 offset');
});

check('parseXmlTime: +0100 offset', function () {
  var got = util.parseXmlTime('20250101120000 +0100');
  equal(got, Date.UTC(2025, 0, 1, 11, 0, 0), '+0100 should shift earlier by 1h');
});

check('parseXmlTime: -0530 offset', function () {
  var got = util.parseXmlTime('20250101120000 -0530');
  equal(got, Date.UTC(2025, 0, 1, 17, 30, 0), '-0530 should shift later by 5.5h');
});

check('parseXmlTime: no offset assumes UTC', function () {
  var got = util.parseXmlTime('20250101120000');
  equal(got, Date.UTC(2025, 0, 1, 12, 0, 0));
});

check('parseXmlTime: garbage returns null', function () {
  assert.strictEqual(util.parseXmlTime('not a time'), null);
  assert.strictEqual(util.parseXmlTime(''), null);
  assert.strictEqual(util.parseXmlTime('20251301235959'), null, 'month 13 is out of range — Date.UTC would return a wrapped date; parser must reject via NaN/round-trip check');
});

/* ---------- util.toEpochMs ---------- */

check('toEpochMs: ISO string', function () {
  equal(util.toEpochMs('2025-01-01T12:00:00Z'), Date.UTC(2025, 0, 1, 12));
});

check('toEpochMs: numeric value is treated as epoch ms', function () {
  assert.strictEqual(util.toEpochMs(4102444800000), 4102444800000);
  assert.strictEqual(util.toEpochMs('2025-01-01T12:00:00Z'), Date.UTC(2025, 0, 1, 12));
});

check('toEpochMs: null/garbage returns null', function () {
  assert.strictEqual(util.toEpochMs(null), null);
  assert.strictEqual(util.toEpochMs('definitely not a date'), null);
});

/* ---------- channel helpers ---------- */

check('channelDisplayName prefers effective_name', function () {
  equal(util.channelDisplayName({ effective_name: 'ESPN', name: 'ESPN2' }), 'ESPN');
  equal(util.channelDisplayName({ name: 'ESPN2' }), 'ESPN2');
});

check('channelNumber prefers effective_channel_number', function () {
  equal(util.channelNumber({ effective_channel_number: 10.5, channel_number: 3 }), 10.5);
  equal(util.channelNumber({ channel_number: 7 }), 7);
  assert.strictEqual(util.channelNumber({}), null);
});

check('channelTvgId prefers effective_tvg_id', function () {
  equal(util.channelTvgId({ effective_tvg_id: 'tv.espn', tvg_id: 'espn' }), 'tv.espn');
  equal(util.channelTvgId({ tvg_id: 'espn' }), 'espn');
  assert.strictEqual(util.channelTvgId({}), null);
});

check('sortChannels orders by number asc, null last, name tie-break', function () {
  var channels = [
    { id: 1, channel_number: 20, name: 'Zeta' },
    { id: 2, channel_number: 10, name: 'Alpha' },
    { id: 3, channel_number: 10, name: 'Beta' },
    { id: 4, channel_number: null, name: 'Epsilon' }
  ];
  var sorted = util.sortChannels(channels);
  equal(sorted.map(function (c) { return c.id; }), [2, 3, 1, 4]);
});

check('matchesQuery tokens all present', function () {
  assert.ok(util.matchesQuery({}, ['ESPN News', 'bbc'], 'espn news'));
  assert.ok(!util.matchesQuery({}, ['ESPN News'], 'bbc news'));
  assert.ok(util.matchesQuery({}, [''], ''), 'empty query matches everything');
});

/* ---------- epg schedule math ---------- */

function samplePrograms() {
  var base = Date.UTC(2025, 0, 1, 10, 0, 0);
  return [
    { id: 1, start_time: base, end_time: base + 3600000, title: 'Early', tvg_id: 'tv.a' },
    { id: 2, start_time: base + 3600000, end_time: base + 7200000, title: 'Mid', tvg_id: 'tv.a' },
    { id: 3, start_time: base + 7200000, end_time: base + 10800000, title: 'Late', tvg_id: 'tv.a' }
  ];
}

check('normalizePrograms sorts and keeps valid programs', function () {
  var list = samplePrograms().slice().reverse();
  var norm = epg.normalizePrograms(list);
  equal(norm.map(function (p) { return p.id; }), [1, 2, 3]);
});

check('normalizeProgram drops bad rows', function () {
  assert.strictEqual(epg.normalizeProgram({ start_time: 'x', end_time: 'y' }), null);
  assert.strictEqual(epg.normalizeProgram({ start_time: 5, end_time: 5 }), null);
  var kept = epg.normalizeProgram({ start_time: 100, end_time: 200, title: 'X' });
  assert.ok(kept && kept.title === 'X' && kept.startMs === 100 && kept.endMs === 200);
});

check('programAt / nextProgram / progress', function () {
  var now = Date.UTC(2025, 0, 1, 11, 30, 0); // inside 'Mid'
  var list = epg.normalizePrograms(samplePrograms());
  var cur = epg.programAt(list, now);
  equal(cur.id, 2);
  var nxt = epg.nextProgram(list, now);
  equal(nxt.id, 3, 'next after Mid');
  equal(epg.progress(cur, now), 0.5, 'half-way progress');
  assert.strictEqual(epg.progress(cur, 0), 0);
  assert.strictEqual(epg.progress(cur, 1e15), 1);
});

check('buildChannelProgramMap groups by tvg_id', function () {
  var channels = [{ id: 1, tvg_id: 'tv.a' }, { id: 2, tvg_id: 'tv.b' }];
  var programs = epg.normalizePrograms([
    { id: 1, start_time: 1000, end_time: 2000, tvg_id: 'tv.a', title: 'A' },
    { id: 2, start_time: 1000, end_time: 2000, tvg_id: 'tv.b', title: 'B' }
  ]);
  var map = epg.buildChannelProgramMap(channels, programs);
  equal(map.get('tv.a').map(function (p) { return p.title; }), ['A']);
  equal(map.get('tv.b').map(function (p) { return p.title; }), ['B']);
});

check('hourTicks covers the window and aligns to the hour', function () {
  var start = new Date(2025, 0, 1, 10, 37, 0).getTime();
  var end = new Date(2025, 0, 1, 13, 5, 0).getTime();
  var ticks = epg.hourTicks(start, end);
  equal(ticks, [new Date(2025, 0, 1, 11).getTime(), new Date(2025, 0, 1, 12).getTime(), new Date(2025, 0, 1, 13).getTime()]);
});

/* ---------- settings ---------- */

check('settings defaults and normalize', function () {
  var s = settings.defaults();
  equal(s.epgSource, 'api');
  var normalized = settings.normalize({ serverUrl: 'http://server.example.com:9191/', username: ' u ', password: '', epgSource: 'bogus', gridDays: 99, refreshSeconds: 10 });
  equal(normalized.serverUrl, 'http://server.example.com:9191', 'trailing slash removed + trimmed');
  equal(normalized.username, 'u');
  equal(normalized.epgSource, 'api', 'unknown value falls back to api');
  equal(normalized.gridDays, 7, 'clamped to 7');
  equal(normalized.refreshSeconds, 30, 'clamped to 30s minimum');
});

check('settings save/load roundtrip', function () {
  var saved = settings.save({ serverUrl: 'http://h:1/', username: 'admin', password: 'pw', epgSource: 'xmltv', epgProfile: 'family', gridDays: 2 });
  var loaded = settings.load();
  equal(loaded.serverUrl, 'http://h:1');
  equal(loaded.epgSource, 'xmltv');
  equal(loaded.epgProfile, 'family');
  equal(loaded.gridDays, 2);
  settings.clear();
  var after = settings.load();
  equal(after.serverUrl, '', 'cleared');
});

check('settings isConfigured', function () {
  assert.ok(!settings.isConfigured({ serverUrl: '', username: 'u' }));
  assert.ok(settings.isConfigured({ serverUrl: 'http://h:9191', username: 'u' }));
  assert.ok(!settings.isConfigured({ serverUrl: 'not-a-url', username: 'u' }));
});

/* ---------- summary ---------- */

console.log('');
console.log('passed: ' + passed + ', failed: ' + failed);
if (failures.length) {
  failures.forEach(function (f) { console.log('  - ' + f.name + ': ' + (f.error && f.error.message)); });
  process.exitCode = 1;
}
