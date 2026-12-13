/*
 * Settings persistence.
 * UMD: browser (localStorage) and Node (in-memory) — no hard dependency on browser globals.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; }
  if (typeof root !== 'undefined') { root.WebosIptvSettings = api; }
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  var SETTINGS_KEY = 'webos-iptv.settings.v1';
  var TOKEN_KEY = 'webos-iptv.token.v1';

  var DEFAULTS = {
    playlistSource: 'api',  // 'api' | 'xtreme' | 'm3u'
    serverUrl: '',
    username: '',
    password: '',
    playlistUrl: '',        // m3u mode — explicit playlist URL (derived from serverUrl if empty)
    epgUrl: '',             // m3u mode — optional explicit XMLTV URL (derived otherwise)
    epgSource: 'api',       // 'api' | 'xmltv' (only used by the Dispatcharr API source)
    epgProfile: '',         // Dispatcharr channel-profile name, for the XMLTV fallback
    gridPrevHours: 1,       // how far back the guide looks
    gridDays: 1,            // days forward
    refreshSeconds: 300     // guide/channel refresh interval
  };

  var _memory = null;

  function memoryBackend() {
    if (!_memory) {
      _memory = { data: {} };
      _memory.getItem = function (k) { return Object.prototype.hasOwnProperty.call(_memory.data, k) ? _memory.data[k] : null; };
      _memory.setItem = function (k, v) { _memory.data[k] = String(v); };
      _memory.removeItem = function (k) { delete _memory.data[k]; };
      _memory.clear = function () { _memory.data = {}; };
    }
    return _memory;
  }

  function backend() {
    try {
      if (typeof localStorage !== 'undefined' && localStorage) return localStorage;
    } catch (e) { /* fall through */ }
    return memoryBackend();
  }

  function defaults() {
    return JSON.parse(JSON.stringify(DEFAULTS));
  }

  function normalize(raw) {
    var out = defaults();
    if (!raw || typeof raw !== 'object') return out;
    var src = raw;
    out.playlistSource = ['api', 'xtreme', 'm3u'].indexOf(src.playlistSource) >= 0 ? src.playlistSource : 'api';
    out.serverUrl = String(src.serverUrl || '').trim().replace(/\s+/g, '').replace(/\/+$/, '');
    out.username = String(src.username || '').trim();
    out.password = String(src.password || '');
    out.playlistUrl = String(src.playlistUrl || '').trim().replace(/\s+/g, '');
    out.epgUrl = String(src.epgUrl || '').trim().replace(/\s+/g, '');
    out.epgSource = (src.epgSource === 'xmltv') ? 'xmltv' : 'api';
    out.epgProfile = String(src.epgProfile || '').trim();
    var prev = Number(src.gridPrevHours);
    out.gridPrevHours = isFinite(prev) && prev >= 0 ? Math.min(prev, 24) : 1;
    var days = Number(src.gridDays);
    out.gridDays = isFinite(days) && days > 0 ? Math.min(Math.round(days), 7) : 1;
    var refresh = Number(src.refreshSeconds);
    out.refreshSeconds = isFinite(refresh) ? Math.max(30, Math.min(refresh, 3600)) : 300;
    return out;
  }

  function isConfigured(s) {
    if (!s) return false;
    var source = s.playlistSource || 'api';
    if (source === 'xtreme') {
      return !!(s.serverUrl && /^https?:\/\//.test(s.serverUrl) && s.username && s.password);
    }
    if (source === 'm3u') {
      return !!(playlistUrl(s) || serverOrigin(s));
    }
    return !!(s.serverUrl && /^https?:\/\//.test(s.serverUrl) && s.username);
  }

  /** m3u mode: explicit playlist URL, else <serverUrl>/output/m3u. */
  function playlistUrl(s) {
    var explicit = String((s && s.playlistUrl) || '').trim();
    if (explicit) return explicit;
    var base = String((s && s.serverUrl) || '').trim().replace(/\/+$/, '');
    if (!base) return '';
    return base + '/output/m3u';
  }

  function origin(url) {
    var m = String(url || '').match(/^(https?:\/\/[^\/]+)/i);
    return m ? m[1] : '';
  }

  function serverOrigin(s) {
    return origin((s && s.serverUrl) || (s && s.playlistUrl) || '');
  }

  /** m3u mode: explicit EPG URL, else <origin of playlist URL>/output/epg. */
  function epgUrl(s) {
    var explicit = String((s && s.epgUrl) || '').trim();
    if (explicit) return explicit;
    var pl = playlistUrl(s);
    var o = origin(pl);
    return o ? o + '/output/epg' : '';
  }

  function load() {
    try {
      var raw = backend().getItem(SETTINGS_KEY);
      if (!raw) return defaults();
      return normalize(JSON.parse(raw));
    } catch (e) {
      return defaults();
    }
  }

  function save(settings) {
    var s = normalize(settings);
    try { backend().setItem(SETTINGS_KEY, JSON.stringify(s)); } catch (e) { /* storage full/blocked */ }
    return s;
  }

  function clear() {
    try { backend().removeItem(SETTINGS_KEY); } catch (e) {}
    try { backend().removeItem(TOKEN_KEY); } catch (e) {}
    return defaults();
  }

  // ---- JWT / token persistence (kept in storage for app restarts) ----
  function loadToken() {
    try {
      var raw = backend().getItem(TOKEN_KEY);
      if (!raw) return null;
      var t = JSON.parse(raw);
      if (!t) return null;
      return {
        access: t.access || null,
        refresh: t.refresh || null,
        exp: typeof t.exp === 'number' ? t.exp : null
      };
    } catch (e) { return null; }
  }

  function saveToken(token) {
    if (!token) { clearToken(); return; }
    try { backend().setItem(TOKEN_KEY, JSON.stringify(token)); } catch (e) {}
  }

  function clearToken() {
    try { backend().removeItem(TOKEN_KEY); } catch (e) {}
  }

  return {
    DEFAULTS: DEFAULTS,
    SETTINGS_KEY: SETTINGS_KEY,
    TOKEN_KEY: TOKEN_KEY,
    defaults: defaults,
    normalize: normalize,
    isConfigured: isConfigured,
    playlistUrl: playlistUrl,
    epgUrl: epgUrl,
    load: load,
    save: save,
    clear: clear,
    loadToken: loadToken,
    saveToken: saveToken,
    clearToken: clearToken
  };
});
