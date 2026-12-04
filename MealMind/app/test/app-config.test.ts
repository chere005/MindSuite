import { createRequire } from 'node:module';
import { afterEach, expect, it, vi } from 'vitest';

const req = createRequire(import.meta.url);
const configure = req('../app.config.js');
const { expo: config } = req('../app.json');

afterEach(() => vi.unstubAllEnvs());

it('keeps native OCR asset paths relative to the app bundle', () => {
  vi.stubEnv('MEALMIND_WEB', undefined);
  vi.stubEnv('APPLE_TEAM_ID', 'TEAMID0000');

  const native = configure({ config });
  expect(native.experiments?.baseUrl).toBeUndefined();
  expect(native.ios.appleTeamId).toBe('TEAMID0000');
});

it('keeps the /MealMind prefix on explicit web runs', () => {
  vi.stubEnv('MEALMIND_WEB', '1');

  expect(configure({ config }).experiments.baseUrl).toBe('/MealMind');
  expect(config.experiments?.baseUrl).toBeUndefined();
});
