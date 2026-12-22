/**
 * The license texts are two thirds of what the web app used to download, and
 * almost nobody opens them: they are a script of their own, fetched when the
 * dialog opens. What must hold is that the page does not ask for them before
 * that, and that a failed fetch is said in the dialog, never over the app.
 */
import { expect, test } from '@playwright/test';
import { fresh, openMenu } from './helpers';

test('the license texts load when the dialog opens, and a failure can be tried again', async ({ page }) => {
  const asked: string[] = [];
  page.on('request', (r) => { if (/\/licenses-[^/]*\.js$/.test(r.url())) asked.push(r.url()); });
  await fresh(page);
  await openMenu(page);
  expect(asked, 'nothing asked for them yet').toEqual([]);

  await page.route('**/licenses-*.js', (route) => route.abort());
  await page.getByText('Software licenses', { exact: true }).click();
  await expect(page.getByText('The licenses could not be loaded.')).toBeVisible();
  await expect(page.getByTestId('fatal')).toHaveCount(0);

  await page.unroute('**/licenses-*.js');
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.getByText('Source Sans 3', { exact: true }).click();
  await expect(page.getByText('OFL-1.1')).toBeVisible();
  await expect(page.getByText(/SIL OPEN FONT LICENSE/i).first()).toBeVisible();
});
