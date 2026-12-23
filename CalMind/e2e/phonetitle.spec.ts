import { expect, test } from '@playwright/test';
import { enroll, uniqueUser } from './account';

/** A page title is never cut on a phone, and all tabs draw it at one size (the owner, 2026-12-23). */
for (const width of [320, 390, 430]) {
  test(`the page title is whole and one size on every tab at ${width} wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await enroll(page, uniqueUser('tt'));
    const sizes: number[] = [];
    for (const [tab, title] of [['reminders', 'Reminders'], ['calendar', 'Calendar'], ['add', 'Add'], ['notes', 'Notes'], ['habits', 'Habits']] as const) {
      await page.getByTestId(`tab-${tab}`).click();
      const heading = page.getByTestId('suite-topbar').or(page.getByTestId('suite-topbar-title')).getByText(title, { exact: true });
      await expect(heading).toBeVisible();
      await expect.poll(() => heading.evaluate((el) => el.scrollWidth - el.clientWidth), { message: `${title} is whole` }).toBeLessThanOrEqual(0);
      sizes.push(await heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize)));
    }
    expect(new Set(sizes).size, `one size: ${sizes}`).toBe(1);
    expect([28, 24, 20]).toContain(sizes[0]);
  });
}
