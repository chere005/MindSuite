# mind-server

Origin of the shared PHP files (`lib/`: atomic, webauthn, mindsuite-auth, mindsuite-passkeys, mindsuite-app-signin (the code half of native and desktop app sign-in), mindsuite-reset-core (the emailed reset code every door shares, `msr_*`, state in `<store>/reset.json`), mail; `tools/`: their tests (the auth, passwordless, reset, webauthn and app sign-in ones run by the root `npm run test:auth`) and the fake SMTP server); CalMind, PlanMind, TaskMind and seancheren-site carry byte-identical copies as the shared-file manifest lists.
Tests run from the suite root: `npm test` (the atomic, auth and mail suites in `tools/` here, then `@mind/core`); `npm run test:auth` runs `tools/test-mindsuite-auth.php`, `test-mindsuite-passwordless.php`, `test-mindsuite-reset.php`, `webauthn-test.php` and `mindsuite-app-signin-test.php` alone.
Never deployed from here: each app deploys its own copy.
Standing contract: `docs/AUTH-CONTRACT.md` at the suite root lists what must never change silently (rp_id/origin, credential records, cookies, the one canon, app sign-in paths) and the gates that must stay on.
