# mind-server

Origin of the shared PHP files (`lib/`: atomic, webauthn, mindsuite-auth, mindsuite-passkeys, mindsuite-app-signin (the code half of native and desktop app sign-in), mindsuite-reset-core (the emailed reset code every door shares, `msr_*`, state in `<store>/reset.json`), mail; `tools/`: their tests, `mindsuite-app-signin-test.php` (`php packages/mind-server/tools/mindsuite-app-signin-test.php`) and the fake SMTP server); CalMind, PlanMind, TaskMind and seancheren-site carry byte-identical copies as the shared-file manifest lists.
Tests run from CoreMind: `cd CoreMind && npm test` (atomic and mail suites here, the auth suites in `CoreMind/bin/test-mindsuite-auth.php`, `test-mindsuite-passwordless.php` and `test-mindsuite-reset.php`).
Never deployed from here: each app deploys its own copy.
