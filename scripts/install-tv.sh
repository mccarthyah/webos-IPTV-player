#!/bin/bash
# scripts/install-tv.sh — generic webOS TV IPK installer over SSH.
#
# Usage:
#   scripts/install-tv.sh <ipk-file> <tv-ip> [tv-user]
#
# Examples:
#   scripts/install-tv.sh dist/com.local.webos-iptv-player_1.1.0_all.ipk 192.168.1.42
#   scripts/install-tv.sh ~/Downloads/some-app_1.0.0_all.ipk 192.168.1.42
#   scripts/install-tv.sh some-app.ipk 192.168.1.42 prisoner   # Developer Mode TV
#
# Works on ANY IPK: the package id is read from the IPK's control file,
# the file is uploaded with scp, and the TV installs it via the dev install
# service. scp is the transport (the TV exposes SSH, not an FTP server).
set -euo pipefail

IPK="${1:-}"
TV_IP="${2:-}"
TV_USER="${3:-root}"

if [ -z "$IPK" ] || [ -z "$TV_IP" ]; then
  echo "usage: $0 <ipk-file> <tv-ip> [tv-user]" >&2
  echo "" >&2
  echo "Reads the app id from the IPK's control file, uploads it to /home/root/ on the TV," >&2
  echo "and runs the webOS dev install service. tv-user defaults to root." >&2
  exit 2
fi

if [ ! -f "$IPK" ]; then
  echo "error: IPK file not found: $IPK" >&2
  exit 1
fi

IPK="$(cd "$(dirname "$IPK")" && pwd)/$(basename "$IPK")"
BASENAME="$(basename "$IPK")"
REMOTE_PATH="/home/root/$BASENAME"

# Read the package id from the IPK — works for any webOS IPK.
APP_ID="$(python3 - "$IPK" <<'PY'
import sys, tarfile, io
raw = open(sys.argv[1], 'rb').read()
if raw[:8] != b'!<arch>\n':
    sys.exit('not an ar archive — not a webOS IPK: ' + sys.argv[1])
offset = 8
while offset < len(raw):
    header = raw[offset:offset + 60]
    if len(header) < 60: break
    name = header[0:16].decode('ascii').strip()
    size = int(header[48:58].decode('ascii').strip())
    content = raw[offset + 60:offset + 60 + size]
    if name == 'control.tar.gz':
        with tarfile.open(fileobj=io.BytesIO(content), mode='r:gz') as t:
            ctrl = t.extractfile('control').read().decode('utf-8')
        for line in ctrl.splitlines():
            if line.lower().startswith('package:'):
                print(line.split(':', 1)[1].strip())
                sys.exit(0)
        sys.exit('control file has no Package: entry')
    offset = offset + 60 + size
    if offset % 2 == 1: offset += 1
sys.exit('control.tar.gz not found in archive')
PY
)" || { echo "error: could not read package id from $IPK" >&2; exit 1; }

echo "package: $APP_ID"
echo "uploading $BASENAME -> $TV_USER@$TV_IP:$REMOTE_PATH"

scp -O "$IPK" "$TV_USER@$TV_IP:$REMOTE_PATH"

echo "installing on $TV_IP (this is the step the on-device installer runs)"
ssh "$TV_USER@$TV_IP" "luna-send-pub -i -f luna://com.webos.appInstallService/dev/install '{\"id\":\"$APP_ID\",\"ipkUrl\":\"$REMOTE_PATH\",\"subscribe\":true}'"

echo "done. Look for the app in the TV's launcher."
