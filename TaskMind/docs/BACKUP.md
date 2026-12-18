# Daily backup and the PC pull door

The server half of the contract in dev-notes `handoffs/taskmind-backup-contract.md`. The PC half (the puller, its scheduled task, `RESTORE.md`) lives in `tools/pc-backup-pull/` and is built separately.

## What runs

| Piece | File | Runs as |
|---|---|---|
| The job: today's (UTC) backup, keep 30 | `server/lib/backup-job.php` | the web user, an NFSN scheduled task |
| The door: list, download, latest | `server/public/TaskMind/backup.php` over `server/lib/backup.php` | the web user, per request |
| The token tool: status, mint, rotate, revoke | `server/lib/backup-token.php` | the site user, over SSH |

A backup is `taskmind-backup-YYYY-MM-DD.zip`, stored, not compressed, holding:

- every top-level file of `/home/protected/taskmind-data` (the `/TaskMind/` app) byte for byte: `workspace.enc` with its `.key`, `workspace.version`, `attempts.enc`, any version backup and the rest; not the `.*.lock` files or in-flight `*.tmp`. Copied under the workspace's lock (shared), so never a write half done.
- `interim/taskmind*.json`: the interim board at `/taskmind/` (seancheren-site), the team's live data, from the site's data dir `/home/protected/data` (`taskmind-shared.json`, `taskmind-team-*.json`, `taskmind-teams-index.json`, `taskmind-me-*.json`, `taskmind-github-*.json`). Byte for byte, so still encrypted with the site's `data_key`; the key is not in the backup. Each file is copied under the site's own lock for it (`<file>.lock`, shared). No other file of the site's.
- `MANIFEST.json` (`{"version":1,"created","app_version","files":[{"name","bytes","sha256"}]}`), names as in the zip.

No app data dir, or one without `workspace.enc`, is fine (production's `/TaskMind/` may never have been opened); `workspace.enc` without `.key` fails the run, and so does a missing site data dir (`--site-data=none` leaves the board out) or nothing to back up at all.

The job makes today's backup when it is missing; with `backup-now` in the backup dir, or `--replace`, it makes a new one in its place (the flag is removed). Then it keeps the newest 30 (`--keep=N`). Silent on success; a failure is one line on stderr and exit 1, which the host mails. The same failure again on the same UTC day is exit 1 and silent, so a failure that goes on is mailed once a day, not hourly. Every run writes `last-run.json`.

## The door

`https://seancheren.com/TaskMind/backup.php` (`test.` for the test instance). Read-only: GET and HEAD.

| Request | Answer |
|---|---|
| `?list=1` | `200 application/json` `{"backups":[{"name","bytes","sha256","created"}]}`, newest first |
| `?name=taskmind-backup-YYYY-MM-DD.zip` | `200 application/zip`, `Content-Length`, `X-Backup-Sha256` |
| `?name=latest` | the newest, the same way |
| no or wrong token | `401`, empty body, `WWW-Authenticate: Bearer` |
| a name not in the list (strict pattern, real date) | `404` |
| any other query | `400` |
| POST, PUT, ... with the token | `405` |
| more than 60 requests with the token, or 600 without it from all addresses together, in a 15-minute window | `429`, empty, `Retry-After` until the window ends |

- The token: `Authorization: Bearer <token>`. NFSN's PHP does not pass `Authorization` through (seancheren-site `docs/MINDSUITE-LOGIN.md`), so the door also reads `X-TaskMind-Backup-Token: <token>`; a client sends both.
- Only the token's sha256 is stored (`token.sha256`); the compare is `hash_equals` over the hashes. Cookies, the query string and the site's session are never read; the door loads no site library and starts no session. Nothing is logged. The web app never calls it.
- The rate limit is two counts per window, not per address: NFSN lets a client choose `REMOTE_ADDR`, so strangers use up only the refused pool and can never lock out the token's holder. The ledger is a few bytes.
- `created` is the backup's creation time (the job sets the file's mtime to the manifest's `created`).

## Install (not done; each step is the operator's)

Production shown; the test instance adds `-test` to each directory and `/test` to the public base.

1. Deploy a release that carries this code (`tools/deploy.sh --prod --yes-prod`; it ships `backup.php`, `lib/backup*.php` and `lib/version.txt`, and never touches the backup dir).
2. The backup dir, outside the web root, over SSH as the site user:
   `mkdir -p /home/protected/taskmind-backup && chgrp web /home/protected/taskmind-backup && chmod 2770 /home/protected/taskmind-backup`
3. The token, over SSH as the site user (printed once; nothing else keeps it):
   `php /home/protected/taskmind/releases/$(basename "$(readlink /home/public/TaskMind)")/lib/backup-token.php mint`
   Enter it on the PC with `Set-BackupToken.ps1`. `rotate` replaces it, `revoke` closes the door, `status` says whether one is set.
4. The scheduled task, in the member panel (Sites, the site, Manage Scheduled Tasks, Add): tag `taskmind-backup`, user **web**, hour Every, minute any one (say 17), every day and date, command:
   `/usr/local/bin/php /home/protected/taskmind/releases/$(basename "$(readlink /home/public/TaskMind)")/lib/backup-job.php`
   It always runs the live release's job, and reads the interim board from `/home/protected/data` (`--instance=test` uses the `-test` dirs). Hourly makes the day's backup within an hour of 00:00 UTC, retries a missed run by itself, and takes an on-demand request within the hour. It must run as web: the data files are the web user's, 0600.
5. A backup now: `touch /home/protected/taskmind-backup/backup-now`; the next run takes it. `cat /home/protected/taskmind-backup/last-run.json` shows the last run.
6. Check the door from the Mac (`read -rs T` first, so the token stays out of the shell history):
   `curl -sS -H "Authorization: Bearer $T" -H "X-TaskMind-Backup-Token: $T" 'https://seancheren.com/TaskMind/backup.php?list=1'`

The backup dir then holds the zips (0640), `token.sha256` (0640), `last-run.json`, `.ratelimit.json` (0600) and, briefly, `backup-now`.

## Restore on the server

Unzip a backup into an empty directory, check each file's sha256 against `MANIFEST.json` and delete it, then:

- The top-level files go in place of `/home/protected/taskmind-data`'s with the web user as owner, files 0600 (`workspace.version` 0640), the directory 2770 group web. `workspace.enc` and `.key` always go together: a store without its key fails closed.
- `interim/*` go in place of `/home/protected/data`'s `taskmind*.json`, owned by web, mode as the files beside them. They read only with the site's `data_key` (`lib/config.php` on the server), which this backup does not hold: a restore onto a fresh server needs that key kept elsewhere.
