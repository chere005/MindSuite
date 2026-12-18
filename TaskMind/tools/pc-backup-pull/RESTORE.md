# Restoring TaskMind from a backup

Each `taskmind-backup-YYYY-MM-DD.zip` (UTC date) holds:

- a copy of the server's protected data dir (`/home/protected/taskmind-data` on production): `workspace.enc`, its key `.key` and any other files the app keeps there (not its `.*.lock` or `*.tmp` files);
- `interim/taskmind*.json`: the interim board at `/taskmind/` (the team's live data), copied byte for byte from the site's data dir `/home/protected/data`;
- `MANIFEST.json`, listing each file's name (the board's with the `interim/` prefix), size and sha256.

`workspace.enc` is encrypted with `.key`. Keep the two together. A backup without its `.key` cannot be read, and the app fails closed: it does not start with an empty team.

The `interim/` files are still encrypted with the site's `data_key`, which is **not** in the backup. It lives in the site's `lib/config.php` on the server (see `docs/BACKUP.md`, "Restore on the server"). Without that key the `interim/` files cannot be read, so a restore onto a fresh server needs the key kept somewhere else.

1. Pick the backup. The newest is usually right. The puller already checked it against `MANIFEST.json`. If you copied it from somewhere else, check it again (step 4).
2. Stop writes. Put the site in maintenance, or deploy nothing, while you restore.
3. Unzip into an **empty** data dir with the same owner, group and mode as the live one (the SSH user, group `web`, mode `2770`; see TaskMind's README, "Native and deployment"):

   ```sh
   mkdir /home/protected/taskmind-data.restore
   chgrp web /home/protected/taskmind-data.restore
   chmod 2770 /home/protected/taskmind-data.restore
   unzip taskmind-backup-YYYY-MM-DD.zip -d /home/protected/taskmind-data.restore
   chgrp -R web /home/protected/taskmind-data.restore
   find /home/protected/taskmind-data.restore -type f -exec chmod 660 {} +
   ```

   The live files are 0600 and owned by the web server user (0640 for `workspace.version`). Match that if you can. Where only the web user can own files (unzipping as the SSH user), group `web` with mode 660 lets the app read and write them, and its next write puts back 0600. Never unzip over the live dir. Unzipping on top of it mixes files from two days.
4. Check every file against the manifest. Each sha256 must equal the one in `MANIFEST.json`:

   ```sh
   cd /home/protected/taskmind-data.restore && sha256sum workspace.enc .key
   cat MANIFEST.json
   ```

   On the PC: `Get-FileHash -Algorithm SHA256 <file>` (Windows prints it in upper case).
5. Swap the dirs: move the live dir aside (`taskmind-data.before-restore`) and rename the restored dir to `taskmind-data`. Keep the old dir until the app is confirmed working. `MANIFEST.json` can stay; the app ignores it.
   Before this swap, move the unzipped `interim/` folder out of the restored dir (see step 7). It does not belong in the app's data dir.
6. A restored `workspace.version` that is older than the deployed release's `store-version.txt` is upgraded on the next write. The deploy refuses a release that is *older* than the data.

7. The interim board, if it needs restoring too: stop writes to `/taskmind/`, then put the backup's `interim/*` files in place of `/home/protected/data`'s `taskmind*.json`. Give them the web user as owner and the same mode as the files beside them. Never replace the site's other files. They read only with the same `data_key` that is in `lib/config.php`.

The test instance works the same way with `taskmind-data-test`.
