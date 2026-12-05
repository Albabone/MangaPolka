#!/usr/bin/env python3
"""Describe the exact verified APK that will be uploaded."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess

parser = argparse.ArgumentParser()
parser.add_argument("apk", type=Path)
parser.add_argument("output", type=Path)
parser.add_argument("--tools", type=Path, required=True)
parser.add_argument("--tag", required=True)
parser.add_argument("--signer", required=True)
args = parser.parse_args()
badging = subprocess.check_output([args.tools / "aapt", "dump", "badging", args.apk], text=True)
m = re.search(r"^package: name='([^']+)' versionCode='([0-9]+)' versionName='([^']+)'", badging, re.M)
if not m or m[1] != "ru.shelf.reader" or args.tag != "v" + m[3] or not re.fullmatch(r"v\d+\.\d+\.\d+", args.tag):
    parser.error("Git tag and expected Android package/version must match the APK")
verify = subprocess.check_output([args.tools / "apksigner", "verify", "--print-certs", args.apk], text=True)
found = re.findall(r"^Signer #[0-9]+ certificate SHA-256 digest: ([0-9a-f]{64})$", verify, re.M)
if found != [args.signer.lower()]:
    parser.error("APK signer differs from the certificate of installed MangaPolka builds")
size = args.apk.stat().st_size
if not 0 < size <= 100 * 1024 * 1024:
    parser.error("APK exceeds update size limit")
with args.apk.open("rb") as stream:
    digest = hashlib.file_digest(stream, "sha256").hexdigest()
manifest = {"schema": 1, "packageName": m[1], "versionCode": int(m[2]), "versionName": m[3], "size": size, "sha256": digest}
args.output.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
