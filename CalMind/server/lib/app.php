<?php
/**
 * The CalMind sync API — a dumb store with auth. The server executes no domain
 * logic: it merges opaque payloads by their clear metadata (id, type, updated,
 * deleted) and hands back its tail. All the product behavior lives in
 * packages/core, on the clients.
 *
 * Auth is bearer tokens (hashed at rest); passwords are password_hash() only —
 * nothing recoverable is stored, by design. Recovery is an emailed code.
 */

require_once __DIR__ . '/store.php';
// Where the synced records live (one file per store today; a database when an instance switches): lib/records.php.
require_once __DIR__ . '/records.php';
// Public accounts (App Store strangers), off unless the instance turns them on: lib/public-accounts.php.
require_once __DIR__ . '/public-accounts.php';
require_once __DIR__ . '/note-documents.php';
require_once __DIR__ . '/keep.php';
// Mail is log-only unless the instance explicitly enables SMTP.
require_once __DIR__ . '/mail.php';
// Built for .ics and wired to nothing for months; recipe_fetch is its first
// caller. The SSRF care in it is the reason a user-supplied URL can be
// fetched at all.
require_once __DIR__ . '/fetchurl.php';
require_once __DIR__ . '/caldav.php';
require_once __DIR__ . '/calbusy.php';
require_once __DIR__ . '/push.php';
require_once __DIR__ . '/widgetpull.php';

const USERNAME_RE   = '/^[A-Za-z0-9_-]{2,20}$/';
const REC_ID_RE     = '/^[A-Za-z0-9_-]{1,64}$/';
const REC_TYPE_RE   = '/^[a-z]{1,20}$/';   // folder|section|reminder today; events, notes, habits later without a server change
const MAX_BATCH     = 500;
const MAX_PAYLOAD   = 65536;               // bytes of JSON per record
const MAX_STAMP     = 9007199254740991;    // the last whole number JavaScript counts to

/**
 * Do a stored record and an incoming change say the same thing?
 *
 * Only `deleted` and `payload` count — `updated` is the stamp being compared
 * around this. Keys are sorted recursively first, so a client that builds the
 * same object in a different order does not read as a difference: that would
 * make every echo of an already-stored record look like a tie worth accepting,
 * bump the sequence, and re-broadcast it to every device on every sync.
 *
 * The TypeScript twin is `sameContent` in packages/mind-core/src/sync.ts
 * (the shared TypeScript core, packages/mind-core); they
 * decide the same question on the two sides of the same tie.
 */
function canon_value($v)
{
    if (is_array($v)) {
        // ksort in place on associative arrays; lists keep their order,
        // because order IS content in a list.
        $isList = array_keys($v) === range(0, count($v) - 1);
        if (!$isList) { ksort($v); }
        foreach ($v as $k => $vv) { $v[$k] = canon_value($vv); }
    }
    return $v;
}

function rec_same(array $cur, array $incoming): bool
{
    if ((bool) ($cur['deleted'] ?? false) !== !empty($incoming['deleted'])) {
        return false;
    }
    return json_encode(canon_value($cur['payload'] ?? null))
        === json_encode(canon_value($incoming['payload'] ?? null));
}
// Abuse limits on the endpoint that sends mail (meetreq_mail is authenticated, and its answers reach any address).
const MEETREQ_MAIL_USER_HOUR = 30;  // answers one account may mail per hour
const MEETREQ_MAIL_IP_HOUR   = 60;  // ...and one client IP
const MEETREQ_MAIL_ADDR_HOUR = 3;   // answers mailed to one address per hour, whoever asks (sign-up takes any address)
const MEETREQ_WHEN_RE        = '/^\d{4}-\d{2}-\d{2} \d{1,2}(:\d{2})?( ?[ap]m)?$/i';  // what the app sends: '2026-11-16 4pm' / '16:00'
// Address-independent caps (cap_take, docs/api.md "Abuse caps"). On NearlyFreeSpeech the client chooses REMOTE_ADDR,
// so the per-IP rules above are a speed bump; these name no address: a counter per resource (an account) and one for
// the whole site, in fixed windows. An attacker CAN exhaust one (the documented price of having it).
const MEETREQ_GLOBAL_HOUR = 30;   // public creates, whole site
const MEETREQ_GLOBAL_DAY  = 100;
const MEETREQ_ACCT_HOUR   = 10;   // creates aimed at one account per hour
const MEETREQ_ACCT_DAY    = 30;
const MEETREQ_MAIL_GLOBAL_HOUR = 60;   // answers mailed, whole site (counted once the caller is authorised)
const MEETREQ_MAIL_GLOBAL_DAY  = 200;
const SIGNIN_REDEEM_HOUR = 60;   // app sign-in redemptions (signin_redeem), whole site, every attempt
const SIGNIN_REDEEM_DAY  = 200;

function app_config(): array
{
    $cfg = is_file(__DIR__ . '/config.php') ? require __DIR__ . '/config.php' : [];
    $cfg['data_dir'] ??= getenv('CALMIND_DATA_DIR') ?: dirname(__DIR__) . '/data';
    $cfg['timezone'] ??= 'America/Chicago';
    // Whose calendar the public request page offers, and so whose account
    // gets the availability editor. The env fallback is what lets the e2e
    // harness own a request page at all: its accounts are minted per run
    // with names nothing can know in advance, so the OWNER has to be named
    // from outside instead. Deployed instances set it in config.php. There is
    // no default: an instance without one has no request page (meetreq_user()
    // is '' and the public endpoints answer 404 'not configured').
    $cfg['meetreq_user'] ??= getenv('CALMIND_MEETREQ_USER') ?: '';
    return $cfg;
}

/**
 * The clock. The server keeps UTC unless told otherwise, and anything here
 * that asks what day it is gets this answer — so without it "today" turned
 * over at 7pm Chicago, and every date the server decided was a day early all
 * evening. Found through the widget feed, which is gone; the rule outlived it
 * because repeats and dated reads still ask. The suite learned this the same
 * way and pins the same default; the config key is the one place to move it.
 */
function app_clock(): void
{
    date_default_timezone_set((string) (app_config()['timezone'] ?? 'America/Chicago'));
}
app_clock();

function reply(int $status, array $body): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($body, JSON_UNESCAPED_SLASHES);
    exit;
}

function fail(int $status, string $error): never
{
    reply($status, ['ok' => false, 'error' => $error]);
}

/** One tab-separated line per action — the suite's usage-log rule: never any content. */
/**
 * One line per authenticated action — time, IP, user, action, never content.
 *
 * It grew forever. Each device polls every thirty seconds, so a phone alone
 * writes a couple of thousand lines a day and three devices keep that up
 * year after year on a host with a storage quota. Nothing read the whole
 * file, so nothing ever noticed.
 *
 * One rotation at 5MB: the current log and one previous generation, about
 * 10MB in the worst case and months of history in practice. No cron, and a
 * race is harmless — rename(2) is atomic, so a second process finds no file
 * to rotate and simply appends to the fresh one.
 */
const USAGE_LOG_MAX = 5 * 1024 * 1024;

function usage_log(array $cfg, string $action, string $user): void
{
    $tok  = fn(string $s) => preg_replace('/[^\w.@-]/', '_', $s);
    $line = date('Y-m-d H:i:s') . "\t" . $tok($_SERVER['REMOTE_ADDR'] ?? '-') . "\t" . $tok($user) . "\t" . $tok($action) . "\n";
    $path = $cfg['data_dir'] . '/usage.log';
    clearstatcache(true, $path);
    if (@filesize($path) > USAGE_LOG_MAX) {
        @rename($path, $path . '.1');
    }
    @file_put_contents($path, $line, FILE_APPEND | LOCK_EX);
}

/**
 * Append to a mail log in the data dir, owner-only (0600): the files say who asked
 * for a reset or an answer. A file made earlier with looser bits is tightened on write.
 */
function mail_log_write(array $cfg, string $name, string $line): void
{
    mail_log_secure($cfg, $name);
    @file_put_contents($cfg['data_dir'] . '/' . $name, $line, FILE_APPEND | LOCK_EX);
}

/** Make the log exist at 0600 BEFORE the shared transport (lib/mail.php) appends its own line to mail.log. */
function mail_log_secure(array $cfg, string $name): void
{
    $path = $cfg['data_dir'] . '/' . $name;
    if (!file_exists($path)) { @touch($path); }
    @chmod($path, 0600);
}

/**
 * The PHP binary for the detached worker, or null. Only the host's config ('php_bin',
 * an absolute path to an executable file) or PHP_BINARY when that is itself a PHP
 * command-line/CGI binary (under mod_php or php-fpm it is httpd or php-fpm, which cannot
 * run a script). Never anything from the request.
 */
function mail_php_bin(array $cfg): ?string
{
    $c = $cfg['php_bin'] ?? '';
    if (is_string($c) && $c !== '' && $c[0] === '/' && !str_contains($c, "\0") && is_file($c) && is_executable($c)) { return $c; }
    $b = PHP_BINARY;
    if ($b !== '' && is_file($b) && is_executable($b) && preg_match('/^php(\d+(\.\d+)*)?(-cgi)?$/', basename($b)) === 1) { return $b; }
    return null;
}

/**
 * Hand a job to lib/mail-worker.php and return at once: a detached `php` that
 * reads the job from its stdin (a pipe: not argv, not env, not disk) and sends. Called in
 * EVERY recover branch (a {"kind":"none"} job when there is nothing to send) so
 * existing, missing and throttled names cost the request the same fork.
 * Works under CGI, FastCGI and `php -S` alike; the child's stdout/stderr go to
 * /dev/null so Apache's CGI pipe closes when the request ends.
 * If processes cannot be started the mail is not sent (and logged), never sent
 * inline: an inline send is the timing oracle this exists to prevent.
 */
function mail_spawn(array $cfg, array $job): bool
{
    return worker_spawn($cfg, __DIR__ . '/mail-worker.php', $job);
}

/** mail_spawn's detached `php -f $script` with the job on its stdin; false when no process could be started. */
function worker_spawn(array $cfg, string $script, array $job): bool
{
    $bin = mail_php_bin($cfg);
    $env = [];
    foreach (getenv() as $k => $v) {   // a CGI request env would make php-cgi think it is serving a request
        if (!preg_match('/^(GATEWAY_INTERFACE|REQUEST_METHOD|SCRIPT_(FILENAME|NAME)|PATH_(INFO|TRANSLATED)|QUERY_STRING|CONTENT_(LENGTH|TYPE)|REDIRECT_.*|HTTP_.*|REMOTE_.*|SERVER_.*|PHP_SELF|DOCUMENT_ROOT)$/', (string) $k)) { $env[$k] = $v; }
    }
    if ($bin === null || !function_exists('proc_open')) { return false; }
    $p = @proc_open(['/bin/sh', '-c', '"$@" 0<&3 3<&- >/dev/null 2>&1 &', 'sh', $bin, '-q', '-f', $script],
        [3 => ['pipe', 'r'], 1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes, '/', $env);
    if (!is_resource($p)) { return false; }
    @fwrite($pipes[3], json_encode($job, JSON_UNESCAPED_SLASHES));
    fclose($pipes[3]);
    proc_close($p);          // only the short-lived sh: the worker is already detached
    return true;
}

/**
 * Sliding-window limiter over one JSON file (the meetreq-ips pattern, generalised).
 * $rules: list of ['key', 'max' per hour, optional 'gap' seconds between hits,
 * optional 'always' = count the attempt even when it is refused]. Returns true and
 * records the hit on every rule when all pass; false otherwise.
 */
function abuse_take(array $cfg, string $name, array $rules): bool
{
    return with_lock($cfg, 'abuse-' . $name, function () use ($cfg, $name, $rules) {
        $f   = $cfg['data_dir'] . '/abuse-' . $name . '.json';
        $now = time();
        $all = store_read_rebuildable($cfg, $f);
        foreach ($all as $k => $ts) {
            $ts = array_values(array_filter((array) $ts, fn($t) => $t > $now - 3600));
            if ($ts === []) { unset($all[$k]); } else { $all[$k] = $ts; }
        }
        $pass = true;
        foreach ($rules as $r) {
            $ts = $all[$r['key']] ?? [];
            if (count($ts) >= $r['max'] || (isset($r['gap']) && $ts && max($ts) > $now - $r['gap'])) { $pass = false; }
        }
        foreach ($rules as $r) {
            if ($pass || !empty($r['always'])) {
                $all[$r['key']] = array_slice(array_merge($all[$r['key']] ?? [], [$now]), -($r['max'] + 1));
            }
        }
        store_write($cfg, $f, $all);
        return $pass;
    });
}

/**
 * Run $fn under an exclusive lock on data/.caps-<name>.lock. The lock file is opened 'c+', never 'c': on NFS-backed
 * storage flock() is emulated with byte-range locks, and a descriptor that cannot be read behaves differently there
 * (the shared sign-in library hit this on the live host). Anything that stops the lock being taken throws.
 */
function cap_locked(array $cfg, string $name, callable $fn)
{
    \MindSuite\Files\ensure_directory($cfg['data_dir']);
    $file   = $cfg['data_dir'] . '/.caps-' . $name . '.lock';
    $stream = @fopen($file, 'c+');
    if ($stream === false) { throw new RuntimeException('Cannot open the caps lock.'); }
    try {
        if (!@chmod($file, 0600) || !flock($stream, LOCK_EX)) { throw new RuntimeException('Cannot acquire the caps lock.'); }
        return $fn();
    } finally {
        flock($stream, LOCK_UN);
        fclose($stream);
    }
}

/**
 * The counters in a caps file, ['<key>@<window>' => ['e' => window end, 'n' => count]], or [] when the file does not
 * exist. store_read() cannot tell "no file content" from "unreadable": it answers [] for a read error, an empty file,
 * text that is not JSON and an ENC1 file whose plain text is not JSON, and the write after that would reset every cap
 * to one. cap_take() never writes a file without a row, so anything that exists must read back as rows of exactly the
 * shape it wrote; anything else throws (the file stays untouched until the operator deletes it or restores it).
 */
function cap_counters(array $cfg, string $file): array
{
    if (!file_exists($file)) { return []; }
    if (!is_file($file) || !is_readable($file)) { throw new RuntimeException('caps: ' . basename($file) . ' cannot be read'); }
    $rows = store_read($cfg, $file);   // throws on an ENC1 file that is truncated or will not decrypt
    if ($rows === []) { throw new RuntimeException('caps: ' . basename($file) . ' holds no counters (empty, unreadable or not JSON)'); }
    foreach ($rows as $row) {
        if (!is_array($row) || !is_int($row['e'] ?? null) || !is_int($row['n'] ?? null) || $row['n'] < 0) {
            throw new RuntimeException('caps: ' . basename($file) . ' holds a row that is not a counter');
        }
    }
    return $rows;
}

/**
 * Address-independent caps: fixed-window counters that name no client address. On NearlyFreeSpeech REMOTE_ADDR is the
 * right-most X-Forwarded-For entry the CLIENT sent, so every per-IP rule is a speed bump; what holds is a counter
 * per resource being protected (an account) and one for the whole site.
 *
 * $caps: list of ['key' => string, 'max' => int, 'window' => seconds]. The window is the epoch-aligned slot of that
 * length containing now (a counter is reset when the slot ends, not slid), so a caller may burst up to twice a cap
 * across a boundary. All or nothing: when every counter has room each is raised by one and true is returned; one
 * full counter refuses the call and NOTHING is counted, so a refusal creates no row and the file stays as small as
 * what the caps let through (a flood of made-up keys cannot grow it past the site-wide cap).
 *
 * Stored in data/caps-<name>.json with store_write() (atomic rename, encrypted) under cap_locked(). It FAILS CLOSED:
 * a store that cannot be read, decrypted, parsed, written or locked returns false, which callers answer exactly as
 * they answer a counter at its cap (the failure is logged for the operator, never shown to the caller). A missing file
 * is the only "no counters yet": cap_counters() refuses everything else.
 *
 * Why not abuse_take(): that one is a sliding hour (the 3600 filter), keeps a row for every key it is asked about,
 * even a refused one ('always'), and has no day window or site-wide key. Widening it would change the 1.61.0 rules
 * it already serves; this one is fixed-window, all-or-nothing and writes no row for a refusal (see the lines above).
 */
function cap_take(array $cfg, string $name, array $caps): bool
{
    try {
        if ($caps === []) { throw new InvalidArgumentException('no counters asked for'); }   // cap_counters() reads an empty file as damage
        $file = $cfg['data_dir'] . '/caps-' . $name . '.json';
        return (bool) cap_locked($cfg, $name, function () use ($cfg, $file, $caps) {
            $now  = time();
            $live = [];
            foreach (cap_counters($cfg, $file) as $k => $row) {
                if ($row['e'] > $now) { $live[$k] = $row; }
            }
            $next = $live;
            foreach ($caps as $c) {
                $win = (int) $c['window'];
                $k   = $c['key'] . '@' . $win;
                $end = (intdiv($now, $win) + 1) * $win;
                $n   = ($next[$k]['e'] ?? 0) === $end ? $next[$k]['n'] : 0;
                if ($n >= (int) $c['max']) { return false; }
                $next[$k] = ['e' => $end, 'n' => $n + 1];
            }
            store_write($cfg, $file, $next);
            return true;
        });
    } catch (Throwable $e) {
        error_log('calmind caps ' . $name . ': refused, the counter store failed (' . get_class($e) . ': ' . $e->getMessage() . ')');
        return false;
    }
}

/** The address an account signed up with, from the shared store (the only one), or null. Never from the request. */
function account_email(array $cfg, string $user): ?string
{
    $e = msa_account_email(suite_cfg(suite_auth($cfg)), $user);
    return is_string($e) && $e !== '' ? $e : null;
}

/**
 * Runs in the detached worker (lib/mail-worker.php) for the two meeting-request mails: kind `meetreq` (an answer to a
 * requester) and `meetreq_notice` (to the owner, about a new request). The request that queued the job has already
 * checked who may mail whom and spent the caps; this only builds the text from fixed words plus a validated date and
 * time, sends through the shared transport and logs the outcome. A job that fails validation again sends nothing.
 */
function mail_meetreq_job(array $cfg, array $job): void
{
    $user = (string) ($job['user'] ?? '');
    $to   = (string) ($job['to'] ?? '');
    if ($user === '' || !filter_var($to, FILTER_VALIDATE_EMAIL) || strlen($to) > 120) { return; }
    $when = (string) ($job['when'] ?? '');
    if ($job['kind'] === 'meetreq_notice') {
        if (!preg_match('/^\d{4}-\d{2}-\d{2} \d{2}:00$/', $when)) { return; }
        $subject = 'New meeting request';
        $body    = "A new meeting request came in for $when. Open Requests in CalMind to answer it.\n";
        $label   = 'notice';
    } else {
        $ans = (string) ($job['answer'] ?? '');
        $lines = [
            'accepted' => "Your meeting request was accepted: $when (about an hour).",
            'declined' => 'Your meeting request was declined.',
            'newtime'  => "A different time was proposed for your meeting: $when (about an hour).",
        ];
        if (!isset($lines[$ans])) { return; }
        if ($ans !== 'declined' && (strlen($when) > 40 || !preg_match(MEETREQ_WHEN_RE, $when))) { return; }
        if ($ans === 'declined') { $when = ''; }
        $subject = 'Your meeting request';
        $body    = $lines[$ans] . "\n";
        $label   = $ans;
    }
    mail_log_secure($cfg, 'mail.log');
    $how  = mail_delivery_status($cfg, $to, $subject, $body);
    $shown = $label === 'notice' ? 'owner' : $to;   // the owner's own address is not written down again
    mail_log_write($cfg, 'meetreq-mail.log', date('c') . '  by=' . $user . "  to=$shown  kind=$label  when=$when  $how\n");
}

/** Report log-only, successful delivery to the relay, or a refused send. */
function mail_delivery_status(array $cfg, string $to, string $subject, string $body): string
{
    if (!mail_enabled($cfg)) { return 'log-only'; }
    return mail_send($cfg, $to, $subject, $body) ? 'mailed' : 'MAIL REFUSED';
}

// ---------------------------------------------------------------- accounts & tokens

// The suite's shared store is the only account store (below). CalMind's own accounts.json, tokens.json, passkeys.json,
// challenges.json, lockouts.json, retired-accounts.json and recover.json are retired: nothing here signs anyone in from
// them, and the site's migration-admin.php `retire-legacy` archives them. One reader is left: the public-accounts module
// (lib/public-accounts.php, OFF) still refuses a public name that was a legacy CalMind name; an archived file reads as empty.
function accounts_file(array $cfg): string { return $cfg['data_dir'] . '/accounts.json'; }

/** '5m' under the hour, '2h' from it — the wait, sized for an error message. */
function lock_label(int $secs): string
{
    return $secs >= 3600 ? ((int) ceil($secs / 3600)) . 'h' : ((int) max(1, ceil($secs / 60))) . 'm';
}

// records_file() — one file per user per space — lives in lib/records.php with the rest of the storage seam.

/**
 * The space a request names, or '' for CalMind's.
 *
 * Whitelisted rather than sanitised. `$in['space']` reaches a FILENAME, so the
 * difference between "reject anything not on the list" and "strip the
 * characters I thought of" is the difference between a closed door and a door
 * with a lock somebody has to have got right — '../' is only the first thing
 * to try. A list of the spaces that exist cannot be walked out of.
 */
const SYNC_SPACES = ['chef'];

/**
 * The spaces this build knows, said out loud and WITHOUT AUTH.
 *
 * MealMind writes into CalMind's server. If it is ever deployed in front of an
 * API that does not know `space`, the parameter is ignored and every MealMind
 * record lands in CalMind's own store — two apps merged into one file, found
 * only once somebody's reminders list has recipes in it.
 *
 * So the MealMind deploy asks first, and refuses to ship if the answer does
 * not name its space. That gate needs an answer from a machine holding no
 * credentials, which is why this is public. What it discloses is the list of
 * apps this server hosts, which is already visible from the outside.
 */
function handle_spaces(): never
{
    reply(200, ['ok' => true, 'spaces' => SYNC_SPACES, 'note_documents' => 1]);
}

/**
 * The deploy's read-only health answer: whether the detached reset-mail worker can start.
 * 'missing' only when mail is on and no usable PHP binary exists (the code would be logged
 * NOT SENT); 'ok' otherwise, including mail off. Booleans in words only: no path, no
 * config value, no hint of which key is wrong. Public like `spaces`, for the same reason:
 * the deploy holds no credentials.
 */
function mail_worker_state(array $cfg): string
{
    return (!mail_enabled($cfg) || mail_php_bin($cfg) !== null) ? 'ok' : 'missing';
}

function handle_health(array $cfg): never
{
    reply(200, ['ok' => true, 'mailWorker' => mail_worker_state($cfg)]);
}

function sync_space(array $in): string
{
    $s = (string) ($in['space'] ?? '');
    if ($s === '') { return ''; }
    if (!in_array($s, SYNC_SPACES, true)) { fail(400, 'unknown space'); }
    return $s;
}

function account_exists(array $cfg, string $user): bool
{
    // Public owner IDs occupy their own namespace, including after revocation and feature switch-off.
    if (pa_is_owner($user)) { return pa_enabled($cfg) && pa_owner_state($cfg, $user) === 0; }
    $acfg = suite_cfg(suite_auth($cfg));   // loads the site library (or answers 503) before any of its functions is called
    // Exactly the canonical (lowercase) name: a record file is named by it, so 'Alex' must not pass for 'alex'.
    return msa_normalize_username($user) === $user && msa_account_exists($acfg, $user);
}

// ---------------------------------------------------------------- shared sign-in (MindSuite)
//
// The site's shared sign-in (the site repo's docs/MINDSUITE-LOGIN.md) is the ONLY sign-in. It is loaded IN-PROCESS from the
// site lib of this instance; CalMind never copies the library. Native clients carry a bearer token whose session row has
// scope 'calmind' (a full-account token is refused here, and a calmind token opens nothing else in the suite), and the
// same-origin web build may use the suite cookie, with X-CSRF-Token on every action but whoami. Whenever the shared sign-in
// cannot answer (the lib missing or older than this code, `calmind_site_lib` = '', the instance not switched on, calmind or
// mealmind held, the store or key unreadable) every action that needs an account answers 503 `shared: true`: there is no
// legacy store to fall back to (accounts.json, tokens.json and the rest are retired; see accounts_file()).
//
// The site's auth.php cannot be loaded here (it defines app_config() too), so only its three library files are, and the
// site config is read the way its app_config() reads it.

const SUITE_APP   = 'calmind';
const SUITE_SCOPE = 'calmind';
/**
 * A request for another app's space follows THAT app's switch and hold: MealMind names space 'chef' on every action (its
 * api.ts), so 'mealmind' held answers its calls 503 while calmind is un-held, and calmind held does not hold them back
 * while mealmind is un-held. The scope does not follow: a chef-space token is still scope 'calmind' (the API it
 * opens is this one, on the same accounts, and MealMind's tokens are calmind-scoped), so a token's scope must still be
 * exactly SUITE_SCOPE, whichever app's hold the request follows.
 */
const SUITE_SPACE_APPS = ['chef' => 'mealmind'];
/**
 * The only actions whose `space` picks the hold: the three whose data is scoped by space, MealMind's own recipe_fetch and recipe_archive,
 * and the ones that carry identity only (sign-in, sign-up, recover/reset, passkey sign-in and list, change_password,
 * whoami, logout, and the two app sign-in actions signin_info and signin_redeem), so a held MealMind is off as a whole. Every other action (delete_account,
 * passkey_register_*, passkey_remove, meetreq_*, calsub_*, ...) reaches CalMind's own data or adds a way into the whole
 * account and always follows calmind's hold, so a body field can never open a second door into CalMind while the two
 * holds differ.
 */
const SUITE_SPACE_ACTIONS = ['sync', 'shared_pull', 'shared_put', 'login', 'logout', 'whoami', 'signup', 'recover', 'reset',
    'change_password', 'passkey_login_begin', 'passkey_login_finish', 'passkey_list', 'recipe_fetch', 'recipe_archive', 'signin_info', 'signin_redeem'];

/** The suite app this request follows (SUITE_SPACE_APPS by its `space`, else SUITE_APP). The API sets it once from the body. */
function suite_app(?array $in = null): string
{
    static $app = SUITE_APP;
    if ($in !== null) {
        $space = $in['space'] ?? '';
        $app = is_string($space) && isset(SUITE_SPACE_APPS[$space]) && in_array($in['action'] ?? null, SUITE_SPACE_ACTIONS, true)
            ? SUITE_SPACE_APPS[$space] : SUITE_APP;
    }
    return $app;
}
/** Every library function CalMind calls. A site lib without all of them is an older one: 503, never half a door. */
const SUITE_FUNCS = ['mss_app_auth_config', 'mss_app_bearer_with', 'mss_client_address', 'mss_trusted_proxies',
    'msa_normalize_username', 'msa_account_exists', 'msa_account_email', 'msa_login', 'msa_lockout_until', 'msa_revoke',
    'msa_clear_cookie', 'msa_signup', 'msa_reset_password', 'msa_lock', 'msa_lock_shared', 'msa_store_read', 'msa_store_write',
    'msa_passkey_register_begin', 'msa_passkey_register_finish', 'msa_passkey_login_begin', 'msa_passkey_login_finish',
    'msa_passkey_list', 'msa_passkey_remove'];

/**
 * The directory of this instance's site lib, or '' (none: every account action answers 503). Config `calmind_site_lib`
 * wins ('' turns sign-in off for this instance whatever the site says); otherwise the deployed instance's own lib is derived from where this file
 * lives (deploy.sh's table: test, dev, prod), so an instance can only ever read its own site's switch and store. The
 * CALMIND_SITE_LIB environment variable is read only off the host (local runs and the test harness).
 */
function suite_lib_dir(array $cfg): string
{
    if (array_key_exists('calmind_site_lib', $cfg)) { return is_string($cfg['calmind_site_lib']) ? rtrim($cfg['calmind_site_lib'], '/') : ''; }
    $derived = match (__DIR__) {
        '/home/protected/calmind/lib'      => '/home/protected/lib-test',
        '/home/protected/calmind-dev/lib'  => '/home/protected/lib-dev',
        '/home/protected/calmind-prod/lib' => '/home/protected/lib',
        default => null,
    };
    if ($derived !== null) { return $derived; }
    $env = getenv('CALMIND_SITE_LIB');
    return is_string($env) ? rtrim($env, '/') : '';
}

/**
 * The shared sign-in for this request, judged once per request: ['shared' => true, 'site' => site config or null,
 * 'auth' => library config or null]. A null 'auth' (lib missing or too old, instance off, the app held, the store or key
 * unreadable; the reason goes to the error log) is answered 503 by suite_cfg(). 'shared' is always true: there is no
 * legacy sign-in left to choose.
 */
function suite_auth(array $cfg, ?string $app = null): array
{
    static $memo = [];
    $lib = suite_lib_dir($cfg);
    $app ??= suite_app();
    $key = $app . "\0" . $lib;
    if (array_key_exists($key, $memo)) { return $memo[$key]; }
    $off = static function (string $why, ?array $site = null): array {
        error_log('calmind shared sign-in unavailable: ' . $why);
        return ['shared' => true, 'site' => $site, 'auth' => null];
    };
    $files = ['mindsuite-site-auth.php', 'mindsuite-auth.php', 'mindsuite-passkeys.php'];
    if ($lib === '' || $lib[0] !== '/' || str_contains($lib, "\0")) { return $memo[$key] = $off('no site lib is configured'); }
    foreach ($files as $f) { if (!is_file($lib . '/' . $f)) { return $memo[$key] = $off('the site lib lacks ' . $f); } }
    try {
        // An older site lib names its invite constant (auth.php, not loaded here) in mss_auth_input(); a per-request random
        // value keeps that lib loading and opens nothing (the API's sign-up needs the site's own invite, which is empty).
        if (!defined('SIGNUP_CODE')) { define('SIGNUP_CODE', bin2hex(random_bytes(16))); }
        foreach ($files as $f) { require_once $lib . '/' . $f; }
        // Optional: a site lib that predates app sign-in has nothing to redeem (signin_info says so). Never part of $files or
        // SUITE_FUNCS: either would turn the whole API off against an older site lib.
        if (is_file($lib . '/mindsuite-app-signin.php')) { require_once $lib . '/mindsuite-app-signin.php'; }
        foreach (SUITE_FUNCS as $fn) { if (!function_exists($fn)) { return $memo[$key] = $off('the site lib is older than this API'); } }
        $site = suite_site_config($cfg, $lib);
    } catch (Throwable $e) {
        return $memo[$key] = $off(get_class($e) . ': ' . $e->getMessage());
    }
    try {
        $auth = mss_app_auth_config($site, $app);
        if ($auth === null) { return $memo[$key] = $off('this instance is not switched on, or ' . $app . ' is held', $site); }
        // The store must read with this key now, under the store's own shared lock (the library opens it 'c+'), so a damaged
        // store, a lost key or a lock file that will not open read-write is one 503 here rather than a library throw deep
        // inside a handler (which would come back as a 500 with the library's words).
        msa_lock_shared($auth, static fn() => msa_store_read($auth));
    } catch (Throwable $e) {
        return $memo[$key] = $off(get_class($e) . ': ' . $e->getMessage(), $site);
    }
    return $memo[$key] = ['shared' => true, 'site' => $site, 'auth' => $auth];
}

/**
 * The site config, read as the site's own app_config() reads it: lib/config.php, else lib/config.sample.php, with
 * SUITE_DATA_DIR (a scratch test run; never in a web server's environment) as its data directory. Config
 * `calmind_site_config` (or CALMIND_SITE_CONFIG off the host) names another file, for the test harness.
 */
function suite_site_config(array $cfg, string $lib): array
{
    $file = $cfg['calmind_site_config'] ?? null;
    if (!is_string($file) || $file === '') {
        $env = getenv('CALMIND_SITE_CONFIG');
        $file = !str_starts_with(__DIR__, '/home/protected/') && is_string($env) && $env !== '' ? $env
            : (is_file($lib . '/config.php') ? $lib . '/config.php' : $lib . '/config.sample.php');
    }
    $site = require $file;
    if (!is_array($site)) { throw new RuntimeException('The site config is not an array.'); }
    $dir = getenv('SUITE_DATA_DIR');
    if (is_string($dir) && $dir !== '') { $site['data_dir'] = $dir; }
    return $site;
}

/** The library config of a shared answer, or 503 when its store or key cannot be read. */
function suite_cfg(array $suite): array
{
    if (!is_array($suite['auth'] ?? null)) { fail_shared(503, 'sign-in unavailable'); }
    return $suite['auth'];
}

/** An auth error in shared mode: `shared: true` tells the web build to send the person to /account/. */
function fail_shared(int $status, string $error): never
{
    reply($status, ['ok' => false, 'error' => $error, 'shared' => true]);
}

/** Has the operator closed sign-up (mindsuite_signup_closed in the site config)? */
function suite_signup_closed(array $suite): bool
{
    return is_array($suite['site'] ?? null) && !empty($suite['site']['mindsuite_signup_closed']);
}

/** The lockout bucket's address: the site's rule (X-Forwarded-For only from a listed front end). A speed bump only. */
function suite_client(array $suite): string
{
    return mss_client_address($_SERVER, mss_trusted_proxies($suite['site'] ?? []));
}

/** What a session row says about its device. Never a credential. */
function suite_device(): string
{
    $ua = preg_replace('/[\x00-\x1f\x7f]/', '', (string) ($_SERVER['HTTP_USER_AGENT'] ?? ''));
    return mb_strcut('CalMind ' . $ua, 0, 200);
}

/** A fresh calmind-scoped bearer session for a password the caller has just set or proved. */
function suite_issue(array $acfg, string $user, string $password, array $suite): string
{
    $s = msa_login($acfg, $user, $password, suite_device(), suite_client($suite), SUITE_SCOPE);
    if ($s === null) { fail_shared(503, 'sign-in unavailable'); }
    return (string) $s['token'];
}

/**
 * The shared session of this request, or the request ends: a bearer whose row has scope exactly 'calmind', or the
 * same-origin cookie (refused cross-site, and on any action but a read without the session's X-CSRF-Token). `$read`
 * is whoami only: it has no effect, so the web build can learn its CSRF secret from it.
 */
function suite_session(array $suite, bool $read = false): array
{
    suite_cfg($suite);
    $method = $_SERVER['REQUEST_METHOD'] ?? null;
    if ($read) { $_SERVER['REQUEST_METHOD'] = 'GET'; }
    try {
        $r = mss_app_bearer_with($suite['site'], suite_app(), SUITE_SCOPE);
    } finally {
        if ($read) { $_SERVER['REQUEST_METHOD'] = $method; }
    }
    if ($r === null) { fail_shared(503, 'sign-in unavailable'); }   // an older site lib's "off"; judged on the same config, so it cannot happen
    if (empty($r['ok'])) { fail_shared((int) $r['status'], (string) $r['error']); }
    return $r;
}

/** The signed-in user, from the shared session (a calmind-scoped bearer or the same-origin cookie), or a 401 (503 when sign-in is unavailable). */
function require_auth(array $cfg): string
{
    if (pa_enabled($cfg) && ($public = pa_bearer_account($cfg)) !== null) {
        pa_require_active((int) $public['deleting']);
        return $public['owner'];
    }
    return (string) suite_session(suite_auth($cfg))['user'];
}

/** Remove exact-user lines from a plain-text log without disturbing other rows. */
function scrub_user_log(string $path, callable $matches): void
{
    if (!is_file($path)) { return; }
    $lock = fopen($path . '.lock', 'c');
    if ($lock === false) { throw new RuntimeException('could not lock log'); }
    flock($lock, LOCK_EX);
    try {
        $lines = file($path, FILE_IGNORE_NEW_LINES);
        if ($lines === false) { throw new RuntimeException('could not read log'); }
        $kept = array_values(array_filter($lines, fn($line) => !$matches($line)));
        $tmp = $path . '.' . getmypid() . '.tmp';
        $body = $kept === [] ? '' : implode("\n", $kept) . "\n";
        $mode = @fileperms($path);
        $wrote = file_put_contents($tmp, $body, LOCK_EX) !== false;
        if ($wrote && $mode !== false) { @chmod($tmp, $mode & 0777); }   // the rewrite keeps the log's own mode (mail.log is 0600)
        if (!$wrote || !rename($tmp, $path)) {
            @unlink($tmp);
            throw new RuntimeException('could not rewrite log');
        }
    } finally {
        flock($lock, LOCK_UN);
        fclose($lock);
    }
}

/** Delete an account and every server-side artifact tied to it. */
function handle_delete_account(array $cfg): never
{
    $user = require_auth($cfg);
    // The account is the suite's, and nothing deletes a suite account here: a CalMind delete that removed only CalMind's
    // files would leave a working sign-in behind the button that said "deleted". Accounts are deleted at /account/.
    usage_log($cfg, 'delete_account_refused', $user);
    fail_shared(403, 'account deletion is not available while sign-in is shared with the suite');
}

/**
 * Everything an account leaves behind beyond its sign-in: calendar caches, every space's records, its name in other
 * accounts' share settings, and the lines of the logs that name it. Public-account deletion runs it (lib/public-accounts.php);
 * the sign-in rows are each store's own business.
 */
function purge_account_data(array $cfg, string $user, string $email): void
{
    note_parts_drop($cfg, $user);
    // Calendar caches BEFORE the records go: a subscription's events are
    // fetched through this server and cached in icscache/, under a name made
    // from the URL (and for CalDAV, this account and its credentials) — so
    // the account's name is not in it, and the only map from account to
    // cache is the account's own calsub records. A secret iCal link's cache
    // is that person's calendar; it goes with them (#81).
    //
    // A damaged store names no subscriptions. It is dropped below all the same: refused here, the deletion could never
    // finish, with sign-in already refused. A broken data key still stops it, for that is every store.
    store_key($cfg);
    try {
        $caches = calsub_cache_files($cfg, $user);
    } catch (StoreDamaged $e) {
        error_log('calmind ' . $e->getMessage() . '; deleted without its calendar cache list');
        $caches = [];
    }
    foreach ($caches as $file) {
        if (is_file($file) && !unlink($file)) { throw new RuntimeException('could not delete calendar cache'); }
    }

    foreach (array_merge([''], SYNC_SPACES) as $space) {
        rs_drop($cfg, $user, $space);
    }
    // The account's registered phones (lib/push.php).
    with_lock($cfg, 'push-' . $user, function () use ($cfg, $user) {
        $f = push_file($cfg, $user);
        if (is_file($f) && !unlink($f)) { throw new RuntimeException('could not delete push devices'); }
    });
    with_lock($cfg, 'older-' . $user, function () use ($cfg, $user) {
        $f = keep_older_file($cfg, $user);
        if (is_file($f) && !unlink($f)) { throw new RuntimeException('could not delete the older apps\' notes'); }
    });

    // Remove the deleted username from the other account's share settings.
    rs_each_with_type($cfg, 'share', $user, function (RecordSet $rs) use ($user) {
        foreach ($rs->all('share') as $record) {
            if (!is_array($record['payload'] ?? null)) { continue; }
            $payload = $record['payload'];
            $rowChanged = false;
            $partners = is_array($payload['partners'] ?? null) ? $payload['partners'] : [];
            $newPartners = array_values(array_filter($partners, fn($partner) => $partner !== $user));
            if ($newPartners !== $partners) { $payload['partners'] = $newPartners; $rowChanged = true; }
            foreach (['labels', 'sel'] as $field) {
                if (isset($payload[$field]) && is_array($payload[$field]) && array_key_exists($user, $payload[$field])) {
                    unset($payload[$field][$user]); $rowChanged = true;
                }
            }
            if ($rowChanged) {
                $rs->put(['payload' => $payload, 'updated' => max((int) ($record['updated'] ?? 0), time())] + $record);
            }
        }
    });

    $usagePath = $cfg['data_dir'] . '/usage.log';
    $userToken = fn(string $s) => preg_replace('/[^\w.@-]/', '_', $s);
    foreach ([$usagePath, $usagePath . '.1'] as $path) {
        scrub_user_log($path, fn($line) => (explode("\t", $line)[2] ?? null) === $userToken($user));
    }
    // mail.log names the user (older lines also carried to=<address>).
    // (the shared transport also logs "mailed <address>: ..." without a user= field)
    scrub_user_log($cfg['data_dir'] . '/mail.log', fn($line) => preg_match('/(?:^|\s)user=' . preg_quote($userToken($user), '/') . '(?:\s|$)/', $line) === 1
        || ($email !== '' && preg_match('/(?<![\w.@-])' . preg_quote($email, '/') . '(?![\w.@-])/i', $line) === 1));
    // The meeting-request answers this account sent ("by=<user>").
    scrub_user_log($cfg['data_dir'] . '/meetreq-mail.log', fn($line) => preg_match('/(?:^|\s)by=' . preg_quote($user, '/') . '(?:\s|$)/', $line) === 1);
}

/**
 * Every calendar cache file this account's subscriptions can have filled —
 * the same paths handle_calsub_fetch derives, from the same payload fields,
 * tombstones included (a removed subscription keeps its payload and may have
 * left its cache behind). Read before the records file is deleted.
 */
function calsub_cache_files(array $cfg, string $user): array
{
    $files = [];
    foreach (rs_view($cfg, $user, '')->all('calsub') as $r) {
        if (!is_array($r['payload'] ?? null)) { continue; }
        $p = $r['payload'];
        if (($p['source'] ?? '') === 'caldav') {
            try { [$url, $username, $password] = caldav_credentials($p); }
            catch (InvalidArgumentException) { continue; }
            $files[] = caldav_cache_file($cfg, $user, $url, $username, $password);
            continue;
        }
        $url = trim(is_string($p['url'] ?? null) ? $p['url'] : '');
        if ($url === '') { continue; }
        if (stripos($url, 'webcal://') === 0) { $url = 'https://' . substr($url, 9); }
        $files[] = $cfg['data_dir'] . '/icscache/' . sha1($url) . '.json';
    }
    return array_values(array_unique($files));
}

// ---------------------------------------------------------------- action handlers

function handle_signup(array $cfg, array $in): never
{
    $user  = (string) ($in['username'] ?? '');
    $email = trim((string) ($in['email'] ?? ''));
    $pass  = (string) ($in['password'] ?? '');
    if (!preg_match(USERNAME_RE, $user))                    { fail(400, 'username: 2-20 letters, numbers, - or _'); }
    if (rs_name_reserved($user))                            { fail(400, 'that username is reserved'); }
    if (!filter_var($email, FILTER_VALIDATE_EMAIL))         { fail(400, 'that email address doesn\'t look right'); }
    if (strlen($pass) < 6)                                  { fail(400, 'password: at least 6 characters'); }
    $suite = suite_auth($cfg);
    if (suite_signup_closed($suite)) { fail(403, 'sign-up is closed'); }
    handle_signup_shared($cfg, $suite, $user, $email, $pass);
}

function handle_login(array $cfg, array $in): never
{
    handle_login_shared($cfg, suite_auth($cfg), $in);
}

function handle_logout(array $cfg): never
{
    $suite = suite_auth($cfg);
    $s = suite_session($suite);
    msa_revoke(suite_cfg($suite), $s['session']);           // this token or this browser only
    if ($s['carrier'] === 'cookie') { msa_clear_cookie(suite_cfg($suite)); }
    usage_log($cfg, 'logout', (string) $s['user']);
    reply(200, ['ok' => true]);
}

function handle_change_password(array $cfg, array $in): never
{
    handle_change_password_shared($cfg, suite_auth($cfg), $in);
}

/** What the API says to an old build's recover and reset: the reset code is the suite's, and it is finished at /account/. */
const RESET_AT_ACCOUNT = 'reset at /account/';

/**
 * Public. The emailed reset is the suite's one reset code, asked for and finished on the account page (/account/, "Recover
 * your account"); this build's own Forgot password? opens it. An older build's recover and reset calls (its 6-digit form) get
 * one answer for every name, 403 `shared: true` "reset at /account/", which sends it there; nothing is looked up, written or
 * mailed. 503 while sign-in is unavailable.
 */
function handle_recover(array $cfg, array $in): never
{
    suite_cfg(suite_auth($cfg));
    usage_log($cfg, 'recover_moved', '');
    fail_shared(403, RESET_AT_ACCOUNT);
}

function handle_reset(array $cfg, array $in): never
{
    suite_cfg(suite_auth($cfg));
    usage_log($cfg, 'reset_moved', '');
    fail_shared(403, RESET_AT_ACCOUNT);
}

function handle_whoami(array $cfg): never
{
    $s = suite_session(suite_auth($cfg), true);
    // The web build's cookie session learns its CSRF secret here; a bearer needs none and is told none.
    reply(200, ['ok' => true, 'username' => (string) $s['user']] + ($s['carrier'] === 'cookie' ? ['csrf' => (string) $s['csrf']] : []));
}

/** Sign-up: the suite store, a calmind-scoped token back. Open only while the site config carries an invite (it no longer does). */
function handle_signup_shared(array $cfg, array $suite, string $user, string $email, string $pass): never
{
    $acfg = suite_cfg($suite);
    if (strlen($pass) > 72) { fail(400, 'password: at most 72 characters'); }
    $invite = (string) ($acfg['invite_code'] ?? '');
    if ($invite === '') { fail(403, 'sign-up is closed'); }
    // msa_signup refuses a name that is taken, deleted, or a legacy account's name (the reserved names retire-legacy wrote,
    // so a legacy person's records-<name>.json is never handed to someone new).
    $lower = strtolower($user);
    if (!msa_signup($acfg, $user, $email, $pass, $invite)) { fail(409, 'that username is taken'); }
    usage_log($cfg, 'signup', $lower);
    reply(200, ['ok' => true, 'token' => suite_issue($acfg, $lower, $pass, $suite), 'username' => $lower]);
}

/**
 * Password sign-in: msa_login with scope 'calmind', so the token is a bearer for this API only. The reply and the 429's
 * wait label are the ones CalMind always gave; the library slows wrong passwords across all addresses but still accepts a
 * correct password, so never short-circuit before verifying it.
 */
function handle_login_shared(array $cfg, array $suite, array $in): never
{
    $acfg   = suite_cfg($suite);
    $user   = (string) ($in['username'] ?? '');
    $pass   = (string) ($in['password'] ?? '');
    $client = suite_client($suite);
    $now    = time();
    $until  = msa_lockout_until($acfg, $user, $client);   // 0 for an unknown name: nothing to lock
    $s = msa_login($acfg, $user, $pass, suite_device(), $client, SUITE_SCOPE);
    if ($s === null) {
        if ($until > $now) {
            usage_log($cfg, 'login_locked', $user);
            fail(429, 'too many attempts — locked for ' . lock_label($until - $now));
        }
        usage_log($cfg, 'login_fail', $user);
        fail(401, 'wrong username or password');
    }
    usage_log($cfg, 'login', (string) $s['user']);
    reply(200, ['ok' => true, 'token' => (string) $s['token'], 'username' => (string) $s['user']]);
}

/**
 * Shared password change: refused for every carrier. MINDSUITE-LOGIN.md says a scoped session is not an account
 * credential and may not change the password (msa_session_full), and the web cookie belongs to /account/ as well, so
 * both get 403 shared:true and the password changes at /account/. A request with no session still gets 401 first.
 */
function handle_change_password_shared(array $cfg, array $suite, array $in): never
{
    suite_session($suite);
    fail_shared(403, 'change your password at /account/');
}

/** The sync round trip: accept newer records, return everything past the cursor. */
function handle_sync(array $cfg, array $in): never
{
    $user    = require_auth($cfg);
    $cursor  = max(0, (int) ($in['cursor'] ?? 0));
    $changes = is_array($in['changes'] ?? null) ? $in['changes'] : [];
    if (count($changes) > MAX_BATCH) {
        fail(400, 'batch too large');
    }
    $space = sync_space($in);
    $documents = $space === '' && ($in['note_documents'] ?? null) === 1;
    // A client that merges (spec/protocol.json mergesRequest) is not let write over a version it has not pulled.
    $merges = ($in['merges'] ?? null) === 1;
    $known = keep_known($in);
    $by = $merges ? '' : keep_device();
    $older = $merges || $changes === [] ? [] : keep_older($cfg, $user);
    // The LOCK is per space as well as per user, and has to be: two apps
    // writing one lock name would serialise for no reason, and — worse — a
    // lock named for the wrong file protects nothing at all.
    // The note part lock is taken FIRST and held through the commit (lock order: parts, then records): part GC runs only
    // under it, so it can never collect a part between note_document_ready's check and the record that names it.
    $tx = fn() => rs_tx($cfg, $user, $space, function (RecordSet $rs) use ($cfg, $user, $space, $cursor, $changes, $documents, $merges, $known, $by, $older) {
        $seqBefore = $rs->seq();
        if (pa_is_owner($user)) {
            pa_require_active(pa_owner_state($cfg, $user));
        } elseif (!account_exists($cfg, $user)) {
            fail(401, 'account no longer exists');
        }
        $rejected = [];
        $docWrites = false;
        $why      = [];   // id => one of spec/protocol.json rejectReasons
        $dropped  = 0;    // rows with no string id to name them by
        $unseen   = [];   // ids another device changed since this client's cursor
        $hidden   = [];   // id => names of the fields kept for a client that does not know them
        $owed     = [];   // for keep_older_set: how far a client that does not merge had read when a record of its was refused
        foreach ($changes as $c) {
            $id = is_array($c) && is_string($c['id'] ?? null) ? $c['id'] : '';
            if ($id === '') {
                // Nothing to name it by, so it cannot go in `rejected` — but
                // it is COUNTED, so no row leaves this loop without a word in
                // the reply (spec/protocol.json droppedResponse).
                $dropped++;
                continue;
            }
            $type    = is_string($c['type'] ?? null) ? $c['type'] : '';
            $updated = $c['updated'] ?? null;
            $bad = !preg_match(REC_ID_RE, $id) ? 'bad_id'
                : (!preg_match(REC_TYPE_RE, $type) ? 'bad_type'
                : (!is_int($updated) || $updated <= 0 || $updated > MAX_STAMP ? 'bad_updated' : ''));
            if ($bad !== '') {
                // The client keeps a rejected id dirty and surfaces it to the
                // user, and the reason lets it say the right thing: "too long"
                // is the user's to fix, these are the app's bug. The rest of
                // the batch still lands.
                $rejected[] = $id;
                $why[$id] = $bad;
                continue;
            }
            if (strlen(json_encode($c['payload'] ?? null)) > MAX_PAYLOAD) {
                // Say so. Dropping it and answering ok made the client forget
                // the record was ever unsent, so it lived on one device and
                // the app called itself synced.
                $rejected[] = $id;
                $why[$id] = 'too_large';
                continue;
            }
            $cur = $rs->get($id);
            $kept = keep_fields($cur, $c, $known);
            if ($kept !== []) {
                $c['payload'] += $kept;
                if (strlen(json_encode($c['payload'])) > MAX_PAYLOAD) {
                    $rejected[] = $id;
                    $why[$id] = 'too_large';
                    continue;
                }
                $hidden[$id] = array_keys($kept);
            }
            // How far a client that does not merge had read when it wrote this (keep.php).
            $olderKey = $merges ? '' : keep_older_key('sync', $space, $id);
            $read = min($cursor, (int) ($older[$olderKey] ?? $cursor));
            if ($merges && $cur !== null && (int) ($cur['seq'] ?? 0) > $cursor && !rec_same($cur, $c)) {
                // The stored version goes back in the tail below; the client merges it and sends the result.
                $unseen[] = $id;
                continue;
            }
            if ($space === '' && ($type === 'note' || ($cur['type'] ?? null) === 'note')) {
                $nextDoc = $type === 'note' ? ($c['payload']['document'] ?? null) : null;
                $hasDoc = ($cur['payload']['document'] ?? null) !== null;
                $ready = $documents && $nextDoc !== null ? note_document_ready($cfg, $user, $nextDoc) : null;
                // An inline edit (an old build) of a document note: stored as a document, its attachments kept.
                if ($hasDoc && $nextDoc === null && $type === 'note' && empty($c['deleted']) && is_array($c['payload'] ?? null)) {
                    $ready = note_inline_document($cfg, $user, $cur, $c['payload']['body'] ?? null);
                }
                if (($hasDoc || $nextDoc !== null) && $ready === null) {
                    // A delete is never held back by its content: the parts a tombstone names may already be collected
                    // (note_parts_gc), and an old client's delete is still a delete. The tombstone keeps no manifest.
                    if (empty($c['deleted'])) {
                        $rejected[] = $id;
                        $why[$id] = 'bad_document';
                        continue;
                    }
                    if (is_array($c['payload'] ?? null)) { unset($c['payload']['document']); }
                }
                // Stored as the canonical manifest with no inline body: the text lives in the parts, once.
                if ($ready !== null) {
                    $c['payload']['document'] = $ready;
                    $c['payload']['body'] = '';
                    $docWrites = true;
                }
            }
            // THE TIE-BREAK, and the reason this is not just `>`.
            //
            // Strictly-newer on both sides meant an equal stamp left every
            // party holding its own copy: two devices that stamped the same
            // record identically stayed different from each other, silently
            // and permanently, and neither would ever push again because
            // neither was dirty. The owner's call, 2026-08-11: the server
            // arbitrates, because it is the one thing both devices agree on.
            //
            // So an equal stamp is accepted when the CONTENT differs — the
            // winner is whichever edit reached here last — and refused when
            // it does not, which is what stops an echo of a record we already
            // hold from bumping the sequence and re-broadcasting itself to
            // every device on every sync.
            $row = ['id' => $id, 'type' => $type, 'updated' => $updated,
                    'deleted' => !empty($c['deleted']), 'payload' => $c['payload'] ?? null];
            // A record is REBUILT from this fixed list of keys, so anything
            // else a client sends is dropped here without a word. That is
            // the right default — it is what keeps a malformed row from
            // becoming stored state — but it means a new record-level
            // field has to be named here or it will work on one device and
            // vanish on the round trip.
            //
            // `superseded` marks a tombstone left by a CONVERSION rather
            // than a deletion, so "undo last delete" does not offer to
            // resurrect something the user never deleted. Written only
            // when true, so records that predate it are untouched byte for
            // byte, and left out of rec_same() above because it says why a
            // record went, not what it holds.
            if (!empty($c['superseded'])) { $row['superseded'] = true; }
            if ($merges) {
                $tie = $cur !== null && $updated === (int) $cur['updated'] && !rec_same($cur, $c);
                if ($cur === null || $updated > (int) $cur['updated'] || $tie) { keep_put($rs, $cur, $row, ''); }
            } else {
                keep_write($rs, $cur, $row, $by, $cur === null || keep_words($rs, $cur)['seq'] <= $read,
                    $cur === null || (int) ($cur['seq'] ?? 0) <= $read, keep_text($cfg, $user, $space), $kept);
                if (isset($older[$olderKey])) { $owed[$olderKey] = null; }
            }
        }
        // Refused, and the reply moves its cursor past what it had not read: remembered for its next try.
        foreach ($merges ? [] : $rejected as $id) {
            $key = keep_older_key('sync', $space, (string) $id);
            $cur = $rs->get((string) $id);
            if ($cur !== null && !isset($older[$key]) && (int) ($cur['seq'] ?? 0) > $cursor) { $owed[$key] = $cursor; }
        }
        // Only the rows past the client's cursor: in the database that is an
        // index range, not a walk of the whole store.
        $tail = $rs->since($cursor);
        return ['cursor' => $rs->seq(), 'moved' => $rs->seq() > $seqBefore, 'rejected' => $rejected, 'why' => $why, 'dropped' => $dropped, 'unseen' => $unseen, 'owed' => $owed, 'docWrites' => $docWrites,
            'changes' => array_map(function ($r) use ($cfg, $user, $space, $documents, $merges, $hidden) {
                unset($r['seq']);
                // Its own write comes back as it sent it: a field it cannot know would read as another device's change.
                if ($merges && isset($hidden[$r['id']]) && is_array($r['payload'])) { $r['payload'] = array_diff_key($r['payload'], array_flip($hidden[$r['id']])); }
                return $space === '' ? note_wire_record($cfg, $user, $r, $documents) : $r;
            }, $tail)];
    });
    $out = $space === '' ? note_parts_lock($cfg, $user, $tx) : $tx();
    if ($out['docWrites'] ?? false) { note_parts_gc($cfg, $user); }
    unset($out['docWrites']);
    if (($out['owed'] ?? []) !== []) { keep_older_set($cfg, $user, $out['owed']); }
    // A change to the own store wakes this account's other phones (lib/push.php), so their widget and watch follow.
    // MealMind's space feeds neither, so it pushes nothing. `push`: the writer's own device token, which has it already.
    if ($space === '' && $out['moved']) { push_after_commit($cfg, $user, push_token_of($in['push'] ?? null)); }
    usage_log($cfg, 'sync', $user);
    // `rejectedWhy` is an OBJECT even when empty: json_encode([]) is `[]`, and
    // a client indexing it by id should never meet an array.
    reply(200, ['ok' => true, 'cursor' => $out['cursor'], 'rejected' => $out['rejected'],
        'rejectedWhy' => (object) $out['why'], 'dropped' => $out['dropped'], 'changes' => $out['changes']]
        + ($merges ? ['unseen' => $out['unseen']] : []));
}

/**
 * "Has anything changed?" without a sync: the sequence heads of the caller's own store and of each space it names
 * (spec/protocol.json `probe`). An open client asks every few seconds and syncs only when a head has moved past its
 * cursor. The record stores cost a sidecar read each (rs_head): no record store is decrypted or locked. What it does
 * cost is the sign-in check every action pays: with the shared sign-in, require_auth reads the site's auth store
 * (AES-GCM, under its shared flock) in suite_auth and again in msa_session. That is cheaper than the whole-store decrypt
 * under the exclusive lock that a sync is, but it is not free, and a focused surface sends ~13 a minute. Not logged in
 * usage.log: it is a heartbeat, and the sync it leads to is logged.
 */
function handle_probe(array $cfg, array $in): never
{
    $user = require_auth($cfg);
    $asked = is_array($in['spaces'] ?? null) ? $in['spaces'] : [];
    $spaces = [];
    foreach ($asked as $s) {
        // A space this server does not know is left out, never a 400: the probe must not fail a client because it is
        // newer than the server (its sync of that space already answers 400 and is quiet about it).
        if (is_string($s) && in_array($s, SYNC_SPACES, true)) { $spaces[$s] = rs_head($cfg, $user, $s); }
    }
    reply(200, ['ok' => true, 'cursor' => rs_head($cfg, $user, ''), 'spaces' => (object) $spaces]);
}

// ---------------------------------------------------------------- sharing

/** The user's share record out of their own store — partners, the three
 *  opt-in buckets (record ids), and per-partner `sel` overrides of those
 *  buckets. Absent record = shares nothing, names nobody. */
/**
 * SHARING IS PER SPACE, all the way down.
 *
 * MealMind (2026-08-21) reuses these accounts and keeps its own store, and the
 * first version of that made sync space-aware and left sharing alone — so
 * MealMind pulled the partner's CALMIND folders and showed them, on the very
 * first sign-in. The owner's words: "this should be completely separate from
 * calmind... it just shares the login mechanism and users".
 *
 * So the whole chain carries the space: who you share with, what you share,
 * what a pull returns and where a write lands are all questions about ONE
 * store. A partnership in MealMind is declared in MealMind by both people,
 * exactly as it is in CalMind — same UX, different file. Every user's MealMind
 * therefore starts blank, including its partner list.
 *
 * The default is '' and the behaviour at '' is unchanged, byte for byte,
 * because that is CalMind and every existing share already lives there.
 */
function share_of(array $cfg, string $user, string $space = ''): array
{
    $rec = rs_view($cfg, $user, $space)->get('share');
    $p   = (is_array($rec) && empty($rec['deleted']) && is_array($rec['payload'] ?? null)) ? $rec['payload'] : [];
    $names = fn($k) => array_values(array_filter((array) ($p[$k] ?? []), 'is_string'));
    $sel   = [];
    foreach ((array) ($p['sel'] ?? []) as $who => $one) {
        // int, not just string: an all-digit username ('42' passes
        // USERNAME_RE) comes back from json_decode(..., true) as an INT key —
        // PHP coerces canonical-integer keys on decode — and a string-only
        // guard silently drops that partner's entry, so share_sel falls back
        // to the flat lists and the server QUIETLY SHOWS THEM MORE than the
        // owner's ticks say. The later $share['sel'][$viewer] lookup coerces
        // the same way, so keeping the int key resolves correctly.
        if ((!is_string($who) && !is_int($who)) || !is_array($one)) { continue; }
        $pick = fn($k) => array_values(array_filter((array) ($one[$k] ?? []), 'is_string'));
        $sel[$who] = ['calendars' => $pick('calendars'), 'folders' => $pick('folders'),
                      'notefolders' => $pick('notefolders')];
    }
    return ['partners' => $names('partners'), 'calendars' => $names('calendars'),
            'folders' => $names('folders'), 'notefolders' => $names('notefolders'), 'sel' => $sel];
}

/** The buckets $viewer may see: their per-partner entry when the owner keeps
 *  one, else the flat lists — which is also every share record written before
 *  `sel` existed, so absence changes nothing. */
function share_sel(array $share, string $viewer): array
{
    return $share['sel'][$viewer]
        ?? ['calendars' => $share['calendars'], 'folders' => $share['folders'],
            'notefolders' => $share['notefolders']];
}

/** The suite's share_mutual(): a partnership exists only while BOTH stored
 *  lists name each other — re-checked from the two stores on every request,
 *  so removal on either side ends all sharing instantly, both ways. */
function share_mutual(array $cfg, string $me, string $partner, string $space = ''): bool
{
    if ($me === $partner || (!pa_is_owner($partner) && !preg_match(USERNAME_RE, $partner))) { return false; }
    // BOTH lists are read in the SAME space. Reading one side in CalMind and
    // the other in MealMind would make a CalMind partnership authorise a
    // MealMind read, which is the leak this parameter exists to close.
    return in_array($partner, share_of($cfg, $me, $space)['partners'], true)
        && account_exists($cfg, $me) && account_exists($cfg, $partner)
        && in_array($me, share_of($cfg, $partner, $space)['partners'], true);
}

/** Is a record inside what $share opens up? Rows follow their container. */
function share_in_scope(array $share, string $type, string $id, ?array $payload): bool
{
    $cal  = array_flip($share['calendars']);
    $fold = array_flip(array_merge($share['folders'], $share['notefolders']));
    return match ($type) {
        'calendar' => isset($cal[$id]),
        'event'    => isset($cal[(string) (($payload ?? [])['calendarId'] ?? '')]),
        'folder'   => isset($fold[$id]),
        'section', 'reminder', 'note' => isset($fold[(string) (($payload ?? [])['folderId'] ?? '')]),
        default    => false,
    };
}

/** A partner's records filtered to what they share — nothing is ever copied;
 *  this reads the owner's store directly, like the suite reading their file. */
function shared_records(array $cfg, string $owner, string $space, string $viewer, ?int &$head = null): array
{
    $share = share_sel(share_of($cfg, $owner, $space), $viewer);
    $out   = [];
    $rs    = rs_view($cfg, $owner, $space);
    $head  = $rs->seq();   // read first: a write landing between the two is then only taken for unread
    foreach ($rs->all() as $r) {
        if (!is_array($r) || !empty($r['deleted'])) { continue; }
        $p = is_array($r['payload'] ?? null) ? $r['payload'] : null;
        if (share_in_scope($share, (string) $r['type'], (string) $r['id'], $p)) {
            unset($r['seq']);
            $out[] = $r;
        }
    }
    return $out;
}

/** Everything the first mutual partner shares, plus every named partner's
 *  handshake state for the share window's badges. */
function handle_shared_pull(array $cfg, array $in): never
{
    $me       = require_auth($cfg);
    $space    = sync_space($in);
    $partners = [];
    $from     = null;
    $records  = [];
    foreach (share_of($cfg, $me, $space)['partners'] as $p) {
        $mutual     = share_mutual($cfg, $me, $p, $space);
        $partners[] = ['name' => $p, 'mutual' => $mutual];
        if ($mutual && $from === null) {
            $from    = $p;
            $records = shared_records($cfg, $p, $space, $me, $head);
        }
    }
    if ($space === '' && $from !== null && ($in['note_documents'] ?? null) !== 1) {
        $records = array_map(fn($r) => note_wire_record($cfg, $from, $r, false), $records);
    }
    // For an app that will write them back without saying which version it had read (keep.php).
    if (($in['merges'] ?? null) !== 1) {
        $records = array_map(fn($r) => ['seen' => (int) $r['updated']] + $r, $records);
        if ($from !== null) { keep_pulled($cfg, $me, $space, $from, $head); }
    }
    reply(200, ['ok' => true, 'partners' => $partners, 'partner' => $from, 'records' => $records]);
}

/**
 * One write into a partner's store — the shared views' live ticks, row edits
 * and adds. Structure stays theirs: container types are refused outright,
 * and a row must sit inside the shared buckets BOTH as stored and as sent,
 * so a write can neither reach a private row nor drag one into view.
 *
 * `base` is the `updated` of the version the write was made on (0: the writer had none). When the stored one is newer and
 * says something else, nothing is written: it goes back as sync's `unseen` and `changes`, and the writer merges and sends
 * again (spec/protocol.json sharedPutBase). An app from before `base` cannot merge: the version it had not seen is kept
 * beside its own (keep_unseen), and where even `seen` is missing the later stamp stands as ever.
 *
 * `copy_of` names the note a new one was copied from (its "(other version)"), so the copy can be sent before that note is
 * written over: it may name the parts that note names, and only when the writer may read that note.
 */
function handle_shared_put(array $cfg, array $in): never
{
    $me      = require_auth($cfg);
    $space   = sync_space($in);
    $partner = (string) ($in['partner'] ?? '');
    if (!share_mutual($cfg, $me, $partner, $space)) {
        fail(403, 'not sharing');
    }
    $c = is_array($in['record'] ?? null) ? $in['record'] : null;
    if ($c === null) {
        fail(400, 'record required');
    }
    $id      = (string) ($c['id'] ?? '');
    $type    = (string) ($c['type'] ?? '');
    $updated = (int) ($c['updated'] ?? 0);
    // Half of what the owner's own may reach, so nobody can stamp a record beyond its owner's next edit.
    if (!preg_match(REC_ID_RE, $id) || !preg_match(REC_TYPE_RE, $type) || $updated <= 0 || $updated > intdiv(MAX_STAMP, 2)) {
        fail(400, 'malformed record');
    }
    if (!in_array($type, ['reminder', 'note', 'event'], true)) {
        fail(403, 'structure is theirs');
    }
    if (strlen(json_encode($c['payload'] ?? null)) > MAX_PAYLOAD) {
        fail(400, 'payload too large');
    }
    $share   = share_sel(share_of($cfg, $partner, $space), $me);
    $payload = is_array($c['payload'] ?? null) ? $c['payload'] : null;
    $documents = $space === '' && ($in['note_documents'] ?? null) === 1;
    $base = is_int($in['base'] ?? null) ? $in['base'] : null;
    $known = keep_known($in);
    // What an app from before `base` had seen: the version it was given with the record, or its last pull (keep.php).
    $by = $base === null ? keep_device() : '';
    $seen = $base === null && is_int($c['seen'] ?? null) ? $c['seen'] : null;
    $pulled = $base === null && $seen === null ? keep_read($cfg, $me, $space, $partner, $updated) : null;
    $copyOf = is_string($in['copy_of'] ?? null) ? $in['copy_of'] : '';
    // The lock name carries the space for the same reason handle_sync's does:
    // a lock named for the wrong file protects nothing.
    // Lock order as in sync: the owner's note part lock, then their records.
    $tx = fn() => rs_tx($cfg, $partner, $space, function (RecordSet $rs) use ($cfg, $me, $partner, $share, $c, $id, $type, $updated, $payload, $documents, $space, $base, $copyOf, $known, $by, $seen, $pulled) {
        if (!account_exists($cfg, $me) || !account_exists($cfg, $partner)) { fail(401, 'account no longer exists'); }
        $cur  = $rs->get($id);
        $curPayload = is_array($cur['payload'] ?? null) ? $cur['payload'] : null;
        if ($cur !== null && !share_in_scope($share, (string) $cur['type'], $id, $curPayload)) {
            fail(403, 'outside what they share');
        }
        if ($payload !== null && !share_in_scope($share, $type, $id, $payload)) {
            fail(403, 'outside what they share');
        }
        if ($cur === null && $payload === null) {
            fail(400, 'nothing to write');
        }
        $kept = keep_fields($cur, $c, $known);
        if ($kept !== []) {
            $payload = $c['payload'] += $kept;
            if (strlen(json_encode($payload)) > MAX_PAYLOAD) { fail(400, 'payload too large'); }
        }
        if ($base !== null && $cur !== null && (int) $cur['updated'] > $base && !rec_same($cur, $c)) {
            unset($cur['seq']);
            // What they deleted is only said to be gone.
            if (!empty($cur['deleted'])) { $cur['payload'] = null; }
            return [false, $space === '' ? note_wire_record($cfg, $partner, $cur, $documents) : $cur];
        }
        $docWrite = false;
        if ($space === '' && $type === 'note') {
            $doc = $payload['document'] ?? null;
            if (($curPayload['document'] ?? null) !== null || $doc !== null) {
                $source = $copyOf === '' ? null : $rs->get($copyOf);
                if ($source !== null && ($source['type'] !== 'note' || !share_in_scope($share, 'note', $copyOf, is_array($source['payload'] ?? null) ? $source['payload'] : null))) {
                    $source = null;
                }
                $ready = $documents && $doc !== null ? note_copy_parts_locked($cfg, $me, $partner, $doc, $cur, $source) : null;
                // An old build's inline edit of a document note, as in sync.
                if ($ready === null && $doc === null && $cur !== null && empty($c['deleted']) && is_array($payload)) {
                    $ready = note_inline_document($cfg, $partner, $cur, $payload['body'] ?? null);
                }
                $docWrite = $ready !== null;
                if ($ready !== null) {
                    $payload['document'] = $ready;
                    $payload['body'] = '';
                } elseif (!empty($c['deleted'])) {
                    // As in sync: a delete is never held back by its content; the tombstone keeps no manifest.
                    if (is_array($payload)) { unset($payload['document']); }
                } else {
                    fail(409, 'update CalMind or retry uploading the note document');
                }
            }
        }
        // THE SAME TIE-BREAK AS sync, and it was missing here.
        //
        // The owner's call, 2026-08-11: on an equal stamp the server arbitrates,
        // because it is the one thing both devices agree on. That went into
        // the sync handler and not into this one, so the identical tie
        // resolved two different ways depending on whose store was being
        // written. A tick on a partner's row that stamped equal to their own
        // last edit was dropped while this replied ok, and the reconcile then
        // pulled back their untouched copy — a tap that did nothing, said
        // nothing, and looked like the app ignoring you.
        //
        // Compared against what would actually be STORED ($payload, already
        // sanitised) rather than against the raw request, so the answer cannot
        // depend on a shape that is about to be thrown away.
        $tie = $cur !== null
            && $updated === (int) $cur['updated']
            && !rec_same($cur, ['deleted' => !empty($c['deleted']), 'payload' => $payload]);
        $row = ['id' => $id, 'type' => $type, 'updated' => $updated, 'deleted' => !empty($c['deleted']), 'payload' => $payload];
        if ($base !== null) {
            if ($cur === null || $updated > (int) $cur['updated'] || $tie) { keep_put($rs, $cur, $row, ''); }
        } else {
            $words = $cur === null ? null : keep_words($rs, $cur);
            [$readWords, $readAll] = match (true) {
                $cur === null     => [true, true],
                $seen !== null    => [$words['updated'] <= $seen, (int) $cur['updated'] <= $seen],
                $pulled !== null  => [$words['seq'] <= $pulled, (int) ($cur['seq'] ?? 0) <= $pulled],
                default           => [false, false],   // no pull known (a lost file, the first minute after an update): one copy too many at worst
            };
            keep_write($rs, $cur, $row, $by, $readWords, $readAll, keep_text($cfg, $partner, $space), $kept, true);
        }
        return [$docWrite, null];
    });
    [$docWrite, $unseen] = $space === '' ? note_parts_lock($cfg, $partner, $tx) : $tx();
    // A partner's revisions are collected like the owner's own.
    if ($docWrite) { note_parts_gc($cfg, $partner); }
    usage_log($cfg, 'shared_put', $me);
    reply(200, ['ok' => true] + ($unseen === null ? [] : ['unseen' => [$id], 'changes' => [$unseen]]));
}

// ---------------------------------------------------------------- passkeys

// Passkeys are the suite's (the shared store's, through the site lib's mindsuite-passkeys.php); CalMind keeps no ceremony of its own.

function handle_passkey_register_begin(array $cfg): never
{
    $suite = suite_auth($cfg);
    $s = suite_passkey_owner($suite);
    $opts = msa_passkey_register_begin(suite_cfg($suite), $s['session']);
    if ($opts === null) { fail_shared(403, 'passkey: add passkeys at /account/'); }
    reply(200, ['ok' => true] + $opts);
}

function handle_passkey_register_finish(array $cfg, array $in): never
{
    $suite = suite_auth($cfg);
    $s  = suite_passkey_owner($suite);
    $id = msa_passkey_register_finish(suite_cfg($suite), $s['session'], $in);
    if ($id === null) { fail(400, 'passkey: not accepted'); }
    usage_log($cfg, 'passkey_add', (string) $s['user']);
    reply(200, ['ok' => true, 'id' => $id]);
}

function handle_passkey_login_begin(array $cfg): never
{
    $suite = suite_auth($cfg);
    try { $opts = msa_passkey_login_begin(suite_cfg($suite)); }
    catch (InvalidArgumentException) { fail_shared(503, 'sign-in unavailable'); }   // no valid relying party configured
    reply(200, ['ok' => true] + $opts);
}

function handle_passkey_login_finish(array $cfg, array $in): never
{
    handle_passkey_login_finish_shared($cfg, suite_auth($cfg), $in);
}

function handle_passkey_list(array $cfg): never
{
    $suite = suite_auth($cfg);
    // The library lists nothing to a calmind token: it is not an account credential.
    reply(200, ['ok' => true, 'passkeys' => msa_passkey_list(suite_cfg($suite), suite_session($suite)['session'])]);
}

function handle_passkey_remove(array $cfg, array $in): never
{
    $suite = suite_auth($cfg);
    $s = suite_session($suite);
    // False for a calmind token (msa_session_full), for an unknown id and for someone else's: one answer for all.
    if (!msa_passkey_remove(suite_cfg($suite), $s['session'], (string) ($in['id'] ?? ''))) { fail(404, 'passkey: not yours'); }
    usage_log($cfg, 'passkey_remove', (string) $s['user']);
    reply(200, ['ok' => true]);
}

/**
 * Passkeys change the ACCOUNT, so only a full session may add one (the library's msa_session_full): in shared mode
 * that is the web build's cookie. A calmind token is refused before any challenge is spent.
 */
function suite_passkey_owner(array $suite): array
{
    $s = suite_session($suite);
    if ($s['carrier'] !== 'cookie') { fail_shared(403, 'passkey: add passkeys at /account/'); }
    return $s;
}

/**
 * Shared passkey sign-in for a native client. The library's ceremony issues a FULL-account session, which must never
 * reach a phone as a bearer (it would open every suite app and, as a cookie, every page). So the row is narrowed to
 * scope 'calmind' under the store lock before its token leaves this process; if that cannot be done the session is
 * revoked and the sign-in fails.
 */
function handle_passkey_login_finish_shared(array $cfg, array $suite, array $in): never
{
    $acfg = suite_cfg($suite);
    try { $s = msa_passkey_login_finish($acfg, $in, suite_device()); }
    catch (InvalidArgumentException) { fail_shared(503, 'sign-in unavailable'); }
    if ($s === null) {
        usage_log($cfg, 'passkey_fail', '');
        fail(401, 'passkey: not recognised');
    }
    $id = hash('sha256', (string) $s['token']);
    $scoped = msa_lock($acfg, function () use ($acfg, $id, $s): bool {
        $db = msa_store_read($acfg);
        if (($db['sessions'][$id]['user'] ?? null) !== $s['user']) { return false; }
        $db['sessions'][$id]['scope'] = SUITE_SCOPE;
        msa_store_write($acfg, $db);
        return true;
    });
    if (!$scoped) {
        msa_revoke($acfg, ['id' => $id, 'user' => (string) $s['user']]);
        fail_shared(503, 'sign-in unavailable');
    }
    usage_log($cfg, 'passkey_login', (string) $s['user']);
    reply(200, ['ok' => true, 'token' => (string) $s['token'], 'username' => (string) $s['user']]);
}

// ---------------------------------------------------------------- app sign-in (native and desktop)

/** Public: does this API take app sign-in? Yes when the site lib has the code half; 503 while sign-in is unavailable. */
function handle_signin_info(array $cfg): never
{
    $suite = suite_auth($cfg);
    $public = pa_enabled($cfg) ? ['public_accounts' => true, 'public_account_ids' => true] : [];
    suite_cfg($suite);   // 503 shared:true when sign-in is unavailable
    reply(200, ['ok' => true, 'shared' => true, 'app_signin' => function_exists('msa_app_signin_redeem')] + $public);
}

/** Public, and worth nothing alone: a code from /account/app/ plus its PKCE verifier -> a calmind-scoped bearer, the reply `login` gives. */
function handle_signin_redeem(array $cfg, array $in): never
{
    $suite = suite_auth($cfg);
    $acfg = suite_cfg($suite);
    if (!function_exists('msa_app_signin_redeem')) { fail_shared(503, 'sign-in unavailable'); }
    $code = $in['code'] ?? null; $verifier = $in['code_verifier'] ?? null; $redirect = $in['redirect_uri'] ?? null;
    if (!is_string($code) || !is_string($verifier) || !is_string($redirect) || strlen($code) > 64 || strlen($verifier) > 128 || strlen($redirect) > 64) {
        fail_shared(400, 'invalid request');
    }
    // Every attempt takes a place before the code is looked at; a refusal here leaves the code unspent.
    if (!cap_take($cfg, 'signin-redeem', [
        ['key' => 'site', 'max' => SIGNIN_REDEEM_HOUR, 'window' => 3600],
        ['key' => 'site', 'max' => SIGNIN_REDEEM_DAY, 'window' => 86400],
    ])) { fail_shared(429, 'too many sign-ins; try again later'); }
    $s = msa_app_signin_redeem($acfg, suite_app(), $code, $verifier, $redirect, suite_device(), SUITE_SCOPE, time());
    if ($s === null) { usage_log($cfg, 'app_signin_fail', ''); fail_shared(400, 'that sign-in expired; try again'); }
    usage_log($cfg, 'app_signin', (string) $s['user']);
    reply(200, ['ok' => true, 'token' => (string) $s['token'], 'username' => (string) $s['user']]);
}

/**
 * Fetch a recipe page so the client can read its structured data.
 *
 * The browser cannot do this itself — a recipe site does not send CORS
 * headers to a web app, and a native build fetching arbitrary pages has the
 * same SSRF problem from the phone's network. So the server fetches, through
 * fetchurl.php, which was built carefully for exactly this and wired to
 * nothing until now: public addresses only, checked on every redirect hop,
 * bounded in time and size.
 *
 * Returns the HTML and nothing else. The PARSING lives in core
 * (recipeFromHtml), where it is tested — the server has no opinion about
 * what a recipe is, and a change to the parser must not need a deploy.
 *
 * Authed: it makes the server issue requests, so it is not an open proxy.
 */
/**
 * A subscribed calendar's ICS, fetched by the server. The owner's call,
 * 2026-08-18: "subscribe-by-link first, i just want read only access to
 * other calendar system" — and the fetch HAS to be server-side, because
 * calendar hosts do not answer CORS and a browser cannot read them.
 *
 * The server stays dumb, the suite's way: it hands back the ICS TEXT and
 * core's parseIcal (234 lines, tested, zone-aware) decides what it means on
 * the client — a parser change must not need a deploy. fetch_url does the
 * SSRF work; it was built for exactly this file type and waited months for
 * this caller.
 *
 * Cached briefly, keyed by the URL's hash, through store_read/store_write —
 * which buys ENC1 at rest (a private feed URL's CONTENT is someone's
 * calendar) and the atomic temp-file write, for free. Fifteen minutes keeps
 * a four-device account from hammering a host on every foreground; a fetch
 * that FAILS falls back to the stale copy when one exists, because last
 * week's calendar beats an error on a train.
 *
 * Authed, like recipe_fetch and for the same reason: this makes the server
 * issue requests, so it is not an open proxy.
 */
const CALSUB_CACHE_TTL = 900;

function handle_calsub_fetch(array $cfg, array $in): never
{
    $user = require_auth($cfg);
    $r = calsub_ics($cfg, $user, $in);
    if (!$r['ok']) { fail(400, $r['error']); }
    reply(200, ['ok' => true, 'ics' => $r['ics'], 'cached' => $r['cached']] + ($r['stale'] ? ['stale' => true] : []));
}

/**
 * The text of one imported calendar: the cached copy while it is fresh, else a new one, else the old one.
 *
 * `$spare` is for the public request page, where anyone may ask and nobody waits twice for a host that is down: a read
 * is tried once per CALSUB_CACHE_TTL whatever comes of it, and in between the copy there is answers.
 *
 * @return array{ok:bool,ics:string,cached:bool,stale:bool,error:string}
 */
function calsub_ics(array $cfg, string $user, array $in, bool $spare = false): array
{
    $no  = fn(string $why): array => ['ok' => false, 'ics' => '', 'cached' => false, 'stale' => false, 'error' => $why];
    $yes = fn(string $ics, bool $cached, bool $stale = false): array =>
        ['ok' => true, 'ics' => $ics, 'cached' => $cached, 'stale' => $stale, 'error' => ''];
    $source = is_string($in['source'] ?? null) ? $in['source'] : '';
    if (!in_array($source, ['', 'ical', 'ics', 'google', 'caldav'], true)) {
        return $no('unknown calendar source');
    }
    if ($source === 'caldav') {
        try { [$url, $username, $password] = caldav_credentials($in); }
        catch (InvalidArgumentException $e) { return $no($e->getMessage()); }
        $file = caldav_cache_file($cfg, $user, $url, $username, $password);
    } else {
        $url = trim(is_string($in['url'] ?? null) ? $in['url'] : '');
        if ($url === '') {
            return $no('no url');
        }
        // webcal:// is how calendar apps hand these links out; it MEANS https.
        if (stripos($url, 'webcal://') === 0) {
            $url = 'https://' . substr($url, 9);
        }
        $file = $cfg['data_dir'] . '/icscache/' . sha1($url) . '.json';
    }
    // A cache that will not decrypt is a cache miss, not an outage — unlike
    // the record store, everything here can be fetched again.
    try {
        $cached = store_read($cfg, $file);
    } catch (Throwable) {
        $cached = [];
    }
    $ics = (string) ($cached['ics'] ?? '');
    $now = time();
    // A cache that cannot be written costs the next caller a fetch. The request page goes on without it.
    $keep = function (array $copy) use ($cfg, $file, $spare): void {
        try { store_write($cfg, $file, $copy); }
        catch (Throwable $e) { if (!$spare) { throw $e; } error_log('calmind ' . $e->getMessage()); }
    };
    if ($ics !== '' && (int) ($cached['at'] ?? 0) > $now - CALSUB_CACHE_TTL) {
        return $yes($ics, true);
    }
    if ($spare) {
        if ((int) ($cached['tried'] ?? 0) > $now - CALSUB_CACHE_TTL) {
            return $ics !== '' ? $yes($ics, true, true) : $no('could not reach that calendar');
        }
        // Said before the read, not after: whoever asks while it runs takes the copy there is.
        $keep(['at' => (int) ($cached['at'] ?? 0), 'ics' => $ics, 'tried' => $now]);
    }
    try {
        $res = $source === 'caldav' ? ['ok' => true, 'body' => caldav_fetch($url, $username, $password)] : fetch_url($url);
    } catch (RuntimeException | InvalidArgumentException $e) { $res = ['ok' => false, 'error' => $e->getMessage()]; }
    if (!$res['ok']) {
        if ($ics !== '') {
            return $yes($ics, true, true);
        }
        // The reason travels, recipe_fetch's lesson: 'not a public address'
        // and 'took too long' are different problems for whoever pasted it.
        $why = trim((string) ($res['error'] ?? ''));
        if ($why === '') {
            $code = (int) ($res['status'] ?? 0);
            $why = $code > 0 ? "that calendar's host answered $code" : 'could not reach that calendar';
        }
        return $no($why);
    }
    $body = (string) $res['body'];
    if (stripos($body, 'BEGIN:VCALENDAR') === false) {
        // The request page keeps the last good copy; the app is told, as ever.
        return $spare && $ics !== '' ? $yes($ics, true, true) : $no('that link is not a calendar (.ics) feed');
    }
    $keep(['at' => time(), 'ics' => $body]);
    return $yes($body, false);
}

function handle_calsub_discover(array $cfg, array $in): never
{
    require_auth($cfg);
    try {
        [$url, $username, $password] = caldav_credentials($in);
        $calendars = caldav_discover($url, $username, $password);
    } catch (RuntimeException | InvalidArgumentException $e) {
        fail(400, $e->getMessage());
    }
    reply(200, ['ok' => true, 'calendars' => $calendars]);
}

/** How long a recipe_fetch's receipt lets the same link's archive step go uncounted: the phone's and browser's tries between. */
const RECIPE_RECEIPT_SECONDS = 15 * 60;

/**
 * One link is one import. recipe_fetch counts it and leaves a receipt for that user and link; the archive step that
 * may follow for the same link spends the receipt instead of a second import. $spend false writes a receipt, true
 * spends one and says whether there was one.
 */
function recipe_import_receipt(array $cfg, string $user, string $url, bool $spend): bool
{
    return with_lock($cfg, 'abuse-recipe-receipts', function () use ($cfg, $user, $url, $spend) {
        $f   = $cfg['data_dir'] . '/abuse-recipe-receipts.json';
        $now = time();
        $all = array_filter(store_read_rebuildable($cfg, $f), fn($t) => is_int($t) && $t > $now - RECIPE_RECEIPT_SECONDS);
        $k   = hash('sha256', $user . "\n" . $url);
        $had = isset($all[$k]);
        if ($spend) { unset($all[$k]); } else { $all[$k] = $now; }
        store_write($cfg, $f, $all);
        return $had;
    });
}

function handle_recipe_fetch(array $cfg, array $in): never
{
    $user = require_auth($cfg);
    // This server fetches what a signed-in caller names; with public accounts on, a stranger's account could make it
    // a fetching proxy, so each account gets a generous hour of imports (PA_FETCH_HOUR) and no more.
    if (pa_enabled($cfg) && !abuse_take($cfg, 'recipe-fetch', [['key' => 'u:' . hash('sha256', $user), 'max' => PA_FETCH_HOUR]])) {
        fail(429, 'too many imports this hour — try again later');
    }
    $url = trim((string) ($in['url'] ?? ''));
    if ($url === '') {
        fail(400, 'no url');
    }
    if (pa_enabled($cfg)) {
        recipe_import_receipt($cfg, $user, $url, false);
    }
    // The recipe request: says it is MealMind, asks for HTML, and accepts compression (FETCH_RECIPE_OPTS says why).
    $res = fetch_url($url, 0, FETCH_RECIPE_OPTS);
    if (!$res['ok']) {
        // The reason travels: 'that is not a public address' and 'the page
        // took too long' are different problems for whoever pasted the link.
        //
        // `?:` not `??`. With `??` an EMPTY error string passed straight
        // through, and the app showed a blank message — which is how a real
        // failure (allrecipes.com refuses this server outright) looked like
        // nothing happening at all. A message that says nothing is worse than
        // a generic one that says something.
        $why = trim((string) ($res['error'] ?? ''));
        if ($why === '') {
            $code = (int) ($res['status'] ?? 0);
            $why = $code > 0
                ? "that site answered $code — some block servers like this one"
                : 'could not reach that page';
        }
        fail(400, $why);
    }
    // A recipe page is HTML. Anything else — a PDF, an image, a 4MB video —
    // has no JSON-LD to find and is not worth carrying back to the client.
    $body = (string) $res['body'];
    if (stripos($body, '<html') === false && stripos($body, '<script') === false) {
        fail(400, 'that page does not look like a web page');
    }
    reply(200, ['ok' => true, 'html' => $body]);
}

/** The Internet Archive fallback (recipe_archive_read, lib/fetchurl.php): the last way a recipe link is read. */
function handle_recipe_archive(array $cfg, array $in): never
{
    $user = require_auth($cfg);
    $url = trim((string) ($in['url'] ?? ''));
    // The same link's recipe_fetch already counted this import (recipe_import_receipt); otherwise this is one.
    if (pa_enabled($cfg) && !($url !== '' && recipe_import_receipt($cfg, $user, $url, true))
        && !abuse_take($cfg, 'recipe-fetch', [['key' => 'u:' . hash('sha256', $user), 'max' => PA_FETCH_HOUR]])) {
        fail(429, 'too many imports this hour — try again later');
    }
    if ($url === '') {
        fail(400, 'no url');
    }
    $r = recipe_archive_read($url);
    if (!$r['ok']) {
        fail(400, $r['error']);
    }
    reply(200, $r);
}

// ---------------------------------------------------------------- meeting requests
//
// The public request page (the owner, 2026-08-19): anyone with the link may ask
// for ~1 hour inside the day's open window, on any day his calendar leaves
// open. The window is HIS WEEK, not one number — see meetreq_window(). The
// slot arithmetic lives HERE rather than in core — a deliberate exception to
// "behavior lives in core": an anonymous create must be validated by the
// server against the same rule the page drew, and a rule the server cannot
// run is a rule it cannot enforce. core/src/meetreq.ts owns the client half
// (what accepting builds) and says the same thing from its side.
//
// A granted request is appended to the OWNER'S OWN STORE as a `meetreq`
// record, so it reaches every device through ordinary sync — no new channel,
// no polling endpoint, and accept/decline/new-time are ordinary record edits
// made by his client.

const MEETREQ_IP_MAX = 5;      // creates per IP per hour — it is a public write
const MEETREQ_PENDING_MAX = 200; // a flood must not balloon the store

/** One-hour meetings must finish by 7pm, or 10pm on Friday and Saturday. */
function meetreq_window(string $date): array
{
    $dow = (int) date('N', strtotime($date)); // 1 = Monday … 7 = Sunday
    return [10, ($dow === 5 || $dow === 6) ? 22 : 19];
}

/** Format a window edge for a refusal. */
function meetreq_hour_label(int $h): string
{
    $h12 = $h % 12 === 0 ? 12 : $h % 12;
    return $h12 . ($h < 12 ? 'am' : 'pm');
}

function meetreq_user(array $cfg): string
{
    // Whose calendar the public page offers. One account per instance is the
    // reality; app_config() takes it from config.php or the env, and a missing
    // key stays '' (the page is off), never a built-in account. A value that
    // is not a plausible username (an array, a number, a malformed string)
    // counts as missing: a broken config closes the page, it does not open it
    // onto whatever the value happens to cast to.
    $u = $cfg['meetreq_user'] ?? '';
    return is_string($u) && preg_match(USERNAME_RE, $u) ? $u : '';
}

/** PUBLIC: the only calendar this instance has configured for the request page.
 * A missing/invalid owner closes the endpoint; a legacy `user` field is inert. */
function meetreq_public_user(array $cfg, array $in): string
{
    $owner = meetreq_user($cfg);
    if ($owner === '') { fail(404, 'not configured'); }
    // Ignore the legacy field: public callers may not choose another account.
    return $owner;
}

/** The owner's records, read ONCE per request.
 *
 *  handle_meetreq_slots asks about up to 45 days in a row and every one of
 *  them used to decrypt and parse the whole store again — 45 reads to answer
 *  one page load, and the availability lookup added below would have made it
 *  90. The store cannot change underneath a single request, so the second
 *  read never had anything to learn. */
function meetreq_recs(array $cfg, string $user): array
{
    static $cache = [];
    if (!array_key_exists($user, $cache)) {
        $cache[$user] = rs_view($cfg, $user, '')->all();
    }
    return $cache[$user];
}

/**
 * One day's availability overrides — the owner's answer on top of the rules
 * (2026-08-21), and the final say over both the window and his calendar.
 *
 * The record is written by his own client (core's slotSet builds it) and
 * arrives here through ordinary sync, which is why this reads the store
 * rather than a settings file: there is no second channel to keep honest.
 * core/src/meetreq.ts holds the same arithmetic for the screen; the two are
 * pinned separately, in meetavail.test.ts and in server/tools/test.php.
 */
function meetreq_avail(array $cfg, string $user, string $date): array
{
    $want = 'meetavail_' . $date;
    foreach (meetreq_recs($cfg, $user) as $r) {
        if (($r['id'] ?? '') !== $want || !empty($r['deleted'])) { continue; }
        $p = $r['payload'] ?? [];
        // Anything that is not a list of strings is treated as no override.
        // A damaged payload must not decide that a day is wide open.
        $clean = static fn($v) => is_array($v)
            ? array_values(array_filter($v, static fn($x) => is_string($x)))
            : [];
        return ['off' => $clean($p['off'] ?? null), 'on' => $clean($p['on'] ?? null)];
    }
    return ['off' => [], 'on' => []];
}

function meetreq_valid_day(mixed $value): bool
{
    return is_string($value) && preg_match('/^(\d{4})-(\d{2})-(\d{2})$/D', $value, $m)
        && checkdate((int) $m[2], (int) $m[3], (int) $m[1]);
}

/**
 * Which day of an event's occurrence this date is: [0, 0] for a one-day event, [1, 2] for the middle of three days, null
 * when none covers it. Match core's eventSeries and repeatStep. Find the latest start directly, even for a years-old series.
 *
 * @return array{0:int,1:int}|null
 */
function meetreq_event_day(array $p, string $date): ?array
{
    $start = $p['date'] ?? '';
    if (!meetreq_valid_day($start) || $start > $date) { return null; }
    $end = $p['endDate'] ?? '';
    if (!meetreq_valid_day($end) || $end < $start) { $end = $start; }
    $rep = $p['repeat'] ?? null;
    $n = $rep['n'] ?? 0;
    $unit = $rep['unit'] ?? '';
    $minimum = ['day' => 1, 'week' => 7, 'month' => 28, 'year' => 365];
    $repeats = is_int($n) && $n >= 1 && $n <= 3660000 && is_string($unit) && isset($minimum[$unit]);
    // Nearly every event is over: said before any date is worked out, for each day of a page and each event there is.
    if (!$repeats && $date > $end) { return null; }
    $first = new DateTimeImmutable($start);
    $asked = new DateTimeImmutable($date);
    $span = $first->diff(new DateTimeImmutable($end))->days;
    $within = fn(int $day): ?array => $day <= $span ? [$day, $span] : null;
    if (!$repeats) { return $within($first->diff($asked)->days); }

    $until = $rep['until'] ?? '';
    $limit = meetreq_valid_day($until) ? min($date, $until) : $date;
    // A span reaching the next repeat is the legacy series cutoff.
    if ($span >= $minimum[$unit] * $n) {
        $limit = min($limit, $end);
        $span = 0;
    }
    // A series said to end before it starts still has its first occurrence, as in core's repeatDates.
    if ($limit < $start) { $limit = $start; }
    $last = new DateTimeImmutable($limit);
    if ($unit === 'day' || $unit === 'week') {
        $step = $minimum[$unit] * $n;
        $offset = $first->diff($last)->days % $step;
        return $within($offset + $last->diff($asked)->days);
    }

    // Anchor to the original day, clamping e.g. January 31 to February's end.
    $months = 12 * ($last->format('Y') - $first->format('Y')) + $last->format('n') - $first->format('n');
    $step = $unit === 'year' ? 12 * $n : $n;
    $month = $first->modify('first day of this month');
    for ($i = $months - $months % $step; $i >= 0; $i -= $step) {
        $candidate = $month->modify("+$i months");
        $day = min((int) $first->format('j'), (int) $candidate->format('t'));
        $occurrence = $candidate->modify('+' . ($day - 1) . ' days');
        if ($occurrence <= $last) {
            return $within($occurrence->diff($asked)->days);
        }
    }
    return null;
}

/** The minutes one event takes of this date, or null. @return array{0:int,1:int}|null */
function meetreq_event_minutes(array $p, string $date): ?array
{
    $clock = static function (mixed $v): ?int {
        return is_string($v) && preg_match('/^(\d{2}):(\d{2})$/', $v, $m) ? (int) $m[1] * 60 + (int) $m[2] : null;
    };
    $allDay = ($p['time'] ?? '') === '';
    $s = $allDay ? 0 : $clock($p['time']);
    if ($s === null) { return null; }
    $on = meetreq_event_day($p, $date);
    if ($on === null) { return null; }
    if ($allDay) { return [0, 24 * 60]; }
    [$day, $span] = $on;
    $end = $clock($p['end'] ?? null);
    if ($span === 0) {
        // An end past midnight reads as the small hours (the event model's
        // own rule); for blocking purposes that is "until the day ends".
        return [$s, $end === null ? $s + 60 : ($end > $s ? $end : 24 * 60)];
    }
    // Over several days the end is the last day's.
    return [$day === 0 ? $s : 0, $day === $span ? $end ?? 24 * 60 : 24 * 60];
}

/**
 * Which calendars close hours on the request page: the owner's ticks under Requests (core's requestCalendars), kept in
 * his calendar prefs as `requestBusy`. Null means every calendar of his own and no other, which is also what a choice
 * none of whose calendars is left reads as: a calendar deleted or no longer shared must not open the whole page.
 *
 * @return array{mine:string[],shared:string[],subs:string[]}|null
 */
function meetreq_choice(array $cfg, string $user, mixed $said): ?array
{
    if (!is_array($said)) {
        foreach (meetreq_recs($cfg, $user) as $r) {
            if (($r['id'] ?? '') === 'prefs_calendar' && empty($r['deleted'])) { $said = $r['payload']['requestBusy'] ?? null; }
        }
    }
    if (!is_array($said)) { return null; }
    $ids = static fn(string $k): array => array_values(array_filter(is_array($said[$k] ?? null) ? $said[$k] : [], 'is_string'));
    $choice = ['mine' => $ids('mine'), 'shared' => $ids('shared'), 'subs' => $ids('subs')];
    if (!$choice['mine'] && !$choice['shared'] && !$choice['subs']) { return $choice; }   // none, on purpose
    $live = static function (array $recs, string $type, array $ids): bool {
        foreach ($recs as $r) {
            if (($r['type'] ?? '') === $type && empty($r['deleted']) && in_array($r['id'] ?? '', $ids, true)) { return true; }
        }
        return false;
    };
    return $live(meetreq_recs($cfg, $user), 'calendar', $choice['mine'])
        || $live(meetreq_recs($cfg, $user), 'calsub', $choice['subs'])
        || ($choice['shared'] && $live(meetreq_shared($cfg, $user), 'calendar', $choice['shared']))
        ? $choice : null;
}

/** What the partner shares with him, read once per request: the first mutual one, as handle_shared_pull answers. */
function meetreq_shared(array $cfg, string $user): array
{
    static $cache = [];
    if (!array_key_exists($user, $cache)) {
        $cache[$user] = [];
        foreach (share_of($cfg, $user)['partners'] as $partner) {
            if (!share_mutual($cfg, $user, $partner)) { continue; }
            $cache[$user] = shared_records($cfg, $partner, '', $user);
            break;
        }
    }
    return $cache[$user];
}

/** The longest run of days one request asks about (handle_meetreq_slots). */
const MEETREQ_DAYS_MAX = 45;

/**
 * An imported calendar's busy minutes by day, from $date on for as long as one request may ask. Null when there is no
 * copy of it to read. Worked out once per calendar and stretch, not once a day.
 */
function meetreq_sub_days(array $cfg, string $user, array $sub, string $date): ?array
{
    static $cache = [];
    $key = $user . ' ' . $sub['id'];
    $have = $cache[$key] ?? null;
    if ($have === null || $date < $have['from'] || $date > $have['to']) {
        $r = calsub_ics($cfg, $user, is_array($sub['payload'] ?? null) ? $sub['payload'] : [], true);
        $to = date('Y-m-d', strtotime("$date +" . MEETREQ_DAYS_MAX . ' day'));
        $have = $cache[$key] = ['from' => $date, 'to' => $to,
            'days' => $r['ok'] ? calbusy_days($r['ics'], $date, $to, new DateTimeZone(date_default_timezone_get())) : null];
    }
    return $have['days'];
}

/**
 * Busy minutes from the calendars he chose. Pending requests only block once accepted. `$unread` collects the ids of the
 * imported calendars there is no copy of: they block nothing, and his own screen says so.
 */
function meetreq_busy(array $cfg, string $user, string $date, mixed $said = null, array &$unread = []): array
{
    $busy = [];
    $choice = meetreq_choice($cfg, $user, $said);
    $take = static function (array $recs, ?array $ids) use (&$busy, $date): void {
        foreach ($recs as $r) {
            if (($r['type'] ?? '') !== 'event' || !empty($r['deleted']) || !is_array($r['payload'] ?? null)) { continue; }
            $p = $r['payload'];
            if ($ids !== null && !in_array($p['calendarId'] ?? '', $ids, true)) { continue; }
            $one = meetreq_event_minutes($p, $date);
            if ($one !== null) { $busy[] = $one; }
        }
    };
    $take(meetreq_recs($cfg, $user), $choice['mine'] ?? null);
    if (!empty($choice['shared'])) { $take(meetreq_shared($cfg, $user), $choice['shared']); }
    foreach (empty($choice['subs']) ? [] : meetreq_recs($cfg, $user) as $r) {
        if (($r['type'] ?? '') !== 'calsub' || !empty($r['deleted']) || !in_array($r['id'] ?? '', $choice['subs'], true)) { continue; }
        $days = meetreq_sub_days($cfg, $user, $r, $date);
        if ($days === null) { $unread[] = $r['id']; continue; }
        array_push($busy, ...($days[$date] ?? []));
    }
    return $busy;
}

/**
 * The day's whole window, each hour flagged with whether his calendar has
 * something in it — what the OWNER sees, overrides not yet applied.
 *
 * The owner, 2026-08-21: "times where i already have something on the calendar
 * default to red, they aren't omitted in my view so i can override". So the
 * busy hours have to survive this far and be filtered out later; a function
 * that dropped them here could not answer his screen.
 *
 * Two things are NOT overridable and so are settled here rather than left to
 * the caller: a day already past, and an hour already gone today. No setting
 * makes yesterday requestable.
 */
function meetreq_day_slots(array $cfg, string $user, string $date, mixed $said = null, array &$unread = []): array
{
    $today = date('Y-m-d');
    if ($date < $today) { return []; }
    $nowMin = $date === $today ? ((int) date('G')) * 60 + (int) date('i') : -1;
    $busy = meetreq_busy($cfg, $user, $date, $said, $unread);
    [$open, $close] = meetreq_window($date);
    $out = [];
    for ($h = $open; $h < $close; $h++) {
        $s = $h * 60;
        if ($s <= $nowMin) { continue; }
        $blocked = false;
        foreach ($busy as [$bs, $be]) {
            if ($bs < $s + 60 && $be > $s) { $blocked = true; break; }
        }
        $out[] = ['time' => sprintf('%02d:00', $h), 'busy' => $blocked];
    }
    return $out;
}

/** Which 'HH:00' starts are open on one day — the window, minus his
 *  calendar, with his own overrides on top and having the last word. */
function meetreq_slots_for(array $cfg, string $user, string $date): array
{
    $av  = meetreq_avail($cfg, $user, $date);
    $out = [];
    foreach (meetreq_day_slots($cfg, $user, $date) as $slot) {
        $t = $slot['time'];
        // The same three lines core's slotOpen runs, in the same order.
        $open = in_array($t, $av['on'], true) ? true
            : (in_array($t, $av['off'], true) ? false : !$slot['busy']);
        if ($open) { $out[] = $t; }
    }
    return $out;
}

/** PUBLIC: the open slots for a run of days — what the request page draws.
 *  Only open/closed leaves here: no titles, no ids, no exact busy times. */
function handle_meetreq_slots(array $cfg, array $in): never
{
    $user = meetreq_public_user($cfg, $in);
    $from = (string) ($in['from'] ?? date('Y-m-d'));
    if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $from)) { fail(400, 'bad from'); }
    $days = min(MEETREQ_DAYS_MAX, max(1, (int) ($in['days'] ?? 31)));
    $out = [];
    for ($i = 0; $i < $days; $i++) {
        $d = date('Y-m-d', strtotime("$from +$i day"));
        $out[$d] = meetreq_slots_for($cfg, $user, $d);
    }
    usage_log($cfg, 'meetreq_slots', $user);
    reply(200, ['ok' => true, 'days' => $out]);
}

/**
 * OWNER-ONLY: one day's whole window, busy hours included, for the
 * availability editor under the Requests menu (the owner, 2026-08-21).
 *
 * This is the public endpoint's mirror image and deliberately so: that one
 * leaks nothing (open starts only, no titles, no clash times), and this one
 * has to show the clashes, because a slot he cannot see is a slot he cannot
 * override. It is behind require_auth and answers about the signed-in
 * account's OWN calendar — the `user` parameter the public pair accepts is
 * not read here at all, so no token can ask about anyone else's day.
 *
 * `owner` is what decides whether the editor appears. It is the server's
 * answer rather than a name compiled into the app: the account whose
 * availability the public page actually serves is a fact only this instance
 * holds, and an editor drawn for anyone else would write records that
 * nothing on the internet would ever read.
 *
 * `busy` is the ticks as his screen has them now, so an hour answers for a
 * calendar the moment it is ticked, before the sync that stores the choice.
 * It changes this one answer and nothing the public pair says. `unread`
 * names the imported calendars that could not be read and so block nothing.
 */
function handle_meetreq_day(array $cfg, array $in): never
{
    $user = require_auth($cfg);
    $date = (string) ($in['date'] ?? '');
    if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $date)) { fail(400, 'bad date'); }
    if ($user !== meetreq_user($cfg)) {
        // Not a refusal: there is simply no request page behind this account.
        reply(200, ['ok' => true, 'owner' => false, 'slots' => []]);
    }
    usage_log($cfg, 'meetreq_day', $user);
    $unread = [];
    $slots = meetreq_day_slots($cfg, $user, $date, $in['busy'] ?? null, $unread);
    reply(200, ['ok' => true, 'owner' => true, 'slots' => $slots, 'unread' => $unread]);
}

/** PUBLIC: create a request. Validated against the same slot rule the page
 *  drew — never trust the client's idea of "open". */
function handle_meetreq_create(array $cfg, array $in): never
{
    $user  = meetreq_public_user($cfg, $in);
    $name  = trim(preg_replace('/[\x00-\x1f\x7f]/', '', (string) ($in['name'] ?? '')));
    $email = trim((string) ($in['email'] ?? ''));
    $date  = (string) ($in['date'] ?? '');
    $time  = (string) ($in['time'] ?? '');
    if ($name === '' || mb_strlen($name) > 80) { fail(400, 'a name is required (up to 80 characters)'); }
    if (strlen($email) > 120 || !filter_var($email, FILTER_VALIDATE_EMAIL)) { fail(400, 'a real email is required'); }
    if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $date)) { fail(400, 'bad date'); }
    if (!preg_match('/^(\d{2}):00$/', $time, $m)) { fail(400, 'meetings start on the hour'); }
    [$open, $close] = meetreq_window($date);
    if ((int) $m[1] < $open || (int) $m[1] >= $close) {
        fail(400, sprintf('meetings run %s to %s that day, on the hour',
            meetreq_hour_label($open), meetreq_hour_label($close)));
    }

    // Caps first, and they name no address: the site-wide ones and one for the configured owner. Refused with the per-IP words.
    if (!cap_take($cfg, 'meetreq', [
        ['key' => 'g', 'max' => MEETREQ_GLOBAL_HOUR, 'window' => 3600],
        ['key' => 'g', 'max' => MEETREQ_GLOBAL_DAY,  'window' => 86400],
        ['key' => 'u:' . hash('sha256', $user), 'max' => MEETREQ_ACCT_HOUR, 'window' => 3600],
        ['key' => 'u:' . hash('sha256', $user), 'max' => MEETREQ_ACCT_DAY,  'window' => 86400],
    ])) {
        fail(429, 'too many requests from here — try again in an hour');
    }

    // A public write gets a per-IP throttle — the same posture as login's
    // lockouts, sized for a human politely rescheduling, not a script. The client picks that address on
    // NearlyFreeSpeech, so it is a speed bump; the caps above are the limit.
    $ip = (string) ($_SERVER['REMOTE_ADDR'] ?? '-');
    $now = time();
    $granted = with_lock($cfg, 'meetreq-ips', function () use ($cfg, $ip, $now) {
        $f = $cfg['data_dir'] . '/meetreq-ips.json';
        $all = array_filter(store_read_rebuildable($cfg, $f), 'is_array');
        $mine = array_values(array_filter($all[$ip] ?? [], fn($t) => $t > $now - 3600));
        if (count($mine) >= MEETREQ_IP_MAX) { return false; }
        $mine[] = $now;
        $all[$ip] = $mine;
        // Prune dead IPs so the file cannot grow without bound.
        foreach ($all as $k => $ts) {
            $ts = array_values(array_filter($ts, fn($t) => $t > $now - 3600));
            if ($ts === []) { unset($all[$k]); } else { $all[$k] = $ts; }
        }
        store_write($cfg, $f, $all);
        return true;
    });
    if (!$granted) { fail(429, 'too many requests from here — try again in an hour'); }

    // An account that does not exist gets a quiet ok and no write: which
    // usernames exist is nobody's business (recover's rule), and the real
    // page always carries a real user.
    if (!account_exists($cfg, $user)) {   // the shared store's accounts once sign-in is shared
        usage_log($cfg, 'meetreq_create_orphan', $user);
        reply(200, ['ok' => true]);
    }

    if (!in_array($time, meetreq_slots_for($cfg, $user, $date), true)) {
        fail(409, 'that time is no longer open — pick another');
    }

    rs_tx($cfg, $user, '', function (RecordSet $rs) use ($name, $email, $date, $time) {
        $pending = 0;
        foreach ($rs->all('meetreq') as $r) {
            if (empty($r['deleted'])) { $pending++; }
        }
        if ($pending >= MEETREQ_PENDING_MAX) { fail(429, 'the calendar is not taking requests right now'); }
        $id = 'mr' . bin2hex(random_bytes(5));
        $rs->put([
            'id' => $id, 'type' => 'meetreq',
            'updated' => (int) (microtime(true) * 1000), 'deleted' => false,
            'payload' => ['name' => $name, 'email' => $email, 'date' => $date, 'time' => $time, 'status' => 'new'],
        ]);
    });
    // The owner's heads-up, only with mail on and only to the configured owner's own account address (never to anything the visitor
    // typed, and the text names no visitor: just the slot). It follows a request that was actually written, so the
    // create caps above (site-wide and per account) are also the notice's caps. Sent by the detached worker.
    // Only the configured owner's account: the public `user` parameter can name any account, and a sign-up address is
    // unverified (anyone can register a victim's), so no other account's address is ever mailed.
    if (mail_enabled($cfg) && $user === meetreq_user($cfg)) {
        $ownerTo = account_email($cfg, $user);
        if ($ownerTo !== null
            && !mail_spawn($cfg, ['kind' => 'meetreq_notice', 'user' => $user, 'to' => $ownerTo, 'when' => "$date $time"])) {
            mail_log_write($cfg, 'meetreq-mail.log', date('c') . '  by=' . $user . "  to=owner  kind=notice  when=$date $time  NOT SENT (cannot start the mail worker)\n");
        }
    }
    usage_log($cfg, 'meetreq_create', $user);
    reply(200, ['ok' => true]);
}

/**
 * Log the meeting response and send it when SMTP is enabled.
 * Authenticated, and bounded: sign-up is open, so this must not be a mail relay.
 * The recipient is never a free value: only the request-page owner may use it, and only
 * for the address stored on one of his meetreq records, optionally pinned by `id`. An
 * account's own sign-up address is NOT allowed (it is unverified: anyone can register a victim's). `when` must be a date and clock time (MEETREQ_WHEN_RE), so no
 * caller-chosen text reaches the mail. Per-user and per-IP hourly limits apply to every
 * well-formed attempt, and a per-address limit to every authorised one (MEETREQ_MAIL_*).
 */
function handle_meetreq_mail(array $cfg, array $in): never
{
    $user = require_auth($cfg);
    $to   = trim((string) ($in['to'] ?? ''));
    $kind = (string) ($in['kind'] ?? '');
    $when = trim((string) ($in['when'] ?? ''));
    $id   = (string) ($in['id'] ?? '');
    if (strlen($to) > 120 || !filter_var($to, FILTER_VALIDATE_EMAIL)) { fail(400, 'bad to'); }
    if (!in_array($kind, ['accepted', 'declined', 'newtime'], true)) { fail(400, 'bad kind'); }
    if ($id !== '' && !preg_match(REC_ID_RE, $id)) { fail(400, 'bad id'); }
    // `when` is never free text: a date and a clock time, as the app writes them, or the
    // mail has no way to carry an attacker's words or links. Declined mails carry none.
    if ($kind === 'declined') { $when = ''; }
    elseif (strlen($when) > 40 || !preg_match(MEETREQ_WHEN_RE, $when)) { fail(400, 'bad when'); }
    $ok = abuse_take($cfg, 'meetreq-mail', [
        ['key' => 'u:' . hash('sha256', $user), 'max' => MEETREQ_MAIL_USER_HOUR, 'always' => true],
        ['key' => 'ip:' . hash('sha256', (string) ($_SERVER['REMOTE_ADDR'] ?? '-')), 'max' => MEETREQ_MAIL_IP_HOUR, 'always' => true],
    ]);
    if (!$ok) { fail(429, 'too many answers sent — try again later'); }

    $allow = false;
    if ($user === meetreq_user($cfg)) {
        foreach (rs_view($cfg, $user, '')->all('meetreq') as $r) {
            if ($id !== '' && ($r['id'] ?? '') !== $id) { continue; }
            if (strtolower((string) ($r['payload']['email'] ?? '')) === strtolower($to)) { $allow = true; break; }
        }
    }
    if (!$allow) { fail(403, 'that address is not on one of your requests'); }
    // Per destination address, checked once the caller is authorised (so a stranger cannot
    // spend a guest's allowance): a guest's address is one the visitor typed on the public form,
    // so a cap per address keeps even the owner's client from being a relay.
    if (!abuse_take($cfg, 'meetreq-mail-addr', [['key' => 'a:' . hash('sha256', strtolower($to)), 'max' => MEETREQ_MAIL_ADDR_HOUR]])) {
        fail(429, 'too many answers sent to that address — try again later');
    }
    // Site-wide, address-independent, and counted only here, for an authorised answer about to go out: a stranger's
    // attempts (any number of accounts) cannot spend it, so they cannot take the owner's answers away.
    if (!cap_take($cfg, 'meetreq-mail', [
        ['key' => 'g', 'max' => MEETREQ_MAIL_GLOBAL_HOUR, 'window' => 3600],
        ['key' => 'g', 'max' => MEETREQ_MAIL_GLOBAL_DAY,  'window' => 86400],
    ])) {
        fail(429, 'too many answers sent — try again later');
    }

    $lines = [
        'accepted' => "Your meeting request was accepted: $when (about an hour).",
        'declined' => 'Your meeting request was declined.',
        'newtime'  => "A different time was proposed for your meeting: $when (about an hour).",
    ];
    if (mail_enabled($cfg)) {
        // Real mail goes out from the detached worker, never inside the request (the SMTP round trip would hold the
        // reply, and a host that cannot start the worker sends nothing). The worker logs the outcome.
        $queued = mail_spawn($cfg, ['kind' => 'meetreq', 'answer' => $kind, 'user' => $user, 'to' => $to, 'when' => $when]);
        if (!$queued) {
            mail_log_write($cfg, 'meetreq-mail.log', date('c') . "  by=$user  to=$to  kind=$kind  when=$when  NOT SENT (cannot start the mail worker)\n");
        }
        usage_log($cfg, 'meetreq_mail', $user);
        reply(200, ['ok' => true, 'sent' => $queued ? 'queued' : 'not-sent']);
    }
    mail_log_secure($cfg, 'mail.log');
    $how = mail_delivery_status($cfg, $to, 'Your meeting request', $lines[$kind] . "\n");
    $line = date('c') . "  by=$user  to=$to  kind=$kind  when=$when  $how\n";
    mail_log_write($cfg, 'meetreq-mail.log', $line);
    usage_log($cfg, 'meetreq_mail', $user);
    reply(200, ['ok' => true, 'sent' => $how]);
}
