#!/bin/sh
# Recipe-link survey from THIS machine: each variant over the whole corpus, one variant at a time, so a site sees
# one request per pass rather than eight at once (parallel passes tripped rate limits and skewed later variants).
#   sh run-local.sh <outdir> [variant ...]     default: v0, v1, v2, v5, v6, v7, then ns (URLSession, needs swiftc) on macOS
# Then: node analyse.mjs <outdir> [--md]. The web host run is the same fetch.php over SSH (docs/RECIPE-URLS.md).
set -eu
here=$(cd "$(dirname "$0")" && pwd)
out=${1:?outdir}; shift
order=${*:-v0 v1 v2 v5 v6 v7 ns}
fetchurl=${FETCHURL:-$here/../../../CalMind/server/lib/fetchurl.php}
corpus=${CORPUS:-$here/corpus.json}
mkdir -p "$out"
for v in $order; do
  if [ "$v" = ns ]; then
    command -v swiftc >/dev/null || { echo "skipping ns: no swiftc" >&2; continue; }
    swiftc -O "$here/urlsession.swift" -o "$out/urlsession" 2>/dev/null
    "$out/urlsession" "$corpus" "$out" > "$out/ns.jsonl"
  else
    php -d error_reporting='E_ALL&~E_DEPRECATED' -d display_errors=stderr "$here/fetch.php" "$fetchurl" "$corpus" "$out" "$v" > "$out/$v.jsonl"
  fi
done
for v in $order; do [ -f "$out/$v.jsonl" ] && cat "$out/$v.jsonl"; done > "$out/results.tmp" && mv "$out/results.tmp" "$out/results.jsonl"
echo "$(wc -l < "$out/results.jsonl") rows in $out/results.jsonl"
