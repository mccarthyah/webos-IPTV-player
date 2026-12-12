/*
 * Headless UI smoke test: boots the real app in jsdom against a mock
 * Dispatcharr server and walks the main flows:
 *   settings -> channels -> guide -> player, plus a bad-credentials error path.
 * Run with: node scripts/ui-smoke-test.js
 */
'use strict';

var http = require('http');
var fs = require('fs');
var path = require('path');
var assert = require('assert');
var { JSDOM } = require('jsdom');

/* ---------- mock Dispatcharr ---------- */

function fakeJwt(expSecondsFromNow) {
  var header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  var payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + expSecondsFromNow, user_id: 1 })).toString('base64url');
  return header + '.' + payload + '.signature';
}

var CHANNELS = [
  { id: 1, uuid: 'uuid-espn', name: 'ESPN', effective_name: 'ESPN', channel_number: 101, effective_channel_number: 101, effective_tvg_id: 'tv.espn', effective_logo_id: 7, logo_id: 7, channel_group_id: 1, effective_epg_data_id: 42, hidden_from_output: false },
  { id: 2, uuid: 'uuid-bbc', name: 'BBC News', effective_name: 'BBC News', channel_number: 102, effective_channel_number: 102, effective_tvg_id: 'tv.bbc', effective_logo_id: null, logo_id: null, channel_group_id: 2, effective_epg_data_id: null, hidden_from_output: false }
];

var GROUPS = [{ id: 1, name: 'Sports' }, { id: 2, name: 'News' }];

var LOGOS = [{ id: 7, name: 'espn-logo', url: 'http://img.local/espn.png', cache_url: 'http://127.0.0.1:PORT/api/channels/logos/7/cache', channel_count: 1, is_used: true }];

var GRID = {
  data: [
    { id: 11, start_time: new Date(Date.now() - 20 * 60000).toISOString(), end_time: new Date(Date.now() + 40 * 60000).toISOString(), title: 'Sports News', sub_title: null, description: null, tvg_id: 'tv.espn', is_live: true },
    { id: 12, start_time: new Date(Date.now() + 40 * 60000).toISOString(), end_time: new Date(Date.now() + 100 * 60000).toISOString(), title: 'Sports Activity', sub_title: null, description: null, tvg_id: 'tv.espn', is_live: false }
  ]
};

function handler(ctx, res) {
  var p = ctx.path;
  if (p === '/api/accounts/token/' && ctx.method === 'POST') {
    var body = JSON.parse(ctx.body || '{}');
    if (body.username === 'admin' && body.password === 'secret') {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ access: fakeJwt(3600), refresh: 'r1' }));
    }
    res.statusCode = 401;
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ detail: 'Unable to log in.' }));
  }
  if (p === '/api/channels/channels/') {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify(CHANNELS));
  }
  if (p === '/api/channels/groups/') {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify(GROUPS));
  }
  if (p === '/api/channels/logos/') {
    var ids = (ctx.query.get('ids') || '').split(',').map(Number).filter(function (n) { return !isNaN(n); });
    var out = LOGOS.filter(function (l) { return ids.includes(l.id); }).map(function (l) {
      return Object.assign({}, l, { cache_url: l.cache_url.replace('PORT', String(ctx.serverPort)) });
    });
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify(out));
  }
  if (p === '/api/epg/grid/') {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify(GRID));
  }
  if (p.startsWith('/output/epg/')) {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/xml');
    return res.end('<?xml version="1.0"?><tv></tv>');
  }
  res.statusCode = 404; res.end('{}');
}

function makeServer() {
  var server;
  server = http.createServer(function (req, res) {
    var url = new URL(req.url, 'http://127.0.0.1');
    var body = '';
    req.on('data', function (c) { body += c; });
    req.on('end', function () {
      var ctx = { method: req.method, path: url.pathname, query: url.searchParams, body: body, serverPort: server.address().port };
      try { handler(ctx, res); } catch (e) { res.statusCode = 500; res.end('{}'); }
    });
  });
  return new Promise(function (resolve) {
    server.listen(0, '127.0.0.1', function () { resolve(server); });
  });
}

/* ---------- app bootstrap ---------- */

async function bootApp(dbUrl) {
  // jsdom doesn't implement HTMLMediaElement.play(); stub it to avoid noisy warnings
  // (the app still receives the call, which is what we verify).
  var dom = new JSDOM('<!DOCTYPE html><html><body><div id="app"><div id="screen"></div></div></body></html>', {
    url: 'http://127.0.0.1/',
    pretendToBeVisual: true,
    runScripts: 'outside-only'
  });
  var window = dom.window;
  Object.defineProperty(window.HTMLMediaElement.prototype, 'paused', {
    configurable: true,
    get: function () { return this.__paused !== false; }
  });
  window.HTMLMediaElement.prototype.play = function () {
    this.__paused = false;
    this.dispatchEvent(new window.Event('play'));
    this.dispatchEvent(new window.Event('playing'));
    return window.Promise.resolve();
  };
  window.HTMLMediaElement.prototype.pause = function () {
    this.__paused = true;
    this.dispatchEvent(new window.Event('pause'));
  };
  window.HTMLMediaElement.prototype.load = function () {};

  // fetch against the mock
  window.fetch = function (input, options) {
    var url = typeof input === 'string' ? input : (input && input.url ? input.url : String(input));
    options = options || {};
    var init = {
      method: options.method || 'GET',
      headers: options.headers || {}
    };
    if (options.body) init.body = options.body;
    return new Promise(function (resolve) {
      var parsed = new URL(url);
      var req = http.request({
        hostname: parsed.hostname,
        port: parsed.port,
        path: parsed.pathname + parsed.search,
        method: init.method,
        headers: init.headers
      }, function (res) {
        var text = '';
        res.on('data', function (c) { text += c; });
        res.on('end', function () {
          resolve({
            ok: res.statusCode >= 200 && res.statusCode < 300,
            status: res.statusCode,
            statusText: '',
            text: function () { return Promise.resolve(text); },
            json: function () { return Promise.resolve(JSON.parse(text || 'null')); }
          });
        });
      });
      req.on('error', function (e) { throw e; });
      if (init.body) req.write(init.body);
      req.end();
    });
  };

  var srcs = ['js/util.js', 'js/epg.js', 'js/settings.js', 'js/xmltv.js', 'js/api.js', 'js/screens.js', 'js/app.js'];
  for (var i = 0; i < srcs.length; i++) {
    var srcTxt = fs.readFileSync(path.join(process.cwd(), srcs[i]), 'utf8');
    window.eval(srcTxt);
  }

  // boot runs synchronously on init for non-loading docs; give it a tick
  await new Promise(function (r) { setTimeout(r, 50); });
  return { dom: dom, window: window };
}

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

function typeInto(window, input, value) {
  input.value = value;
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
}

function clickSaved(window) {
  var screen = window.document.getElementById('screen');
  var buttons = Array.prototype.slice.call(screen.querySelectorAll('button'));
  var save = buttons.find(function (b) { return /save/i.test(b.textContent); });
  assert.ok(save, 'save button exists');
  save.click();
}

/* ---------- the smoke flow ---------- */

async function main() {
  var server = await makeServer();
  var base = 'http://127.0.0.1:' + server.address().port;

  await runHappyPath(base);
  await runErrorPath(base);

  server.close();
  console.log('  UI smoke test completed');
}

async function runHappyPath(base) {
  console.log('  — happy path (settings -> channels -> guide -> player) —');
  var app;
  try {
  app = await bootApp(base);
  var window = app.window;
  var document = window.document;

  // 1. fresh settings screen should render with the focus on the server URL row
  await sleep(300);
  var fieldInputs = Array.prototype.slice.call(document.querySelectorAll('#screen .field-input'));
  assert.strictEqual(fieldInputs.length >= 3, true, 'settings fields render');
  var urlInput = fieldInputs[0];
  var userInput = fieldInputs[1];
  var passInput = fieldInputs[2];

  // 2. fill the form
  typeInto(window, urlInput, base);
  typeInto(window, userInput, 'admin');
  typeInto(window, passInput, 'secret');

  // 3. save -> app reloads and renders channels
  clickSaved(window);
  await sleep(700);

  var cards = Array.prototype.slice.call(document.querySelectorAll('#screen .channel-card'));
  assert.strictEqual(cards.length, 2, 'channels grid renders 2 channels, got ' + cards.length);
  console.log('  ok   settings save -> channels grid: ' + cards.length + ' cards');

  // 4. header Guide button -> guide screen
  var guideBtn = Array.prototype.slice.call(document.querySelectorAll('#screen .app-header button')).find(function (b) {
    return /guide/i.test(b.textContent);
  });
  assert.ok(guideBtn, 'guide button exists');
  guideBtn.click();
  await sleep(500);

  var rows = Array.prototype.slice.call(document.querySelectorAll('#screen .guide-row'));
  assert.strictEqual(rows.length, 2, 'guide rows render');
  var cells = Array.prototype.slice.call(document.querySelectorAll('#screen .program-cell'));
  assert.ok(cells.length >= 1, 'guide renders program cells, got ' + cells.length);
  console.log('  ok   guide renders rows + program cells (' + cells.length + ')');

  // 5. Enter on the focused channel -> player screen
  var guideApp = app; // keep reference
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  await sleep(500);

  var video = document.querySelector('#screen .player-video');
  assert.ok(video, 'player screen renders the video element');
  var src = video.getAttribute('src');
  assert.ok(src && src.indexOf('/proxy/ts/stream/') >= 0, 'video src points at the stream proxy, got: ' + src);
  console.log('  ok   player screen streams ' + src);

  // 5b. pause toggle: Space flips the paused state and the button aria-label
  var ppBtn = document.querySelector('#screen .player-pp-btn');
  assert.ok(ppBtn, 'play/pause button exists');
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
  await sleep(50);
  assert.strictEqual(ppBtn.getAttribute('aria-label'), 'Play', 'Space pauses the video (aria-label=' + ppBtn.getAttribute('aria-label') + ')');
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
  await sleep(50);
  assert.strictEqual(ppBtn.getAttribute('aria-label'), 'Pause', 'Space resumes playback');
  console.log('  ok   player play/pause toggle');

  // 6. Back from player -> guide (the screen the player was launched from)
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  await sleep(500);
  assert.notStrictEqual(window.App.state.screen, 'player', 'back from player leaves the player screen');
  var backGuide = Array.prototype.slice.call(document.querySelectorAll('#screen .guide-row'));
  assert.ok(backGuide.length >= 1, 'back from player returns to the guide screen');
  console.log('  ok   back from player -> guide (screen=' + window.App.state.screen + ')');

  window.close();
  } catch (e) {
    if (app && app.window) app.window.close();
    throw e;
  }
}

async function runErrorPath(base) {
  console.log('  — error path (bad credentials) —');
  var app;
  try {
  app = await bootApp(base);
  var window = app.window;
  var document = window.document;

  await sleep(300);

  var fieldInputs = Array.prototype.slice.call(document.querySelectorAll('#screen .field-input'));
  typeInto(window, fieldInputs[0], base);
  typeInto(window, fieldInputs[1], 'admin');
  typeInto(window, fieldInputs[2], 'wrong-password');
  clickSaved(window);
  await sleep(900);

  var errorBox = document.querySelector('#screen .error-box');
  assert.ok(errorBox, 'error screen renders on bad credentials');
  var text = errorBox.textContent;
  assert.ok(/could not connect|connect/i.test(document.querySelector('#screen h2').textContent), 'error heading shown');
  console.log('  ok   error screen shown: ' + text.split('\n')[0].slice(0, 90));

  window.close();
  } catch (e) {
    if (app && app.window) app.window.close();
    throw e;
  }
}

main().catch(function (e) {
  console.error(e);
  process.exitCode = 1;
});
