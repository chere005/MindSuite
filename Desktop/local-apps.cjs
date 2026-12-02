'use strict';

// The suite web exports MindSuite hosts from its own resources (resources/mindsuite-local/<key>), each at the path and origin
// the site serves it from, in a persistent session of its own (local-app.cjs, a byte copy of the standalone CalMind app's
// handler). CalMind is not in this table: it is the CalMind app's own (CalMind/apps/desktop/shell/calmind.cjs, staged from the
// installed CalMind app by stage-local.cjs), and MindSuite only gives it a pane and the session below.
//   mealmind  MealMind, which syncs through CalMind's API (/calmind/api/) with the same sign-in as CalMind.
//   acctmind  AcctMind, which never reaches a network: its ledger is local, and on macOS shared through one iCloud Drive file
//             (acctmind.cjs). Every request that is not one of its files is refused.

const { origin, assetPath, contentSecurityPolicy, inlineScriptHashes, installLocalApp } = require('./local-app.cjs');

const localApps = {
  // MealMind's photo reader (onnxruntime-web: a wasm module, run in a worker from its own script) reads the picked photo
  // from its blob: URL; the policy adds exactly what its retired Tauri shell's did for it.
  mealmind: { prefix: '/MealMind/', partition: 'persist:mealmind-local', network: true,
    csp: { script: ["'wasm-unsafe-eval'"], connect: ['blob:'] } },
  acctmind: { prefix: '/AcctMind/', partition: 'persist:acctmind-local', network: false },
};

/** CalMind's pane keeps the session it always had, so a MindSuite user stays signed in across the move to the CalMind app's code. */
const CALMIND_PARTITION = 'persist:calmind-local';

module.exports = { origin, localApps, CALMIND_PARTITION, assetPath, contentSecurityPolicy, inlineScriptHashes, installLocalApp };
