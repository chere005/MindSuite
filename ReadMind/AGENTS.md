<!-- AgentSuite:reference:begin -->
Read and follow the shared baseline at `~/GIT/AgentSuite/AGENTS.md` before working here.
If the checkout is elsewhere, locate `AgentSuite/AGENTS.md` beside this repository's main checkout.
The shared `dtp` and `tdtp` definitions, authorization, and installed result apply in every project and worktree; local lane details do not redefine them.
@~/GIT/AgentSuite/AGENTS.md
<!-- AgentSuite:reference:end -->

# Working on ReadMind

## Rules

- Web only: `public/index.php` renders everything, `lib/app.php` is the whole lib. This file wins over `ARCHITECTURE.md` on conflict.
- **No accounts here.** Sign-in is the suite's shared sign-in only (the site's `mss_app_gate_with`, per instance: lib, lib-test, lib-dev); no form, no password, no session of ours; unavailable = 503. Password work belongs on the site's `/account/`.
- The partner's original page stays untouched; a fix worth both places is copied by hand and said so in the commit. Two-press delete + rich-text helpers were copied from the site's lib; watch for drift.
- An outline on a rounded shape (border, outline, box-shadow ring) is `var(--ring)` wide, never `1px`; a new control or state gets a stop in `tools/round-check.config.mjs` in the same change.

## Commands

```
php -S 127.0.0.1:8795 -t public     # the app; sign-in needs a reachable CalMind
php tools/test.php                  # lint, store round-trip, the shared sign-in against a copy of the site lib (READMIND_TEST_SITE_LIB; else the paired seancheren-site-<suffix> worktree, then seancheren-site; an older ?array door fails)
node tools/phone-text.mjs           # phone text at 320-430 (nothing under 13, cut or overlapping) and the old sizes at 1280; needs Playwright
node tools/round-check.mjs          # every screen at every display scale: no pixelated rounded corner (--quick; needs Playwright, --playwright <dir>; port 8801)
./deploy.sh | prod | all            # lint, then the rounded-corner check (all scales; --quick: five), then rsync to seancheren.com subpath /ReadMind; readmind-data* never synced
```

- Release lanes `tools/dtp.sh` / `tdtp.sh`; the tag is the version (no version file). npm-free, build-free.

## Traps

- "gate shows (missing: Sign in…)" in tests → killed run left the mock CalMind (8797) / app (8796) bound → `lsof -ti tcp:8796` (and 8797), kill. Harness sends children's output to `/dev/null` and reaps them; keep it so.
- openrsync hangs forever at zero CPU on `--delete-excluded` → use `-rLptzv -e "ssh -o BatchMode=yes"` and delete nothing; BatchMode so ssh fails instead of prompting.
