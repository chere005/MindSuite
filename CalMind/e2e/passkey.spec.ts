import { expect, test, type Page } from '@playwright/test';
import { LOCALHOST_BASE } from './port';
import { enroll, expectSignedOut, signIn, PASSWORD } from './account';

/**
 * A passkey, driven through a real ceremony, on the suite's shared sign-in.
 *
 * Passkeys are the suite's: they are added and used on the site's /account/
 * page, and the app's Settings has no passkey section of its own (nor its
 * sign-in card a passkey button). So the ceremony is the account page's, and
 * what this proves of the app is the wiring around it: a passkey added there
 * signs this browser into the app with no username typed, and the password
 * still does. (The app's own passkey section, and its "could not check"
 * state when the list did not load, went with the legacy sign-in.)
 *
 * It runs against http://localhost rather than the harness's usual 127.0.0.1,
 * because WebAuthn forbids an IP address as a relying-party id — a rule worth
 * knowing before it is met on a staging box that is reached by address.
 * localhost is both a legal RP id and a secure context, so the ceremony is the
 * real one.
 *
 * What this proves, and what it does not. Chromium's virtual authenticator
 * does the real cryptography, so the whole path is exercised: button, CBOR,
 * COSE key, signature, session. But the authenticator always signs CORRECTLY,
 * so nothing here notices if the server stops checking. That was measured,
 * not assumed — with openssl_verify() short-circuited to success these two
 * specs still passed, and only server/tools/test.php went red.
 *
 * So: this file is the wiring, and the PHP suite is the verification. Neither
 * one alone is worth much, and it would be easy to believe otherwise.
 */
const BASE = LOCALHOST_BASE;

async function virtualAuthenticator(page: Page): Promise<void> {
  const client = await page.context().newCDPSession(page);
  await client.send('WebAuthn.enable');
  await client.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,       // discoverable: login asks for no username
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
}

test('a passkey added at /account/ signs the app in with no username, and the password still works', async ({ page, browser }) => {
  test.setTimeout(90_000);
  await virtualAuthenticator(page);

  const user = `pk${Date.now()}`;
  await enroll(page, user, { at: BASE });

  // The app offers none of its own.
  await page.getByTestId('topbar-sync').click();
  await page.getByText('Settings', { exact: true }).click();
  await expect(page.getByTestId('export-data'), 'the Settings card is open').toBeVisible();
  await expect(page.getByTestId('passkey-section')).toHaveCount(0);

  // Add one where the suite keeps them: prove the password, then the ceremony.
  await page.goto(new URL('/account/?next=/calmind/', BASE).href);
  const verify = page.locator('#passkey-verify-password');
  await verify.getByLabel('Current password').fill(PASSWORD);
  await verify.getByRole('button', { name: 'Verify password to add a passkey' }).click();
  await page.locator('#passkey-add').click();
  // Listed: the page reloads with the new passkey's row and the way to add another with it.
  await expect(page.getByRole('button', { name: 'Verify existing passkey to add another' })).toBeVisible({ timeout: 20_000 });

  // Sign out in the app, then back in with no username and no password typed anywhere.
  await page.goto(BASE);
  await page.getByTestId('topbar-sync').click();
  await page.getByText('Sign out', { exact: true }).click();
  await expectSignedOut(page);
  await page.locator('#passkey-login').click();
  await page.waitForURL(BASE, { timeout: 20_000 });
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });

  // The password is still a way in — a passkey is an addition, and a device
  // left at home must not lock anyone out of their own account. Another
  // browser, with no authenticator: here the account page's passkey autofill
  // would sign in before the password was typed.
  const other = await browser.newContext();
  try {
    await signIn(await other.newPage(), user, { at: BASE });
  } finally { await other.close(); }
});

test('a signed-out browser is sent to the account page, and the app draws no passkey button of its own', async ({ page }) => {
  await page.goto(BASE);
  await expectSignedOut(page);
  expect(page.url()).toContain('/account/?next=');
  await expect(page.getByTestId('passkey-signin')).toHaveCount(0);
});
