# TaskMind backup pull (Windows PC)

Copies the server's daily TaskMind backups into `%USERPROFILE%\Documents\TaskMind Backups\`. The server side (daily backup job, the `backup.php` door, token tool) is in `server/` and [docs/BACKUP.md](../../docs/BACKUP.md). Both sides follow the contract in dev-notes, `handoffs/taskmind-backup-contract.md`.

The door is `https://seancheren.com/TaskMind/backup.php` (the default `-BaseUrl`; capital T, since `/taskmind/` is the interim board). The test instance is `https://test.seancheren.com/TaskMind/backup.php`. Every request sends the token twice, as `Authorization: Bearer <token>` and as `X-TaskMind-Backup-Token: <token>`, because NFSN's PHP can drop `Authorization`.

| File | What it does |
|---|---|
| `Invoke-TaskMindBackupPull.ps1` | Lists the server's backups and downloads each new one. Checks Content-Length, the list's sha256, `X-Backup-Sha256` and the zip's `MANIFEST.json` before renaming the file into place. Manifest names are top-level files or `interim/<file>` (the interim board). Anything else is refused: absolute paths, `..`, backslashes, drive letters, deeper folders, duplicates, or a zip entry the manifest does not list. After a successful pull it keeps the newest 60 and prunes older ones. It logs to `pull.log` in the backup folder (rotated at 1 MB, three kept) and exits 1 with a one-line reason on any failure. Parameters: `-BaseUrl`, `-Destination`, `-TokenPath`, `-Keep`, `-RetryCount`, `-RetryDelaySeconds`, `-MaxRetryAfterSeconds`, `-TimeoutSeconds`. |
| `Set-BackupToken.ps1` | Asks for the token at a hidden prompt and stores it with DPAPI (this Windows user only) in `%LOCALAPPDATA%\TaskMindBackup\token.dat`. |
| `Register-TaskMindBackupTask.ps1` / `Unregister-...` | Adds or removes the per-user scheduled task "TaskMind Backup Pull", no admin needed. The task runs only while you are logged on, in a hidden window: daily at 10:00, at logon and when the PC wakes. A missed run starts as soon as possible. The puller retries every 30 minutes, up to 6 times. Task Scheduler's own restart setting reacts only when the task fails to start, not when the script exits non-zero, so the retries live in the script. |
| `RESTORE.md` | How to put a backup back on the server. |
| `tests/Run-Tests.ps1` | Runs every test against a local fake server (`tests/FakeBackupServer.ps1`). |

## One-time setup

First mint the token on the server with the server half's tool. Then run, in Windows PowerShell:

```powershell
cd <MindSuite>\TaskMind\tools\pc-backup-pull
powershell -NoProfile -ExecutionPolicy Bypass -File .\Set-BackupToken.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File .\Register-TaskMindBackupTask.ps1
```

**Rate limit.** The server allows 60 requests with the token per 15-minute window. Past that it answers `429` with `Retry-After` (seconds until the window ends). The puller treats this as retryable. If `Retry-After` is at most `-MaxRetryAfterSeconds` (default 900, one whole window), it waits and tries again, at most twice per run. Otherwise it uses its `-RetryCount` retries, waiting `Retry-After` when that is longer than `-RetryDelaySeconds`. When those run out it exits 1 with "rate limited ... will retry on the next scheduled run". A run that did not fully succeed never prunes, so the last good backups stay.

The task runs the script from this checkout. If the checkout moves, run Register again. To pull at once: `Start-ScheduledTask -TaskName 'TaskMind Backup Pull'`. To rotate the token: mint a new one, then run `Set-BackupToken.ps1` again.

## Tests

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File TaskMind\tools\pc-backup-pull\tests\Run-Tests.ps1
```

Everything runs in a temporary folder under `%TEMP%` with a fake token, against a hidden fake server on localhost. The fake server answers only at `/TaskMind/backup.php`, accepts either token header and can play 429 with `Retry-After`. The tests register a scheduled task under a test-only name and remove it afterwards. They never touch the real backup folder, the real token or the real task. `-SkipScheduledTask` leaves out the task checks.
