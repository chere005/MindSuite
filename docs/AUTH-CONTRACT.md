# Sign-in contract (passkeys, sessions, app sign-in)

Sign-in works across every MindSuite app and instance (2026-11-29). These are the things that, if changed, sign everyone out or orphan every passkey. Change one only on the owner's explicit word for that change, with a migration and the tests below green on the test instance first.

## Never change silently

- **Passkey relying party.** `rp_id` is the instance host (`seancheren.com`, `test.seancheren.com`, `dev.seancheren.com`) and `origin` is `https://<host>` (`msa_app_config`, `packages/mind-server/lib/mindsuite-auth.php`). A different rp_id, origin, `www.` variant or path invalidates every stored passkey for that instance.
- **Stored credentials.** The credential record shape, the public-key encoding and the sign-count rule in `mindsuite-passkeys.php` are read back for every sign-in. Add fields only; never rename, re-encode or drop one without a migration that reads both.
- **Ceremony rules.** `userVerification: 'required'`; a passkey is registered only after proof of a current credential, never a session cookie alone; account actions need a fresh assertion.
- **Sessions.** Cookie names are `MSSESS` plus the instance suffix, one per instance, with the store and key under `mindsuite_store_root` for that instance. Renaming a cookie, path or store signs everyone out.
- **One canon.** `packages/mind-server/lib` is the only source. CalMind, PlanMind, TaskMind and seancheren-site carry byte-identical copies (`tools/shared-files.json`; the site pins hashes in `tools/mindsuite-canon.sha256`). Never edit a copy; change the canon, copy down, and run `node tools/check-shared.mjs` (with `MIND_SITE_DIR=… --external` for the site).
- **App sign-in.** Native and desktop apps sign in only through `/account/app/` (PKCE S256, 120 s, one attempt; the confirm is a POST). `MSA_NATIVE_WEB_PATHS` maps each app to its web path; changing an entry needs a site deploy in the same release as the app that depends on it.
- **No second door.** No in-app password forms, no per-app user files, no legacy stores. Apps redirect to `/account/?next=`. A shared-login outage answers 503, never a fallback form.
- **Lockout and reset.** The account-wide lock binds every address (NFSN addresses are forgeable); the way out is the emailed reset, the operator unlock or a passkey. Never add an address-based exemption.
- **Secrets.** Auth keys and the migration token go through `tools/server-config.sh` (site) as data, never into code, logs or tracked files. Admin calls use the `X-MindSuite-Migration-Token` header (NFSN drops `Authorization`).

## Gates that must stay on

- `npm run test:auth` (auth, passwordless, reset, WebAuthn, app sign-in suites) runs in the root `npm run preflight`, so it gates every push to `main`. Never skip or weaken it; a change to sign-in adds a case there.
- The site's `php tools/test.php` covers the copies, canon pin, lockout, caps, signup and reset; it runs in the site's `tdtp`.
- After any change to sign-in code, deploy to the test instance first and run CalMind's opt-in live specs against it (from `CalMind/`, `CALMIND_LIVE_URL=https://test.seancheren.com/calmind/ npx playwright test e2e/live-passkey.spec.ts`); they refuse production. Only then ship to production.
- Releases of any app that touches a copy of the canon keep the copy byte-identical (the drift check fails the lane otherwise).

## Reference

Operating details, recovery and history: `seancheren-site/docs/MINDSUITE-LOGIN.md`.
