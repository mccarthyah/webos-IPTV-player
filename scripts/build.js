#!/usr/bin/env node
/*
 * build.js — validate the app and package it as a webOS .ipk.
 *
 * The packaged archive is a ZIP of the app files at the archive root
 * (appinfo.json, index.html, css/, js/, assets/) — the same layout that
 * LG's ares CLI produces with `ares-package`.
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
  var id = info.id;
  var version = info.version;
  var outName = id.replace(/\./g, '-') + '-' + version + '.ipk';
  var outPath = path.join(DIST, outName);

  if (!fs.existsSync(DIST)) fs.mkdirSync(DIST, { recursive: true });
  if (fs.existsSync(outPath)) fs.unlinkSync(outPath);

  // stage a clean copy of only the app files
  var staging = fs.mkdtempSync(path.join(DIST, '.staging-'));
  try {
    copyTree(path.join(ROOT, 'appinfo.json'), path.join(staging, 'appinfo.json'));
    copyTree(path.join(ROOT, 'index.html'), path.join(staging, 'index.html'));
    for (var i = 0; i < APP_FILES.length; i++) {
      var rel = APP_FILES[i];
      var src = path.join(ROOT, rel);
      var dst = path.join(staging, rel);
      if (fs.statSync(src).isDirectory()) copyTree(src, dst);
      // individual files (appinfo.json, index.html) are handled above
    }

    // zip the staging contents to the .ipk (app files at the archive root)
    var hasZip = hasCommand('zip');
    if (hasZip) {
      cp.execFileSync('zip', ['-r', '-q', outPath, '.'], { cwd: staging, stdio: ['ignore', 'ignore', 'inherit'] });
    } else {
      var py = path.join(__dirname, '.zip_helper.py');
      cp.execFileSync('python3', [py, staging, outPath], { stdio: ['ignore', 'ignore', 'inherit'] });
    }

    var kb = Math.round(fs.statSync(outPath).size / 1024);
    ok('built ' + path.relative(ROOT, outPath) + ' (' + kb + ' KB)');
    console.log('\nInstall on a webOS TV:\n');
    console.log('  ares-install --device <tv> ' + path.relative(ROOT, outPath));
    console.log('  (or sideload: https://github.com/lge-introduction/ares-cli#installing)');
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

function hasCommand(cmd) {
  try { cp.execFileSync('which', [cmd], { stdio: ['ignore', 'ignore', 'ignore'] }); return true; }
  catch (e) { return false; }
}

function copyTree(src, dst) {
  var st = fs.statSync(src);
  if (st.isDirectory()) {
    if (!fs.existsSync(dst)) fs.mkdirSync(dst, { recursive: true });
    var entries = fs.readdirSync(src);
    for (var i = 0; i < entries.length; i++) {
      copyTree(path.join(src, entries[i]), path.join(dst, entries[i]));
    }
  } else {
    fs.copyFileSync(src, dst);
  }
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
