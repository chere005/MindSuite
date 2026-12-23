import { defineConfig } from '@playwright/test';
import base from './playwright.config';

/**
 * The phone text test (e2e/phone-text.spec.ts) on a preview of its own: its day is today's, so it cannot share the store of
 * the other specs. `npm run build` first; `npm run test:phone`.
 */
export default defineConfig({
  ...base,
  testIgnore: [],
  projects: [{ name: 'phone', testMatch: /phone-text\.spec\.ts$/, use: { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true } }],
});
