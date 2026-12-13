/*
 * Screen renderers for the IPTV Player.
 * Each screen is a small state machine:
 *   enter()   — first entry (baseline state)
 *   render()  — full re-render from app state (data refresh, first entry)
 *   onKey()   — remote / keyboard navigation (toggles focus only, no re-render)
 *   refresh() — called by the app's data-refresh tick
 *   onLeave() — cleanup (stop video, clear timers)
 *
 * Focus model per screen (header buttons are a separate region):
 *   channels — 2D grid of channel cards; Up/Down/Left/Right navigate; actions region = header buttons
 *   guide    — one row per channel on the left; Left/Right pick a program in the focused row
 *   player   — no focus region (Back + auto-hide bars)
 *   settings — one row per field; Up/Down move; Enter activates/focuses; buttons below
 */
(function (root) {
  'use strict';

  var Util = root.WebosIptvUtil;
  var Epg = root.WebosIptvEpg;

  /* ---------------- DOM + icon helpers ---------------- */

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function qs(rootEl, selector) { return rootEl.querySelector(selector); }
  function qsa(rootEl, selector) { return Array.prototype.slice.call(rootEl.querySelectorAll(selector)); }

  function svgIcon(name) {
    var paths = {
      play: '<path d="M7 5v14l11-7z" fill="currentColor"/>',
      guide: '<path d="M3 5h18v14H3z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M3 10h18M9 10v9" stroke="currentColor" stroke-width="2"/>',
      settings: '<path d="M10.3 3h3.4l.6 2.5a6.4 6.4 0 0 1 2.5 1l2.4-1.2 2 3.4-2.1 1.5a6.4 6.4 0 0 1 0 2.6l2.1 1.5-2 3.4-2.4-1.2a6.4 6.4 0 0 1-2.5 1l-.6 2.5h-3.4l-.6-2.5a6.4 6.4 0 0 1-2.5-1L4.7 18.6 2.7 15.2 4.8 13.7a6.4 6.4 0 0 1 0-2.6L2.7 9.8l2-3.4 2.4 1.2a6.4 6.4 0 0 1 2.5-1L10.3 3z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="1.7"/>',
      back: '<path d="M15.5 5L8.5 12l7 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>',
      refresh: '<path d="M20 11a8 8 0 1 0-2.34 6.34M20 5v6h-6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
      now: '<path d="M12 4v8l5 3" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/>',
      check: '<path d="M4 12.5l5 5L20 6.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>',
      alert: '<path d="M12 3L2.5 20h19L12 3z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 9v4" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><circle cx="12" cy="16.6" r="1.4" fill="currentColor"/>',
      pause: '<rect x="6" y="4" width="4" height="16" rx="1.2" fill="currentColor"/><rect x="14" y="4" width="4" height="16" rx="1.2" fill="currentColor"/>',
      stop: '<rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor"/>'
    };
    var body = paths[name] || '';
    return '<svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true">' + body + '</svg>';
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function fmtNumber(n) {
    if (n == null) return '—';
    var s = String(n);
    if (/\.0$/.test(s)) s = s.replace(/\.0$/, '');
    return s;
  }

  function scrollIntoView(node) {
    try { node.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'auto' }); }
    catch (e) { try { node.scrollIntoView(); } catch (e2) { /* ignore */ } }
  }

  function toast(app, message, kind) {
    var existing = qs(document, '.toast');
    if (existing) existing.remove();
    var t = el('div');
    t.className = 'toast' + (kind ? ' ' + kind : '');
    t.textContent = message;
    qs(document, '#app').appendChild(t);
    requestAnimationFrame(function () { t.classList.add('show'); });
    clearTimeout(app._toastTimer);
    app._toastTimer = setTimeout(function () {
      t.classList.remove('show');
      setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 400);
    }, 3400);
  }

  /* ---------------- header ---------------- */

  function renderHeader(app, opts) {
    opts = opts || {};
    var header = el('div', 'app-header');

    var logo = el('img', 'app-logo');
    logo.src = 'assets/icon-80.png';
    logo.alt = '';
    logo.onerror = function () { logo.style.display = 'none'; };
    header.appendChild(logo);

    var titleWrap = el('div');
    titleWrap.appendChild(el('div', 'app-title', 'IPTV Player'));
    if (opts.subtitle) titleWrap.appendChild(el('div', 'app-subtitle', opts.subtitle));
    header.appendChild(titleWrap);

    header.appendChild(el('div', 'spacer'));

    (opts.rightButtons || []).forEach(function (button) {
      var btn = el('button', 'btn' + (button.primary ? ' primary' : ''));
      btn.dataset.action = button.id;
      btn.innerHTML = svgIcon(button.icon || 'guide') + '<span>' + escapeHtml(button.label) + '</span>';
      btn.addEventListener('click', function () { if (button.onClick) button.onClick(); });
      header.appendChild(btn);
    });

    var clock = el('div', 'clock');
    clock.textContent = app.clockTime();
    header.appendChild(clock);

    return { header: header, clock: clock };
  }

  /* ---------------- EPG error banner ---------------- */

  function epgErrorBanner(app) {
    var err = app.state.epgError;
    if (!err) return null;
    var banner = el('div', 'epg-banner');
    banner.setAttribute('role', 'status');
    banner.innerHTML = svgIcon('alert') + '<span>EPG data unavailable — ' + escapeHtml(err) + '. Streams and channel data still work.</span>';
    return banner;
  }

  /* ---------------- loading / error ---------------- */

  function renderLoading(app, message) {
    var container = qs(app.rootEl, '#screen');
    container.innerHTML = '';
    container.className = 'screen';
    var box = el('div', 'full-center');
    var logo = el('img', 'app-logo');
    logo.src = 'assets/icon-80.png';
    logo.alt = '';
    logo.style.opacity = '0.9';
    logo.onerror = function () { logo.style.display = 'none'; };
    box.appendChild(logo);
    box.appendChild(el('div', 'spinner'));
    box.appendChild(el('div', 'loading-text', message || 'Connecting to Dispatcharr…'));
    container.appendChild(box);
  }

  function renderError(app, err, opts) {
    opts = opts || {};
    var container = qs(app.rootEl, '#screen');
    container.innerHTML = '';
    container.className = 'screen';
    var box = el('div', 'full-center');

    var errorBox = el('div', 'error-box');
    errorBox.appendChild(el('h2', null, opts.title || 'Something went wrong'));
    if (err && err.message) errorBox.appendChild(el('p', null, err.message));
    if (opts.hint) errorBox.appendChild(el('p', null, opts.hint));
    box.appendChild(errorBox);

    var actions = el('div', 'settings-actions');
    (opts.actions || []).forEach(function (cfg) {
      var btn = el('button', 'btn' + (cfg.primary ? ' primary' : ''));
      btn.innerHTML = (cfg.icon ? svgIcon(cfg.icon) : '') + '<span>' + escapeHtml(cfg.label) + '</span>';
      btn.addEventListener('click', cfg.onClick);
      actions.appendChild(btn);
    });
    box.appendChild(actions);
    container.appendChild(box);

    var buttons = qsa(actions, 'button');
    var state = { i: 0 };
    function apply() {
      buttons.forEach(function (b, i) { b.classList.toggle('focused', i === state.i); });
    }
    apply();
    app._errorKeyHandler = function (key) {
      if (!buttons.length) return false;
      if (key === 'ArrowLeft' || key === 'ArrowUp') {
        state.i = (state.i - 1 + buttons.length) % buttons.length; apply(); return true;
      }
      if (key === 'ArrowRight' || key === 'ArrowDown') {
        state.i = (state.i + 1) % buttons.length; apply(); return true;
      }
      if (key === 'Enter' || key === ' ') {
        if (buttons[state.i]) buttons[state.i].click();
        return true;
      }
      return false;
    };
  }

  /* ---------------- channels screen ---------------- */

  function ChannelsScreen(app) {
    this.app = app;
    this.region = 'grid'; // 'grid' | 'actions'
    this.gridIndex = 0;
    this.actionIndex = 0;
  }

  ChannelsScreen.prototype._cols = function () {
    var w = window.innerWidth || 1920;
    if (w >= 1600) return 6;
    if (w >= 1240) return 5;
    if (w >= 1000) return 4;
    return 3;
  };

  ChannelsScreen.prototype.enter = function () {
    this.gridCols = this._cols();
  };

  ChannelsScreen.prototype.render = function () {
    var app = this.app;
    var container = qs(app.rootEl, '#screen');
    container.innerHTML = '';
    container.className = 'screen';

    var header = renderHeader(app, {
      subtitle: channelSummary(app),
      rightButtons: [
        { id: 'refresh', label: 'Refresh', icon: 'refresh', onClick: function () { app.refreshData(); } },
        { id: 'guide', label: 'Guide', icon: 'guide', onClick: function () { app.setScreen('guide'); } },
        { id: 'settings', label: 'Settings', icon: 'settings', onClick: function () { app.setScreen('settings'); } }
      ]
    });
    container.appendChild(header.header);

    this._actions = qsa(header.header, 'button');

    var banner = epgErrorBanner(app);
    if (banner) container.appendChild(banner);

    if (!app.state.channels.length) {
      var empty = el('div', 'empty-box');
      empty.textContent = 'No channels to show. Add channels in Dispatcharr, then refresh.';
      container.appendChild(empty);
      this._grid = null;
      this._cards = [];
      this._applyFocus();
      return;
    }

    var gridCols = this._cols();
    this.gridCols = gridCols;
    var grid = el('div', 'channel-grid');
    grid.style.setProperty('--cols', String(gridCols));
    container.appendChild(grid);

    var self = this;
    app.state.channels.forEach(function (channel, i) {
      var card = el('div', 'channel-card');
      card.setAttribute('tabindex', '-1');
      card.dataset.channelId = String(channel.id);

      var top = el('div', 'chan-top');
      var num = Util.channelNumber(channel);
      top.appendChild(el('div', 'chan-number', num != null ? fmtNumber(num) : '—'));

      top.appendChild(channelLogoNode(app, channel));

      var info = el('div', 'chan-info');
      info.appendChild(el('div', 'chan-name', Util.channelDisplayName(channel)));
      var gName = channelGroupName(app, channel);
      if (gName) info.appendChild(el('div', 'chan-group', gName));
      top.appendChild(info);
      card.appendChild(top);

      card.appendChild(nowLine(app, channel));

      if (app.state.playingChannelId === channel.id) card.classList.add('playing');
      card.addEventListener('click', function () { app.playChannel(channel); });
      grid.appendChild(card);
    });

    this._grid = grid;
    this._cards = qsa(grid, '.channel-card');
    this._applyFocus();
  };

  ChannelsScreen.prototype._applyFocus = function () {
    var cards = this._cards || [];
    var actions = this._actions || [];

    if (this.region === 'grid') {
      cards.forEach(function (node, i) { node.classList.toggle('focused', i === this.gridIndex && this.region === 'grid'); }.bind(this));
      actions.forEach(function (node) { node.classList.remove('focused'); });
    } else {
      cards.forEach(function (node) { node.classList.remove('focused'); });
      actions.forEach(function (node, i) { node.classList.toggle('focused', i === this.actionIndex && this.region === 'actions'); }.bind(this));
    }

    var target = null;
    if (this.region === 'grid' && cards.length) target = cards[Math.min(this.gridIndex, cards.length - 1)];
    if (this.region === 'actions' && actions.length) target = actions[Math.min(this.actionIndex, actions.length - 1)];
    if (target) scrollIntoView(target);
  };

  ChannelsScreen.prototype.onKey = function (key, app, ev) {
    var cards = this._cards || [];
    var actions = this._actions || [];
    var gridCount = cards.length;
    var cols = this.gridCols || 6;

    if (key === 'r' || key === 'R') { app.refreshData(); return true; }

    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      if (this.region === 'actions') {
        var delta = key === 'ArrowRight' ? 1 : -1;
        if (delta < 0 && this.actionIndex === 0) {
          this.region = 'grid';
          this._applyFocus();
          return true;
        }
        this.actionIndex = Math.max(0, Math.min(actions.length - 1, this.actionIndex + delta));
        this._applyFocus();
        return true;
      }
      var idx = this.gridIndex + (key === 'ArrowRight' ? 1 : -1);
      if (idx < 0) { idx = 0; }
      if (idx >= gridCount) {
        if (actions.length) {
          this.region = 'actions';
          this.actionIndex = 0;
        } else {
          idx = gridCount - 1;
        }
        this._applyFocus();
        return true;
      }
      this.gridIndex = idx;
      this._applyFocus();
      return true;
    }

    if (key === 'ArrowUp' || key === 'ArrowDown') {
      if (this.region === 'actions') {
        this.region = 'grid';
        this._applyFocus();
        return true;
      }
      var dir = key === 'ArrowDown' ? 1 : -1;
      var next = this.gridIndex + dir * cols;
      if (next < 0) {
        // first row + Up -> header actions
        if (actions.length) {
          this.region = 'actions';
          this.actionIndex = actions.length - 1;
        } else {
          this.gridIndex = 0;
        }
        this._applyFocus();
        return true;
      }
      if (next >= gridCount) {
        if (actions.length) {
          this.region = 'actions';
          this.actionIndex = 0;
        } else {
          next = gridCount - 1;
        }
        this._applyFocus();
        return true;
      }
      this.gridIndex = next;
      this._applyFocus();
      return true;
    }

    if (key === 'Enter' || key === ' ') {
      if (this.region === 'actions' && actions[this.actionIndex]) {
        actions[this.actionIndex].click();
      } else if (cards[this.gridIndex]) {
        cards[this.gridIndex].click();
      }
      return true;
    }

    return false;
  };

  ChannelsScreen.prototype.refresh = function (app) {
    if (app.state.screen !== 'channels') return;
    this.gridCols = this._cols();
    this.render();
  };

  /* ---------------- guide screen ---------------- */

  function GuideScreen(app) {
    this.app = app;
    this.channelIdx = 0;
    this.programIdx = -1;
    this.region = 'grid'; // 'grid' | 'actions'
    this.actionIndex = 0;
    this.hourWidth = 190;
  }

  GuideScreen.prototype.enter = function () {
    var app = this.app;
    if (app.state.playingChannelId != null) {
      var idx = app.state.channels.findIndex(function (c) { return c.id === app.state.playingChannelId; });
      this.channelIdx = idx >= 0 ? idx : 0;
    } else {
      this.channelIdx = app.state.lastGuideChannelIdx || 0;
    }
    this.programIdx = -1;
  };

  GuideScreen.prototype.windowRange = function () {
    var now = this.app.state.nowMs;
    return { start: now - 3600000, end: now + 6 * 3600000 };
  };

  GuideScreen.prototype._channels = function () { return this.app.state.channels; };

  GuideScreen.prototype._programsFor = function (channel) {
    var tvg = Util.channelTvgId(channel);
    if (!tvg) return [];
    var programs = this.app.state.programMap.get(tvg) || [];
    var range = this.windowRange();
    return programs.filter(function (p) { return p.endMs > range.start && p.startMs < range.end; });
  };

  GuideScreen.prototype._visibleProgramIdx = function () {
    var channel = this._channels()[this.channelIdx];
    if (!channel) return -1;
    var programs = this._programsFor(channel);
    return (this.programIdx >= 0 && this.programIdx < programs.length) ? this.programIdx : -1;
  };

  GuideScreen.prototype.render = function () {
    var app = this.app;
    var container = qs(app.rootEl, '#screen');
    container.innerHTML = '';
    container.className = 'screen';

    var header = renderHeader(app, {
      subtitle: 'TV Guide',
      rightButtons: [
        { id: 'refresh', label: 'Refresh', icon: 'refresh', onClick: function () { app.refreshData(); } },
        { id: 'channels', label: 'Channels', icon: 'guide', onClick: function () { app.setScreen('channels'); } },
        { id: 'settings', label: 'Settings', icon: 'settings', onClick: function () { app.setScreen('settings'); } }
      ]
    });
    container.appendChild(header.header);
    this._actions = qsa(header.header, 'button');

    var banner = epgErrorBanner(app);
    if (banner) container.appendChild(banner);

    var channels = app.state.channels;
    var range = this.windowRange();
    var rangeMs = range.end - range.start;

    var wrap = el('div', 'guide-wrap');
    container.appendChild(wrap);

    var channelsCol = el('div', 'guide-channels');
    wrap.appendChild(channelsCol);

    var area = el('div', 'guide-area');
    wrap.appendChild(area);

    var timeline = el('div', 'guide-timeline');
    area.appendChild(timeline);

    var ticks = Epg.hourTicks(range.start, range.end);
    ticks.forEach(function (t) {
      var frac = (t - range.start) / rangeMs;
      var hour = el('div', 'time-hour', Util.fmtClock(t));
      hour.style.left = (frac * 100) + '%';
      timeline.appendChild(hour);
    });

    var grid = el('div', 'guide-grid');
    area.appendChild(grid);

    var self = this;
    channels.forEach(function (channel, ci) {
      var tvg = Util.channelTvgId(channel);
      var programs = tvg ? (app.state.programMap.get(tvg) || []) : [];
      var inWindow = programs.filter(function (p) { return p.endMs > range.start && p.startMs < range.end; });

      // channel cell (left column)
      var row = el('div', 'guide-row');
      row.dataset.channelId = String(channel.id);
      if (ci === self.channelIdx) row.classList.add('focused');
      var num = Util.channelNumber(channel);
      row.appendChild(el('div', 'chan-number', num != null ? fmtNumber(num) : '—'));
      var info = el('div', 'g-name-col');
      info.appendChild(el('div', 'g-name', Util.channelDisplayName(channel)));
      info.appendChild(el('div', 'g-sub', inWindow.length ? guideSubtitle(app, inWindow) : 'No EPG'));
      row.appendChild(info);
      channelsCol.appendChild(row);

      // grid row (right)
      var gridRow = el('div', 'guide-grid-channel');
      gridRow.dataset.channelId = String(channel.id);
      if (ci === self.channelIdx) gridRow.classList.add('focused');

      // background ticks
      var ticksCol = el('div', 'guide-time-col');
      ticks.forEach(function (t) {
        var frac = (t - range.start) / rangeMs;
        var line = el('div');
        line.style.position = 'absolute';
        line.style.top = '0'; line.style.bottom = '0';
        line.style.left = (frac * 100) + '%';
        line.style.width = '1px';
        line.style.background = 'rgba(139,160,200,0.16)';
        ticksCol.appendChild(line);
      });
      gridRow.appendChild(ticksCol);

      // program cells
      inWindow.forEach(function (p) {
        var left = Math.max(0, (p.startMs - range.start) / rangeMs);
        var right = Math.min(1, (p.endMs - range.start) / rangeMs);
        var width = Math.max(0.014, right - left);
        var cell = el('div', 'program-cell');
        cell.style.left = (left * 100) + '%';
        cell.style.width = (width * 100) + '%';
        cell.dataset.channelId = String(channel.id);
        cell.dataset.programId = String(p.id);
        if (p.startMs <= app.state.nowMs && app.state.nowMs < p.endMs) cell.classList.add('is-now');
        if (p.isLive) cell.classList.add('is-live');
        cell.appendChild(el('div', 'p-title', p.title || '(untitled)'));
        cell.appendChild(el('div', 'p-time', Util.fmtClock(p.startMs) + ' – ' + Util.fmtClock(p.endMs)));
        if (p.subtitle) cell.appendChild(el('div', 'p-sub', p.subtitle));
        if (p.isLive) cell.appendChild(el('div', 'p-status', 'Live'));
        gridRow.appendChild(cell);
      });

      grid.appendChild(gridRow);
    });

    // now-line + label
    var nowFrac = (app.state.nowMs - range.start) / rangeMs;
    if (nowFrac > 0 && nowFrac < 1) {
      var nowLine = el('div', 'guide-now-line');
      nowLine.style.left = (nowFrac * 100) + '%';
      nowLine.style.top = '0'; nowLine.style.bottom = '0';
      grid.appendChild(nowLine);
      var label = el('div', 'guide-now-label', 'NOW');
      label.style.left = (nowFrac * 100) + '%';
      grid.appendChild(label);
    }

    this._grid = grid;
    this._channelsCol = channelsCol;
    this._range = range;
    this._applyFocus();
  };

  GuideScreen.prototype._applyFocus = function () {
    var rows = qsa(this._channelsCol, '.guide-row');
    var gridRows = qsa(this._grid, '.guide-grid-channel');
    rows.forEach(function (r, i) { r.classList.toggle('focused', i === this.channelIdx && this.region === 'grid'); }.bind(this));
    gridRows.forEach(function (r, i) { r.classList.toggle('focused', i === this.channelIdx && this.region === 'grid'); }.bind(this));

    var channel = this._channels()[this.channelIdx];
    var programs = channel ? this._programsFor(channel) : [];
    var focusId = (this.programIdx >= 0 && this.programIdx < programs.length) ? programs[this.programIdx].id : null;
    qsa(this._grid, '.program-cell').forEach(function (cell) {
      var inChannel = cell.dataset.channelId === String(channel && channel.id);
      cell.classList.toggle('focused', this.region === 'grid' && inChannel && cell.dataset.programId === String(focusId) && focusId != null);
    }.bind(this));

    this._actions.forEach(function (node, i) {
      node.classList.toggle('focused', this.region === 'actions' && i === this.actionIndex);
    }.bind(this));

    if (rows[this.channelIdx]) scrollIntoView(rows[this.channelIdx]);
  };

  GuideScreen.prototype._scrollProgramCellIntoView = function () {
    var channel = this._channels()[this.channelIdx];
    if (!channel) return;
    var programs = this._programsFor(channel);
    if (this.programIdx < 0 || this.programIdx >= programs.length) return;
    var p = programs[this.programIdx];
    qsa(this._grid, '.program-cell').forEach(function (cell) {
      if (cell.dataset.channelId === String(channel.id) && cell.dataset.programId === String(p.id)) scrollIntoView(cell);
    });
  };

  GuideScreen.prototype.refresh = function (app) {
    if (app.state.screen !== 'guide') return;
    this.render();
  };

  GuideScreen.prototype.onKey = function (key, app, ev) {
    var channels = app.state.channels;
    if (key === 'r' || key === 'R') { app.refreshData(); return true; }
    if (!channels.length) return false;

    if (this.region === 'actions') {
      if (key === 'ArrowLeft' || key === 'ArrowRight') {
        var delta = key === 'ArrowRight' ? 1 : -1;
        if (delta < 0 && this.actionIndex === 0) {
          this.region = 'grid';
          this._applyFocus();
          return true;
        }
        this.actionIndex = Math.max(0, Math.min(this._actions.length - 1, this.actionIndex + delta));
        this._applyFocus();
        return true;
      }
      if (key === 'ArrowUp' || key === 'ArrowDown') {
        this.region = 'grid';
        this._applyFocus();
        return true;
      }
      if (key === 'Enter' || key === ' ') {
        if (this._actions[this.actionIndex]) this._actions[this.actionIndex].click();
        return true;
      }
      return true;
    }

    if (key === 'ArrowUp' || key === 'ArrowDown') {
      var dir = key === 'ArrowUp' ? -1 : 1;
      var next = this.channelIdx + dir;
      if (next < 0) {
        if (this._actions.length) { this.region = 'actions'; this.actionIndex = this._actions.length - 1; }
        next = 0;
        this._applyFocus();
        return true;
      }
      if (next > channels.length - 1) {
        if (this._actions.length) { this.region = 'actions'; this.actionIndex = 0; }
        next = channels.length - 1;
        this._applyFocus();
        return true;
      }
      this.channelIdx = next;
      this.programIdx = -1;
      app.state.lastGuideChannelIdx = next;
      this._applyFocus();
      return true;
    }

    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      var channel = channels[this.channelIdx];
      var programs = channel ? this._programsFor(channel) : [];
      if (!programs.length) return false;
      var dir = key === 'ArrowLeft' ? -1 : 1;
      var nextIdx = this.programIdx >= 0 ? this.programIdx + dir : (dir > 0 ? 0 : programs.length - 1);
      if (nextIdx < 0) nextIdx = programs.length - 1;
      if (nextIdx > programs.length - 1) nextIdx = 0;
      this.programIdx = nextIdx;
      this._applyFocus();
      this._scrollProgramCellIntoView();
      return true;
    }

    if (key === 'Enter' || key === ' ') {
      var channel2 = channels[this.channelIdx];
      var programs2 = channel2 ? this._programsFor(channel2) : [];
      var p = (this.programIdx >= 0 && programs2[this.programIdx]) ? programs2[this.programIdx] : null;
      if (p) { app.playChannel(channel2, { program: p }); return true; }
      if (channel2) { app.playChannel(channel2); return true; }
      return false;
    }

    if (key === 'Escape' || key === 'Backspace') {
      app.setScreen('channels');
      return true;
    }

    return false;
  };

  /* ---------------- player screen ---------------- */

  function PlayerScreen(app, channel, opts) {
    this.app = app;
    this.channel = channel;
    this.opts = opts || {};
    this._barsTimeout = null;
    this._nowMs = Date.now();
  }

  PlayerScreen.prototype.enter = function () {
    var app = this.app;
    app.state.playingChannelId = this.channel.id;
    this.render();
    this._startHideTimer();
  };

  PlayerScreen.prototype._streamUrl = function () { return this.app.client.streamUrl(this.channel); };

  PlayerScreen.prototype._nowInfo = function () {
    var app = this.app;
    var tvg = Util.channelTvgId(this.channel);
    var programs = tvg ? (app.state.programMap.get(tvg) || []) : [];
    var now = this._nowMs;
    var current = Epg.programAt(programs, now);
    var next = current ? this._nextAfter(programs, current) : Epg.nextProgram(programs, now);
    return { current: current, next: next };
  };

  PlayerScreen.prototype._nextAfter = function (programs, current) {
    for (var i = 0; i < programs.length; i++) {
      if (programs[i].startMs >= current.endMs) return programs[i];
    }
    return null;
  };

  PlayerScreen.prototype.render = function () {
    var app = this.app;
    var container = qs(app.rootEl, '#screen');
    container.innerHTML = '';
    container.className = 'player-shell';

    var video = el('video', 'player-video');
    video.autoplay = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.preload = 'auto';
    container.appendChild(video);

    var loading = el('div', 'player-loading');
    loading.id = 'player-loading';
    loading.appendChild(el('div', 'spinner'));
    loading.appendChild(el('div', null, 'Tuning to ' + Util.channelDisplayName(this.channel) + '…'));
    container.appendChild(loading);

    var errBox = el('div', 'player-error hidden');
    errBox.id = 'player-error';
    var errBoxInner = el('div', 'error-box');
    errBoxInner.appendChild(el('h2', null, 'Stream unavailable'));
    errBoxInner.appendChild(el('p', null, 'The stream could not be played. Check the Dispatcharr server and its network-access settings, then retry.'));
    errBox.appendChild(errBoxInner);
    container.appendChild(errBox);

    var topBar = el('div', 'player-bar top');
    topBar.id = 'player-top';
    var backBtn = el('button', 'player-back');
    backBtn.innerHTML = svgIcon('back') + '<span>Back</span>';
    backBtn.addEventListener('click', function () { app.back(); });
    topBar.appendChild(backBtn);

    var num = Util.channelNumber(this.channel);
    if (num != null) topBar.appendChild(el('div', 'player-chan-num', fmtNumber(num)));
    topBar.appendChild(channelLogoNode(app, this.channel, 'player-chan-logo'));

    var chanInfo = el('div', 'player-chan-info');
    chanInfo.appendChild(el('div', 'player-chan-name', Util.channelDisplayName(this.channel)));
    var subParts = [];
    var gName = channelGroupName(app, this.channel);
    if (gName) subParts.push(gName);
    subParts.push(Util.channelIsRadio(this.channel) ? 'Radio' : 'Live TV');
    chanInfo.appendChild(el('div', 'player-chan-sub', subParts.join(' · ')));

    // right-aligned play/pause toggle
    var ppBtn = el('button', 'player-pp-btn');
    ppBtn.setAttribute('aria-label', 'Play or pause');
    ppBtn.innerHTML = svgIcon('pause');
    ppBtn.addEventListener('click', function () { self.togglePlayPause(); });
    chanInfo.appendChild(ppBtn);
    topBar.appendChild(chanInfo);
    container.appendChild(topBar);

    this._ppBtn = ppBtn;

    var bottomBar = el('div', 'player-bar bottom');
    bottomBar.id = 'player-bottom';
    var row = el('div', 'row');
    var nowEl = el('div', 'player-now');
    nowEl.id = 'player-now';
    row.appendChild(nowEl);
    var nextEl = el('div', 'player-next');
    nextEl.id = 'player-next';
    row.appendChild(nextEl);
    bottomBar.appendChild(row);
    container.appendChild(bottomBar);

    var hint = el('div', 'player-hint', 'Press Back to return');
    hint.id = 'player-hint';
    container.appendChild(hint);

    this._video = video;
    this._loading = loading;
    this._errBox = errBox;
    this._topBar = topBar;
    this._bottomBar = bottomBar;
    this._nowEl = nowEl;
    this._nextEl = nextEl;
    this._hint = hint;

    var self = this;
    video.addEventListener('loadedmetadata', function () { loading.classList.add('hidden'); });
    video.addEventListener('playing', function () {
      loading.classList.add('hidden');
      errBox.classList.add('hidden');
      self._clearErrorHandler();
      self._setPausedButton(false);
      self._rearmBars();
    });
    video.addEventListener('pause', function () {
      self._setPausedButton(true);
    });
    video.addEventListener('error', function () {
      loading.classList.add('hidden');
      errBox.classList.remove('hidden');
      self._wireErrorButtons();
    });

    this._setBarsVisible(true);
    this._startPlayback();
    this._updateInfo();
  };

  PlayerScreen.prototype._wireErrorButtons = function () {
    var errBox = this._errBox;
    if (!errBox) return;
    if (errBox.dataset.wired === '1') return;
    errBox.dataset.wired = '1';

    var errBoxInner = qs(errBox, '.error-box');
    var actions = el('div', 'settings-actions');
    var retry = el('button', 'btn primary');
    retry.innerHTML = svgIcon('refresh') + '<span>Retry</span>';
    retry.addEventListener('click', function () { this.retry(); }.bind(this));
    retry.setAttribute('data-focus', '0');

    var back = el('button', 'btn ghost');
    back.innerHTML = svgIcon('back') + '<span>Back</span>';
    back.addEventListener('click', function () { this.app.back(); }.bind(this));
    back.setAttribute('data-focus', '1');

    actions.appendChild(retry);
    actions.appendChild(back);
    errBoxInner.appendChild(actions);

    var self = this;
    var buttons = qsa(actions, 'button');
    var state = { i: 0 };
    function apply() { buttons.forEach(function (b, i) { b.classList.toggle('focused', i === state.i); }); }
    apply();
    // Install the handler on the app (the global key router consults this),
    // NOT on the screen — a screen-local handler would be dead code.
    this.app._errorKeyHandler = function (key) {
      if (key === 'ArrowLeft' || key === 'ArrowUp') { state.i = (state.i - 1 + buttons.length) % buttons.length; apply(); return true; }
      if (key === 'ArrowRight' || key === 'ArrowDown') { state.i = (state.i + 1) % buttons.length; apply(); return true; }
      if (key === 'Enter' || key === ' ') { if (buttons[state.i]) buttons[state.i].click(); return true; }
      if (key === 'Escape' || key === 'Backspace') { self.app.back(); return true; }
      return false;
    };
  };

  PlayerScreen.prototype._clearErrorHandler = function () { this.app._errorKeyHandler = null; };

  PlayerScreen.prototype._setPausedButton = function (paused) {
    var btn = this._ppBtn;
    if (!btn) return;
    btn.innerHTML = svgIcon(paused ? 'play' : 'pause');
    btn.classList.toggle('is-paused', paused);
    btn.setAttribute('aria-label', paused ? 'Play' : 'Pause');
  };

  PlayerScreen.prototype.togglePlayPause = function () {
    var video = this._video;
    if (!video) return;
    if (video.paused || video.ended) {
      try { video.play().catch(function () {}); } catch (e) { }
    } else {
      try { video.pause(); } catch (e) { }
    }
  };

  PlayerScreen.prototype._startPlayback = function () {
    var url = this._streamUrl();
    if (!url) {
      this._errBox.classList.remove('hidden');
      this._loading.classList.add('hidden');
      this._wireErrorButtons();
      return;
    }
    var video = this._video;
    video.src = url;
    try { video.play().catch(function () {}); } catch (e) { }
  };

  PlayerScreen.prototype.retry = function () {
    this._errBox.classList.add('hidden');
    this._loading.classList.remove('hidden');
    this._startPlayback();
  };

  PlayerScreen.prototype._setBarsVisible = function (visible) {
    [this._topBar, this._bottomBar].forEach(function (bar) {
      if (bar) bar.classList.toggle('hidden', !visible);
    });
    if (this._hint) this._hint.style.opacity = visible ? '0.85' : '0';
  };

  PlayerScreen.prototype._startHideTimer = function () {
    clearTimeout(this._barsTimeout);
    var self = this;
    this._barsTimeout = setTimeout(function () { self._setBarsVisible(false); }, 6000);
  };

  PlayerScreen.prototype._rearmBars = function () { this._startHideTimer(); };

  PlayerScreen.prototype.refresh = function (app) {
    if (app.state.screen !== 'player') return;
    this._nowMs = Date.now();
    this._updateInfo();
  };

  PlayerScreen.prototype._updateInfo = function () {
    this._nowMs = Date.now();
    var info = this._nowInfo();
    var nowEl = this._nowEl;
    var now = this._nowMs;

    if (info.current) {
      var pct = Math.round(Epg.progress(info.current, now) * 100);
      nowEl.innerHTML =
        '<div class="p-label">On now</div>' +
        '<div class="p-title">' + escapeHtml(info.current.title || '—') + '</div>' +
        '<div class="progress-track"><div class="progress-fill" style="width:' + pct + '%"></div></div>' +
        '<div class="p-meta"><span>' + Util.fmtClock(info.current.startMs) + ' – ' + Util.fmtClock(info.current.endMs) + '</span>' +
        (info.current.subtitle ? '<span>' + escapeHtml(info.current.subtitle) + '</span>' : '') + '</div>';
    } else if (info.next) {
      nowEl.innerHTML =
        '<div class="p-label">On next</div>' +
        '<div class="p-title">' + escapeHtml(info.next.title || '—') + '</div>' +
        '<div class="p-meta"><span>starts ' + Util.fmtClock(info.next.startMs) + ' · ' + Util.fmtRelative(info.next.startMs, now) + '</span></div>';
    } else {
      nowEl.innerHTML = '<div class="p-label">Details</div><div class="p-title">' + (Util.channelIsRadio(this.channel) ? 'Radio stream' : 'Live TV') + '</div>';
    }

    var nextEl = this._nextEl;
    if (info.current && info.next) {
      nextEl.innerHTML =
        '<div class="p-label">Up next</div>' +
        '<div class="p-title">' + escapeHtml(info.next.title || '—') + '</div>' +
        '<div class="p-meta">' + Util.fmtClock(info.next.startMs) + '</div>';
    } else if (info.next) {
      nextEl.innerHTML =
        '<div class="p-label">Up next</div>' +
        '<div class="p-title">' + escapeHtml(info.next.title || '—') + '</div>' +
        '<div class="p-meta">' + Util.fmtClock(info.next.startMs) + '</div>';
    } else {
      nextEl.innerHTML = '';
    }
  };

  PlayerScreen.prototype.onKey = function (key, app, ev) {
    if (key === 'Escape' || key === 'Backspace') {
      app.back();
      return true;
    }
    clearTimeout(this._barsTimeout);
    this._setBarsVisible(true);
    this._startHideTimer();
    if (key === ' ') {
      // the error overlay (if shown) handles its own keys first
      if (this.app._errorKeyHandler) return true;
      this.togglePlayPause();
    }
    return true;
  };

  PlayerScreen.prototype.onLeave = function () {
    clearTimeout(this._barsTimeout);
    this.app.state.playingChannelId = null;
    var video = this._video;
    if (video) {
      try { video.pause(); } catch (e) {}
      video.removeAttribute('src');
      try { video.load(); } catch (e) {}
    }
  };

  /* ---------------- settings screen ---------------- */

  function SettingsScreen(app) {
    this.app = app;
    var s = app.state.settings;
    this.state = {
      playlistSource: s.playlistSource || 'api',
      serverUrl: s.serverUrl,
      username: s.username,
      password: s.password,
      playlistUrl: s.playlistUrl || '',
      epgUrl: s.epgUrl || '',
      epgSource: s.epgSource,
      epgProfile: s.epgProfile,
      gridDays: s.gridDays,
      refreshSeconds: s.refreshSeconds,
      focusIndex: 0,
      mode: 'row', // 'row' | 'input'
      status: '',
      statusKind: ''
    };
    this._dirty = false;
    this._rows = [];
  }

  SettingsScreen.prototype._visibleRows = function () {
    var source = this.state.playlistSource || 'api';
    var rows = ['playlistSource'];
    if (source === 'api') {
      rows.push('serverUrl', 'username', 'password', 'epgSource');
      if (this.state.epgSource === 'xmltv') rows.push('epgProfile');
    } else if (source === 'xtreme') {
      rows.push('serverUrl', 'username', 'password');
    } else if (source === 'm3u') {
      rows.push('playlistUrl', 'epgUrl');
    }
    rows.push('gridDays', 'refreshSeconds');
    return rows;
  };

  SettingsScreen.prototype.enter = function () {
    this.render();
  };

  SettingsScreen.prototype.render = function () {
    var app = this.app;
    var container = qs(app.rootEl, '#screen');
    container.innerHTML = '';
    container.className = 'screen';

    var header = renderHeader(app, {
      subtitle: 'Connection & data',
      rightButtons: [
        { id: 'back', label: 'Back', icon: 'back', onClick: function () { app.back(); } }
      ]
    });
    container.appendChild(header.header);

    this._rows = this._visibleRows();

    var wrap = el('div', 'settings-wrap');
    container.appendChild(wrap);

    var card = el('div', 'settings-card');
    wrap.appendChild(card);

    var self = this;

    function fieldRow(field, label, buildNode) {
      var row = el('div', 'field-row');
      row.setAttribute('tabindex', '-1');
      row.setAttribute('data-field', field);
      row.appendChild(el('div', 'field-label', label));
      row.appendChild(buildNode());
      card.appendChild(row);
      return row;
    }

    function inputRow(field, label, placeholder, isPassword, type) {
      fieldRow(field, label, function () {
        var input = el('input', 'field-input');
        input.type = isPassword ? 'password' : (type || 'text');
        input.placeholder = placeholder;
        input.value = self._valueFor(field);
        input.autocomplete = 'off';
        input.spellcheck = false;
        input.addEventListener('input', function () {
          self.state[field] = input.value;
          self._dirty = true;
        });
        input.addEventListener('keydown', function (ev) {
          if (ev.key === 'Enter') {
            ev.preventDefault();
            input.blur();
            var fieldIdx = self._rows.indexOf(field);
            if (fieldIdx >= 0 && fieldIdx < self._rows.length - 1) {
              self.state.focusIndex = fieldIdx + 1;
            } else {
              self.state.focusIndex = self._rows.length - 1;
            }
            self.state.mode = 'row';
            self.render();
          } else if (ev.key === 'Escape') {
            ev.preventDefault();
            input.blur();
            self.state.mode = 'row';
            self.render();
          }
        });
        input.addEventListener('focus', function () { self.state.mode = 'input'; });
        input.addEventListener('blur', function () {
          if (self.state.mode === 'input') self.state.mode = 'row';
        });
        return input;
      });
    }

    function segmentedRow(field, label, options, current) {
      fieldRow(field, label, function () {
        var holder = el('div');
        holder.style.display = 'flex';
        holder.style.gap = '10px';
        holder.style.flexWrap = 'wrap';
        options.forEach(function (opt) {
          var btn = el('button', 'btn small' + (String(current) === String(opt.value) ? ' primary' : ''));
          btn.innerHTML = '<span>' + escapeHtml(opt.label) + '</span>';
          btn.setAttribute('data-value', String(opt.value));
          btn.addEventListener('click', function (ev) {
            ev.preventDefault();
            self.state[field] = opt.value;
            self._dirty = true;
            self.render();
          });
          holder.appendChild(btn);
        });
        return holder;
      });
    }

    segmentedRow('playlistSource', 'Playlist source', [
      { value: 'api', label: 'Dispatcharr API' },
      { value: 'xtreme', label: 'XTREME Codes' },
      { value: 'm3u', label: 'M3U playlist' }
    ], this.state.playlistSource);

    if (this.state.playlistSource === 'api') {
      inputRow('serverUrl', 'Server URL', 'http://192.168.1.10:9191', false, 'url');
      inputRow('username', 'Username', 'username', false, 'text');
      inputRow('password', 'Password', '••••••••', true, 'text');

      segmentedRow('epgSource', 'EPG source', [
        { value: 'api', label: 'API (recommended)' },
        { value: 'xmltv', label: 'XMLTV profile' }
      ], this.state.epgSource);

      if (this.state.epgSource === 'xmltv') {
        inputRow('epgProfile', 'XMLTV profile', 'channel profile name', false, 'text');
      }
    } else if (this.state.playlistSource === 'xtreme') {
      inputRow('serverUrl', 'Server URL', 'http://192.168.1.10:9191', false, 'url');
      inputRow('username', 'Username', 'XC username (Users table)', false, 'text');
      inputRow('password', 'Password', 'XC password', true, 'text');
    } else {
      inputRow('playlistUrl', 'Playlist URL', 'http://192.168.1.10:9191/output/m3u', false, 'url');
      inputRow('epgUrl', 'XMLTV EPG URL (optional)', 'auto-derived from the playlist URL', false, 'url');
    }

    segmentedRow('gridDays', 'Guide window', [
      { value: 1, label: '1 day' },
      { value: 2, label: '2 days' },
      { value: 3, label: '3 days' }
    ], Number(this.state.gridDays));

    segmentedRow('refreshSeconds', 'Refresh', [
      { value: 300, label: '5 min' },
      { value: 600, label: '10 min' },
      { value: 1800, label: '30 min' }
    ], Number(this.state.refreshSeconds));

    var status = el('div', 'settings-status' + (this.state.statusKind ? ' ' + this.state.statusKind : ''));
    status.textContent = this.state.status;
    if (this.state.status) card.appendChild(status);

    var actions = el('div', 'settings-actions');

    var btnTest = el('button', 'btn ghost');
    btnTest.innerHTML = svgIcon('refresh') + '<span>Test connection</span>';
    btnTest.addEventListener('click', function () { self._test(); });

    var btnSave = el('button', 'btn primary');
    btnSave.innerHTML = svgIcon('check') + '<span>Save &amp; use</span>';
    btnSave.addEventListener('click', function () { self._saveAndClose(app); });

    var btnCancel = el('button', 'btn ghost');
    btnCancel.innerHTML = svgIcon('back') + '<span>Cancel</span>';
    btnCancel.addEventListener('click', function () { app.back(); });

    actions.appendChild(btnTest);
    actions.appendChild(btnSave);
    actions.appendChild(btnCancel);
    card.appendChild(actions);

    var helpText;
    if (this.state.playlistSource === 'xtreme') {
      helpText = 'XTREME Codes mode: channels and the EPG come from this server\'s Xtream-style endpoints ' +
        '(player_api.php + xmltv.php). Credentials are the XC username/password from the Dispatcharr Users table. ' +
        'The TV must reach the server over your LAN; XC access is typically allowed by the network access setting for "XC API".';
    } else if (this.state.playlistSource === 'm3u') {
      helpText = 'M3U mode: channels come from the playlist URL itself — stream URLs are used as written. ' +
        'EPG comes from the playlist\'s advertised x-tvg-url, your EPG URL override, or <server>/output/epg. ' +
        'No credentials are stored beyond the URLs above.';
    } else {
      helpText = 'The TV must reach the Dispatcharr server over your LAN. For live playback, Dispatcharr\'s network access setting for "STREAMS" must allow this TV\'s address range. ' +
        'EPG data is pulled with your credentials (JWT). The XMLTV fallback uses a public channel profile and does not send your credentials. ' +
        'Credentials are stored locally in this app only.';
    }
    var help = el('div', 'settings-help', helpText);
    wrap.appendChild(help);

    this._statusEl = status;
    this._card = card;

    var rows = qsa(card, '.field-row');
    if (rows.length) {
      var idx = Math.min(Math.max(0, this.state.focusIndex), rows.length - 1);
      idx = Math.max(0, idx);
      this.state.focusIndex = idx;
      rows.forEach(function (r, i) { r.classList.toggle('focused', i === idx); });
    }
  };

  SettingsScreen.prototype._valueFor = function (field) {
    switch (field) {
      case 'serverUrl': return this.state.serverUrl;
      case 'username': return this.state.username;
      case 'password': return this.state.password;
      case 'playlistUrl': return this.state.playlistUrl;
      case 'epgUrl': return this.state.epgUrl;
      case 'epgProfile': return this.state.epgProfile;
      default: return '';
    }
  };

  SettingsScreen.prototype._draftSettings = function () {
    return {
      playlistSource: this.state.playlistSource || 'api',
      serverUrl: this.state.serverUrl,
      username: this.state.username,
      password: this.state.password,
      playlistUrl: this.state.playlistUrl,
      epgUrl: this.state.epgUrl,
      epgSource: this.state.epgSource,
      epgProfile: this.state.epgProfile,
      gridPrevHours: this.app.state.settings.gridPrevHours,
      gridDays: this.state.gridDays,
      refreshSeconds: this.state.refreshSeconds
    };
  };

  SettingsScreen.prototype._updateStatus = function () {
    if (!this._statusEl) return;
    this._statusEl.textContent = this.state.status || '';
    this._statusEl.className = 'settings-status' + (this.state.statusKind ? ' ' + this.state.statusKind : '');
  };

  SettingsScreen.prototype._test = function () {
    var app = this.app;
    var self = this;
    this.state.statusKind = '';
    this.state.status = 'Testing connection…';
    this._updateStatus();
    var draft = this._draftSettings();
    var source = draft.playlistSource || 'api';
    var client = (this.app.createClient ? this.app.createClient(draft, app.settingsModule) : new DispatcharrClient(draft, app.settingsModule));
    var test;
    if (source === 'm3u') {
      test = function () {
        return client.listChannels().then(function (channels) {
          return { mode: 'M3U playlist', count: channels.length };
        });
      };
    } else if (source === 'xtreme') {
      test = function () {
        return client.ensureToken().then(function () { return client.listChannels(); }).then(function (channels) {
          return { mode: 'XTREME Codes', count: channels.length };
        });
      };
    } else if (draft.epgSource === 'xmltv') {
      // XMLTV fallback needs no JWT — fetch the profile (and report channel count from it)
      test = function () {
        var profile = (draft.epgProfile || '').trim();
        if (!profile) return Promise.reject(new Error('Enter the XMLTV profile name first.'));
        return client.fetchXmlTv(profile, draft.gridDays).then(function (xml) {
          var count = (String(xml).match(/<programme /g) || []).length;
          return { mode: 'XMLTV profile "' + profile + '"', count: count, parsed: true };
        });
      };
    } else {
      test = function () {
        return client.ensureToken().then(function () { return client.listChannels(); }).then(function (channels) {
          return { mode: 'API', count: channels.length, parsed: false };
        });
      };
    }
    // fall through to the shared success path
    Promise.resolve()
      .then(test)
      .then(function (result) {
        self.state.statusKind = 'ok';
        var detail = (result.mode === 'API' || result.mode === 'XTREME Codes' || result.mode === 'M3U playlist') ? (result.count + ' channels') : ('EPG loaded (' + result.count + ' programmes)');
        self.state.status = 'Connected — ' + result.mode + ', ' + detail + '.';
        self._updateStatus();
      })
      .catch(function (err) {
        self.state.statusKind = 'err';
        self.state.status = 'Test failed: ' + (err && err.message ? err.message : String(err));
        self._updateStatus();
      });
  };

  SettingsScreen.prototype._saveAndClose = function (app) {
    var draft = this._draftSettings();
    var source = draft.playlistSource || 'api';
    var errMsg = null;
    if (source === 'm3u') {
      if (!String(draft.playlistUrl || '').trim() || !/^https?:\/\//i.test(String(draft.playlistUrl || '').trim())) {
        errMsg = 'Enter a valid playlist URL (e.g. http://192.168.1.10:9191/output/m3u).';
      }
    } else if (source === 'xtreme') {
      if (!draft.serverUrl || !/^https?:\/\//i.test(draft.serverUrl)) {
        errMsg = 'Enter a valid server URL (e.g. http://192.168.1.10:9191).';
      } else if (!String(draft.username || '').trim()) {
        errMsg = 'Enter the XTREME username and password.';
      } else if (!String(draft.password || '')) {
        errMsg = 'Enter the XTREME username and password.';
      }
    } else {
      if (!draft.serverUrl || !/^https?:\/\//i.test(draft.serverUrl)) {
        errMsg = 'Enter a valid server URL (e.g. http://192.168.1.10:9191).';
      }
      if (!errMsg && !/^\s*\S+\s*$/.test(draft.username)) {
        errMsg = 'Enter the Dispatcharr username and password.';
      }
    }
    if (errMsg) {
      this.state.statusKind = 'err';
      this.state.status = errMsg;
      this._updateStatus();
      return;
    }
    var saved = app.settingsModule.save(draft);
    app.state.settings = saved;
    app.client = app.createClient ? app.createClient(saved, app.settingsModule) : new DispatcharrClient(saved, app.settingsModule);
    app.settingsModule.clearToken();
    this.state.statusKind = 'ok';
    this.state.status = 'Saved. Reloading…';
    this._updateStatus();
    app.reloadAndRender();
  };

  SettingsScreen.prototype.onKey = function (key, app, ev) {
    if (this.state.mode === 'input') {
      if (key === 'Escape') {
        ev.preventDefault();
        this.state.mode = 'row';
        this.render();
        return true;
      }
      return false;
    }

    var rows = qsa(this._card, '.field-row');
    if (!rows.length) return false;

    if (key === 'ArrowDown' || key === 'ArrowUp') {
      var dir = key === 'ArrowDown' ? 1 : -1;
      var next = Math.min(Math.max(0, this.state.focusIndex + dir), rows.length - 1);
      this.state.focusIndex = next;
      this.render();
      return true;
    }

    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      var row = rows[this.state.focusIndex];
      if (!row) return false;
      var buttons = qsa(row, 'button');
      if (buttons.length > 1) {
        var current = buttons.findIndex(function (b) { return b.classList.contains('primary'); });
        if (current < 0) current = 0;
        var nextIdx = (current + (key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
        if (buttons[nextIdx]) buttons[nextIdx].click();
        return true;
      }
      // action buttons in footer row
      var actions = qsa(this._card, '.settings-actions button');
      return false;
    }

    if (key === 'Enter' || key === ' ') {
      var row2 = rows[this.state.focusIndex];
      if (!row2) return false;
      var field = row2.getAttribute('data-field');
      if (field === 'playlistSource' || field === 'epgSource' || field === 'gridDays' || field === 'refreshSeconds') {
        var buttons = qsa(row2, 'button');
        if (buttons.length) { buttons[0].click(); return true; }
      }
      var input = row2.querySelector('input');
      if (input) {
        this.state.mode = 'input';
        setTimeout(function () { try { input.focus(); } catch (e) {} }, 0);
        return true;
      }
      return false;
    }

    if (key === 'Escape' || key === 'Backspace') {
      app.back();
      return true;
    }

    return false;
  };

  /* ---------------- shared helpers ---------------- */

  function guideSubtitle(app, inWindow) {
    if (!inWindow.length) return 'No EPG';
    var cur = Epg.programAt(inWindow, app.state.nowMs);
    if (cur) return 'On now: ' + (cur.title || '—');
    return 'Next: ' + (inWindow[0].title || '—');
  }

  function channelSummary(app) {
    var n = app.state.channels.length;
    var withEpg = app.state.channels.filter(function (c) { return Util.channelHasEpg(c); }).length;
    return n + ' channels · ' + withEpg + ' with EPG';
  }

  function channelGroupName(app, channel) {
    if (!channel) return null;
    if (channel.groupName) return channel.groupName;
    if (channel.channel_group_id == null) return null;
    return app.state.groups[String(channel.channel_group_id)] || null;
  }

  function channelLogoNode(app, channel, className) {
    var node = el('img', className || 'chan-logo');
    node.alt = '';
    node.loading = 'lazy';
    var logoId = channel.effective_logo_id != null ? channel.effective_logo_id : channel.logo_id;
    var logo = logoId != null ? app.state.logos[logoId] : null;
    var src = null;
    if (channel.logoUrl) src = channel.logoUrl;
    else if (logo && logo.cache_url) src = logo.cache_url;
    else if (logoId != null && app.client) src = app.client.logoUrlFor(logoId);
    if (src) {
      var handled = false;
      node.addEventListener('error', function () {
        if (handled) return;
        handled = true;
        var initials = el('div', (className || 'chan-logo') + ' no-logo initials');
        initials.textContent = initialsOf(Util.channelDisplayName(channel));
        if (node.parentNode) node.parentNode.replaceChild(initials, node);
      });
      node.src = src;
      return node;
    }
    var initials = el('div', (className || 'chan-logo') + ' no-logo initials');
    initials.textContent = initialsOf(Util.channelDisplayName(channel));
    return initials;
  }

  function initialsOf(name) {
    var parts = String(name).split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }

  function nowLine(app, channel) {
    var line = el('div', 'chan-now');
    var tvgId = Util.channelTvgId(channel);
    var programs = tvgId ? (app.state.programMap.get(tvgId) || []) : [];
    var now = app.state.nowMs;
    var current = programs.length ? Epg.programAt(programs, now) : null;
    var next = current ? null : (programs.length ? Epg.nextProgram(programs, now) : null);

    if (current) {
      line.appendChild(el('span', 'live-dot'));
      line.appendChild(el('span', 'now-label', 'Now'));
      line.appendChild(el('span', null, current.title || '—'));
    } else if (next) {
      line.appendChild(el('span', 'now-label', 'Next'));
      line.appendChild(el('span', null, (next.title || '—') + ' · ' + Util.fmtRelative(next.startMs, now)));
    } else if (tvgId) {
      line.appendChild(el('span', 'now-label', 'EPG'));
      line.appendChild(el('span', null, 'No programmes in window'));
    } else {
      line.appendChild(el('span', 'now-label', Util.channelIsRadio(channel) ? 'Radio' : 'EPG'));
      line.appendChild(el('span', null, Util.channelIsRadio(channel) ? 'Radio channel' : 'No EPG'));
    }
    return line;
  }

  /* ---------------- exports ---------------- */

  root.WebosIptvScreens = {
    renderHeader: renderHeader,
    renderLoading: renderLoading,
    renderError: renderError,
    toast: toast,
    ChannelsScreen: ChannelsScreen,
    GuideScreen: GuideScreen,
    PlayerScreen: PlayerScreen,
    SettingsScreen: SettingsScreen,
    escapeHtml: escapeHtml
  };
})(typeof self !== 'undefined' ? self : globalThis);
