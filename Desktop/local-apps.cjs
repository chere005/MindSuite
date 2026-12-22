'use strict';

// Where each suite app MindSuite shows comes from. Nothing here is a second version of an app that has its own release:
//   calmind   the installed CalMind app itself (calmind-host.cjs), in the session below.
//   planmind, taskmind   the live site (native-signin.cjs).
//   mealmind  the live site too: its page, its service worker for when there is no network, and CalMind's API
//             (/calmind/api/) with the same sign-in as CalMind.
//   acctmind  the one app MindSuite carries (resources/mindsuite-local/acctmind), served at the path and origin the site
//             serves it from (local-app.cjs, a byte copy of the CalMind app's handler). It never reaches a network: its
//             ledger is local, and on macOS shared through one iCloud Drive file (acctmind.cjs); every request that is not
//             one of its files is refused. tools/check-hosted.mjs keeps it the released AcctMind.

const { origin, assetPath, contentSecurityPolicy, inlineScriptHashes, installLocalApp } = require('./local-app.cjs');

const localApps = {
  acctmind: { prefix: '/AcctMind/', partition: 'persist:acctmind-local', network: false },
};

/** The sessions CalMind's and MealMind's panes always had, so what is saved there, and the sign-in, stay. */
const CALMIND_PARTITION = 'persist:calmind-local';
const MEALMIND = {
  partition: 'persist:mealmind-local',
  // A test's own export only (main.cjs): the policy its photo reader needs (onnxruntime-web, reading the photo's blob: URL).
  prefix: '/MealMind/', network: true, csp: { script: ["'wasm-unsafe-eval'"], connect: ['blob:'] },
};

module.exports = { origin, localApps, CALMIND_PARTITION, MEALMIND, assetPath, contentSecurityPolicy, inlineScriptHashes, installLocalApp };
