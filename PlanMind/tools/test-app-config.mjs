import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const configure = require('../apps/app/app.config.js');
const { expo: config } = require('../apps/app/app.json');

function configureFor(env) {
  const previous = process.env;
  try {
    process.env = env;
    return configure({ config });
  } finally {
    process.env = previous;
  }
}

test('native assets stay relative and the signing team is applied', () => {
  const native = configureFor({ APPLE_TEAM_ID: 'TEAMID0000' });
  assert.equal(native.experiments?.baseUrl, undefined);
  assert.deepEqual(native.ios, { ...config.ios, appleTeamId: 'TEAMID0000' });
});

test('web assets keep the PlanMind deployment prefix', () => {
  assert.equal(configureFor({ PLANMIND_WEB: '1' }).experiments.baseUrl, '/PlanMind');
  assert.equal(config.experiments?.baseUrl, undefined);
});
