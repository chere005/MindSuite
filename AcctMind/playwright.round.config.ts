import { defineConfig } from '@playwright/test';
import { assertFresh } from './e2e/freshness';

/**
 * The rounded-corner check (e2e/roundcorners.round.ts), once per display scale and window size.
 *
 * "os" is how Windows, Linux and macOS scale a display and how a browser zooms: layout is in device pixels. Chromium
 * takes that scale at launch, so each is its own project. "device" is how phones and tablets scale. 1280 and 1000 wide
 * draw the wide (desktop-size) layout, 420 the phone layout. ACCTMIND_ROUND=quick keeps the three that catch a thin
 * outline; a release runs them all.
 *
 * Its own port, so it can run beside the gesture suite (8791).
 */
assertFresh(__dirname);

const BASE = process.env.ACCTMIND_BASE_URL || '/AcctMind';
const PORT = Number(process.env.ACCTMIND_ROUND_PORT || 8799);

const os = (scale: number, width: number, height: number) => ({
  name: `os-${scale}x-${width}`,
  use: { viewport: null, deviceScaleFactor: undefined, launchOptions: { args: [`--force-device-scale-factor=${scale}`, `--window-size=${width},${height}`] } },
});
const device = (scale: number, width: number, height: number) => ({
  name: `device-${scale}x-${width}`,
  use: { viewport: { width, height }, deviceScaleFactor: scale },
});
const all = [
  ...[1, 1.1, 1.25, 1.5, 1.75, 2, 2.5].map((s) => os(s, 1280, 820)),
  ...[1, 1.25, 1.5].map((s) => os(s, 1000, 760)),
  ...[1.5, 2, 3].map((s) => device(s, 420, 900)),
  device(1.25, 1280, 820),
];
const quick = [os(1.25, 1280, 820), os(1, 1000, 760), device(1.5, 420, 900)];

export default defineConfig({
  testDir: './e2e',
  testMatch: 'roundcorners.round.ts',
  outputDir: 'test-results/round',
  reporter: [['list']],
  timeout: 900_000,
  retries: 0,
  workers: 1,
  use: { baseURL: `http://127.0.0.1:${PORT}${BASE}/`, actionTimeout: 15_000 },
  expect: { timeout: 5_000 },
  projects: process.env.ACCTMIND_ROUND === 'quick' ? quick : all,
  webServer: {
    command: 'node e2e/serve.mjs',
    env: { PORT: String(PORT) },
    url: `http://127.0.0.1:${PORT}${BASE}/`,
    reuseExistingServer: !process.env.CI,
    stdout: 'ignore',
  },
});
