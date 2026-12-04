#!/bin/sh
# The phone builds of the one Expo app (apps/app): iOS on the listed iPhones, Android on the attached device or a booted AVD.
# The web is deploy.sh's; the desktop is MindSuite Desktop's (Desktop/, its own lane), which hosts the same web app.
#
#   sh tools/build-platforms.sh                    both (Apple Silicon Mac)
#   sh tools/build-platforms.sh --ios --android    name the builds to run; --dry-run prints the plan only
#
# iOS: expo prebuild of apps/app when it has no workspace or one that builds another bundle id, app.json's version and build number
# synced into the generated project, xcodebuild Release for any iOS device (the team's Xcode-managed profile carries every
# registered phone), the built bundle's version and id checked against app.json, then devicectl install onto the explicit UDIDs in
# TASKMIND_PHONES (.local/machine.env; IOS_PHONES replaces the list for one run), never onto every phone it can see.
#
# Android: expo prebuild --clean, gradle assembleRelease for the device's ABI, then zipalign and apksigner with the local release key
# ($HOME/.config/taskmind/android-release.keystore, alias taskmind, its password in android-release.keystore.password beside it, both
# 0600 in a 0700 directory, never in the repo). It is the key the Tauri shell was signed with, and app.json's android.package is the
# shell's package, so the Expo APK installs as an update of it. The key is made once, when neither file exists; one without the
# other stops the run (a new key cannot update an app signed with the old one). Back both files up.
#
# What a run still owes is listed on the way out (stderr, and TASKMIND_OWED_FILE when dtp.sh sets it): a build that failed or never
# started, and every phone that was offline or locked and so was skipped with a warning (not a failure of the run).
set -eu
cd "$(dirname "$0")/.."
ROOT=$(pwd)
APPDIR=apps/app
. tools/heavy-lock.sh

# >>> locked-device install (tools/suite/check-locked-install.sh extracts this block)
# devicectl_run is the one seam to devicectl; MIND_DEVICECTL replaces it in
# tests. devicectl_install runs an install, twice at most (the first call
# routinely times out enabling developer disk image services), prints
# devicectl's own words, and when BOTH tries fail with text saying the phone is
# locked or busy, adds ONE line naming that cause rather than leaving the
# caller's generic "paired/registered?" guess to mislead. Status = the install's.
devicectl_run() { ${MIND_DEVICECTL:-xcrun devicectl} "$@"; }
devicectl_install() { # udid bundle [label]
  _DL=$(mktemp "${TMPDIR:-/tmp}/mind-install.XXXXXX")
  if devicectl_run device install app --device "$1" "$2" </dev/null >"$_DL" 2>&1 \
     || devicectl_run device install app --device "$1" "$2" </dev/null >"$_DL" 2>&1; then
    cat "$_DL"; rm -f "$_DL"; return 0
  fi
  cat "$_DL" >&2
  if grep -Eiq 'is locked|passcode|DeviceLocked|device is busy|unlock (the|your)' "$_DL"; then
    echo "${3:-the phone} is locked — unlock it and re-run the install step" >&2
  fi
  rm -f "$_DL"
  return 1
}
# <<< locked-device install

# Owed installs (tools/retry-installs.sh, shared byte for byte from tools/suite): an install that failed, or a phone that
# was away, is recorded with a saved copy of the build and retried when the phone is back; bookkeeping never fails the lane.
owed_installs() { IOS_PHONES="${IOS_PHONES:-}" sh "$ROOT/tools/retry-installs.sh" "$@" || true; }

DRY=0; IOS=0; ANDROID=0; PICKED=0
for arg in "$@"; do
  case "$arg" in
    --ios) IOS=1; PICKED=1 ;;
    --android) ANDROID=1; PICKED=1 ;;
    --dry-run) DRY=1 ;;
    --mac|--windows) echo "$arg: TaskMind has no desktop build of its own; MindSuite Desktop (Desktop/, its own lane) hosts it." >&2; exit 1 ;;
    *) echo "unknown flag: $arg" >&2; exit 1 ;;
  esac
done
[ "$PICKED" = 1 ] || { IOS=1; ANDROID=1; }
# Both builds run on this Mac, and only on Apple Silicon (the suite's rule for macOS hosts).
if [ "$DRY" = 0 ] && { [ "$(uname -s)" != Darwin ] || [ "$(uname -m)" != arm64 ]; }; then
  echo 'The iOS and Android builds run on an Apple Silicon Mac only.' >&2; exit 1
fi
# UDIDS, NEVER NAMES (the suite's rule): the names after # are for the warnings only. IOS_PHONES replaces the list for one run.
# The default list and the signing team come from the untracked .local/machine.env (tools/machine-env.sh); an iOS run without
# it stops before building anything, naming the missing key.
. tools/machine-env.sh
if [ "$IOS" = 1 ] && [ "$DRY" = 0 ]; then
  machine_load "$ROOT" && machine_require APPLE_TEAM_ID TASKMIND_PHONES || exit 1
  export APPLE_TEAM_ID   # apps/app/app.config.js hands it to prebuild as ios.appleTeamId
  [ -n "${IOS_PHONES:-}" ] || IOS_PHONES=$(machine_phones taskmind) || exit 1
fi
# What devicectl says when a phone is simply not there to install onto (anything else is a real failure and fails the run).
PHONE_AWAY='locked|not connected|isn.t connected|is not connected|unavailable|not available|offline|unreachable|disconnected|unable to connect|not paired|could not be found|no devices|timed out|timeout|passcode'
# The local release key of the Android app (see the header). Under $HOME, so a test's fake home holds its own.
ANDROID_KEY_DIR=$HOME/.config/taskmind
ANDROID_KEYSTORE=$ANDROID_KEY_DIR/android-release.keystore
ANDROID_KEYPASS=$ANDROID_KEYSTORE.password
ANDROID_KEY_ALIAS=taskmind
ANDROID_KEY_DN='CN=TaskMind, O=seancheren.com'
if [ "$DRY" = 1 ]; then
  [ "$IOS" = 0 ] || echo "would: prebuild $APPDIR (ios) if it has no workspace or builds another bundle id than app.json's, sync app.json's version and build number into it, xcodebuild Release for any iOS device (SPACE mounted), check the built version and bundle id, then install onto the udids in IOS_PHONES (default: the phones listed for it in .local/machine.env), skipping with a warning any phone that is offline or locked"
  if [ "$ANDROID" = 1 ]; then
    if [ -f "$ANDROID_KEYSTORE" ] && [ -f "$ANDROID_KEYPASS" ]; then _key="the release key $ANDROID_KEYSTORE (exists)"
    elif [ -f "$ANDROID_KEYSTORE" ] || [ -f "$ANDROID_KEYPASS" ]; then _key="the release key $ANDROID_KEYSTORE (REFUSED: the keystore or its password is missing, the other is there)"
    else _key="the release key $ANDROID_KEYSTORE (created now, its password beside it, both 0600)"; fi
    echo "would: prebuild $APPDIR (android) afresh, gradlew assembleRelease for the ABI of the device or emulator (an AVD is booted when none is running), zipalign it, sign it with $_key, verify the signature and app.json's version, adb install it (an update of the installed TaskMind) and launch it"
  fi
  exit 0
fi
IOS_BUILT=0; ANDROID_DONE=0; PHONES_OWED=''
owed() {   # what this run still owes, one line each
  [ "$IOS" = 0 ] || [ "$IOS_BUILT" = 1 ] || echo 'the iOS build and its install on every phone'
  [ "$ANDROID" = 0 ] || [ "$ANDROID_DONE" = 1 ] || echo 'the Android build, install and launch'
  [ -z "$PHONES_OWED" ] || printf '%s' "$PHONES_OWED"
}
finish() {
  _owed=$(owed)
  [ -n "$_owed" ] || return 0
  printf 'build-platforms: still owed:\n' >&2
  printf '%s\n' "$_owed" | sed 's/^/  - /' >&2
  if [ -n "${TASKMIND_OWED_FILE:-}" ]; then printf '%s\n' "$_owed" > "$TASKMIND_OWED_FILE"; fi
}
trap finish EXIT
fail() { echo "build-platforms: $*" >&2; exit 1; }
# expo prebuild and the JS bundle the builds embed need the installed workspace (npm ci in TaskMind; deploy.sh's gates need it too).
[ -d "$ROOT/node_modules/expo" ] || [ -d "$ROOT/$APPDIR/node_modules/expo" ] || fail 'expo is not installed: run npm ci in TaskMind first'

# What app.json says; node -p prints the string "undefined" for a missing key, so each value is checked for its shape.
app_value() { ( cd "$ROOT/$APPDIR" && node -p "const e=require('./app.json').expo; String($1)" 2>/dev/null ) || true; }
app_version() {
  _v=$(app_value 'e.version')
  printf '%s\n' "$_v" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' || { echo "no usable expo.version in $APPDIR/app.json (got '$_v')" >&2; return 1; }
  printf '%s\n' "$_v"
}
app_build_number() {
  _b=$(app_value 'e.ios && e.ios.buildNumber')
  case $_b in ''|*[!0-9]*|0*) echo "no usable expo.ios.buildNumber in $APPDIR/app.json (got '$_b')" >&2; return 1 ;; esac
  printf '%s\n' "$_b"
}
app_id() {   # $1 = ios.bundleIdentifier | android.package
  _i=$(app_value "e.$1")
  case $_i in undefined|''|.*|*.|*..*|*[!A-Za-z0-9._-]*) echo "no usable expo.$1 in $APPDIR/app.json (got '$_i')" >&2; return 1 ;; esac
  printf '%s\n' "$_i"
}

if [ "$IOS" = 1 ]; then
  # iOS DeviceSupport lives on the SPACE drive: mount it first (~/.claude/skills/external-drives/drive.sh mount SPACE).
  [ -d "$HOME/Library/Developer/Xcode/iOS DeviceSupport/." ] || fail 'iOS DeviceSupport is not reachable: mount SPACE first.'
  owed_installs   # first: builds owed to phones that were away land before this run's own
  heavy_lock 'TaskMind iOS'
  WANT_V=$(app_version) || exit 1
  WANT_B=$(app_build_number) || exit 1
  WANT_ID=$(app_id ios.bundleIdentifier) || exit 1
  IOS_NAME=$(app_value 'e.name')
  case $IOS_NAME in ''|*[!A-Za-z0-9]*) fail "no plain expo.name in $APPDIR/app.json (got '$IOS_NAME')" ;; esac
  # The generated project is REUSED once it exists (a prebuild --clean every time is a cold build every time). It is regenerated
  # when it is named after another app or builds another bundle id than app.json's: either would install as another app.
  IOS_WS=$ROOT/$APPDIR/ios/$IOS_NAME.xcworkspace
  PBX=$ROOT/$APPDIR/ios/$IOS_NAME.xcodeproj/project.pbxproj
  foreign_id() { # the first bundle id the project builds that is neither the app's nor <app>.<extension>; '<none>' when it builds none
    [ -f "$PBX" ] || { printf '<none>'; return 0; }
    WANT_BUNDLE="$WANT_ID" perl -ne '
      BEGIN { $w = $ENV{WANT_BUNDLE}; }
      if (/^\s*PRODUCT_BUNDLE_IDENTIFIER = "?([^";]*)"?;/) {
        $id = $1;
        if ($id eq $w) { $own = 1 } elsif (index($id, "$w.") != 0) { $odd = $id unless defined $odd }
      }
      END { print defined $odd ? $odd : ($own ? "" : "<none>") }
    ' "$PBX"
  }
  if [ ! -d "$IOS_WS" ] || [ -n "$(foreign_id)" ]; then
    echo "==> prebuild $APPDIR (ios)"
    # LANG: CocoaPods dies in unicode_normalize without a UTF-8 locale. SDKROOT=macosx: pod install compiles a host stub, and the
    # Command Line Tools SDK (when newer than Xcode's) has .tbd files Xcode's linker cannot read (MealMind's lane, same fix).
    ( cd "$ROOT/$APPDIR" && LANG=en_US.UTF-8 SDKROOT=macosx npx expo prebuild --platform ios --clean ) || fail 'expo prebuild (ios) failed'
    [ -d "$IOS_WS" ] || fail "prebuild produced no $IOS_NAME.xcworkspace"
    [ -z "$(foreign_id)" ] || fail "prebuild produced a project building bundle id $(foreign_id), not $WANT_ID"
  fi
  # The browser flow and the board need all three modules. Reused workspaces may predate the native board.
  PROVIDER="$ROOT/$APPDIR/ios/Pods/Target Support Files/Pods-$IOS_NAME/ExpoModulesProvider.swift"
  signin_modules() {
    for _module in WebBrowserModule CryptoModule TaskBoardModule; do
      grep -Fq "module: $_module.self" "$PROVIDER" 2>/dev/null || return 1
    done
  }
  if ! signin_modules; then
    echo '    refreshing the iOS pods for app sign-in and the board'
    ( cd "$ROOT/$APPDIR/ios" && LANG=en_US.UTF-8 SDKROOT=macosx pod install ) || fail 'pod install failed'
  fi
  signin_modules || fail 'ExpoWebBrowser, ExpoCrypto or TaskBoardModule is missing from the generated iOS workspace'
  # A reused project froze the version and build number of the day it was generated (MealMind's phones said 1.4.0 for a month):
  # both are synced on every build and read back, since a substitution that matches nothing still succeeds.
  perl -i -pe "s/MARKETING_VERSION = [^;]*;/MARKETING_VERSION = $WANT_V;/g; s/CURRENT_PROJECT_VERSION = [^;]*;/CURRENT_PROJECT_VERSION = $WANT_B;/g" "$PBX"
  ! grep 'MARKETING_VERSION = ' "$PBX" | grep -qv " = $WANT_V;" || fail "MARKETING_VERSION did not sync to $WANT_V in $PBX"
  PLISTBUDDY=${MIND_PLISTBUDDY:-/usr/libexec/PlistBuddy}
  PLIST=$ROOT/$APPDIR/ios/$IOS_NAME/Info.plist
  for _kv in "CFBundleShortVersionString $WANT_V" "CFBundleVersion $WANT_B"; do
    _k=${_kv%% *}; _want=${_kv#* }
    _cur=$("$PLISTBUDDY" -c "Print :$_k" "$PLIST" 2>/dev/null) || _cur=''
    case $_cur in *'$('*|"$_want") continue ;; esac   # a build-setting reference the pbxproj now feeds, or already right
    "$PLISTBUDDY" -c "Set :$_k $_want" "$PLIST" || fail "could not set $_k in $PLIST"
    [ "$("$PLISTBUDDY" -c "Print :$_k" "$PLIST" 2>/dev/null)" = "$_want" ] || fail "$_k did not sync to $_want in $PLIST"
  done
  echo "    version: $WANT_V ($WANT_B), synced into the generated project"
  DERIVED=$ROOT/$APPDIR/ios/derived-platforms
  LOG=$(mktemp "${TMPDIR:-/tmp}/taskmind-ios.XXXXXX")
  # Any iOS device, never -sdk (which overrides SDKROOT for every target): the phones are registered with the team already, and the
  # Xcode-managed profile carries them all. One build; every phone takes the same bundle.
  if ! xcodebuild -workspace "$IOS_WS" -scheme "$IOS_NAME" -configuration Release -destination 'generic/platform=iOS' \
       -derivedDataPath "$DERIVED" -allowProvisioningUpdates build >"$LOG" 2>&1; then
    echo 'the iOS build failed; last lines:' >&2; tail -25 "$LOG" >&2; echo "full log: $LOG" >&2; exit 1
  fi
  rm -f "$LOG"
  BUNDLE=$DERIVED/Build/Products/Release-iphoneos/$IOS_NAME.app
  [ -d "$BUNDLE" ] || fail "the build succeeded and produced no $IOS_NAME.app"
  # What the phones will report is the BUILT bundle's Info.plist: another version or id goes to no phone.
  GOT_V=$("$PLISTBUDDY" -c 'Print :CFBundleShortVersionString' "$BUNDLE/Info.plist" 2>/dev/null) || GOT_V=''
  [ "$GOT_V" = "$WANT_V" ] || fail "the built $IOS_NAME.app says version '${GOT_V:-<none>}', and app.json says $WANT_V; not installing it on any phone"
  GOT_ID=$("$PLISTBUDDY" -c 'Print :CFBundleIdentifier' "$BUNDLE/Info.plist" 2>/dev/null) || GOT_ID=''
  [ "$GOT_ID" = "$WANT_ID" ] || fail "the built $IOS_NAME.app says bundle id '${GOT_ID:-<none>}', and app.json says $WANT_ID; not installing it on any phone"
  echo "    built: $IOS_NAME.app $GOT_V"
  IOS_BUILT=1
  # A phone that is offline or locked is skipped with a warning naming it and is owed; any other install failure goes on to
  # the next phone and then fails the run. The web release is already live by now (dtp deploys, tags and pushes first).
  HARD=0
  set -f
  while IFS= read -r _line; do
    _label=''
    case $_line in *'#'*) _label=$(printf '%s\n' "${_line#*#}" | sed 's/^[[:space:]]*//; s/[[:space:]]*$//') ;; esac
    for device in ${_line%%#*}; do
      _who=$device${_label:+ ($_label)}
      _rc=0; _log=$(devicectl_install "$device" "$BUNDLE" "${_label:-$device}" 2>&1) || _rc=$?
      printf '%s\n' "$_log"
      if [ "$_rc" = 0 ]; then owed_installs clear TaskMind "$device" "$BUNDLE"; continue; fi
      owed_installs record TaskMind "$device" "$BUNDLE"
      if printf '%s\n' "$_log" | grep -Eiq "$PHONE_AWAY"; then
        echo "warning: skipped the phone $_who: it is offline, locked or out of reach; its install is owed" >&2
      else
        echo "error: the install on the phone $_who failed, and not because the phone was away" >&2
        HARD=1
      fi
      PHONES_OWED=$PHONES_OWED"the iOS install on the phone $_who
"
    done
  done <<EOF
$IOS_PHONES
EOF
  set +f
  heavy_unlock
  [ "$HARD" = 0 ] || exit 1
fi

if [ "$ANDROID" = 1 ]; then
  heavy_lock 'TaskMind Android'
  export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
  export ANDROID_SDK_ROOT="$ANDROID_HOME"
  export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
  [ -d "$ANDROID_HOME" ] || fail "no Android SDK at \$ANDROID_HOME ($ANDROID_HOME)"
  if [ -z "${JAVA_HOME:-}" ]; then JAVA_HOME=$(/usr/libexec/java_home 2>/dev/null || true); fi
  [ -n "$JAVA_HOME" ] && [ -x "$JAVA_HOME/bin/java" ] || fail 'no JDK (set JAVA_HOME)'
  export JAVA_HOME
  export PATH="$JAVA_HOME/bin:$PATH"   # gradle and apksigner run java
  command -v adb >/dev/null || fail 'adb is not on PATH under $ANDROID_HOME/platform-tools'
  WANT_V=$(app_version) || exit 1
  WANT_PKG=$(app_id android.package) || exit 1
  WANT_CODE=$(app_value 'e.android && e.android.versionCode')
  case $WANT_CODE in ''|*[!0-9]*|0*) fail "no usable expo.android.versionCode in $APPDIR/app.json (got '$WANT_CODE')" ;; esac
  # The signing tools of the newest build-tools that has them, and the state of the release key, before anything is built or booted.
  ZIPALIGN=$(ls "$ANDROID_HOME"/build-tools/*/zipalign 2>/dev/null | sort -V | tail -n 1)
  APKSIGNER=$(ls "$ANDROID_HOME"/build-tools/*/apksigner 2>/dev/null | sort -V | tail -n 1)
  AAPT=$(ls "$ANDROID_HOME"/build-tools/*/aapt 2>/dev/null | sort -V | tail -n 1)
  [ -n "$ZIPALIGN" ] && [ -n "$APKSIGNER" ] && [ -n "$AAPT" ] || fail 'no zipalign, apksigner and aapt under $ANDROID_HOME/build-tools'
  # One file of the release key without the other is refused before anything is built or booted: a new key cannot update the
  # installed app, so nothing here ever replaces half a key.
  if [ -e "$ANDROID_KEYSTORE" ] || [ -e "$ANDROID_KEYPASS" ]; then
    [ -f "$ANDROID_KEYSTORE" ] && [ -s "$ANDROID_KEYPASS" ] || fail "the release key needs both $ANDROID_KEYSTORE and $ANDROID_KEYPASS; one is missing. Restore it from a backup (a new key cannot update the installed app)"
  else
    [ -x "$JAVA_HOME/bin/keytool" ] || fail 'no keytool in $JAVA_HOME/bin to make the release key'
  fi
  # A device already reachable (hardware, or an emulator someone left running) wins outright; nothing boots a second one on top of it.
  SERIAL=$(adb devices | awk 'NR>1 && $2=="device" {print $1; exit}')
  if [ -z "$SERIAL" ]; then
    AVD="${ANDROID_AVD:-}"
    if [ -z "$AVD" ]; then
      # avdmanager can call a system image installed that is not on disk, so each candidate is checked on DISK and the first real one wins.
      for CAND in $(emulator -list-avds 2>/dev/null); do
        IMG=$(sed -n 's/^image\.sysdir\.1=//p' "$HOME/.android/avd/$CAND.avd/config.ini" 2>/dev/null)
        if [ -n "$IMG" ] && [ -d "$ANDROID_HOME/$IMG" ]; then AVD="$CAND"; break; fi
      done
    fi
    [ -n "$AVD" ] || fail 'no Android emulator running and no bootable AVD found: is one configured?'
    echo "booting $AVD"
    nohup emulator -avd "$AVD" -no-snapshot-load -no-boot-anim -netdelay none -netspeed full >"${TMPDIR:-/tmp}/taskmind-emulator-$AVD.log" 2>&1 &
    i=0
    while [ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" != 1 ]; do
      sleep 5; i=$((i + 1))
      [ "$i" -le 72 ] || fail "$AVD did not finish booting within 6 minutes"
    done
    SERIAL=$(adb devices | awk 'NR>1 && $2=="device" {print $1; exit}')
    [ -n "$SERIAL" ] || fail "$AVD booted but adb sees no device"
  fi
  echo "device: $SERIAL"
  # Only the device's own ABI is built: the four of a default React Native build take four times as long for nothing.
  ABI=$(adb -s "$SERIAL" shell getprop ro.product.cpu.abi 2>/dev/null | tr -d '\r')
  case $ABI in arm64-v8a|armeabi-v7a|x86_64|x86) ;; *) fail "the ABI of $SERIAL ('$ABI') is not one of arm64-v8a, armeabi-v7a, x86_64, x86" ;; esac
  # The release key is made here, once, when neither file exists (checked above), with a device to install onto.
  if [ ! -e "$ANDROID_KEYSTORE" ] && [ ! -e "$ANDROID_KEYPASS" ]; then
    mkdir -p "$ANDROID_KEY_DIR"; chmod 700 "$ANDROID_KEY_DIR"
    # The password is generated, written 0600 and handed to keytool as a file: it never appears in an argument, the log or the output.
    ( umask 077; LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 40 > "$ANDROID_KEYPASS" )
    [ "$(wc -c < "$ANDROID_KEYPASS" | tr -d ' ')" = 40 ] || { rm -f "$ANDROID_KEYPASS"; fail 'could not generate the release key password'; }
    if ! ( umask 077; "$JAVA_HOME/bin/keytool" -genkeypair -noprompt -keystore "$ANDROID_KEYSTORE" -storetype PKCS12 \
        -storepass:file "$ANDROID_KEYPASS" -keypass:file "$ANDROID_KEYPASS" -alias "$ANDROID_KEY_ALIAS" \
        -keyalg RSA -keysize 4096 -validity 36500 -dname "$ANDROID_KEY_DN" ); then
      rm -f "$ANDROID_KEYSTORE" "$ANDROID_KEYPASS"; fail 'keytool could not make the release key'
    fi
    chmod 600 "$ANDROID_KEYSTORE" "$ANDROID_KEYPASS"
    echo "made the Android release key $ANDROID_KEYSTORE (password in $ANDROID_KEYPASS); back both up"
  fi
  [ -f "$ANDROID_KEYSTORE" ] && [ -s "$ANDROID_KEYPASS" ] || fail "the release key needs both $ANDROID_KEYSTORE and $ANDROID_KEYPASS; one is missing. Restore it from a backup (a new key cannot update the installed app)"
  # android/ is generated and ignored; --clean regenerates it from app.json every time, so its version, code and package follow it.
  echo "==> prebuild $APPDIR (android)"
  ( cd "$ROOT/$APPDIR" && LANG=en_US.UTF-8 npx expo prebuild --platform android --clean ) || fail 'expo prebuild (android) failed'
  # gradle signs the release build with the generated debug keystore; that signature is replaced with the release key's below.
  ( cd "$ROOT/$APPDIR/android" && ./gradlew assembleRelease -PreactNativeArchitectures="$ABI" ) || fail 'the Android build failed'
  BUILT=$APPDIR/android/app/build/outputs/apk/release/app-release.apk
  [ -s "$BUILT" ] || fail "the Android release build produced no $BUILT"
  APK=$APPDIR/android/app/build/outputs/taskmind-release.apk
  rm -f "$APK" "$APK.aligned"
  "$ZIPALIGN" -p -f 4 "$BUILT" "$APK.aligned" || fail 'zipalign failed'
  "$APKSIGNER" sign --ks "$ANDROID_KEYSTORE" --ks-pass "file:$ANDROID_KEYPASS" --ks-key-alias "$ANDROID_KEY_ALIAS" --out "$APK" "$APK.aligned" || fail 'apksigner could not sign the APK'
  rm -f "$APK.aligned"
  # The signature must verify AND be the release key's alone: an APK still carrying the debug certificate is never installed.
  CERTS=$("$APKSIGNER" verify --print-certs "$APK") || fail 'the signed APK does not verify'
  printf '%s\n' "$CERTS" | grep -q "certificate DN: $ANDROID_KEY_DN\$" || fail 'the APK is not signed with the TaskMind release key'
  ! printf '%s\n' "$CERTS" | grep 'certificate DN: ' | grep -vq "certificate DN: $ANDROID_KEY_DN\$" || fail 'the APK also carries another certificate (the debug key?)'
  # Package, version and launch activity are read OFF THE BUILT APK (aapt), not guessed from the generated project.
  BADGING=$("$AAPT" dump badging "$APK")
  PKG=$(printf '%s\n' "$BADGING" | sed -n "s/^package: name='\([^']*\)'.*/\1/p")
  GOT_CODE=$(printf '%s\n' "$BADGING" | sed -n "s/^package: .* versionCode='\([^']*\)'.*/\1/p")
  GOT_V=$(printf '%s\n' "$BADGING" | sed -n "s/^package: .* versionName='\([^']*\)'.*/\1/p")
  ACTIVITY=$(printf '%s\n' "$BADGING" | sed -n "s/^launchable-activity: name='\([^']*\)'.*/\1/p")
  [ -n "$PKG" ] && [ -n "$ACTIVITY" ] || fail 'could not read the package and launch activity from the built APK'
  [ "$PKG" = "$WANT_PKG" ] || fail "the APK is package '$PKG', and app.json says $WANT_PKG: it would not update the installed TaskMind"
  [ "$GOT_V" = "$WANT_V" ] && [ "$GOT_CODE" = "$WANT_CODE" ] || fail "the APK says version '$GOT_V' ($GOT_CODE), and app.json says $WANT_V ($WANT_CODE)"
  _rc=0; _log=$(adb -s "$SERIAL" install -r "$APK" 2>&1) || _rc=$?
  printf '%s\n' "$_log"
  if [ "$_rc" != 0 ] && printf '%s\n' "$_log" | grep -q 'INSTALL_FAILED_UPDATE_INCOMPATIBLE'; then
    # The device holds TaskMind signed with another key (a debug build). Only this exact refusal replaces it: the app keeps no data
    # but its sign-in, which is asked for again.
    echo "warning: $PKG on $SERIAL was signed with another key; uninstalling it to install the release build (sign in again)" >&2
    adb -s "$SERIAL" uninstall "$PKG" || fail 'adb uninstall of the differently signed app failed'
    _rc=0; adb -s "$SERIAL" install -r "$APK" || _rc=$?
  elif [ "$_rc" != 0 ] && printf '%s\n' "$_log" | grep -q 'INSTALL_FAILED_VERSION_DOWNGRADE'; then
    fail "$SERIAL holds a newer TaskMind than versionCode $WANT_CODE: raise android.versionCode in $APPDIR/app.json (tools/version.mjs bump does)"
  fi
  [ "$_rc" = 0 ] || fail 'adb install failed'
  adb -s "$SERIAL" shell am start -n "$PKG/$ACTIVITY" >/dev/null || fail 'the app installed but would not launch'
  # Polled, not one sleep-then-check: a cold React Native launch takes a moment to show up in the process list.
  RUNNING=0
  for _ in 1 2 3 4 5 6; do
    if adb -s "$SERIAL" shell 'ps -A' 2>/dev/null | grep -q "$PKG"; then RUNNING=1; break; fi
    sleep 3
  done
  [ "$RUNNING" = 1 ] || fail 'installed and launched but never showed up running'
  echo "installed and running: $PKG $WANT_V on $SERIAL (release, signed with $ANDROID_KEYSTORE)"
  ANDROID_DONE=1
  heavy_unlock
fi
