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
    serverUrl: '',
    username: '',
    password: '',
    epgSource: 'api',       // 'api' | 'xmltv'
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
    out.serverUrl = String(src.serverUrl || '').trim().replace(/\s+/g, '').replace(/\/+$/, '');
    out.username = String(src.username || '').trim();
    out.password = String(src.password || '');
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
    return !!(s && s.serverUrl && /^https?:\/\//.test(s.serverUrl) && s.username);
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
    load: load,
    save: save,
    clear: clear,
    loadToken: loadToken,
    saveToken: saveToken,
    clearToken: clearToken
  };
});
