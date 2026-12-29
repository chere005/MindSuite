#!/bin/sh
# The iPhone's half of the shared iCloud file (SharedDocument.swift), compiled for this Mac and run in a folder of its
# own. Nowhere near iCloud. Needs swiftc, so it is skipped off a Mac.
set -e
cd "$(dirname "$0")/.."
if [ "$(uname)" != Darwin ] || ! command -v swiftc >/dev/null 2>&1; then echo "shared document: skipped, no swiftc"; exit 0; fi
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
swiftc -module-cache-path "$out/modules" -o "$out/check" apps/app/modules/icloud-file/ios/SharedDocument.swift tools/shared-document/main.swift
"$out/check"
