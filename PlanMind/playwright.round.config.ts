import { defineConfig } from '@playwright/test';
import os from 'node:os';
import path from 'node:path';

/**
 * The rounded-corner check (e2e/roundcorners.round.ts), once per display scale and window size.
 *
 * "os" is how Windows, Linux and macOS scale a display and how a browser zooms: layout is in device pixels. Chromium takes that
 * scale at launch, so each is its own project. "device" is how phones and tablets scale. PLANMIND_ROUND=quick keeps the three that
 * catch a thin outline; a release runs them all. It drives the Expo export like the other browser specs: `npm run build` first.
 *
 *   npx playwright test -c playwright.round.config.ts            PLANMIND_ROUND_OUT=<dir> keeps an enlarged crop of each defect
 */
const port = Number(process.env.PLANMIND_ROUND_PORT || 8797);
if (!Number.isInteger(port) || port < 1 || port > 65535) { throw new Error(`PLANMIND_ROUND_PORT must be a port number, got "${process.env.PLANMIND_ROUND_PORT}".`); }
const origin = `http://127.0.0.1:${port}`;
// CalMind's store the preview reads for the Day's CalMind events: a disposable directory of this run that the walk writes.
process.env.PLANMIND_E2E_CALMIND ??= path.join(os.tmpdir(), `planmind-round-calmind-${port}`);

const scaled = (scale: number, width: number, height: number) => ({
  name: `os-${scale}x-${width}`,
  use: { viewport: null, deviceScaleFactor: undefined, launchOptions: { args: [`--force-device-scale-factor=${scale}`, `--window-size=${width},${height}`] } },
});
const device = (scale: number, width: number, height: number) => ({
  name: `device-${scale}x-${width}`,
  use: { viewport: { width, height }, deviceScaleFactor: scale },
});
const all = [
  ...[1, 1.1, 1.25, 1.5, 1.75, 2, 2.5].map(s => scaled(s, 1280, 820)),
  ...[1, 1.25, 1.5].map(s => scaled(s, 1000, 760)),
  ...[1.5, 2, 3].map(s => device(s, 420, 900)),
  device(1.25, 1280, 820),
];
const quick = [scaled(1.25, 1280, 820), scaled(1, 1000, 760), device(1.5, 420, 900)];

export default defineConfig({
  testDir: './e2e',
  testMatch: 'roundcorners.round.ts',
  outputDir: 'test-results/round',
  timeout: 600_000,
  retries: 0,
  workers: 1,
  use: { baseURL: origin, browserName: 'chromium', actionTimeout: 30_000 },
  projects: process.env.PLANMIND_ROUND === 'quick' ? quick : all,
  // The preview (tools/fixture.mjs), as playwright.config.ts starts it. A SIGTERM (not Playwright's default SIGKILL) lets it remove its scratch world.
  webServer: { command: 'node tools/preview.mjs', env: { PLANMIND_PORT: String(port), PLANMIND_CALMIND_DIR: process.env.PLANMIND_E2E_CALMIND }, url: `${origin}/__e2e/ready`, reuseExistingServer: false, timeout: 30000, gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 } },
});
