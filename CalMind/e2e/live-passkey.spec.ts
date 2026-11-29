import { expect, test, type Page } from '@playwright/test';
import { expectSignedOut, signIn, signInAtAccount } from './account';
import { LIVE, SKIP_NO_ACCOUNT, SKIP_NO_TARGET, accountAvailable, liveAccount } from './live';

/**
 * The passkey ceremony against a DEPLOYED test instance, on the suite's shared sign-in.
 *
 * The local run (passkey.spec.ts) proves the wiring; it cannot prove the things that only exist once this is served from a
 * real domain over real TLS: the relying-party id derived from a host that is not localhost, an origin with no port, and a
 * secure context that is genuine rather than granted by exception. Those fail invisibly: every passkey simply stops
 * working, with no error until someone tries to sign in.
 *
 * Passkeys are the suite's: added and used on the target's /account/ page, never in the app. So this signs in the real
 * way (the app sends the browser to /account/ and back), adds a passkey there, signs out in the app, and comes back in
 * with the passkey alone, no username typed. Then it removes the passkey it added, so a named account is left as it was.
 *
 * Opt-in (e2e/live.ts has the rules; nothing runs against production, and there is no default target):
 *
 *   CALMIND_LIVE_URL=https://test.<domain>/calmind/ CALMIND_LIVE_USER=… CALMIND_LIVE_PASSWORD=… npx playwright test live-passkey
 *   CALMIND_LIVE_URL=http://localhost:PORT/calmind/ npx playwright test live-passkey   # the harness standing in
 *
 * On loopback use `localhost`, not an IP address: WebAuthn refuses an IP as a relying-party id.
 */
test.skip(!LIVE, SKIP_NO_TARGET);
test.skip(!accountAvailable(LIVE), SKIP_NO_ACCOUNT);
test.skip(!!LIVE?.ipHost, 'WebAuthn refuses an IP address as a relying-party id: name the target by host name (localhost on loopback)');

/** Attach a virtual authenticator to the page; the returned function detaches it again. */
async function virtualAuthenticator(page: Page): Promise<() => Promise<void>> {
  const client = await page.context().newCDPSession(page);
  await client.send('WebAuthn.enable');
  const { authenticatorId } = await client.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2', transport: 'internal', hasResidentKey: true,
      hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true,
    },
  });
  return async () => { await client.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId }); };
}

test('a passkey added at /account/ signs the app in on the live target, end to end', async ({ page }) => {
  test.setTimeout(180_000);
  const t = LIVE!;
  const accountPage = new URL(`/account/?next=${encodeURIComponent(new URL(t.base).pathname)}`, t.base).href;
  const { user, password, planted } = await liveAccount(page.request, t, 'livepk');
  const label = `live-e2e-${Date.now()}`;

  const detachAuthenticator = await virtualAuthenticator(page);
  await signIn(page, user, { at: t.base, password, timeout: 30_000 });

  let added = false;
  let removed = false;
  let cleanupError: Error | null = null;
  try {
    // Add one where the suite keeps them: prove the password, then the ceremony.
    await page.goto(accountPage);
    await expect(page.locator('#passkey-label')).toBeAttached({ timeout: 30_000 });
    // The verify form and the Remove form render only for an account with a password; a passkey-only one cannot run this.
    test.skip(
      (await page.locator('#passkey-verify-password').count()) === 0,
      'CALMIND_LIVE_USER must have a password: /account/ offers password verification only to such an account',
    );
    await page.locator('#passkey-label').fill(label);
    const verify = page.locator('#passkey-verify-password');
    await verify.getByLabel('Current password').fill(password);
    await verify.getByRole('button', { name: 'Verify password to add a passkey' }).click();
    await page.locator('#passkey-add').click();
    await expect(
      page.locator('.passkey', { hasText: label }),
      'the real domain accepts the ceremony: an IP or a bad RP id would not',
    ).toBeVisible({ timeout: 30_000 });
    added = true;

    // Sign out in the app, then back in with no username and no password typed anywhere.
    await page.goto(t.base);
    await page.getByTestId('topbar-sync').click();
    await page.getByText('Sign out', { exact: true }).click();
    await expectSignedOut(page, 30_000);
    if (!page.url().includes('/account/')) {
      await page.getByTestId('shared-signin').click();
      await page.waitForURL((u) => u.pathname.startsWith('/account/'), { timeout: 30_000 });
    }
    await page.locator('#passkey-login').click();
    await page.waitForURL((u) => u.href.startsWith(t.base), { timeout: 30_000 });
    await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('topbar-sync').first()).toBeVisible();
  } finally {
    // Leave a named account as it was: remove the passkey this run added (its password proves it). A failure after the
    // add may leave the page signed out, so sign in with the password first. A cleanup failure is logged, not thrown here:
    // it must not replace the error that got here (the one that matters, e.g. an RP-id or origin problem). After a passing
    // test it fails the test below.
    if (added) {
      try {
        // Detach the authenticator first: /account/'s conditional (autofill) passkey request would otherwise sign in with
        // the test passkey and navigate away mid password sign-in.
        await detachAuthenticator();
        await page.goto(accountPage);
        const signedIn = page.locator('#passkey-label');
        const form = page.getByRole('button', { name: 'Sign in', exact: true });
        await expect.poll(async () => (await signedIn.count()) > 0 || (await form.count()) > 0, { timeout: 30_000 }).toBe(true);
        if ((await signedIn.count()) === 0) {
          await expect(form).toBeVisible({ timeout: 30_000 });
          await signInAtAccount(page, user, password);
          await page.waitForURL((u) => !u.pathname.startsWith('/account/'), { timeout: 30_000 });
          await page.goto(accountPage);
          await expect(signedIn).toBeAttached({ timeout: 30_000 });
        }
        const row = page.locator('.passkey', { hasText: label });
        await row.locator('summary', { hasText: 'Remove' }).click({ timeout: 30_000 });
        await row.getByLabel('Current password').fill(password, { timeout: 30_000 });
        await row.getByRole('button', { name: 'Remove passkey' }).click({ timeout: 30_000 });
        await expect(page.locator('.passkey', { hasText: label })).toHaveCount(0, { timeout: 30_000 });
        removed = true;
      } catch (err) {
        cleanupError = err as Error;
        console.error(`\n  ${t.base}: could not remove the test passkey '${label}' from the account: ${(err as Error).message}\n`);
      }
    }
  }
  // Reached only when the test itself passed: then a passkey left behind is this run's failure.
  if (cleanupError) throw cleanupError;
  if (!planted && removed) console.log(`\n  ${t.base}: the named account is unchanged (its test passkey was removed)\n`);
});
