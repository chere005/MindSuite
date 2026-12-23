import { defineConfig } from '@playwright/test';
import os from 'node:os';
import path from 'node:path';

// Each run owns one port, so several worktrees can run e2e side by side: PLANMIND_E2E_PORT=5190 npm run test:e2e
const port = Number(process.env.PLANMIND_E2E_PORT || 5188);
if (!Number.isInteger(port) || port < 1 || port > 65535) { throw new Error(`PLANMIND_E2E_PORT must be a port number, got "${process.env.PLANMIND_E2E_PORT}".`); }
const origin = `http://127.0.0.1:${port}`;
// CalMind's store the preview reads for the Day's CalMind events: a disposable directory of this run that e2e/calmind.spec.ts writes.
process.env.PLANMIND_E2E_CALMIND ??= path.join(os.tmpdir(), `planmind-e2e-calmind-${port}`);

export default defineConfig({
  testDir: './e2e', workers: 1,
  // The phone text walk fills a day of its own and looks at all of it: it runs on a preview of its own (playwright.phone.config.ts).
  testIgnore: /phone-text\.spec\.ts$/, retries: 0, use: { baseURL: origin, browserName: 'chromium', trace: 'retain-on-failure' },
  projects: [
    // Desktop runs every spec except the phone-only ones (file names containing "phone").
    { name: 'desktop', use: { viewport: { width: 1360, height: 900 } }, testIgnore: /phone[^/]*\.spec\.ts$/ },
    // Phone runs planner.spec.ts (the shell on a phone), the account menu and dragging (which have a phone half) and the phone specs.
    { name: 'phone', use: { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true }, testMatch: /(planner|account|drag|entry-look|listlayout|perf|[^/]*phone[^/]*)\.spec\.ts$/, testIgnore: /phone-text\.spec\.ts$/ },
    // WebKit (the engine of the iPhone app's WKWebView) covers schedule hit testing, mouse drags, the Month's scroll places and the all-day strip's grid layout. It is off unless asked for, because it needs
    // `npx playwright install webkit`: PLANMIND_E2E_WEBKIT=1 npx playwright test --project=webkit
    ...(process.env.PLANMIND_E2E_WEBKIT ? [{ name: 'webkit', use: { browserName: 'webkit' as const, viewport: { width: 1360, height: 900 } }, testMatch: /(drag|drag-owners|boundary-drag|entry-look|month-scroll|calmind-allday|stale-enter)\.spec\.ts$/ }] : []),
  ],
  // The preview (tools/fixture.mjs) signs in through the suite's shared sign-in only, with the site checkout's real /account/ pages and a scratch
  // shared store; it is ready once the two people are planted there. WebKit keeps no Secure cookie from plain http, so a WebKit run has the
  // loopback server drop that one attribute of the suite cookie (tools/preview-router.php). A SIGTERM (not Playwright's default SIGKILL) lets the preview remove its scratch world.
  webServer: { command: 'node tools/preview.mjs', env: { PLANMIND_PORT: String(port), PLANMIND_CALMIND_DIR: process.env.PLANMIND_E2E_CALMIND, ...(process.env.PLANMIND_E2E_WEBKIT ? { PLANMIND_E2E_LOOPBACK_COOKIE: '1' } : {}) }, url: `${origin}/__e2e/ready`, reuseExistingServer: false, timeout: 30000, gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 } },
});
