#!/usr/bin/env python3
"""
make_ipk.py — package the webOS app as a .ipk in the ar-archive format
that LG's on-device installer expects (control.tar.gz + data.tar.gz inside an ar archive).

Usage: python3 scripts/make_ipk.py <repo-root> <out-dir>

Produces: <out-dir>/<app-id>_<version>_all.ipk
where files are installed under /usr/palm/applications/<app-id>/
"""
import os
import sys
import json
import time
import tarfile
import io

APP_FILES = ["appinfo.json", "index.html", "css", "js", "assets"]

def read_appinfo(root):
    with open(os.path.join(root, "appinfo.json"), "r", encoding="utf-8") as f:
        return json.load(f)

def build_control(app_id, version, description, installed_size):
    control = f"""Package: {app_id}
Version: {version}
Section: misc
Priority: optional
Installed-Size: {installed_size}
Architecture: all
Maintainer: webos-iptv-player
Description: {description}
"""
    return control.encode("utf-8")

def payload_files(root):
    """Yield (absolute_path, relative_path) for every file in the app payload."""
    for rel in APP_FILES:
        path = os.path.join(root, rel)
        if os.path.isfile(path):
            yield path, rel
            continue
        for dir_path, _, files in os.walk(path):
            for file in files:
                full = os.path.join(dir_path, file)
                rel_path = os.path.relpath(full, root)
                yield full, rel_path

def build_data(root, args):
    """Build the data.tar.gz bytes for the app files."""
    app_id = args["id"]
    buf = io.BytesIO()
    now = int(time.time())
    with tarfile.open(fileobj=buf, mode="w:gz") as tar:
        for full_path, rel_path in payload_files(root):
            dest = f"/usr/palm/applications/{app_id}/{rel_path.replace(os.sep, '/')}"
            info = tarfile.TarInfo(name=dest)
            info.size = os.path.getsize(full_path)
            info.mtime = now
            info.uid = 0
            info.gid = 0
            info.mode = 0o644
            with open(full_path, "rb") as f:
                tar.addfile(info, f)
    return buf.getvalue()

def installed_size_of(root):
    return sum(os.path.getsize(path) for path, _ in payload_files(root))

def build_control_bytes(control_text):
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz") as tar:
        ti = tarfile.TarInfo(name="control")
        ti.size = len(control_text)
        ti.mtime = int(time.time())
        tar.addfile(ti, io.BytesIO(control_text))
    return buf.getvalue()

def write_ar(path, members):
    with open(path, "wb") as f:
        f.write(b"!<arch>\n")
        for name, content in members:
            hdr = f"{name:<16}{int(time.time()):<12}{'0':<6}{'0':<6}{'100644':<8}{len(content):<10}`\n".encode("latin1")
            f.write(hdr)
            f.write(content)
            if len(content) % 2 != 0:
                f.write(b"\n")

def main():
    root = os.path.abspath(sys.argv[1])
    out_dir = os.path.abspath(sys.argv[2])
    os.makedirs(out_dir, exist_ok=True)

    info = read_appinfo(root)
    app_id = info["id"]
    version = info["version"]
    description = info.get("appDescription") or "IPTV player for LG webOS TVs"

    if not app_id or not version:
        print("appinfo.json missing id/version", file=sys.stderr)
        sys.exit(1)

    size = installed_size_of(root)
    control_text = build_control(app_id, version, description, size)
    control_bytes = build_control_bytes(control_text)
    data_bytes = build_data(root, info)
    debian_binary = b"2.0\n"

    out_path = os.path.join(out_dir, f"{app_id}_{version}_all.ipk")
    write_ar(out_path, [
        ("debian-binary", debian_binary),
        ("control.tar.gz", control_bytes),
        ("data.tar.gz", data_bytes),
    ])

    total = os.path.getsize(out_path)
    print(f"wrote {out_path} ({total} bytes, {len(APP_FILES)} payload dirs + files)")

if __name__ == "__main__":
    main()
