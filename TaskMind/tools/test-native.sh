#!/bin/sh
# The native shell's own tests (the navigation allowlist, the sign-in plugin's protocol and the shared updater against a local fixture feed): cargo test
# under the suite's heavy-build lock, because a cold build of tauri is heavy. Nothing leaves the machine.
set -eu
cd "$(dirname "$0")/.."
command -v cargo >/dev/null || { echo 'test-native: Rust (cargo) is required.' >&2; exit 1; }
. tools/heavy-lock.sh
heavy_lock 'TaskMind native cargo test'
_rc=0
(cd native/src-tauri && cargo test --locked) || _rc=$?
(cd ../packages/tauri-plugin-mind-signin && cargo test --locked) || _rc=$?
# The phone builds compile the same tauri.conf.json (its plugins block expands into code that needs serde_json) but not the
# updater: a type-check of the library for iOS catches a dependency that is only declared for the desktop targets.
# The phone builds compile the sign-in plugin's mobile half (its Swift package for iOS and the simulator, its Kotlin calls for
# Android): a type-check for each installed target, the simulator and Android included.
for _target in aarch64-apple-ios aarch64-apple-ios-sim aarch64-linux-android; do
  if [ "$_rc" = 0 ] && command -v rustup >/dev/null 2>&1 && rustup target list --installed 2>/dev/null | grep -qx "$_target"; then
    (cd native/src-tauri && cargo check --locked --lib --target "$_target") || _rc=$?
  fi
done
heavy_unlock
exit "$_rc"
