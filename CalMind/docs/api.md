# The CalMind sync API

The one HTTP surface every CalMind client talks to. This is the reference;
[ARCHITECTURE.md's "The sync model"](../ARCHITECTURE.md#the-sync-model) is the
one-paragraph version, and [`spec/protocol.json`](../spec/protocol.json) is
the machine-checked contract both the server and every client core assert
against — where a value appears in both places, that file is the source of
truth and this page is describing it.

MealMind speaks all of this,
against these same accounts, kept apart by a sync **space**.

## Shape

One endpoint, one method. Actions are posted in the body rather than mapped to
REST paths, so the whole API is a single file behind any web server with no
rewrite rules.

```
POST <base>/api/index.php
Content-Type: application/json
Authorization: Bearer <64 hex>        # only where the action needs a user

{ "action": "<name>", ... }
```

- **CORS is open** and auth is the bearer token, never a cookie — a foreign
  origin holds nothing. `OPTIONS` → `204`; any non-`POST` → `405`; a body that
  is not JSON → `400`.
- **Every reply is JSON.** Success is `{ "ok": true, ... }`; failure is
  `{ "ok": false, "error": "<message>" }` with a matching HTTP status. Even an
  uncaught throw is turned into that shape, so a client never has to parse raw
  PHP.

`<base>` is the instance:

| Instance | Base |
| --- | --- |
| prod | `https://seancheren.com/CalMind` |
| test | `https://test.seancheren.com/CalMind` |
| dev  | `https://dev.seancheren.com/CalMind` |

Each instance has its own accounts and its own store; a token from one is not
valid at another. Clients pick the base in `apps/app/src/config.ts`.

## Auth

The suite's shared sign-in (the site repo's `docs/MINDSUITE-LOGIN.md`) is the ONLY sign-in. It is loaded in-process from
the instance's own site lib (`/home/protected/lib`, `lib-test`, `lib-dev`, derived from where `server/lib` is deployed;
config `calmind_site_lib` overrides it, `''` switches sign-in off). CalMind never copies the library, and keeps no account
store of its own: its old `accounts.json`, `tokens.json`, `passkeys.json`, `challenges.json`, `lockouts.json`,
`retired-accounts.json` and `recover.json` are read by nothing (the site's `retire-legacy` archives them; the public-accounts
module, off, still refuses a public name that was a legacy one).

A **bearer token** is 64 hex characters, issued by `login`, passkey sign-in and `signin_redeem`, stored only as its
SHA-256 hash in the shared store. Send it as `Authorization: Bearer <token>`. Password sign-in through `login` stays on
(the owner, 2026-11-28).

- **Off** (503 `{ok:false, error:'sign-in unavailable', shared:true}` for every account action): the site lib is missing
  or older than the entry points CalMind calls, the instance is not in `mindsuite_auth_instances`, `calmind` is in
  `mindsuite_auth_hold[instance]` (a malformed hold holds every app), or the store, key or site config cannot be read. A
  hold is a per-app off switch, read on every request; it no longer returns the API to a legacy sign-in.
  A request whose body names `space: 'chef'` (MealMind sends it on every
  action) follows `mealmind` instead, but only on the space-scoped, sign-in
  and identity actions (`SUITE_SPACE_ACTIONS` in `server/lib/app.php`:
  `sync`, `shared_*`, `recipe_fetch`, `recipe_archive`, `login`, `logout`, `whoami`, `signup`,
  `recover`, `reset`, `change_password`, `passkey_login_*`, `passkey_list`,
  `signin_info`, `signin_redeem`);
  every other action (`delete_account`, `passkey_register_*`,
  `passkey_remove`, `meetreq_*`, `calsub_*`) follows `calmind` whatever the
  body says: `mealmind` held switches it off while
  `calmind` is not, and `calmind` held does not hold it back. Its tokens keep
  scope `calmind` (one API, one set of accounts), so the scope rule below is the same for both spaces.
  CalMind's own read-only pull of the `chef` space follows `mealmind` too:
  while the two holds differ that pull is refused and stays quiet (the last
  copy of the recipes stands, nobody is signed out) until they agree.
- **On** — otherwise. The shared store is the only door.
  - `login` and passkey sign-in return a bearer token whose session has scope `calmind`: valid for this API (and
    MealMind's `chef` space through it), refused by every other suite app and as a browser cookie. A full-account or
    other-scope bearer is refused here (`401 bad token`).
  - The same-origin web build may use the suite cookie instead: refused when
    `Sec-Fetch-Site` is `cross-site`/`same-site` or `Origin` is foreign, and
    every action but `whoami` needs `X-CSRF-Token`. `whoami` on a cookie returns
    `{ username, csrf }`.
  - Every auth error carries `shared: true` (the web build sends the person to `/account/?next=`).
  - The `429` wait label is CalMind's. The lock is the
    library's: a per-address speed bump keyed by the site's `mss_client_address`
    (no client-supplied `X-Forwarded-For` is believed) and the account-wide lock.
  - `signup` makes no account: it needs the site's invite, which the site no longer has, so it answers `403 sign-up is
    closed` (after the same field checks as before). Accounts come from `/account/?view=create`; `msa_signup` refuses a
    taken, deleted or reserved legacy name whatever the door.
  - `recover` and `reset` answer every name `403` `{shared: true}` "reset at /account/": the reset is the suite's one
    code, asked for and finished at `/account/` ("Recover your account"), whose limits name no address. Nothing is looked
    up, written or mailed. This build's "Forgot password?" opens `/account/?view=recover&next=` the app sign-in page; an
    older build's 6-digit form gets the answer above, which sends it there.
  - `change_password` is refused (`403`, `shared: true`) for a `calmind`
    token and a cookie alike: a scoped token is not an account credential
    (MINDSUITE-LOGIN.md), so the password changes at `/account/`. Nothing
    changes and no session is revoked.
  - Passkeys: a `calmind` token may not register (`403`) or remove (`404`) one
    and lists none; a cookie session uses the library's ceremonies. A passkey
    sign-in's session is narrowed to scope `calmind` before its token leaves.
  - `delete_account` is refused (`403`): nothing deletes a suite account.
  - Settings (both apps) shows neither form in shared mode: a cookie session,
    or a `403` with `shared: true` to either action, swaps them for one
    "Manage your account" action that opens the suite's `/account/` (web: the
    same tab, `?next=` this page's path; native and desktop: the instance's
    `/account/` in the system browser). That page offers change password, sign
    out, sign out everywhere, passkeys and email reset; it has no account
    deletion.

The **web build** (`apps/app/src/api.ts`, `screens/Login.tsx`; MealMind's copy is the same) follows the server's mode:

- **Who decides:** the server. A page served from the API's own origin (not native, not the desktop shell, not metro)
  asks `whoami` with no token when it has no session. A `200` with `username` and `csrf` is the suite cookie: use it. A
  `401` with `shared: true` sends the browser to `/account/?next=<this page's path>` (path only: no origin, query or
  fragment; a fixture served under `/test` or `/dev` keeps that prefix). Any other answer (a legacy `401`, no answer at
  all) leaves the form as it was. There is no sign-in form in shared mode, and the form re-checks before it signs in, so a
  failed check at load cannot put a bearer token in a browser against a server that is shared.
- **The session** is `{ token: 'cookie:<username>', username, serverUrl }`. That string is a stand-in, never a credential:
  no request carries it and no `Authorization` header is sent. It names the person so a cookie that changed under the page
  (another tab signed in as somebody else) is noticed: the next call answers `401` and the page signs out locally instead
  of writing one account's records into another's.
- **CSRF:** every action but `whoami` carries `X-CSRF-Token`, the secret `whoami` returned, held in memory only. One
  `403 csrf` (another tab replaced the session) learns the secret again and retries once; a second is an error.
- **Loop guard:** a tab remembers (`sessionStorage`) that it sent the person to `/account/`, and a good session clears
  it. While it remembers: no second automatic redirect within five seconds, nor when the page was reached from this
  origin's `/account/` (the referrer) within ten minutes, which is the account page sending them back to an API that
  still refuses; nor when `sessionStorage` cannot say. The card then offers a "Sign in" button, and a person who presses
  it is not a loop.
- **Sign out** (`logout` with the cookie session) revokes the browser's session and clears the cookie; the next check waits
  for it, so the old cookie cannot sign the person straight back in.
- **Native, the desktop shell and every build off the API's origin** keep the bearer login and its reply shapes unchanged, and sign in through `/account/app/` when the server says so (below).

### App sign-in (native and desktop)

A native or desktop app on a shared server shows no username or password form: one "Sign in" opens the site's `/account/app/` in the system's authentication browser (iOS ASWebAuthenticationSession, Android Custom Tabs, the desktop's default browser), where the person signs in as on the web (password, passkey, a password manager) and confirms. The site hands back ONE code to the app's own return address (`com.seancheren.calmind:/signin`, `com.seancheren.mealmind:/signin`, or `http://127.0.0.1:<port>/signin` on desktop) bound to a PKCE S256 challenge; the app redeems it here for the same `calmind`-scoped bearer `login` gives. The code half is the site library's `lib/mindsuite-app-signin.php` (64 hex, 120 s, one attempt, stored as sha256 only, bound to the app, the return address, the challenge, the confirming browser session and the account's revocation generation); the page is described in the site's `docs/MINDSUITE-LOGIN.md`.

"Forgot password?" under Sign in is the same hand-off starting on "Recover your account": the app opens `<instance>/account/?view=recover&next=<the /account/app/ path and query>` (`authorizeUrl(…, 'recover')`), the person sets a new password there with the emailed code and signs in, and the account page sends them on to `/account/app/`, which returns to the app exactly as Sign in does. The web build's "Sign in on the account page" card has the same link (`recoverPage`: `/account/?view=recover`, its `next` kept).

- `signin_info` (public) answers `{ ok, shared, app_signin }`; `shared` is always `true` now (an off server is a `503` with `shared: true`), and `app_signin: false` is a site lib that predates the feature, where the app keeps its form. A server too old to know the action answers `400 unknown action`, which the app reads the same way. A shared server whose store cannot be read answers `503` with `shared: true`.
- `signin_redeem` (public) takes `{ code, code_verifier, redirect_uri }` (and MealMind's `space: 'chef'`, which makes it follow the `mealmind` hold and register the code as MealMind's) and answers `{ ok, token, username }`. An off server (or an older site lib) answers `503 shared`; a bad shape `400 invalid request`; a code that is expired, spent, bound to another app, address, verifier or browser session, or whose account signed out everywhere meanwhile `400 that sign-in expired; try again` (all shared). Redeeming a spent code ends the session it made. The cap is below and is taken before the code is looked at, so a refusal leaves a valid code unspent.
- Nothing logs a code, verifier or token; the usage log records `app_signin` or `app_signin_fail` and, for the first, the user.

Tests: `server/tools/shared-login-test.php` (every mode), `server/tools/app-signin-test.php` (app sign-in),
`contract-test.php --shared`, and the shared case in `abuse-test.php`; each
reads the site lib from `CALMIND_SITE_LIB_TEST` (default: a `seancheren-site`
checkout beside this repository's).

### Public accounts

When `public_accounts` is enabled, `signin_info` adds `public_accounts: true` and `public_account_ids: true`. `public_signup` takes `username`, `email`, `password`, and `account_ids: true`. `public_login` takes `username`, `password`, and `account_ids: true`. Both return `{ ok, token, username, account_id, public: true }`. The ID is stable for that account's lifetime and appears in `whoami`. Clients use it for public account snapshots and as the share address when adding that account as a partner. Reusing a deleted username gives the new account a different ID. Older requests without `account_ids: true` receive `409`. Disabled servers refuse both actions.

Public account deletion suspends sync and keeps the name reserved until cleanup completes. While deletion is pending, `delete_account` can be retried with the existing bearer and other authenticated actions return `423`. Ordinary `signup` and `login` continue to use household credentials.

## Actions

| Action | Auth | Purpose |
| --- | --- | --- |
| `signup` | — | Closed: `403 sign-up is closed` (accounts are made at `/account/`; Auth above). |
| `login` | — | `{ username, password }` → `{ token, username }`. |
| `public_signup` / `public_login` | — | Create or sign in to a public account when public accounts are enabled. |
| `logout` | Bearer | Revoke the calling token. |
| `whoami` | Bearer | `{ username }` for the token. |
| `signin_info` | — | `{ shared, app_signin }`: does this server take app sign-in (see above). |
| `signin_redeem` | — | `{ code, code_verifier, redirect_uri }` from `/account/app/` -> `{ token, username }`, a `calmind`-scoped bearer. Shared sign-in only. |
| `change_password` | Bearer | Set a new password; revokes all tokens. Shared sign-in: `403`, change it at `/account/`. |
| `recover` | — | `403` `{shared: true}` "reset at /account/" for every name (Auth above). |
| `reset` | — | `403` `{shared: true}` "reset at /account/" for every name and code (Auth above). |
| `passkey_register_begin` / `_finish` | Bearer | Add a passkey. |
| `passkey_login_begin` / `_finish` | — | Sign in with a passkey → `{ token }`. |
| `passkey_list` / `passkey_remove` | Bearer | Manage passkeys. |
| `sync` | Bearer | The record round-trip — see below. |
| `probe` | Bearer | `{ cursor, spaces: {space: head} }`: the sequence heads only, for an open client's "anything new?" check — see Probe below. |
| `widget_pull` | Bearer | The iPhone widget's own records, read-only — see Widget pull below. |
| `shared_pull` / `shared_put` | Bearer | Read/write the caller's share record. `shared_put` takes `base` and `copy_of` — see Shared writes below. |
| `spaces` | — | `{ spaces: [...] }` — the sync spaces this server knows. |
| `health` | — | `{ mailWorker: "ok"\|"missing" }` — `missing` only when mail is enabled and no usable worker binary exists (set `php_bin` with `tools/server-config.sh`); no paths or config values. |
| `recipe_fetch` | Bearer | Server-side fetch of a recipe URL (address-guarded). |
| `recipe_archive` | Bearer | MealMind's last fallback, asked for only after every other reader failed: the Internet Archive's copy of a recipe URL (availability API, then the `id_` snapshot; both through the guarded fetch, held to archive.org's hosts). Answers `html` and `archived: {timestamp, date, url}`. Counts as an import under the public-accounts hourly cap, unless the same account's `recipe_fetch` of the same URL counted it in the last 15 minutes (one link, one import). A link that is not a public page's (a private or local-network host, a name resolving to a private address, a credential in its query) is answered "no copy" without asking archive.org. |
| `calsub_fetch` | Bearer | Fetch + cache an iCal feed or a read-only CalDAV calendar. |
| `calsub_discover` | Bearer | Discover event calendars from a CalDAV account or collection. |
| `meetreq_slots` | — | Public open/closed slots for the one account configured as `meetreq_user`. A legacy `user` field is ignored. Hours are closed by the calendars in the `requestBusy` of that account's calendar prefs (`mine`, `shared`, `subs`: ids); without it, or with none of them left, by every calendar of its own. An imported one is read from the `calsub_fetch` cache, refreshed at most once in 15 minutes. |
| `meetreq_create` | — | Book a slot for the configured `meetreq_user` account (5/h per IP as a speed bump; capped per account and for the site, below). A legacy `user` field is ignored. With `mail_enabled`, a written request queues a notice to the configured owner's account address (never another account's unverified sign-up address; slot only, no visitor text) to the detached mail worker; the create caps are its caps. |
| `meetreq_mail` | Bearer | Owner's client mails the booking answer (only an address on one of his requests, never an account's own sign-up address; `when` must be `YYYY-MM-DD h[:mm][am|pm]`; 30/h per account, 60/h per IP, 3/h per address, and a site-wide cap below). With `mail_enabled` the mail is queued to the detached worker and the reply is `sent: "queued"` (`"not-sent"` when the worker cannot start: nothing is sent inline); with mail off it is logged and the reply is `sent: "log-only"`. |
| `meetreq_day` | Bearer | The owner's own day, clashes included. Optional `busy` is the `requestBusy` to answer for, before it is stored; `unread` lists the ticked imported calendars there is no copy of, which close nothing. |

`spaces` is public **deliberately**: MealMind's deploy calls it before it ships,
so a client can never go out in front of an API that would merge its records
into the wrong store.

## Abuse caps (no client address)

On NearlyFreeSpeech `REMOTE_ADDR` is the right-most `X-Forwarded-For` entry the **client** sent, so any limit keyed on it
is a speed bump: a caller picks a fresh bucket per request. The per-IP rules stay (they still stop an honest client that
loops), and `lib/app.php` adds counters that name no address, through `cap_take()`:

| Endpoint | Counter | Cap |
| --- | --- | --- |
| `meetreq_create` | whole site | 30 an hour, 100 a day |
| `meetreq_create` | the configured owner account | 10 an hour, 30 a day |
| `meetreq_mail` | whole site, counted only for an authorised answer about to go out | 60 an hour, 200 a day |
| `signin_redeem` | whole site, every attempt, taken before the code is looked at | 60 an hour, 200 a day |

The per-account and per-destination parts of the mail limits (`u:` and `a:` in `abuse_take`) already named no address and
are unchanged; only their site-wide part was missing.

- **Fixed windows**, aligned to the epoch hour or day: a counter resets when its window ends, so a caller can burst up to
  twice a cap across a boundary. Every counter of one call is checked together; one full counter refuses the call and
  nothing is counted, so a refusal creates no row and the files stay as small as what the caps let through (a flood of
  made-up usernames or addresses cannot grow them, or the per-address tables behind them, past the site-wide cap).
- **Stored** in `data/caps-<endpoint>.json` with `store_write()` (encrypted, atomic rename) under an exclusive lock on
  `data/.caps-<endpoint>.lock`, opened `c+`, never `c` (NFS emulates `flock` with byte-range locks).
- **Fail closed.** The only state read as "no counters yet" is a file that does not exist. A counter file that is
  unreadable, empty, not JSON, encrypted but not JSON, will not decrypt, or holds a row that is not a counter (`e` and `n`
  integers), a file that cannot be written, or a lock that cannot be taken, refuses the request and logs
  `calmind caps <endpoint>: refused …` with the reason to the error log; the file is left as it was. (`store_read()` on
  its own answers `[]` for most of these, which would have granted the request and reset every cap to one.) The refusals
  last until the operator restores the file or deletes `caps-<endpoint>.json`, which resets the counters.
- **Not `abuse_take()`.** That limiter is a sliding hour that keeps a row for every key it is asked about, refused ones
  included (`always`), and has no day window or site-wide key; widening it would change the 1.61.0 rules it serves.
  A damaged `abuse-*.json` or `meetreq-ips.json` is logged and started over (`store_read_rebuildable()`): refusing would keep
  everyone from signing in.
  `cap_take()` is fixed-window and all-or-nothing, and takes its own lock (`c+`; `with_file_lock()` opens `c`).
- **Same answer.** A capped `meetreq_create` is
  the per-address 429 and words; a capped `meetreq_mail` is the per-account 429 and words. Whether a username exists changes
  nothing in the body, and nothing in the timing `tools/abuse-test.php` can see (it compares bytes and medians).
- **The price.** Anyone can exhaust a cap, and honest callers are then refused until the window ends: 10 `meetreq_create`
  calls aimed at the owner's page close it for the hour. Sign-in,
  passkeys and signed-in devices are untouched, and the operator lifts a cap by deleting `caps-<endpoint>.json`. Only the
  mail cap is out of a stranger's reach: it counts answers an authorised owner is sending, never a stranger's attempts.
  The numbers fit a household's traffic (a handful of calls a day) with room for retries; they are the
  `MEETREQ_*` and `SIGNIN_REDEEM_*` constants in `lib/app.php`, to be changed together with this table and the pinned copies in `abuse-test.php`.
- **Not changed:** wrong-password attempts use the shared library's account-wide slowdown and per-address speed bump; valid credentials still work during slowdown. `usage.log` records `REMOTE_ADDR` as attribution
  only, and any request can write any address there. `meetreq_mail`'s per-IP rule still adds a row per forged address for a
  signed-in caller's attempts (no cap sits ahead of it, or a stranger's attempts would spend the owner's allowance); that
  table is bounded by the one-hour pruning and by who can sign up, not by a cap.

## Read-only calendar imports

`calsub_fetch` accepts `{ url, source? }`, where `source` is `ical` (the default),
`google`, or `caldav`. Google uses its public or secret iCal feed URL; `webcal://`
is treated as HTTPS. Success returns `{ ok: true, ics, cached }`, with
`stale: true` when a refresh failed and the last good calendar is available.
The server caches feeds for fifteen minutes; clients refresh every twenty
minutes and on foreground. Remote events remain ICS content outside the sync
snapshot and have no remote write path.

For CalDAV, send `{ action: "calsub_discover", url, username, password }` to
receive `{ ok: true, calendars: [{ url, name, color? }] }`. The URL can identify
a server, calendar home or collection. The server follows principal/home
properties and lists collections supporting events. Fetch a selected
collection with `{ action: "calsub_fetch", source: "caldav", url, username,
password }` to receive the same ICS response as a link subscription.

CalDAV uses only `PROPFIND` and `REPORT`. Authenticated requests require HTTPS,
public IP addresses and the same origin throughout discovery and redirects;
the resolved address is pinned for the request. Providers that change hosts
need their direct calendar-home or collection URL. Requests and responses are
bounded in time and size, XML external entities are refused, and partial
failures are errors. CalDAV cache entries are encrypted and separated by
CalMind user, URL and credentials. Credentials are supplied with each request
and kept in the encrypted subscription payload, never in cache filenames.

## Sync

```
POST <base>/api/index.php    Authorization: Bearer <token>
{ "action": "sync", "cursor": N, "changes": [Rec, ...], "space": "chef"? }
  →
{ "ok": true, "cursor": M, "rejected": [id, ...], "rejectedWhy": {id: reason},
  "dropped": K, "changes": [Rec, ...] }
```

- **`cursor`** is a per-user monotonic sequence number. Send the highest you
  have seen; the reply's `changes` is only everything past it (the tail), and
  `M` is the new high-water mark to send next time.
- **`changes`** you send are your locally-dirty records; `changes` you get back
  are everyone-else's edits since your cursor (including your own from another
  device). At most **`MAX_BATCH`** ([`spec/protocol.json`](../spec/protocol.json))
  records per push.
- **`merges: 1`** in the request says this client merges what it pulls. A change to a record whose stored version is
  past the request's `cursor` and says something else is then not written: its id comes back in `unseen` (not a
  refusal), the stored version is in `changes`, and the client sends the merge. Without the field the later `updated`
  stands, and the version it had not seen is kept beside it (below).
- **Shared writes**: `base` in a `shared_put` is the `updated` of the version the write was made on (`0`: none). When the
  partner's stored version is newer and says something else, nothing is written: the reply is `200` with the id in
  `unseen` and that version in `changes` (a deleted one with a null `payload`), and the client merges and sends again.
  Without the field the later `updated` stands, as in a sync without `merges`. `copy_of` names the note a new note was
  copied from: the copy may name the document parts that note names, if the partner shares that note with the caller.
- **`knows`** in a sync with changes and in a `shared_put` maps each record type to the payload fields the client knows. A
  stored field it leaves out and does not name stays with the record, so an app from before a field cannot drop it. A
  client that names none is taken at `fieldsBefore` ([`spec/protocol.json`](../../packages/mind-core/spec/protocol.json)).
  A new field goes into core's `fields.ts`, never into `fieldsBefore`; and it has to be a whole new field, not a new key
  inside an old one.
- **Older apps** (`lib/keep.php`). One that sends no `merges`, or a `shared_put` with no `base`, cannot merge. When it writes
  over a version it had not seen, the other version is kept as a record of its own in the same folder, under the id core
  would give it, unless the one that stands says it all. An earlier copy is brought up to it only when it lies in that
  same folder. "Seen" is the `cursor` of a sync; for a partner's record it is
  `seen`, the stamp `shared_pull` puts on each record (not for a client that sends it `merges: 1`), or that device's last
  pull before the write's own `updated` (`older-<user>.json`). A version that was only moved or ticked since, or that the same device wrote, is not unseen
  writing: `RecordSet::words` says which version a record's words date from. A delete made without seeing what was written
  since gives way to it. An app that pulls while a field stands open is taken to have read what it pulled; so
  is a partner's older item window when that phone's clock runs ahead, or when the answer to its last pull never arrived.
  Nothing written in one folder is put into another: it is kept beside the record, in the folder it was written in.
- **`rejected`** lists the ids the server refused, and **`rejectedWhy`** (an
  object, `{}` when empty) gives each one's reason from
  [`spec/protocol.json`](../spec/protocol.json) `rejectReasons`: `bad_id`,
  `bad_type`, `bad_updated`, or `too_large` (a `payload` over `MAX_PAYLOAD`).
  A rejected record stays dirty on the client rather than being silently
  forgotten — the bug that hid was an oversized record dropped while the app
  called itself synced. Only `too_large` is the user's to fix; the app says
  "malformed" for the rest.
- **`storage_full`** never appears in `rejectedWhy`: it is the client's own
  reason for a note whose part upload (`note_part_put`) was refused because the
  account's note part store is full. That reply is `413`
  `{"ok": false, "error": "note document storage is full", "reason": "storage_full"}`;
  older clients read any 413 there as `too_large` and ignore `reason`. The app
  says the account's note attachment storage is full (remove photos or files),
  never "too long", and offers no split. When several kinds are refused at once
  the status names too long first, then storage full, then malformed.
- **`dropped`** counts rows that carried no string id (or were not objects),
  so could not be named. Core checks id, type and `updated` before sending, so
  its own rows never land here.
- **`space`** omitted is the default CalMind store; `"chef"` is MealMind's,
  a separate store (`records-chef-<user>.json`) under the same login. Unknown
  space → `400`.

### Probe

```
{ "action": "probe", "spaces": ["chef"]? }  →  { "ok": true, "cursor": N, "spaces": { "chef": M } }
```

The heads alone ([`spec/protocol.json`](../../packages/mind-core/spec/protocol.json) `probeRule`): `cursor` is the
caller's own store's sequence head, the value the next `sync` would answer as its cursor, and `spaces` has the head of
each named space the server knows (an unknown one is left out; `spaces` is `{}` when none). No record store is
decrypted or locked: the SQL driver reads its `rs_heads` row, the JSON driver a clear sidecar
`records-<user>.json.seq` that every commit writes after the store (rebuilt once from the store, under its lock, when
missing beside an existing store; a store that does not exist is 0 without its lock). The bearer check is not free: with
the shared sign-in it reads the site's encrypted auth store (twice, under its shared flock), as every action does. A head
moves exactly when a commit lands, never on an echo or a no-op. Clients probe on core's `freshness.ts` cadence (every
4 s focused, 15 s visible, 60 s hidden) and sync only when a head is past their cursor, with a full sync every 30 s
while shown (the partner's shared records and anything the probe cannot see). Not written to `usage.log`.

### Widget pull

```
{ "action": "widget_pull", "tag": "…"? }
  →  { "ok": true, "unchanged": true, "tag": "…" }                                     nothing moved since `tag`
  →  { "ok": true, "user": "…", "tag": "…", "recs": [rec…], "shared": null | { "partner": "…", "recs": [rec…] } }
```

What the home-screen widget pulls for itself, so it keeps up while the phone app is suspended or force-quit
(`server/lib/widgetpull.php`). It never writes and never takes a store lock. `recs` is the caller's CalMind store, live
rows of the types the widget's core reads: open reminders, events, folders, sections, calendars, prefs and the share
record; no notes, habits or done reminders, and no one-off event that ended more than 3 days before the server's today.
`shared` is the first mutual partner, chosen and scoped exactly as `shared_pull` does, narrowed to calendars and events.
No calendar rule runs on the server: the widget evaluates core's `watchFeed` over these records in JavaScriptCore
(`apps/app/targets/appwidget/WidgetCore.generated.swift`). `sh tools/carryover-gate.sh --server` proves core over the
selection equals core over the whole store, before every server deploy.

`tag` is the sequence heads the answer was built from (the caller's, and every partner the share record names), signed
with a key derived from the data key: a request whose heads all still match is answered `unchanged` from the sidecars
alone (no decrypt). A forged, foreign or malformed tag is ignored and the records are sent. Usage is logged only for a
computed answer.

### Push registration

```
{ "action": "push_register", "token": "<hex APNs device token>", "env": "sandbox"|"production" }  →  { "ok": true, "push": bool }
{ "action": "push_unregister", "token": "<hex>" }  →  { "ok": true }
```

Bearer. The iOS app registers its APNs token at launch (and daily; core `pushreg.ts`), and unregisters on sign-out.
`env` is the APNs environment its provisioning profile names. `push` says whether this server sends pushes at all
(an `apns` config, `lib/config.sample.php`); without one the device is still recorded. A `sync` that commits a change to
the caller's own store (not an echo, a pull or another space) then sends every other registered device of the account
one background push (`content-available`, priority 5, collapse id `calmind-fresh`), paced to one per account per 30 s
with a trailing push for changes inside the gap (`lib/push.php`). The phone wakes, runs its ordinary sync and feeds the
widget and the watch. An own-store `sync` may carry `"push": "<its own token>"` so the writing device is not woken.
A device that APNs answers 410 or `BadDeviceToken` for, or that has not re-registered in 60 days, is dropped.

### A record

```
{ "id": "...", "type": "...", "updated": 1723400000, "deleted": true?, "payload": {...} }
```

| Field | Rule |
| --- | --- |
| `id` | Client-minted, matches `REC_ID_RE` ([`spec/protocol.json`](../spec/protocol.json)). |
| `type` | `^[a-z]{1,20}$` — `folder`, `section`, `reminder`, … (new types need no server change). |
| `updated` | Epoch seconds, `> 0`. The merge clock. |
| `deleted` | Present + truthy is a **tombstone** — deletes propagate as records, never as absence. |
| `payload` | Opaque to the server, stored encrypted at rest (`ENC1:` AES). ≤ `MAX_PAYLOAD` (65536) bytes of JSON. |

A malformed row (bad id/type, non-positive or non-integer `updated`) and an
oversized one are both *rejected* by id, with the reason in `rejectedWhy`, and
the rest of the batch still lands. Nothing is dropped without a word: a row with
no id to name it by is counted in `dropped`.

### Merge

Per-record **last-write-wins on `updated`**. A strictly-newer incoming record
wins. An **equal** `updated` is accepted only when the content actually differs
(the server arbitrates — last edit to arrive wins) and is a no-op when it does
not, so an echo of a record the server already holds never bumps the sequence
and re-broadcasts itself. Order within a list is a fractional `payload.ord` key
**on each record**, never array position — array position cannot survive
per-record merging.

The envelope is clear metadata; the server never reads a `payload`. The E2EE
milestone (client-derived keys, wrapped DEKs, recovery codes) encrypts the
`payload` alone — **the protocol, the server, and the merge rules do not
change**, which is the whole reason they are written down here.

## Where the rules actually live

- **The contract** — record-id shape, max batch: [`spec/protocol.json`](../spec/protocol.json).
  Change a value there and both sides go red.
- **The server** — [`server/lib/app.php`](../server/lib/app.php) behind the thin
  [`server/public/api/index.php`](../server/public/api/index.php).
- **The client** — `packages/core` (the `SyncEngine`) and `apps/app/src/store.tsx`
  (the one stateful seam).

This page is prose *about* those; when it and the code disagree, the code and
`spec/protocol.json` are right.
