# webos-IPTV-player-native

Native LG webOS TV build of the IPTV player (react-native-webos). See the web app
(`webos-IPTV-player`) for the design reference — the two share identical data
logic, playlist sources and app name.

## Status

Early scaffold (v1.0.0-dev). The native app reusing the web app's pure logic
(playlist sources, EPG normalization, settings). Guide/player/grid screens are
being ported from the web app; everything is untested on a TV until it is.

## Layout

- `webos/` — webOS manifest + icons (same app family, distinct id)
- `src/App.js` — entry point (channels, player)
- `src/lib/` — vendored from the web app: pure, node-testable logic
  (util, epg, playlist, settings, xtream, m3u, XMLTV)

## Build (Linux/macOS/WSL — not native Windows)

```sh
npm install
npm test
npm run package        # builds dist/com.local.webos-iptv-player.native_<version>_arm.ipk
ares-install --device <tv> build/webos/com.local.webos-iptv-player.native_1.0.0_arm.ipk
```

App id: `com.local.webos-iptv-player.native` (distinct from the web app, installed
in parallel).
