/*
 * XMLTV (XMLTV EPG) parser — browser-only (uses DOMParser).
 * Returns normalized programs with tvgId/title/start Ms/endMs.
 */
(function (root) {
  'use strict';

  function parseXmlTv(xmlText) {
    var programs = [];
    var error = null;
    if (!xmlText || !String(xmlText).trim()) return { programs: [], error: 'Empty EPG document.' };
    var doc;
    try {
      var parser = new DOMParser();
      doc = parser.parseFromString(String(xmlText), 'text/xml');
    } catch (e) {
      return { programs: [], error: 'Could not parse EPG XML: ' + e.message };
    }
    if (!doc || doc.getElementsByTagName('parsererror').length) {
      return { programs: [], error: 'Could not parse EPG XML.' };
    }
    var nodes = doc.getElementsByTagName('programme');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var start = WebosIptvUtil.parseXmlTime(el.getAttribute('start'));
      var end = WebosIptvUtil.parseXmlTime(el.getAttribute('stop'));
      if (start == null || end == null || end <= start) continue;
      var tvgId = el.getAttribute('channel');
      if (!tvgId) continue;
      var title = '';
      var subtitle = '';
      var description = '';
      var children = el.getElementsByTagName('*');
      for (var j = 0; j < children.length; j++) {
        var child = children[j];
        var name = child.tagName.toLowerCase();
        if (name === 'title' && !title) title = child.textContent.trim();
        else if (name === 'sub-title' && !subtitle) subtitle = child.textContent.trim();
        else if (name === 'desc' && !description) description = child.textContent.trim();
      }
      var raw = {
        start_time: start, // already epoch ms
        end_time: end,
        title: title,
        sub_title: subtitle || '',
        description: description || '',
        tvg_id: tvgId
      };
      programs.push(raw);
    }
    programs.sort(function (a, b) { return a.start_time - b.start_time; });
    return { programs: programs, error: null };
  }

  root.WebosIptvXmlTv = { parseXmlTv: parseXmlTv };
})(typeof self !== 'undefined' ? self : this);
