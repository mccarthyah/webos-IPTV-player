// Unit tests for the shared native logic (playlist/xmlparser/settings).
const test = require('node:test');
const assert = require('node:assert');
const playlist = require('../src/lib/playlist.js');
const xmlparser = require('../src/lib/xmlparser.js');
const settings = require('../src/lib/settings.js');
const xtream = require('../src/lib/xtream.js');

test('playlist: parses + resolves URLs', function () {
  var text = [
    '#EXTM3U x-tvg-url="http://h:9191/output/epg"',
    '#EXTINF:-1 tvg-id="espn.uk" group-title="Sports",ESPN UK',
    '/proxy/ts/stream/uuid-espn',
    ''
  ].join('\n');
  var out = playlist.parsePlaylist(text, 'http://h:9191/output/m3u');
  assert.strictEqual(out.channels.length, 1);
  assert.strictEqual(out.channels[0].url, 'http://h:9191/proxy/ts/stream/uuid-espn');
  assert.strictEqual(out.channels[0].groupTitle, 'Sports');
  assert.strictEqual(out.epgUrl, 'http://h:9191/output/epg');
});

test('xmlparser: parses programmes + channels', function () {
  var xml = '<?xml version="1.0"?><tv>' +
    '<channel id="espn.uk"><display-name>ESPN UK</display-name></channel>' +
    '<programme start="20261213080000 +0000" stop="20261213090000 +0000" channel="espn.uk"><title>Sports</title></programme>' +
    '</tv>';
  var out = xmlparser.parseXmlTv(xml);
  assert.strictEqual(out.channels.length, 1);
  assert.strictEqual(out.channels[0].id, 'espn.uk');
  assert.strictEqual(out.programs.length, 1);
  assert.strictEqual(out.programs[0].tvgId, 'espn.uk');
  assert.strictEqual(out.programs[0].title, 'Sports');
});

test('settings: normalize + per-source isConfigured', function () {
  var normalized = settings.normalize({ playlistSource: 'junk', serverUrl: 'http://h:9191/', username: 'u', password: 'p', gridDays: 99 });
  assert.strictEqual(normalized.playlistSource, 'api');
  assert.strictEqual(normalized.serverUrl, 'http://h:9191');
  assert.strictEqual(normalized.gridDays, 7);
  assert.ok(!settings.isConfigured({ playlistSource: 'xtreme', serverUrl: 'http://h:9191', username: 'u' }));
  assert.ok(settings.isConfigured({ playlistSource: 'xtreme', serverUrl: 'http://h:9191', username: 'u', password: 'p' }));
  assert.ok(settings.isConfigured({ playlistSource: 'm3u', playlistUrl: 'http://h:9191/output/m3u' }));
});

test('settings: playlistUrl derivation', function () {
  assert.strictEqual(settings.playlistUrl({ playlistSource: 'm3u', serverUrl: 'http://h:9191/' }), 'http://h:9191/output/m3u');
  assert.strictEqual(settings.epgUrl({ playlistSource: 'm3u', serverUrl: 'http://h:9191' }), 'http://h:9191/output/epg');
});

test('xtream: buildUrl + streamUrl + normalizeStream', function () {
  var url = xtream.buildUrl('http://h:9191/', '/player_api.php', { username: 'u', password: 'p', action: 'get_live_streams' });
  assert.strictEqual(url, 'http://h:9191/player_api.php?username=u&password=p&action=get_live_streams');
  assert.strictEqual(xtream.buildStreamUrl('http://h:9191', 'us er', 'p@ss', 9), 'http://h:9191/live/us%20er/p%40ss/9.ts');
  var c = xtream.normalizeStream({ stream_id: 9, num: 7, name: 'BBC', epg_channel_id: 'tvg.bbc', category_id: 3 });
  assert.strictEqual(c.channel_group_id, '3');
  assert.strictEqual(c.effective_tvg_id, 'tvg.bbc');
});
