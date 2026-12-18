# CalMind store: the read-only consumer contract

PlanMind reads CalMind's records straight from CalMind's data dir (`PlanMind/server/lib/planner_calmind.php`). It is a consumer only: it never writes, renames, deletes, chmods or re-encrypts anything there, except one case (the owner, 2026-12-18): a tick of a person's own reminder in PlanMind also completes it here, committed as a client edit (newer `updated`, `seq` and the `.seq` sidecar bumped, `.records-<user>.lock`, the encrypted store renamed whole) by `PlanMind/server/lib/planner_calmind_tick.php`, pinned by `PlanMind/server/tools/cases/calmind-tick.php`. CalMind never depends on it. This page is what such a consumer may rely on. `server/tools/consumer-contract-test.php` pins it against the frozen store in `server/tools/fixtures/consumer-store/` and against a store written by CalMind's real write path; a red run means a consumer-breaking change.

## File

- One file per account: `<data_dir>/records-<user>.json` (CalMind's own space; other spaces are `records-<space>-<user>.json`).
- No file means no records. A file that exists but will not read or decrypt is an error, never an empty account.
- Default storage is this JSON file (`storage` absent or `json`). `storage: sql` exists in `lib/records.php`; switching an instance to it removes the file a consumer reads, so it needs the consumers moved first.

## Encryption

- Content: `ENC1:` + base64(IV (16 bytes) + AES-256-CBC ciphertext, PKCS#7).
- Key: sha256 (raw 32 bytes) of the trimmed text of `<data_dir>/.datakey`, unless the instance config sets `data_key` (then sha256 of that).
- A store without the `ENC1:` prefix is legacy plaintext JSON.

## Shape

```
{ "seq": <int>, "recs": { "<id>": { "id", "type", "updated", "deleted", "payload", "seq" [, "superseded"] } } }
```

- `deleted: true` is a tombstone; its payload may be partial.
- `payload` of the types a consumer reads:
  - `reminder`: `text`, `due` (`YYYY-MM-DD` or null), `time` (`HH:MM` or null), `done`, `repeat` (`{n, unit: day|week|month|year, until?}` or null), `folderId`, `sectionId`, `indent`, `ord`.
  - `folder`: `name`, `color`, `ord`, `app` (`reminders`|`notes`, absent = reminders), `rideAlong?`.
  - `event`: `text`, `date`, `time`, `end?`, `endDate?`, `repeat`, `calendarId`, `ord`.
  - `calendar`: `name`, `color`, `ord`.
  - id `prefs_calendar` (type `pref`): `folderModes` {folderId: `all`|`dated`|`none`}.
  - id `share` (type `share`): `partners`, `calendars`, `folders`, `notefolders`, `sel?` {partner: {calendars, folders, notefolders}}.

## The rule a consumer must reproduce

Carry-over (`packages/mind-core/src/day.ts`, header): a dated reminder is on each of its occurrences, but an open one is on no day before today; an open reminder with due before today is moved onto today, overdue (not on its due date or a past occurrence; the owner, 2026-12-18); undated ones ride on today only in a folder whose mode is `all`; mode `none` is on no day. `packages/mind-core/spec/carryover.json` is the vector set; PlanMind replays it in `server/tools/cases/calmind-parity.php`.
