#!/usr/bin/env python3
"""Fallback zipper for scripts/build.js when the `zip` tool is unavailable."""
import os, sys, zipfile

staging, out_path = sys.argv[1], sys.argv[2]
zf = zipfile.ZipFile(out_path, 'w', zipfile.ZIP_DEFLATED)
for root, dirs, files in os.walk(staging):
    for f in files:
        full = os.path.join(root, f)
        rel = os.path.relpath(full, staging)
        zf.write(full, rel)
zf.close()
print(f"wrote {out_path}")
