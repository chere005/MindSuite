/**
 * app.json stays the source of truth; this wrapper adds what must not live in
 * a tracked file or must not be on by default:
 *
 * - the Apple team that signs the device build. The lanes export APPLE_TEAM_ID
 *   from the untracked .local/machine.env (tools/machine-env.sh); a run without
 *   it simply has no team to sign with.
 * - the push entitlement (aps-environment), OPT-IN with CALMIND_APNS=1. A
 *   provisioning profile without the Push Notifications capability refuses a
 *   device build that declares it, so by default the app declares none: it
 *   builds and installs, and its APNs registration fails quietly
 *   (WatchBridgeModule.swift logs it; no token, no server wake-up push). Turn
 *   it on once the App ID has Push Notifications and the profile is
 *   regenerated: `CALMIND_APNS=1 sh tools/build-platforms.sh --ios`
 *   (tools/check-push-env.sh holds both settings to this).
 */
module.exports = ({ config }) => {
  config = { ...config, plugins: [...(config.plugins || []), require('../../../packages/typography/expo')(__dirname)] };
  const team = process.env.APPLE_TEAM_ID;
  const push = process.env.CALMIND_APNS === '1';
  if (!team && !push) return config;
  const ios = { ...config.ios };
  if (team) ios.appleTeamId = team;
  if (push) ios.entitlements = { ...ios.entitlements, 'aps-environment': 'development' };
  return { ...config, ios };
};
