# webos-IPTV-player

A webOS (LG webOS TV) IPTV player that connects to your local IPTV server,
lists your channels, streams them, and pulls the EPG (guide / now-playing) data —
three playlist sources are supported, selectable in Settings:

- **Dispatcharr API** (default) — JWT-authenticated channel list, `/api/epg/grid/` EPG
  with an XMLTV profile fallback (`/output/epg/<profile>`)
- **XTREME Codes** — XC login (username + password on your Dispatcharr server): channels
  and the EPG come from `player_api.php` + `xmltv.php`, played from `/live/<user>/<pass>/<id>.ts`
- **M3U playlist** — channels parsed from an M3U playlist URL (e.g. `/output/m3u`),
  EPG from the playlist's advertised XMLTV URL (or an explicit one)

- **Channel browser** — grid of channels with logos, numbers, groups, and live now-playing info
- **Full EPG guide** — timeline with now/next program rows, hour ticks, and a now-line per channel
- **Playback** — `<video>` over the stream proxy (MPEG-TS) with on-screen
  play/pause controls (Space on the remote or the button), plus a live now/up-next bar
- **Manual refresh** — header button (or `R`) refreshes channels + EPG in place, no navigation
- **EPG failure banner** — if EPG data fails to load, a visible banner appears on the
  channels/guide screens (streams and channel data keep working)
- **Settings screen** — runtime source selection + credentials/URLs stored locally;
  Test connection checks each mode end to end

## How it works

```
Dispatcharr API (default):
channels ───► GET /api/channels/channels/          (Bearer token)
groups   ───► GET /api/channels/groups/            (Bearer token)
logos    ───► GET /api/channels/logos/?ids=...      (Bearer token)
EPG      ───► GET /api/epg/grid/                    (Bearer token)   ┐ default
          ───► GET /output/epg/<profile>           (no auth)        ┘ XMLTV fallback
playback ───► GET /proxy/ts/stream/<uuid>          (direct <video src>)
auth     ───► POST /api/accounts/token/            (JWT + refresh)

XTREME Codes:
channels ───► GET /player_api.php?action=get_live_streams
categories ─► GET /player_api.php?action=get_live_categories
EPG      ───► GET /xmltv.php?username=&password=
playback ───► GET /live/<username>/<password>/<stream_id>.ts

M3U playlist:
channels ───► GET <playlistUrl>                    (plain M3U, no auth)
EPG      ───► GET <epgUrl>                          (XMLTV — advertised x-tvg-url, explicit override, or <origin>/output/epg)
playback ───► video src = the stream URL written in the playlist
```

**Playlist source, credentials and URLs are entered in the app on the settings screen
and stored in `localStorage` (`webos-iptv.settings.v1`). The JWT (Dispatcharr API mode
only) is stored separately (`webos-iptv.token.v1`) and never committed. They are
**never** hardcoded in the source or the build.

## Development

Requires Node.js (v18+, v22 recommended). No other dependencies are needed to run
the app itself — the only dev dependency is `jsdom`, used by the UI smoke test.

```bash
npm install          # install dev dependencies (jsdom)

npm test             # unit + API-client integration + headless UI smoke test
npm run test:unit    # app logic: util/epg/settings
npm run test:integration  # API client against a mock Dispatcharr server
npm run test:ui      # boots the real app in jsdom and walks settings → channels → guide → player
npm run build        # validate the manifest + package the .ipk
```

CI (`.github/workflows/ci.yml`) runs the full suite plus a build + IPK verification
on every push and PR.

To try the app in a browser (development only — the app targets webOS, so keyboard
navigation is easiest on a webOS TV):

```bash
npx http-server -p 8080 .
# then open http://localhost:8080/ in a browser
```

## Building (packaging as a webOS IPK)

This repository builds a webOS TV `.ipk` package:

```bash
npm run build        # validate appinfo.json + package into dist/
```

The build script validates the manifest (id is reverse-DNS, required fields present,
main/icon files exist, no ACG requested) and produces an **ar-archive** IPK —
`debian-binary` + `control.tar.gz` + `data.tar.gz` — the same layout LG's `ares-package`
creates and the format the webOS 5.x installer requires. It packs app files at
`/usr/palm/applications/<app-id>/...` with real timestamps (epoch-zero mtimes make the
on-device pkgverifier reject the package with "-5: ipk verified failed"). The output lands
in `dist/`, e.g. `dist/com.local.webos-iptv-player_1.2.0_all.ipk`.

Prefer LG's official toolchain when it's available:

```bash
npm install -g @webos-tools/cli   # brings ares-package / ares-install
npx ares-package .                 # produces the .ipk in the current directory
```

## Installing on a webOS TV

### Option A — generic installer script (SSH)

`scripts/install-tv.sh` works on **any** IPK: it reads the package id from the IPK's
control file, uploads it with scp, and runs the dev install service — no hardcoded id
or path needed.

```bash
scripts/install-tv.sh <ipk> <tv-ip> [tv-user]
```

```bash
# this project's app:
scripts/install-tv.sh dist/com.local.webos-iptv-player_1.2.0_all.ipk 192.168.1.42

# any other IPK downloaded from a repo / release page:
scripts/install-tv.sh ~/Downloads/some-app_1.2.0_all.ipk 192.168.1.42
```

Notes:
- The TV needs SSH access (root on a rooted TV, or `prisoner` on a Developer Mode TV on port 9922) and the `luna-send-pub` install service.
- scp is the transport — the TV exposes SSH, not an FTP server. "Just ftp the IPK" isn't a flow the TV supports; the scp step inside the script replaces that.
- Gotchas: the file is placed at `/home/root/<name>.ipk` on the TV; make sure the TV's system clock is sane (Settings → General → System → Time & Timer) before installing, or the verifier may reject it with `-5: ipk verified failed`.

### Option B — ares CLI (Developer Mode TVs)

```bash
ares-install --device "<your-tv-name>" dist/com.local.webos-iptv-player_1.2.0_all.ipk
```

### Manual command (what the script runs)

```bash
scp -O dist/com.local.webos-iptv-player_1.2.0_all.ipk root@<tv-ip>:/home/root/app.ipk
ssh root@<tv-ip> "luna-send-pub -i -f   luna://com.webos.appInstallService/dev/install   '{\"id\":\"com.local.webos-iptv-player\",\"ipkUrl\":\"/home/root/app.ipk\",\"subscribe\":true}'"
```

2. On the TV: launch **IPTV Player** from the home screen.

3. Open **Settings** and enter:
   - **Playlist source** — *Dispatcharr API* (default), *XTREME Codes*, or *M3U playlist*
   - **Dispatcharr API source**:
     - **Server URL** — your server's LAN address, e.g. `http://192.168.1.10:8080`
       (must be reachable from the TV on the same network)
     - **Username** / **Password** — the Dispatcharr account (JWT credentials)
     - **EPG source** — API (default) or XMLTV profile fallback
     - **XMLTV profile** — required only when using the XMLTV fallback
       (e.g. `family`); the guide then loads `http://<server>/output/epg/<profile>`
   - **XTREME Codes source**:
     - **Server URL** — `http://192.168.1.10:9191`
     - **Username** / **Password** — the XC username and XC password from the Dispatcharr
       Users table (per-user usernames/passwords, e.g. `stream`/`stream`)
     - Channels come from `player_api.php`, the guide from `xmltv.php`, played from
       `/live/<user>/<pass>/<stream-id>.ts` (TS by default)
   - **M3U playlist source**:
     - **Playlist URL** — e.g. `http://192.168.1.10:9191/output/m3u` (or any M3U)
     - **XMLTV EPG URL** — optional override; otherwise the guide uses the playlist's
       advertised `x-tvg-url`, then the playlist origin + `/output/epg`

4. Save. The channel grid loads; press **Guide** for the EPG timeline, or open any channel
   to play it.

## Keyboard / remote controls

| Context | Keys |
| --- | --- |
| Channels / guide | Arrows move focus, Enter opens the channel or program, `R` refreshes, Esc/Back to previous/back |
| Player | Space toggles play/pause, Esc/Back exits to the guide |
| Settings | Arrows move between rows, Enter edits, Esc leaves editing, Back/Cancel leaves |

## Launching from your development machine

### Device (recommended — works with the native ares-cli binaries)

If your ares binaries support device launch (`ares-launch --help` → `[OPTIONS] [APP_ID]`),
launch the installed app on the TV directly:

```bash
ares-launch --device <your-tv-name> com.local.webos-iptv-player
ares-launch --device <your-tv-name> --close com.local.webos-iptv-player
```

Register the TV first with `ares-setup-device --add` if `<device>` is unknown.

### Simulator (requires the official @webos-tools/cli, not the native binaries)

The simulator is launched by the official webOS CLI, which owns the `-s` flag:

```bash
npm install -g @webos-tools/cli   # official CLI (Node >= 20)
ares-launch -s <version> .        # <version> is the webOS TV simulator version
```

Notes:
- LG's current CLI simulators target webOS TV 22+; a webOS 6.0-era TV (e.g. the
  LG C1, 2021) has no off-the-shelf Simulator — use the device path above, or the
  (deprecated) VirtualBox Emulator 6.0 if you really need one.
- `ares-launch -s` runs the app folder directly: fast UI/navigation iteration, no
  packaging/installation. Verify TS playback on the real TV — simulator
  video/audio behavior is explicitly not equivalent.

## Requirements on the Dispatcharr server

- A running Dispatcharr instance with channels, streams, and EPG configured
- CORS — Dispatcharr's default config allows cross-origin requests (it sets
  `CORS_ALLOW_ALL_ORIGINS=True`), so the TV can reach it directly from the browser
- The TV and the Dispatcharr server on the same LAN (the app never reaches across the internet)
- Media target: MPEG-TS (H.264/AAC or MPEG-2/AAC). The webOS TV's native playback pipeline
  handles these; validate in your environment. WebOS Lite / Chromium-based TVs may not
  decode the HLS segments the player expects.

## Known assumptions / not verified on a real TV

This app has been built and tested in a headless environment (mock server + jsdom).
The following were **not** verified on a physical webOS TV and should be checked on your setup:

- Whether `<video src="http://<server>/proxy/ts/stream/<uuid>">` plays directly on your TV,
  or whether an authenticated-stream flow is required (the Dispatcharr server mints
  opaque HLS tokens via `POST /api/auth/hls/session/`; the app currently uses the plain
  TS proxy URL and `<video>` with no auth headers, which works on webOS's native pipeline
  for MPEG-TS).
- Logo loading via `<img src="<cache-url>">` — Dispatcharr may redirect the cached logo
  URL to a remote CDN, which can be blocked by some webOS networking policies. If logos
  fail, they degrade gracefully (plain channel badges are shown).
- The settings screen's Test button (JWT login against the server) behaves as expected on
  the TV's modern browser.

## Project layout

```
appinfo.json      webOS manifest (id, type, main, icon, version)
index.html        app shell (loads css + js)
css/app.css       styles for grid, guide, player, settings
js/util.js        shared helpers (formatting, parsing, sorting, filtering)
js/epg.js         EPG normalization, channel→programs mapping, now/next/progress
js/settings.js    settings load/save (localStorage) + defaults + JWT token storage
js/xmltv.js       XMLTV parser (used by the XMLTV fallback source)
js/api.js         Dispatcharr API client (auth, channels, logos, grid, XMLTV, streams)
js/screens.js     UI: channels grid, EPG guide, player, settings, error/toast
js/app.js         shell: state, routing, data loading, refresh timer, boot
scripts/test.js           unit tests (node)
scripts/integration-test.js API-client tests against a mock Dispatcharr server
scripts/ui-smoke-test.js  headless UI test (jsdom): settings → channels → guide → player
scripts/build.js          validation + IPK packaging
assets/           icons (icon-80.png, icon-130.png)
dist/             build output (.ipk)
```
