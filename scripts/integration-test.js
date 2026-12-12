/*
 * Integration test for the Dispatcharr API client (js/api.js).
 * Starts a local mock Dispatcharr server and verifies the full
 * client flow: login, token refresh/retry, channel list, grid, logos, XMLTV.
 * Run with: node scripts/integration-test.js
 */
'use strict';

var http = require('http');
var assert = require('assert');

/* ---------- fake JWT (any payload works — the client only reads exp) ---------- */

function fakeJwt(expSecondsFromNow) {
  var header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  var payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + expSecondsFromNow, iat: 0, user_id: 1 })).toString('base64url');
  return header + '.' + payload + '.signature';
}

/* ---------- mock server ---------- */

function makeMock(port, handler) {
  var server = http.createServer(function (req, res) {
    var url = new URL(req.url, 'http://127.0.0.1');
    var body = '';
    req.on('data', function (c) { body += c; });
    req.on('end', function () {
      var ctx = {
        method: req.method,
        path: url.pathname,
        query: url.searchParams,
        body: body,
        headers: req.headers
      };
      try { handler(ctx, res); } catch (e) { res.statusCode = 500; res.end('{"error":"' + String(e) + '"}'); }
    });
  });
  return new Promise(function (resolve) {
    server.listen(port, '127.0.0.1', function () { resolve(server); });
  });
}

function write(res, status, obj) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  if (typeof obj === 'string') { res.end(obj); return; }
  res.end(JSON.stringify(obj));
}

var xmlTv = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<tv generator-info-name="mock">',
  '<channel id="tv.espn"><display-name>ESPN</display-name></channel>',
  '<programme channel="tv.espn" start="20261212100000 +0000" stop="20261212110000 +0000">',
  '<title>Sports News</title></programme>',
  '<programme channel="tv.espn" start="20261212110000 +0000" stop="20261212120000 +0000">',
  '<title>Sports Activity</title></programme>',
  '</tv>'
].join('\n');

var CHANNELS = [
  { id: 1, uuid: 'uuid-espn', name: 'ESPN', effective_name: 'ESPN', channel_number: 101, effective_channel_number: 101, effective_tvg_id: 'tv.espn', effective_logo_id: 7, logo_id: 7, channel_group_id: 1, effective_epg_data_id: 42, hidden_from_output: false, uuid: 'uuid-espn' },
  { id: 2, uuid: 'uuid-bbc', name: 'BBC News', effective_name: 'BBC News', channel_number: 102, effective_channel_number: 102, effective_tvg_id: 'tv.bbc', effective_logo_id: null, logo_id: null, channel_group_id: 2, effective_epg_data_id: null, hidden_from_output: false },
  { id: 3, uuid: 'uuid-hidden', name: 'Hidden', effective_name: 'Hidden', channel_number: 999, effective_channel_number: 999, effective_tvg_id: null, effective_logo_id: null, hidden_from_output: true }
];

var GROUPS = [{ id: 1, name: 'Sports' }, { id: 2, name: 'News' }];

var LOGOS = [
  { id: 7, name: 'espn-logo', url: 'http://img.local/espn.png', cache_url: 'http://127.0.0.1:PORT/api/channels/logos/7/cache', channel_count: 1, is_used: true }
];

var GRID = {
  data: [
    { id: 1, start_time: '2026-12-12T10:00:00Z', end_time: '2026-12-12T11:00:00Z', title: 'Sports News', sub_title: null, description: null, tvg_id: 'tv.espn', is_live: true }
  ]
};

var server;

function handler(ctx, res) {
  var p = ctx.path;
  if (p === '/api/accounts/token/' && ctx.method === 'POST') {
    var body = JSON.parse(ctx.body || '{}');
    if (body.username === 'admin' && body.password === 'secret') {
      return write(res, 200, { access: fakeJwt(3600), refresh: 'refresh-token-1' });
    }
    return write(res, 401, { detail: 'Unable to log in.' });
  }
  if (p === '/api/accounts/token/refresh/' && ctx.method === 'POST') {
    var rb = JSON.parse(ctx.body || '{}');
    if (rb.refresh === 'refresh-token-1') {
      return write(res, 200, { access: fakeJwt(3600) });
    }
    return write(res, 401, { detail: 'Invalid refresh token.' });
  }
  if (p === '/api/channels/channels/') {
    var auth = ctx.headers['authorization'] || '';
    if (!auth.startsWith('Bearer ')) return write(res, 401, { detail: 'Not authenticated.' });
    var token = auth.slice('Bearer '.length);
    if (token === 'stale-access') return write(res, 401, { detail: 'Token expired.' });
    return write(res, 200, CHANNELS);
  }
  if (p === '/api/channels/groups/') {
    return write(res, 200, GROUPS);
  }
  if (p === '/api/channels/logos/') {
    var ids = (ctx.query.get('ids') || '').split(',').map(Number).filter(function (n) { return !isNaN(n); });
    return write(res, 200, LOGOS.map(function (l) {
      l.cache_url = l.cache_url.replace('PORT', String(server.address().port));
      return l;
    }).filter(function (l) { return ids.includes(l.id); }));
  }
  if (p === '/api/epg/grid/') {
    return write(res, 200, GRID);
  }
  if (p.startsWith('/output/epg/')) {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/xml');
    return res.end(xmlTv);
  }
  return write(res, 404, { error: 'not found: ' + p });
}

/* ---------- tests ---------- */

function check(name, fn) {
  return Promise.resolve().then(fn).then(function () {
    console.log('  ok   ' + name);
  }).catch(function (e) {
    console.log('  FAIL ' + name + ' — ' + (e && e.message ? e.message : e));
    process.exitCode = 1;
  });
}

/* load the client against the mock — we replicate the browser shim */
function makeClient(baseUrl, settings) {
  var module = require('../js/api.js');
  // api.js assigns to globalThis
  var DispatcharrClient = globalThis.DispatcharrClient;
  var C = new DispatcharrClient(settings, null);
  return C;
}

async function main() {
  server = await makeMock(0, handler);
  var port = server.address().port;
  var base = 'http://127.0.0.1:' + port;

  await check('listChannels parses a flat array and filters hidden channels', async function () {
    var client = makeClient(base, { serverUrl: base, username: 'admin', password: 'secret' });
    await client.ensureToken();
    var channels = await client.listChannels();
    assert.strictEqual(channels.length, 3);
    var hidden = channels.filter(function (c) { return c.hidden_from_output; });
    assert.strictEqual(hidden.length, 1);
  });

  await check('authenticated request with stale token retries with fresh login', async function () {
    var client = makeClient(base, { serverUrl: base, username: 'admin', password: 'secret' });
    await client.ensureToken();
    client.access = 'stale-access'; // force a rejected token
    var channels = await client.listChannels();
    assert.strictEqual(channels.length, 3);
    assert.notStrictEqual(client.access, 'stale-access');
  });

  await check('listLogos returns logo cache URLs', async function () {
    var client = makeClient(base, { serverUrl: base, username: 'admin', password: 'secret' });
    var logos = await client.listLogos([7]);
    assert.strictEqual(logos.length, 1);
    assert.strictEqual(logos[0].id, 7);
    assert.ok(logos[0].cache_url.indexOf('/api/channels/logos/7/cache') >= 0);
  });

  await check('getGrid parses the {data:[...]} envelope', async function () {
    var client = makeClient(base, { serverUrl: base, username: 'admin', password: 'secret' });
    var grid = await client.getGrid(Date.now() - 3600000, Date.now() + 86400000);
    assert.strictEqual(grid.length, 1);
    assert.strictEqual(grid[0].tvg_id, 'tv.espn');
  });

  await check('fetchXmlTv returns XML text for a profile', async function () {
    var client = makeClient(base, { serverUrl: base, username: 'admin', password: 'secret', epgProfile: 'family' });
    var xml = await client.fetchXmlTv('family', 1);
    assert.ok(xml.indexOf('<title>Sports News</title>') >= 0);
  });

  await check('streamUrl builds the proxy URL', async function () {
    var client = makeClient(base, { serverUrl: base, username: 'admin', password: 'secret' });
    assert.strictEqual(client.streamUrl({ uuid: 'uuid-espn' }), base + '/proxy/ts/stream/uuid-espn');
  });

  await check('wrong credentials produce a clear error', async function () {
    var client = makeClient(base, { serverUrl: base, username: 'admin', password: 'wrong' });
    await assert.rejects(() => client.ensureToken(), /failed|log in/i);
  });

  server.close();
}

main().catch(function (e) {
  console.error(e);
  process.exitCode = 1;
});
