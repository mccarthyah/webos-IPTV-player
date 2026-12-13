/*
 * Native data loading — wires the 3 playlist sources together.
 * No UI; returns { channels, groups, error } and throws on failure.
 * Pure logic lives in ./playlist.js, ./xtream.js, ./m3u.js, ./settings.js.
 */
(function (root, factory) {
  var api = factory(
    (typeof module !== 'undefined' && module.exports) ? require('./util.js') : null,
    (typeof module !== 'undefined' && module.exports) ? require('./settings.js') : null,
    (typeof module !== 'undefined' && module.exports) ? require('./xtream.js') : null,
    (typeof module !== 'undefined' && module.exports) ? require('./m3u.js') : null,
    (typeof module !== 'undefined' && module.exports) ? require('./xmlparser.js') : null
  );
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; }
  if (typeof root !== 'undefined') { root.WebosIptvData = api; }
})(typeof self !== 'undefined' ? self : globalThis, function (util, settings, xtream, m3u, xmlparser) {
  'use strict';

  function makeClient(s) {
    var source = (s && s.playlistSource) || 'api';
    if (source === 'xtreme' && xtream) return new xtream(s, null);
    if (source === 'm3u' && m3u) return new m3u(s, null);
    return null; // the Dispatcharr API source needs JWT — see README
  }

  async function loadData(settings) {
    var client = makeClient(settings);
    if (!client) throw new Error('The native build currently ships the M3U and XTREME sources — the Dispatcharr JWT API source is not yet ported.');
    await client.ensureToken();
    var channels = await client.listChannels();
    var groupList = [];
    try { groupList = await client.listGroups(); } catch (e) { groupList = []; }
    var groups = {};
    (groupList || []).forEach(function (g) {
      if (g && g.id != null) groups[String(g.id)] = g.name || String(g.id);
    });
    return { channels: channels, groups: groups, client: client };
  }

  return {
    makeClient: makeClient,
    loadData: loadData,
    parseEpg: function (xmlText) { return xmlparser.parseXmlTv(xmlText).programs; }
  };
});
