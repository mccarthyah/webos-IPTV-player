#!/usr/bin/env node
/*
 * build.js — validate the app and package it as a webOS .ipk.
 *
 * The packaged .ipk is an ar archive (debian-binary + control.tar.gz +
 * data.tar.gz) — the same layout that LG's ares CLI produces with
 * `ares-package`, and the format the webOS 5.x installer requires.
 *
 * Usage:
 *   node scripts/build.js            # validate + build dist/com.local.webos-iptv-player-<version>.ipk
 *   node scripts/build.js --check    # validate only, no archive
 *
 * Prefer `ares-package .` when the @webos-tools/cli package is installed;
 * this script is the zero-dependency equivalent so the build works anywhere.
 */
'use strict';

var fs = require('fs');
var path = require('path');
var cp = require('child_process');

var ROOT = path.join(__dirname, '..');
var APPINFO_PATH = path.join(ROOT, 'appinfo.json');
var DIST = path.join(ROOT, 'dist');

var APP_FILES = ['appinfo.json', 'index.html', 'css', 'js', 'assets'];

var failures = [];

function fail(msg) { failures.push(msg); console.error('  ✗ ' + msg); }
function ok(msg) { console.log('  ✓ ' + msg); }

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

/* ---------------- validation ---------------- */

function validateAppinfo(info) {
  ok('appinfo.json parses');

  var mandatory = ['id', 'title', 'type', 'main', 'icon', 'version'];
  for (var i = 0; i < mandatory.length; i++) {
    if (info[mandatory[i]] == null || String(info[mandatory[i]]).trim() === '') {
      fail('appinfo.json missing mandatory field: ' + mandatory[i]);
    }
  }

  if (info.id && !/^[a-z][a-z0-9]*(\.[a-z0-9][a-z0-9-]*)+$/.test(info.id)) {
    fail('appinfo.json "id" must be reverse-DNS style (e.g. com.example.app), got: ' + info.id);
  } else if (info.id) {
    ok('id is reverse-DNS: ' + info.id);
  }

  if (info.type && info.type !== 'web') {
    fail('webOS IPK type must be "web" (got: ' + info.type + ')');
  } else if (info.type) {
    ok('type: web');
  }

  if (info.version && !/^\d+(\.\d+){0,2}(-[0-9A-Za-z.-]+)?$/.test(info.version)) {
    fail('appinfo.json "version" must look like a semver-ish number, got: ' + info.version);
  } else if (info.version) {
    ok('version: ' + info.version);
  }

  if (info.main) {
    var mainPath = path.join(ROOT, info.main);
    if (!fs.existsSync(mainPath)) fail('main file not found: ' + info.main);
    else ok('main exists: ' + info.main);
  }

  if (info.icon) {
    var iconPath = path.join(ROOT, info.icon);
    if (!fs.existsSync(iconPath)) fail('icon file not found: ' + info.icon);
    else ok('icon exists: ' + info.icon);
  }

  if (info.largeIcon && !fs.existsSync(path.join(ROOT, info.largeIcon))) {
    fail('largeIcon file not found: ' + info.largeIcon);
  }

  if (info.requiredACG && Array.isArray(info.requiredACG)) {
    if (info.requiredACG.length === 0) {
      ok('requiredACG: [] (none requested — safe for a LAN app)');
    }
  }

  return failures.length === 0;
}

function validateAppFiles() {
  for (var i = 0; i < APP_FILES.length; i++) {
    if (!fs.existsSync(path.join(ROOT, APP_FILES[i]))) {
      fail('required file missing from the app: ' + APP_FILES[i]);
    }
  }
  if (failures.length === 0) ok('all required app files present');
}

/* ---------------- packaging ---------------- */

function build(info) {
  var appId = info.id;
  var version = info.version;
  var outPath = path.join(DIST, appId + '_' + version + '_all.ipk');

  if (!fs.existsSync(DIST)) fs.mkdirSync(DIST, { recursive: true });
  if (fs.existsSync(outPath)) fs.unlinkSync(outPath);

  // Pack in ar-archive format (debian-binary + control.tar.gz + data.tar.gz)
  // via the python3 packager — the format LG's on-device installer requires.
  var helper = path.join(__dirname, 'make_ipk.py');
  cp.execFileSync('python3', [helper, ROOT, DIST], { stdio: ['ignore', 'ignore', 'inherit'] });

  if (!fs.existsSync(outPath)) {
    console.error('✗ packager did not produce ' + outPath);
    process.exit(1);
  }

  var kb = Math.round(fs.statSync(outPath).size / 1024);
  ok('built ' + path.relative(ROOT, outPath) + ' (' + kb + ' KB)');
  console.log('\nInstall on a webOS TV:\n');
  console.log('  ares-install --device <tv> ' + path.relative(ROOT, outPath));
  console.log('  (or SCP to the TV and run the luna-send-pub install command from the README)');
  console.log('\nNote: webOS 5.x rejects ZIP-format IPKs; the installer wants the ar format above.');
}

/* ---------------- main ---------------- */

function main() {
  var args = process.argv.slice(2);
  var checkOnly = args.indexOf('--check') >= 0;

  console.log('Validating ' + APPINFO_PATH + '\n');

  var info;
  try {
    info = readJson(APPINFO_PATH);
  } catch (e) {
    fail('appinfo.json is not valid JSON: ' + e.message);
    process.exit(1);
  }

  validateAppinfo(info);
  validateAppFiles();

  if (failures.length) {
    console.error('\n✗ ' + failures.length + ' problem(s) found — not building');
    process.exit(1);
  }

  if (checkOnly) {
    console.log('\nValidation passed (--check).');
    return;
  }

  build(info);
  console.log('\nBuild complete.');
}

main();
