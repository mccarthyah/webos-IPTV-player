# START HERE — native variant of the webOS IPTV player

> Hand-off for a fresh chat. Current state is "native scaffold — not TV-verified":
> it installs, boots, builds, and plays; the guide/settings/player are minimal.
> Read this before touching anything. The **web app at the repo root is the
> production build**; this `native/` folder is the native experiment.

## Where this lives
- Workspace repo: `/home/user/webos-IPTV-player` (web app - unchanged, do not edit it here)
- Native app: `/home/user/webos-IPTV-player/native/` - nested git repo (`.git` inside), ready to push to the `webos-IPTV-player-native` fork (see bottom).
- Web app repo: `git`/`npm` there = the web app. Native: `cd native`, then everything below.
- The web app's `native/` is gitignored in the web app repo.

## What it is
- `package.json`: name `webos-iptv-player-native`, version 1.0.0, React Native 0.88.1 +
  `react-native-webos-core` 0.2.1 (native webOS runtime, NOT a web app).
- `webos/appinfo.json`: app id `com.local.webos-iptv-player.native` (distinct from
  the web app - installed in parallel), type "native", icon + largeIcon from the web app.
- `src/App.js`: boot -> settings -> grid -> player shell (minimal).
- `src/lib/`: vendored pure logic from the web app, node-testable:
  - `util.js`, `epg.js` — copied from the web app (unchanged)
  - `playlist.js`, `xtream.js`, `m3u.js` — copied from the web app; identical data logic/sources
  - `xmlparser.js` — native-safe XMLTV parser (Hermes has no DOMParser)
  - `settings.js` — AsyncStorage-backed settings with identical normalization/defaults
  - `data.js` — source loader: Xtream Codes + M3U (Dispatcharr API / JWT is not ported yet)
- Tests: `native/tests/shared-logic.test.js` — node-test runner, 5/5 green
  (`cd native && npm test`).
- Build: `cd native && npm install && npm run package`
  -> `build/webos/com.local.webos-iptv-player.native_1.0.0_arm.ipk` (verified)

## Supported sources today
- **XTREME Codes** — player_api.php + xmltv.php, played from /live/<user>/<pass>/<id>.ts
- **M3U playlist** — any M3U URL (stream URLs used verbatim), EPG from advertised x-tvg-url /
  explicit epgUrl / origin/output/epg
- Dispatcharr API (JWT): NOT ported — settings shows an honest notice; the native build is for Xtream/M3U.

## Current UI state (honest)
- Settings screen: source picker (Xtream | M3U) + fields + Load (no persistence of
  epgProfile/gridDays/refreshSeconds beyond browser-set defaults).
- Grid screen: flat list of channels with numbers and groups (no search, no favorites).
- Player: <Video> with live src, play/pause, back. No event subtitles in the UI.
- The web app's CSS focus/remote navigation is NOT ported yet — the runtime's spatial
  focus + useTVEventHandler cover the basics.

## What to do next (roughly in order)
1. Install on the C1, verify boot + grid + playback (ares-install --device tv <ipk>).
2. Ports, in order: settings screen (full Xtream/M3U form + error path), grid/guide,
   player with now-bar, then remote navigation polish.
3. Reuse the web app's logic (`npm test` + the web app's tests stay green as reference).
4. Add the Dispatcharr JWT API source if you want it.
5. Keep the web app untouched; this folder stays self-contained.

## Pushing to the fork
- Remote is named `fork` -> https://github.com/mccarthyah/webos-IPTV-player-native.git
- `git push -u fork main` — pushes `native/`'s branch as the fork's main (repo root IS
  native/'s contents). The Arena sandbox cannot push there (403), so push from a
  machine with access.
- The web app is NOT part of the fork. Do not commit `native/` into the web app repo's history.

## Known issues / watchlist
- `react-native-webos-core` 0.2.1 is days old; APIs may drift. Pin the version in
  native/package.json.
- The build needs Linux/macOS/WSL (not native Windows PowerShell); Hermes compile needs
  the webos toolchain, which npm install handles.
- IPK is an `arm` artifact; only the C1-class target is tested.
