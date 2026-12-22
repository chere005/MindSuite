import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { installTypography } from '../packages/typography/web.mjs';

const require = createRequire(import.meta.url);
for (const app of ['CalMind/apps/app', 'MealMind/app', 'PlanMind/apps/app', 'TaskMind/apps/app', 'AcctMind/apps/app']) {
  test(app + ' ships the same native family for labels and inputs', () => {
    const config = require(resolve(app, 'app.config.js'));
    const { plugins } = typeof config === 'function' ? config({ config: {} }) : config.expo;
    const [, options] = plugins.find(p => p[0] === 'expo-font');
    const [android] = options.android.fonts;
    assert.equal(android.fontFamily, 'Source Sans 3');
    assert.deepEqual(android.fontDefinitions.map(f => f.path), options.ios.fonts);
    for (const weight of [400, 500, 600]) {
      assert.ok(android.fontDefinitions.some(f => f.weight === weight && f.style === 'normal'));
    }
    for (const file of options.ios.fonts) assert.equal(readFileSync(resolve(app, file)).readUInt32BE(0), 0x10000);
    const root = join(app, 'src');
    for (const name of readdirSync(root, { recursive: true })) {
      if (!name.endsWith('.tsx') || name === 'Typography.tsx') continue;
      const source = readFileSync(join(root, name), 'utf8');
      assert.doesNotMatch(source, /import\s*\{[^}]*\b(?:Text|TextInput)\b[^}]*\}\s*from ['"]react-native['"]/, name);
    }
  });
}

test('offline export contains both variable faces and exactly one stylesheet link', t => {
  const dir = mkdtempSync(join(tmpdir(), 'suite-font-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'index.html');
  const html = installTypography(file, '<head></head>');
  assert.equal(installTypography(file, html), html);
  assert.match(html, /href="\.\/fonts\/suite.css"/);
  const css = readFileSync(join(dir, 'fonts/suite.css'), 'utf8');
  const assets = [...css.matchAll(/url\("(.+?)"\)/g)];
  assert.equal(assets.length, 2);
  for (const [, asset] of assets) {
    assert.equal(readFileSync(join(dir, 'fonts', asset)).toString('ascii', 0, 4), 'wOF2');
  }
});

test('Metro supplies the offline stylesheet and both fonts without intercepting app routes', () => {
  const withTypography = require('../packages/typography/metro');
  const config = withTypography({ server: { enhanceMiddleware: next => next } });
  const serve = config.server.enhanceMiddleware(() => 'passed through');
  const response = {
    setHeader(name, value) { assert.equal(name, 'Content-Type'); this.type = value; },
    end(data) { this.data = data; },
  };
  for (const asset of ['suite.css', 'source-sans-3.woff2', 'source-sans-3-italic.woff2']) {
    serve({ url: '/__suite_fonts/' + asset + '?v=1' }, response);
    assert.equal(response.type, asset.endsWith('.css') ? 'text/css' : 'font/woff2');
    assert.deepEqual(response.data, readFileSync('packages/typography/web/' + asset));
  }
  for (const url of ['/index.bundle', '/__suite_fonts/../expo.js']) {
    assert.equal(serve({ url }, response), 'passed through');
  }
});
