/*
 * Application shell: router, state, data loading, screen lifecycle.
 */
(function (root) {
  'use strict';

  var Settings = root.WebosIptvSettings;
  var Util = root.WebosIptvUtil;
  var Epg = root.WebosIptvEpg;
  var Screens = root.WebosIptvScreens;

  function createClient(settings, store) {
    var source = (settings && settings.playlistSource) || 'api';
    if (source === 'xtreme' && root.XtremeClient) return new root.XtremeClient(settings, store);
    if (source === 'm3u' && root.M3uClient) return new root.M3uClient(settings, store);
    return new root.DispatcharrClient(settings, store);
  }

  var app = {
    rootEl: null,
    state: {
      screen: 'boot',
      settings: null,
      channels: [],
      groups: {},
      logos: {},
      programs: [],
      programMap: new Map(),
      nowMs: Date.now(),
      loaded: false,
      error: null,
      epgError: null,
      playingChannelId: null,
      lastGuideChannelIdx: 0
    },
    history: [],
    client: null,
    _currentScreen: null,
    _refreshTimer: null,
    _clockTimer: null,
    _toastTimer: null,
    _booting: false
  };

  app.settingsModule = Settings;
  app.createClient = createClient;

  function setNow() { app.state.nowMs = Date.now(); }

  app.clockTime = function () {
    return new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  };

  app.toast = function (message, kind) {
    Screens.toast(app, message, kind);
  };

  function qs(rootEl, selector) { return rootEl.querySelector(selector); }

  /* ------------- data loading ------------- */

  function buildProgramMap(programs) {
    return Epg.buildChannelProgramMap(app.state.channels, programs);
  }

  async function loadData(silent) {
    var settings = app.state.settings;
    setNow();
    var start = app.state.nowMs - (settings.gridPrevHours * 3600000);
    var end = app.state.nowMs + (settings.gridDays * 86400000);

    var source = (settings && settings.playlistSource) || 'api';
    app.client = createClient(settings, Settings);

    // validate the connection up front
    await app.client.ensureToken();

    var channelsResult = await app.client.listChannels();

    // best-effort groups (used for card subtitles)
    var groupsRaw = [];
    try { groupsRaw = await app.client.listGroups(); } catch (e) { groupsRaw = []; }
    var groups = {};
    (groupsRaw || []).forEach(function (g) {
      if (g && g.id != null) groups[String(g.id)] = g.name || ('Group ' + g.id);
    });

    // EPG data: API grid (default) or XMLTV profile fallback
    var programs = [];
    app.state.epgError = null;
    if (source === 'api' && settings.epgSource === 'api') {
      try {
        programs = await app.client.getGrid(start, end);
      } catch (e) {
        // EPG is nice-to-have; channels stay usable without it
        app.state.epgError = e && e.message ? e.message : 'EPG unavailable';
        programs = [];
      }
    } else {
      try {
        var xml = await app.client.fetchXmlTv(source === 'api' ? settings.epgProfile : null, settings.gridDays);
        var parsed = root.WebosIptvXmlTv.parseXmlTv(xml);
        if (parsed.error) throw new Error(parsed.error);
        programs = parsed.programs;
      } catch (e) {
        app.state.epgError = e && e.message ? e.message : 'EPG fetch failed';
        programs = [];
      }
    }

    // best-effort logos
    var logos = {};
    if (source === 'api') {
      var logoIds = Array.from(new Set(channelsResult
        .filter(function (c) { return !Util.channelIsHidden(c); })
        .map(function (c) { return c.effective_logo_id != null ? c.effective_logo_id : c.logo_id; })
        .filter(function (id) { return id != null; })));
      if (logoIds.length) {
        try {
          var logoList = await app.client.listLogos(logoIds);
          (logoList || []).forEach(function (l) {
            if (l && l.id != null) logos[l.id] = l;
          });
        } catch (e) { /* logos are best-effort */ }
      }
    }

    // apply to state
    app.state.groups = groups;
    app.state.logos = logos;
    app.state.programs = programs;
    app.state.channels = Util.sortChannels(channelsResult.filter(function (c) {
      return !Util.channelIsHidden(c);
    }));
    app.state.programMap = buildProgramMap(programs);
    app.state.loaded = true;
    app.state.error = null;
    setNow();

    return app.state.channels;
  }

  async function loadAndRender() {
    app._booting = true;
    Screens.renderLoading(app, 'Connecting to Dispatcharr…');
    try {
      await loadData(false);
    } catch (e) {
      app._booting = false;
      app.history = [];
      app.state.screen = 'error';
      Screens.renderError(app, e, {
        title: 'Could not connect',
        hint: 'Check the Dispatcharr server address, the username/password, and that the TV can reach the server on your LAN.',
        actions: [
          { label: 'Open settings', icon: 'settings', primary: true, onClick: function () { setScreen('settings'); } },
          { label: 'Retry', icon: 'refresh', onClick: function () { loadAndRender(); } }
        ]
      });
      return;
    }
    app._booting = false;
    app.history = [];
    setScreen('channels');
  }

  /**
   * Silent refresh in place (no history reset, no full reload).
   * Calls the current screen's refresh() after data lands; toasts on failure.
   */
  app.refreshData = function () {
    setNow();
    var screen = app._currentScreen;
    loadData(true).then(function () {
      if (screen && screen === app._currentScreen && typeof screen.refresh === 'function') {
        try { screen.refresh(app); } catch (e) { /* ignore */ }
      }
    }).catch(function (e) {
      app.toast('Refresh failed: ' + (e && e.message ? e.message : String(e)), 'error');
    });
  };

  app.reloadAndRender = function () {
    app.history = [];
    Screens.renderLoading(app, 'Loading channels…');
    setTimeout(function () {
      loadData(true).then(function () {
        app.history = [];
        setScreen('channels');
      }).catch(function (err) {
        app.state.screen = 'error';
        Screens.renderError(app, err, {
          title: 'Could not connect',
          hint: 'Check the server address and the username/password, then try again.',
          actions: [
            { label: 'Open settings', icon: 'settings', primary: true, onClick: function () { setScreen('settings'); } },
            { label: 'Retry', icon: 'refresh', onClick: function () { app.reloadAndRender(); } }
          ]
        });
      });
    }, 80);
  };

  /* ------------- screen management ------------- */

  function setScreen(name, opts, fromBack) {
    var prev = app._currentScreen;
    var prevScreenName = app.state.screen;

    if (!fromBack && prevScreenName && prevScreenName !== 'boot' && prevScreenName !== 'error' && prevScreenName !== name) {
      // normal navigation: remember where we came from
      app.history.push(prevScreenName);
    }

    if (prev && typeof prev.onLeave === 'function') {
      try { prev.onLeave(); } catch (e) { /* ignore */ }
    }
    app._currentScreen = null;
    app._errorKeyHandler = null;
    app.state.screen = name;

    var screen = null;
    if (name === 'channels') {
      screen = new Screens.ChannelsScreen(app);
    } else if (name === 'guide') {
      screen = new Screens.GuideScreen(app);
    } else if (name === 'player') {
      screen = new Screens.PlayerScreen(app, opts && opts.channel, opts);
    } else if (name === 'settings') {
      screen = new Screens.SettingsScreen(app);
    }

    if (screen && typeof screen.enter === 'function') {
      try { screen.enter(); } catch (e) { console.error('enter() error:', e); app.toast('Screen error: ' + e.message, 'error'); }
    }
    app._currentScreen = screen;

    if (screen && typeof screen.render === 'function') {
      try { screen.render(); } catch (e) { console.error('render() error:', e && e.stack ? e.stack : e); app.toast('Screen error: ' + e.message, 'error'); }
    }

    startRefreshTimer();
    return screen;
  }

  app.setScreen = function (name, opts) {
    setScreen(name, opts, false);
  };

  app.back = function () {
    var prev = app.history.pop();
    if (!prev || prev === 'boot') prev = 'channels';
    if (prev === 'error') prev = 'channels';
    setScreen(prev, {}, true);
  };

  app.playChannel = function (channel, opts) {
    setScreen('player', { channel: channel, opts: opts || {} });
  };

  /* ------------- refresh tick ------------- */

  function startRefreshTimer() {
    clearInterval(app._refreshTimer);
    clearInterval(app._clockTimer);
    var interval = Math.max(30, (app.state.settings && app.state.settings.refreshSeconds) || 300) * 1000;
    app._refreshTimer = setInterval(function () {
      if (!app.state.loaded) return;
      var screen = app._currentScreen;
      setNow();
      loadData(true).then(function () {
        if (screen && screen === app._currentScreen && typeof screen.refresh === 'function') {
          try { screen.refresh(app); } catch (e) { /* ignore */ }
        }
      }).catch(function (e) {
        app.toast('Refresh failed: ' + (e && e.message ? e.message : String(e)), 'error');
      });
    }, interval);

    app._clockTimer = setInterval(function () {
      app.state.nowMs = Date.now();
      var clockEl = qs(app.rootEl, '.clock');
      if (clockEl) clockEl.textContent = app.clockTime();
    }, 30000);
  }

  /* ------------- boot ------------- */

  function boot() {
    app.rootEl = document.getElementById('app');
    app.state.settings = Settings.load();
    setNow();

    if (!Settings.isConfigured(app.state.settings)) {
      Screens.renderLoading(app, 'Almost ready…');
      setTimeout(function () {
        app.history = [];
        setScreen('settings', {}, true);
        app.toast('Set up your Dispatcharr server to begin', 'error');
      }, 200);
      return;
    }

    loadAndRender();
  }

  function onKeydown(ev) {
    var key = ev.key || (ev.code === 'Enter' ? 'Enter' : ev.code);
    var targetTag = ev.target && ev.target.tagName;

    // input-scoped keys: let settings handle them
    if (targetTag === 'INPUT' || targetTag === 'TEXTAREA') {
      var settingsScreen = app._currentScreen;
      if (settingsScreen && typeof settingsScreen.onKey === 'function') {
        settingsScreen.onKey(key, app, ev);
      }
      return;
    }

    if (app._errorKeyHandler) {
      var handled = app._errorKeyHandler(key);
      if (handled) { ev.preventDefault(); return; }
    }

    var screen = app._currentScreen;
    if (screen && typeof screen.onKey === 'function') {
      var handled2 = screen.onKey(key, app, ev);
      if (handled2) ev.preventDefault();
    }

    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].indexOf(key) >= 0) {
      ev.preventDefault();
    }
  }

  document.addEventListener('keydown', onKeydown, true);

  if (document.readyState === 'loading') {
    window.addEventListener('load', boot);
  } else {
    boot();
  }

  root.App = app;
})(typeof self !== 'undefined' ? self : globalThis);
