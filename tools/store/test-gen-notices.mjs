import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { lockedPackages, main } from './gen-notices.mjs';

test('notices cover locked packages, include separately shipped assets, and reject stale coverage', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mind-notices-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  function write(file, content) {
    const dest = path.join(root, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, typeof content === 'string' ? content : JSON.stringify(content));
  }
  const sample = { version: '1.0.0', license: 'MIT', integrity: 'sha512-first' };
  const locks = { packages: {
    'node_modules/example': sample,
    'node_modules/ignored-dev': { ...sample, dev: true },
    'node_modules/local-workspace': { resolved: 'packages/workspace', link: true },
  } };
  const projects = ['AcctMind', 'CalMind', 'MealMind', 'PlanMind', 'TaskMind', 'CalMind/apps/desktop', 'Desktop'];
  for (const app of projects) write(`${app}/package-lock.json`, locks);
  write('AcctMind/node_modules/example/package.json', { version: sample.version });
  write('AcctMind/node_modules/example/LICENSE', 'Copyright Example Authors\nPermission is granted.');
  write('AcctMind/node_modules/example/NOTICE', 'Example notice.');
  write('LICENSE', 'Copyright the app authors.');
  write('tools/store/license-sources.json', { extras: [{
    apps: ['MealMind'], name: 'Bundled model', license: 'Apache-2.0', source: 'upstream release', text: 'Model notice.',
  }] });
  for (const dir of ['ReadMind/public', 'packages/mind-core/src']) fs.mkdirSync(path.join(root, dir), { recursive: true });

  assert.deepEqual(lockedPackages(root).AcctMind.map((entry) => entry.name), ['example@1.0.0']);
  main(['--root', root, '--write']);
  main(['--root', root, '--check']);
  const module = fs.readFileSync(path.join(root, 'packages/mind-core/src/licenses.ts'), 'utf8');
  const catalog = JSON.parse(module.split('export default ')[1].slice(0, -2));
  assert.equal(catalog.texts[catalog.apps.MealMind.find((entry) => entry.name === 'Bundled model').text], 'Model notice.');
  const desktopNotices = fs.readFileSync(path.join(root, 'Desktop/THIRD-PARTY-NOTICES.txt'), 'utf8');
  assert.match(desktopNotices, /Example notice/);
  assert.doesNotMatch(desktopNotices, /CalMind/, 'MindSuite Desktop carries no CalMind');
  assert.match(fs.readFileSync(path.join(root, 'ReadMind/public/licenses.html'), 'utf8'), /Copyright the app authors/);
  sample.integrity = 'sha512-replacement';
  write('AcctMind/package-lock.json', locks);
  assert.throws(() => main(['--root', root, '--check']), /stale license text for example/);
});
