# Sign-in contract (passkeys, sessions, app sign-in)

Sign-in works across every MindSuite app and instance (2026-11-29). These are the things that, if changed, sign everyone out or orphan every passkey. Change one only on the owner's explicit word for that change, with a migration and the tests below green on the test instance first.

## Never change silently

- **Passkey relying party.** `rp_id` is the instance host (`seancheren.com`, `test.seancheren.com`, `dev.seancheren.com`) and `origin` is `https://<host>` (`msa_app_config`, `packages/mind-server/lib/mindsuite-auth.php`). A different rp_id, origin, `www.` variant or path invalidates every stored passkey for that instance.
- **Stored credentials.** The credential record shape, the public-key encoding and the sign-count rule in `mindsuite-passkeys.php` are read back for every sign-in. Add fields only; never rename, re-encode or drop one without a migration that reads both.
- **Ceremony rules.** `userVerification: 'required'`; a passkey is registered only after proof of a current credential, never a session cookie alone; account actions need a fresh assertion.
- **Sessions.** Cookie names are `MSSESS` plus the instance suffix, one per instance, with the store and key under `mindsuite_store_root` for that instance. Renaming a cookie, path or store signs everyone out.
- **One canon.** `packages/mind-server/lib` is the only source. CalMind, PlanMind, TaskMind and seancheren-site carry byte-identical copies (`tools/shared-files.json`; the site pins hashes in `tools/mindsuite-canon.sha256`). Never edit a copy; change the canon, copy down, and run `node tools/check-shared.mjs` (with `MIND_SITE_DIR=… --external` for the site).
- **App sign-in.** Native and desktop apps sign in only through `/account/app/` (PKCE S256, 120 s, one attempt; the confirm is a POST). `MSA_NATIVE_WEB_PATHS` maps each app to its web path; changing an entry needs a site deploy in the same release as the app that depends on it. A moved entry keeps its old path in `MSA_NATIVE_WEB_LEGACY_PATHS` (accepted, never issued) while shells that cannot follow it are installed: TaskMind keeps `/taskmind/` for the farewell TaskMind 1.3.0 shells, whose existing credential keeps opening the interim page; a fresh sign-in in such a shell fails (the shell requires the reply to name `/taskmind/`), so after a sign-out those users move to MindSuite Desktop or the Expo phone app.
- **One MindSuite sign-in (owner's word, 2026-12-01).** The MindSuite account is shared completely across apps: in MindSuite Desktop one browser trip and one Continue sign every account app in (`Desktop/suite-signin.cjs`). The request names several apps (`apps=a,b,…`, each with its own `state_<app>` and S256 `code_challenge_<app>`, one `http://127.0.0.1:<port>/signin` return only); the site checks it strictly (`msa_app_signin_suite_ok`: registered apps only, each once, distinct challenges, 2 to `MSA_APP_SIGNIN_SUITE_MAX`) and one confirm issues one code per app, all or none within the live-code budget (`msa_app_signin_issue_many`). Each code is then exactly a single-app code (its own row, app, challenge, 120 s, one attempt) and is redeemed as that app always redeems it, so every app still holds only its own credential. Sign-in stays in the system browser. "Sign Out of MindSuite" ends each app's credential (PlanMind and TaskMind through `session.php {"signout": token, "app": app}`, which ends only a live `native_<app>` session of that app).
- **No second door.** No in-app password forms, no per-app user files, no legacy stores. Apps redirect to `/account/?next=`. A shared-login outage answers 503, never a fallback form.
- **Password slowdown and reset.** Failed guesses trigger a per-address ladder and an account-wide slowdown after 30 failures. It applies to every address because NFSN addresses are forgeable; it delays wrong guesses but never denies the correct password. Never add an address-based exemption. Email reset, operator unlock and passkeys remain available and clear the slowdown state.
- **Secrets.** Auth keys and the migration token go through `tools/server-config.sh` (site) as data, never into code, logs or tracked files. Admin calls use the `X-MindSuite-Migration-Token` header (NFSN drops `Authorization`).

## Gates that must stay on

- `npm run test:auth` (auth, passwordless, reset, WebAuthn, app sign-in suites, the MindSuite multi-app request among them) runs in the root `npm run preflight`, so it gates every push to `main`. Never skip or weaken it; a change to sign-in adds a case there.
- The site's `php tools/test.php` covers the copies, canon pin, lockout, caps, signup and reset; it runs in the site's `tdtp`.
- After any change to sign-in code, deploy to the test instance first and run CalMind's opt-in live specs against it (from `CalMind/`, `CALMIND_LIVE_URL=https://test.seancheren.com/calmind/ npx playwright test e2e/live-passkey.spec.ts`); they refuse production. Only then ship to production.
- Releases of any app that touches a copy of the canon keep the copy byte-identical (the drift check fails the lane otherwise).

## Reference

Operating details, recovery and history: `seancheren-site/docs/MINDSUITE-LOGIN.md`.
