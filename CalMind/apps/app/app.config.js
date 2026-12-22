/**
 * app.json stays the source of truth; this wrapper adds what must not live in
 * a tracked file or must be possible to switch off:
 *
 * - the Apple team that signs the device build. The lanes export APPLE_TEAM_ID
 *   from the untracked .local/machine.env (tools/machine-env.sh); a run without
 *   it simply has no team to sign with.
 * - the push entitlement (aps-environment), ON unless CALMIND_APNS=0. The App
 *   ID has Push Notifications and the server has its key since 2026-12-22. A
 *   Mac whose CalMind profile lacks the capability cannot sign the build and
 *   xcodebuild says so; there, renew the profile, or build without push:
 *   `CALMIND_APNS=0 sh tools/build-platforms.sh --ios`. That app installs, but
 *   its APNs registration fails quietly (WatchBridgeModule.swift logs it; no
 *   token, no server wake-up push). tools/check-push-env.sh holds both
 *   settings to this.
 */
module.exports = ({ config }) => {
  config = { ...config, plugins: [...(config.plugins || []), require('../../../packages/typography/expo')(__dirname)] };
  const team = process.env.APPLE_TEAM_ID;
  const push = process.env.CALMIND_APNS !== '0';
  if (!team && !push) return config;
  const ios = { ...config.ios };
  if (team) ios.appleTeamId = team;
  if (push) ios.entitlements = { ...ios.entitlements, 'aps-environment': 'development' };
  return { ...config, ios };
};
