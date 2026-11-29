<?php
declare(strict_types=1);

// An app that already loaded its own canon copy of the auth library (another path, same bytes) must not redeclare it.
if (!function_exists('msa_reset_password')) {
    require_once __DIR__ . '/mindsuite-auth.php';
}
if (!function_exists('MindSuite\\Files\\atomic_write') || !function_exists('MindSuite\\Files\\with_file_lock')) {
    require_once __DIR__ . '/atomic.php';
}

/**
 * The emailed reset code, one core for every door: the site's /account/ ("Recover your account") and CalMind's API recover/reset
 * in shared mode call these, so a name has ONE code format, ONE set of limits and ONE state file, whichever door is used.
 * It is the owner's way out of the account-wide lock (decided 2026-11-12, "lock fully, email reset").
 *
 * This file needs only mindsuite-auth.php and atomic.php: no app store, no mail transport. The caller says whether mail is on
 * (`$mailOn`, its own `mail_enabled`: the site's, never an app's) and hands in `$send`, which starts the detached mail worker.
 * Names are msr_* so the file loads beside the site's mss_reset_* wrappers and CalMind's own store and mail functions.
 *
 * - The same answer every time: an unknown name, an account with no address, a limited request and a real one look alike (the
 *   state written, `$send` called once), so nobody learns which names exist.
 * - The code: MSR_LENGTH characters from a 32-letter alphabet (60 bits, random_int), stored only as an HMAC bound to the account,
 *   compared with hash_equals; it works once, for MSR_TTL, and a reset voids every other live code of the account. Each code
 *   carries the moment it was issued and the account's reset stamp (msa_reset_identity), so it dies with a password change, a
 *   sign-out-everywhere, a passkey change or a delete and recreate of the name. A passkeys-only account can reset.
 * - Limits are per ACCOUNT and site-wide, never per address (any address can be forged on the host).
 * - State: `<store data_dir>/reset.json`, AES-256-GCM under a key derived from the store key, beside auth.json; names and codes
 *   appear in it only as HMACs. A missing file is the empty state; a file that is present but unreadable, damaged or from
 *   another instance throws (fails closed), and a write that fails throws. Counters are never reset by damage.
 * - Its own lock file, `<data_dir>/reset.lock`, never msa_lock's: msr_finish holds it while msa_reset_password takes the store
 *   lock, and flock on a second descriptor of one file would wait on itself.
 */
const MSR_TTL = 1800;               // a code works for thirty minutes
const MSR_GAP = 60;                 // seconds between two codes for one account
const MSR_ACCOUNT_HOUR = 3;         // codes one account may be sent per hour
const MSR_ACCOUNT_DAY = 6;          // ...and per day
const MSR_SITE_HOUR = 20;           // codes the whole instance may send per hour, whoever asks
const MSR_FAILS_HOUR = 10;          // wrong codes one account name may be tried with per hour
const MSR_SITE_FAILS_HOUR = 100;    // wrong codes per hour for the whole instance
const MSR_ROWS = 500;               // per-name rows kept in each table (the oldest go first)
const MSR_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // no I, O, 0 or 1
const MSR_LENGTH = 12;

/** The HMAC key of the reset state: derived from the shared store's key, so the store's cipher key is never used for anything else. */
function msr_key(array $cfg): string
{
    return hash_hmac('sha256', "mindsuite-reset\0v1", $cfg['key'], true);
}

/** The cipher key of the state file, separate from the HMAC key. */
function msr_state_key(array $cfg): string
{
    return hash_hmac('sha256', "mindsuite-reset-state\0v1", $cfg['key'], true);
}

/** The key one account name is filed under: an HMAC, so the state file holds no names. An invalid name gets its own key. */
function msr_name_key(array $cfg, string $username): string
{
    $user = msa_normalize_username($username);
    return hash_hmac('sha256', $user !== null ? "account\0" . $user : "invalid\0" . strtolower(substr($username, 0, 64)), msr_key($cfg));
}

/** A code as stored: an HMAC bound to the account and the store's key, never the code. */
function msr_code_hash(array $cfg, string $user, string $code): string
{
    return hash_hmac('sha256', "code\0" . $user . "\0" . $code, msr_key($cfg));
}

/** A fresh code: MSR_LENGTH characters of MSR_ALPHABET from random_int. */
function msr_new_code(): string
{
    $code = '';
    for ($i = 0; $i < MSR_LENGTH; $i++) { $code .= MSR_ALPHABET[random_int(0, strlen(MSR_ALPHABET) - 1)]; }
    return $code;
}

/** What a person typed, as a code: upper case, without spaces and dashes (the mail shows it in groups of four). */
function msr_clean_code(string $typed): string
{
    return strtoupper((string) preg_replace('/[\s-]+/', '', substr($typed, 0, 64)));
}

/** A code as the mail shows it: ABCD-EFGH-JKLM. */
function msr_show_code(string $code): string
{
    return implode('-', str_split($code, 4));
}

/** The state file of this store. */
function msr_file(array $cfg): string
{
    return $cfg['data_dir'] . '/reset.json';
}

/** The state with spent entries dropped: expired codes, sends older than a day, failures older than an hour, the tables capped. */
function msr_prune(array $state, int $now): array
{
    $recent = static fn(mixed $list, int $age): array => array_values(array_filter(is_array($list) ? $list : [], static fn($t) => is_int($t) && $t > $now - $age));
    $out = ['version' => 1, 'codes' => [], 'sent' => [], 'fails' => [],
        'site_sent' => $recent($state['site_sent'] ?? [], 3600), 'site_fails' => $recent($state['site_fails'] ?? [], 3600)];
    foreach ((is_array($state['codes'] ?? null) ? $state['codes'] : []) as $key => $rows) {
        $rows = array_values(array_filter(is_array($rows) ? $rows : [], static fn($r) => is_array($r) && is_string($r['h'] ?? null) &&
            is_int($r['until'] ?? null) && $r['until'] > $now));
        if ($rows) { $out['codes'][(string) $key] = $rows; }
    }
    foreach (['sent' => 86400, 'fails' => 3600] as $table => $age) {
        foreach ((is_array($state[$table] ?? null) ? $state[$table] : []) as $key => $list) {
            $list = $recent($list, $age);
            if ($list) { $out[$table][(string) $key] = $list; }
        }
        if (count($out[$table]) > MSR_ROWS) {
            uasort($out[$table], static fn(array $a, array $b): int => max($b) <=> max($a));
            $out[$table] = array_slice($out[$table], 0, MSR_ROWS, true);
        }
    }
    return $out;
}

/** Read the state. A missing file is the empty state; anything else that does not decrypt and parse throws. */
function msr_read(array $cfg): array
{
    $file = msr_file($cfg);
    clearstatcache(true, $file);
    if (!file_exists($file)) {
        if (!is_dir($cfg['data_dir']) || !is_readable($cfg['data_dir'])) { throw new RuntimeException('MindSuite reset state could not be read.'); }
        return ['version' => 1];
    }
    $raw = @file_get_contents($file);
    $blob = is_string($raw) && str_starts_with($raw, 'MSR1:') ? base64_decode(substr($raw, 5), true) : false;
    $json = $blob === false || strlen($blob) <= 28 ? false : openssl_decrypt(
        substr($blob, 28), 'aes-256-gcm', msr_state_key($cfg), OPENSSL_RAW_DATA,
        substr($blob, 0, 12), substr($blob, 12, 16), "mindsuite-reset\0" . $cfg['environment']
    );
    $state = $json === false ? null : json_decode($json, true);
    if (!is_array($state) || ($state['version'] ?? null) !== 1) { throw new RuntimeException('MindSuite reset state could not be read.'); }
    return $state;
}

/** Publish the state, encrypted, with an atomic rename; a failure throws. */
function msr_write(array $cfg, array $state): void
{
    $state['version'] = 1;
    $iv = random_bytes(12);
    $tag = '';
    $encrypted = openssl_encrypt(json_encode($state, JSON_THROW_ON_ERROR), 'aes-256-gcm', msr_state_key($cfg), OPENSSL_RAW_DATA,
        $iv, $tag, "mindsuite-reset\0" . $cfg['environment']);
    if ($encrypted === false) { throw new RuntimeException('MindSuite reset state could not be encrypted.'); }
    \MindSuite\Files\atomic_write(msr_file($cfg), 'MSR1:' . base64_encode($iv . $tag . $encrypted));
}

/**
 * Read, prune, change and write the state under the reset lock (its own file, never msa_lock's). The callback gets the pruned
 * state and a writer `$put(array $state)` for the one caller that must write before it acts; what it returns is written.
 * `$write` replaces msr_write (a test seam): it is called as $write($cfg, $state).
 */
function msr_locked(array $cfg, int $now, callable $fn, ?callable $write = null): void
{
    $write ??= 'msr_write';
    \MindSuite\Files\with_file_lock($cfg['data_dir'] . '/reset.lock', static function () use ($cfg, $now, $fn, $write): void {
        $put = static function (array $state) use ($cfg, $write): void { $write($cfg, $state); };
        $put($fn(msr_prune(msr_read($cfg), $now), $put));
    });
}

/**
 * The reset mail: the account, the code, where to use it, and how long it lasts. Plain text; `$user` is a valid account name and
 * `$accountUrl` the instance's own /account/ page (the caller's, never a request's).
 */
function msr_mail(array $cfg, string $user, string $email, string $code, string $accountUrl): array
{
    $minutes = intdiv(MSR_TTL, 60);
    $body = "Someone asked to reset the password of the MindSuite account \"$user\".\n\n"
          . 'Code: ' . msr_show_code($code) . "\n\n"
          . 'Enter it with a new password at ' . $accountUrl . " under \"Recover your account\".\n"
          . "It works once, for $minutes minutes. A new password signs out every device.\n\n"
          . "If you did not ask for this, ignore this message: nothing has changed, and the code expires by itself.\n";
    return ['kind' => 'mail', 'to' => $email, 'subject' => 'Your MindSuite reset code', 'body' => $body];
}

/**
 * Ask for a reset code for a username. True every time email reset is available, whatever the name (unknown, no address,
 * limited, or sent): the state is written and `$send` is handed exactly one job, the mail or ['kind' => 'none']. False only
 * when `$mailOn` is false: then no code is made, nothing is written and `$send` is not called. `$accountUrl` is the absolute
 * URL of this instance's /account/ page, named in the mail. A store or state that cannot be read or written throws.
 */
function msr_request(array $cfg, string $username, bool $mailOn, callable $send, int $now, string $accountUrl): bool
{
    if (preg_match('#\Ahttps?://[^\s/?\#]+/[^\s]*\z#', $accountUrl) !== 1) { throw new InvalidArgumentException('Invalid account URL.'); }
    if (!$mailOn) { return false; }
    $user = msa_normalize_username($username);
    $identity = $user === null ? null : msa_reset_identity($cfg, $user);
    $email = $identity['email'] ?? null;
    $key = msr_name_key($cfg, $username);
    $code = msr_new_code();
    $job = ['kind' => 'none'];
    msr_locked($cfg, $now, static function (array $state) use ($cfg, $user, $email, $identity, $key, $code, $now, $accountUrl, &$job): array {
        if ($user === null || $email === null) { return $state; }
        $sent = $state['sent'][$key] ?? [];
        $lastHour = count(array_filter($sent, static fn(int $t): bool => $t > $now - 3600));
        if (count($sent) >= MSR_ACCOUNT_DAY || $lastHour >= MSR_ACCOUNT_HOUR || ($sent && max($sent) > $now - MSR_GAP) ||
            count($state['site_sent']) >= MSR_SITE_HOUR) {
            return $state;
        }
        $state['codes'][$key][] = ['h' => msr_code_hash($cfg, $user, $code), 'until' => $now + MSR_TTL, 'issued' => $now, 'account' => $identity['stamp']];
        $state['sent'][$key][] = $now;
        $state['site_sent'][] = $now;
        $job = msr_mail($cfg, $user, $email, $code, $accountUrl);
        return $state;
    });
    $send($job);
    return true;
}

/**
 * Set a new password with a code. 'ok' once msa_reset_password() has set it (every session revoked, the generation raised, every
 * lock cleared, every other live code of the account voided); 'password' for a new password the library would refuse (nothing
 * written); 'code' for everything else: a wrong, used or expired code, an unknown name, a wrong-code limit reached, a code from
 * before a password or revocation change, email reset unavailable. The answer never says whether the name exists. A failure to
 * read the store or the state throws with the code still good. The code is spent on disk BEFORE the password is set and put back
 * only if setting it threw, so no failed write leaves a live code behind a reset that went through (`$write`: see msr_locked).
 */
function msr_finish(array $cfg, string $username, string $code, string $password, bool $mailOn, int $now, ?callable $write = null): string
{
    if (!$mailOn) { return 'code'; }
    if (!msa_valid_new_password($password)) { return 'password'; }
    $user = msa_normalize_username($username);
    $want = msr_code_hash($cfg, $user ?? '', msr_clean_code($code));
    $key = msr_name_key($cfg, $username);
    $result = 'code';
    msr_locked($cfg, $now, static function (array $state, callable $put) use ($cfg, $user, $want, $key, $password, $now, &$result): array {
        if (count($state['fails'][$key] ?? []) >= MSR_FAILS_HOUR || count($state['site_fails']) >= MSR_SITE_FAILS_HOUR) { return $state; }
        $hit = null;
        foreach ($state['codes'][$key] ?? [] as $row) {
            $matches = hash_equals($row['h'], $want);   // every row compared, no early exit
            if ($matches && is_int($row['issued'] ?? null) && is_string($row['account'] ?? null) &&
                preg_match('/\A[a-f0-9]{64}\z/', $row['account']) === 1) { $hit = $row; }
        }
        if ($hit !== null && $user !== null) {
            $kept = $state;
            unset($state['codes'][$key], $state['fails'][$key]);   // single use: this code and every other one of the account
            $put($state);                                           // spent first: a failure here throws before the password moves
            try {
                if (msa_reset_password($cfg, $user, $password, $hit['issued'], $hit['account'])) { $result = 'ok'; }
            } catch (\Throwable $e) {
                try { $put($kept); } catch (\Throwable) { }        // put the codes back; if even that fails the code stays spent
                throw $e;
            }
            if ($result === 'ok') { return $state; }
            // A stale stamp: the code is spent and counts as a wrong one.
        }
        $state['fails'][$key] = array_slice(array_merge($state['fails'][$key] ?? [], [$now]), -MSR_FAILS_HOUR);
        $state['site_fails'] = array_slice(array_merge($state['site_fails'], [$now]), -MSR_SITE_FAILS_HOUR);
        return $state;
    }, $write);
    return $result;
}

/**
 * Void every pending code of one account name (a deletion or an address change calls it). Best effort: false, with a log line
 * and no name, when the state cannot be written; the code still dies with its TTL, and its stamp no longer matches.
 */
function msr_void(array $cfg, string $username, int $now): bool
{
    try {
        msr_locked($cfg, $now, static function (array $state) use ($cfg, $username): array {
            unset($state['codes'][msr_name_key($cfg, $username)]);
            return $state;
        });
        return true;
    } catch (Throwable) {
        error_log('mindsuite reset codes of an account could not be voided');
        return false;
    }
}
