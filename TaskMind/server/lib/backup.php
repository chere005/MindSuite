<?php
declare(strict_types=1);
namespace TaskMind\Backup;

/*
 * The daily backup and its read-only download door (dev-notes handoffs/taskmind-backup-contract.md, docs/BACKUP.md).
 *
 * Standalone on purpose: no site library, no session, no cookie, no workspace key in use. The job copies, byte for byte, the
 * /TaskMind/ app's data directory (workspace.enc and its .key stay together) and the interim board's taskmind-*.json files from
 * the site's data directory (still encrypted with the site's data_key, which is not copied; under interim/ in the zip) into one
 * zip a day with a MANIFEST.json, outside the web root, and keeps the newest KEEP. The door answers only a bearer token whose
 * sha256 matches token.sha256 in the backup directory. Nothing here logs: a refused request leaves no trace beyond its status.
 */

const NAME_PATTERN = '/^taskmind-backup-(\d{4})-(\d{2})-(\d{2})\.zip$/D';
const KEEP = 30;
const TOKEN_FILE = 'token.sha256';
const RUN_NOW_FILE = 'backup-now';
const LAST_RUN_FILE = 'last-run.json';
const RATE_FILE = '.ratelimit.json';
const RATE_WINDOW = 900;          // seconds
const RATE_REQUESTS = 60;         // requests with the token per window (the PC is its one holder)
const RATE_REFUSED = 600;         // requests without it per window, from every address together; then each is a 429 until the window ends
const FILE_BYTES_MAX = 64 * 1024 * 1024;     // all data files together (the workspace is capped at 8 MiB of plaintext); the job holds them and the zip in memory
const SITE_PREFIX = 'interim/';   // the interim board's files in the zip
const SITE_PATTERN = '/^taskmind(?:-[A-Za-z0-9_-]+)?\.json$/D';   // the board's files in the site's data_dir (user_data_file(): taskmind[-base]-<user>.json)
const TOKEN_CHARS_MAX = 512;

/** True for a backup file name the door may serve: the strict pattern and a real calendar date. */
function valid_name(string $name): bool {
    return preg_match(NAME_PATTERN, $name, $m) === 1 && checkdate((int)$m[2], (int)$m[3], (int)$m[1]);
}

function name_for(int $now): string { return 'taskmind-backup-' . gmdate('Y-m-d', $now) . '.zip'; }
function iso(int $time): string { return gmdate('Y-m-d\TH:i:s\Z', $time); }

/**
 * The app's data directory's files to keep: every regular file at its top level except the store's lock files (`.<name>.lock`)
 * and in-flight temporary files (`*.tmp`). No directory is none: production's /TaskMind/ may never have been opened. A symlink
 * or an unreadable file stops the backup; so does a workspace without its key.
 * @return array<string, string> name => path, sorted by name
 */
function data_files(string $dataDir): array {
    if (!file_exists($dataDir)) { return []; }
    if (!is_dir($dataDir)) { throw new \RuntimeException("$dataDir is not a data directory."); }
    $names = scandir($dataDir);
    if ($names === false) { throw new \RuntimeException("Cannot list $dataDir."); }
    $out = [];
    foreach ($names as $name) {
        if ($name === '.' || $name === '..' || preg_match('/^\..*\.lock$/D', $name) === 1 || str_ends_with($name, '.tmp')) { continue; }
        $path = $dataDir . '/' . $name;
        if (is_link($path)) { throw new \RuntimeException("$path is a symlink; refusing to follow it."); }
        if (is_dir($path)) { continue; }
        if (!is_file($path)) { continue; }
        if (!is_readable($path)) { throw new \RuntimeException("Cannot read $path (run the job as the web user)."); }
        $out[$name] = $path;
    }
    ksort($out, SORT_STRING);
    if (isset($out['workspace.enc']) && !isset($out['.key'])) { throw new \RuntimeException("workspace.enc has no .key beside it in $dataDir."); }
    if (isset($out[rtrim(SITE_PREFIX, '/')])) { throw new \RuntimeException("$dataDir holds a file named like the zip's interim folder."); }
    return $out;
}

/**
 * The interim board's files in the site's data directory: regular files named taskmind*.json (no lock, temp or other file of
 * the site's). The directory must be there: the job's default is production's, and a wrong path must not pass unnoticed.
 * @return array<string, string> name => path, sorted by name
 */
function site_files(string $siteDir): array {
    if (!is_dir($siteDir)) { throw new \RuntimeException("No site data directory at $siteDir (--site-data=none leaves the interim board out)."); }
    $names = scandir($siteDir);
    if ($names === false) { throw new \RuntimeException("Cannot list $siteDir (run the job as the web user)."); }
    $out = [];
    foreach ($names as $name) {
        if (preg_match(SITE_PATTERN, $name) !== 1) { continue; }
        $path = $siteDir . '/' . $name;
        if (is_link($path)) { throw new \RuntimeException("$path is a symlink; refusing to follow it."); }
        if (!is_file($path)) { continue; }
        if (!is_readable($path)) { throw new \RuntimeException("Cannot read $path (run the job as the web user)."); }
        $out[$name] = $path;
    }
    ksort($out, SORT_STRING);
    return $out;
}

/** Reads `$path` holding `$lock` shared when that lock file is there (it is never created). */
function read_locked(string $path, string $lock): string {
    $stream = is_file($lock) ? @fopen($lock, 'r') : false;
    if ($stream !== false && !flock($stream, LOCK_SH)) { fclose($stream); throw new \RuntimeException("Cannot take the lock $lock."); }
    try {
        $bytes = @file_get_contents($path);
        if ($bytes === false) { throw new \RuntimeException("Cannot read $path (run the job as the web user)."); }
        return $bytes;
    } finally {
        if ($stream !== false) { flock($stream, LOCK_UN); fclose($stream); }
    }
}

/**
 * The interim board's files, each read under the site's own lock for it (tm_flock() takes `<file>.lock` exclusively), keyed by
 * their names in the zip. `$budget` is what FILE_BYTES_MAX leaves.
 * @return array<string, string> interim/<name> => bytes
 */
function read_site(string $siteDir, int $budget): array {
    $out = []; $total = 0;
    foreach (site_files($siteDir) as $name => $path) {
        $bytes = read_locked($path, $path . '.lock');
        if (($total += strlen($bytes)) > $budget) { throw new \RuntimeException('The data directories are larger than a backup may be.'); }
        $out[SITE_PREFIX . $name] = $bytes;
    }
    return $out;
}

/**
 * A zip of `$entries` (name => bytes), stored (no compression: the workspace is ciphertext), no zip64.
 * @param array<string, string> $entries
 */
function zip_bytes(array $entries, int $time): string {
    [$y, $mo, $d, $h, $mi, $s] = array_map('intval', explode(' ', gmdate('Y n j G i s', $time)));   // DOS time has no zone: UTC, like the name
    $dosTime = ($h << 11) | ($mi << 5) | intdiv($s, 2);
    $dosDate = (max(0, $y - 1980) << 9) | ($mo << 5) | $d;
    $local = ''; $central = ''; $count = 0;
    foreach ($entries as $name => $bytes) {
        $name = (string)$name;
        $base = str_starts_with($name, SITE_PREFIX) ? substr($name, strlen(SITE_PREFIX)) : $name;   // one folder: interim/
        if ($base === '' || $base[0] === '.' && trim($base, '.') === '' || str_contains($base, '/') || str_contains($base, '\\') || strlen($name) > 255) { throw new \InvalidArgumentException('Bad zip entry name.'); }
        $size = strlen($bytes);
        if ($size > 0xFFFFFFFE || strlen($local) > 0xFFFFFFFE) { throw new \RuntimeException('The backup is too large for a plain zip.'); }
        $crc = (int)hexdec(hash('crc32b', $bytes));
        $offset = strlen($local);
        $local .= pack('VvvvvvVVVvv', 0x04034b50, 20, 0, 0, $dosTime, $dosDate, $crc, $size, $size, strlen($name), 0) . $name . $bytes;
        $central .= pack('VvvvvvvVVVvvvvvVV', 0x02014b50, 0x031E, 20, 0, 0, $dosTime, $dosDate, $crc, $size, $size, strlen($name), 0, 0, 0, 0, (0100640 << 16), $offset) . $name;
        ++$count;
    }
    if ($count > 0xFFFF) { throw new \RuntimeException('Too many files for a plain zip.'); }
    return $local . $central . pack('VvvvvVVv', 0x06054b50, 0, 0, $count, $count, strlen($central), strlen($local), 0);
}

/** The MANIFEST.json object for these files (name => bytes). */
function manifest(array $files, int $now, string $appVersion): array {
    $list = [];
    foreach ($files as $name => $bytes) { $list[] = ['name' => (string)$name, 'bytes' => strlen($bytes), 'sha256' => hash('sha256', $bytes)]; }
    return ['version' => 1, 'created' => iso($now), 'app_version' => $appVersion, 'files' => $list];
}

/**
 * Reads the data directory's files while holding the workspace's lock shared (a write in progress finishes first, and none starts
 * until the copy is taken). The lock file is only opened when it is there: a job run as another user must never create a file in
 * the web user's data directory.
 * @return array<string, string> name => bytes
 */
function read_data(string $dataDir): array {
    $lock = $dataDir . '/.workspace.lock';
    $stream = is_file($lock) ? @fopen($lock, 'r') : false;
    if ($stream !== false && !flock($stream, LOCK_SH)) { fclose($stream); throw new \RuntimeException('Cannot take the workspace lock.'); }
    try {
        $out = []; $total = 0;
        foreach (data_files($dataDir) as $name => $path) {
            $bytes = @file_get_contents($path);
            if ($bytes === false) { throw new \RuntimeException("Cannot read $path (run the job as the web user)."); }
            if (($total += strlen($bytes)) > FILE_BYTES_MAX) { throw new \RuntimeException('The data directory is larger than a backup may be.'); }
            $out[$name] = $bytes;
        }
        return $out;
    } finally {
        if ($stream !== false) { flock($stream, LOCK_UN); fclose($stream); }
    }
}

/** Refuses an output directory inside a web root: the backups hold the workspace key. */
function check_outside(string $outDir, array $webRoots): void {
    $real = realpath($outDir);
    if ($real === false || !is_dir($real)) { throw new \RuntimeException("No backup directory at $outDir."); }
    foreach ($webRoots as $root) {
        $r = realpath($root);
        // realpath() answers with the platform's separator (a backslash on Windows), so the prefix test uses it too.
        if ($r !== false && ($real === $r || str_starts_with($real . DIRECTORY_SEPARATOR, rtrim($r, '/\\') . DIRECTORY_SEPARATOR))) { throw new \RuntimeException("$outDir is inside the web root $r; refusing."); }
    }
}

/** Writes `$bytes` to `$file` through a temporary file and a rename, mode 0640, mtime `$time`. */
function write_file(string $file, string $bytes, ?int $time = null): void {
    $tmp = dirname($file) . '/.' . basename($file) . '.' . bin2hex(random_bytes(8)) . '.tmp';
    $stream = @fopen($tmp, 'xb');
    if ($stream === false) { throw new \RuntimeException('Cannot write in ' . dirname($file) . '.'); }
    try {
        if (!@chmod($tmp, 0640)) { throw new \RuntimeException("Cannot set the mode of $tmp."); }
        for ($offset = 0; $offset < strlen($bytes); $offset += $written) {
            $written = fwrite($stream, substr($bytes, $offset));
            if ($written === false || $written === 0) { throw new \RuntimeException("Cannot write $tmp."); }
        }
        if (!fflush($stream) || !fsync($stream)) { throw new \RuntimeException("Cannot flush $tmp."); }
        fclose($stream); $stream = null;
        if ($time !== null && !@touch($tmp, $time)) { throw new \RuntimeException("Cannot date $tmp."); }
        if (!@rename($tmp, $file)) { throw new \RuntimeException("Cannot publish $file."); }
    } finally {
        if (is_resource($stream)) { fclose($stream); }
        if (is_file($tmp)) { @unlink($tmp); }
    }
}

/** Backup file names in `$outDir`, newest first. Anything that is not a regular file with a valid name is ignored. */
function names(string $outDir): array {
    $out = [];
    foreach (scandir($outDir) ?: [] as $name) {
        if (valid_name($name) && is_file($outDir . '/' . $name) && !is_link($outDir . '/' . $name)) { $out[] = $name; }
    }
    rsort($out, SORT_STRING);
    return $out;
}

/** Deletes all but the newest `$keep` backups, never `$spare`. Returns the names removed. */
function prune(string $outDir, int $keep, string $spare): array {
    $gone = [];
    foreach (array_slice(names($outDir), $keep) as $name) {
        if ($name === $spare) { continue; }
        if (!@unlink($outDir . '/' . $name)) { throw new \RuntimeException("Cannot remove the old backup $name."); }
        $gone[] = $name;
    }
    return $gone;
}

/**
 * The job: today's (UTC) backup of the app's data directory and, given `$siteDir`, the interim board's files, unless it is already there (`$replace` makes a new one in its place), then the newest `$keep`
 * are kept. Returns ['name', 'status' => made|replaced|kept, 'bytes', 'sha256', 'pruned'].
 */
function make(string $dataDir, string $outDir, int $now, string $appVersion, bool $replace = false, int $keep = KEEP, array $webRoots = ['/home/public'], ?string $siteDir = null): array {
    if ($keep < 1) { throw new \InvalidArgumentException('Keep at least one backup.'); }
    check_outside($outDir, $webRoots);
    $name = name_for($now);
    $file = $outDir . '/' . $name;
    $had = is_file($file);
    if ($had && !$replace) {
        $bytes = (string)file_get_contents($file);
        return ['name' => $name, 'status' => 'kept', 'bytes' => strlen($bytes), 'sha256' => hash('sha256', $bytes), 'pruned' => prune($outDir, $keep, $name)];
    }
    $files = read_data($dataDir);
    if ($siteDir !== null) { $files += read_site($siteDir, FILE_BYTES_MAX - array_sum(array_map('strlen', $files))); }
    if (!$files) { throw new \RuntimeException("No files in $dataDir" . ($siteDir !== null ? " and no taskmind*.json in $siteDir" : '') . '; nothing to back up.'); }
    $manifest = json_encode(manifest($files, $now, $appVersion), JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT) . "\n";
    $zip = zip_bytes($files + ['MANIFEST.json' => $manifest], $now);
    write_file($file, $zip, $now);
    clearstatcache(true, $file);
    if (@file_get_contents($file) !== $zip) { throw new \RuntimeException("$file does not read back as written."); }
    return ['name' => $name, 'status' => $had ? 'replaced' : 'made', 'bytes' => strlen($zip), 'sha256' => hash('sha256', $zip), 'pruned' => prune($outDir, $keep, $name)];
}

/** {name, bytes, sha256, created} of one backup; created is its modification time (the job sets it to the manifest's). */
function describe(string $outDir, string $name): array {
    $path = $outDir . '/' . $name;
    $hash = hash_file('sha256', $path);
    $size = filesize($path); $time = filemtime($path);
    if ($hash === false || $size === false || $time === false) { throw new \RuntimeException('Cannot read a backup.'); }
    return ['name' => $name, 'bytes' => $size, 'sha256' => $hash, 'created' => iso($time)];
}

// ---------------------------------------------------------------- the token

/** The token's sha256 as stored (64 lowercase hex), or null when none is set or the file is not exactly that. */
function stored_hash(string $outDir): ?string {
    $text = @file_get_contents($outDir . '/' . TOKEN_FILE);
    if ($text === false || preg_match('/^([0-9a-f]{64})\n?$/D', $text, $m) !== 1) { return null; }
    return $m[1];
}

/** A new random 256-bit token (64 hex) whose sha256 replaces the stored one. Returns the token; it is stored nowhere. */
function mint(string $outDir): string {
    $token = bin2hex(random_bytes(32));
    write_file($outDir . '/' . TOKEN_FILE, hash('sha256', $token) . "\n");
    return $token;
}

/** The bearer token a request carries: `Authorization: Bearer <token>` (Apache may pass it as REDIRECT_HTTP_AUTHORIZATION) or, where the host drops that header, `X-TaskMind-Backup-Token`. Never a cookie, never the query. */
function presented_token(array $server): ?string {
    $auth = $server['HTTP_AUTHORIZATION'] ?? $server['REDIRECT_HTTP_AUTHORIZATION'] ?? null;
    if (is_string($auth) && preg_match('/^Bearer +(\S+) *$/iD', $auth, $m) === 1) { $token = $m[1]; }
    elseif (is_string($server['HTTP_X_TASKMIND_BACKUP_TOKEN'] ?? null)) { $token = trim($server['HTTP_X_TASKMIND_BACKUP_TOKEN']); }
    else { return null; }
    return $token !== '' && strlen($token) <= TOKEN_CHARS_MAX ? $token : null;
}

/** Whether `$presented` is the token: its sha256 against the stored hash in constant time. No stored hash admits nothing. */
function token_ok(?string $presented, ?string $storedHash): bool {
    if ($storedHash === null || $presented === null) { return false; }
    return hash_equals($storedHash, hash('sha256', $presented));
}

// ---------------------------------------------------------------- the rate limit

/**
 * Counts this request and returns whether it may go on. Requests with the token and requests without it are two counts per
 * window, neither keyed on the address: NFSN lets a client choose REMOTE_ADDR, so per-address buckets would stop nobody and
 * grow the ledger without end. A stranger can use up only the refused pool, never the token's allowance. A request over its
 * limit is not counted (the ledger is not rewritten). The ledger is one small file under an exclusive lock; one that cannot
 * be opened refuses the request (fail closed); one that does not read as this window's starts the window again.
 */
function rate(string $outDir, bool $admitted, int $now): bool {
    $stream = @fopen($outDir . '/' . RATE_FILE, 'c+');
    if ($stream === false) { throw new \RuntimeException('Rate ledger unavailable.'); }
    try {
        @chmod($outDir . '/' . RATE_FILE, 0600);
        if (!flock($stream, LOCK_EX)) { throw new \RuntimeException('Rate ledger unavailable.'); }
        $raw = stream_get_contents($stream, 4096);
        $ledger = is_string($raw) && $raw !== '' ? json_decode($raw, true) : null;
        $start = $now - $now % RATE_WINDOW;
        if (!is_array($ledger) || ($ledger['window'] ?? null) !== $start || !is_int($ledger['ok'] ?? null) || !is_int($ledger['refused'] ?? null)) {
            $ledger = ['window' => $start, 'ok' => 0, 'refused' => 0];
        }
        $key = $admitted ? 'ok' : 'refused';
        if ($ledger[$key] >= ($admitted ? RATE_REQUESTS : RATE_REFUSED)) { return false; }
        ++$ledger[$key];
        $json = json_encode(['window' => $start, 'ok' => $ledger['ok'], 'refused' => $ledger['refused']], JSON_THROW_ON_ERROR);
        if (!ftruncate($stream, 0) || !rewind($stream) || fwrite($stream, $json) !== strlen($json) || !fflush($stream)) { throw new \RuntimeException('Rate ledger unavailable.'); }
        return true;
    } finally {
        flock($stream, LOCK_UN); fclose($stream);
    }
}

// ---------------------------------------------------------------- the door

/**
 * One request: ['status', 'headers' (name => value), 'body' (string), 'stream' (an open file handle to send after the
 * headers, or null)]. Order: the token (its hash compared in constant time), the rate limit for its kind of request, the
 * method, then what is asked. Every refusal before the token is known to be right is a bare status: nothing says why.
 */
function answer(array $server, array $query, string $outDir, int $now): array {
    $base = ['Cache-Control' => 'no-store, private, max-age=0', 'X-Content-Type-Options' => 'nosniff', 'X-Robots-Tag' => 'noindex, nofollow, noarchive', 'Referrer-Policy' => 'no-referrer'];
    $bare = fn(int $status, array $more = []) => ['status' => $status, 'headers' => $base + $more + ['Content-Length' => '0'], 'body' => '', 'stream' => null];
    try {
        $ok = token_ok(presented_token($server), stored_hash($outDir));
        if (!rate($outDir, $ok, $now)) { return $bare(429, ['Retry-After' => (string)(RATE_WINDOW - $now % RATE_WINDOW)]); }
        if (!$ok) { return $bare(401, ['WWW-Authenticate' => 'Bearer']); }
    } catch (\Throwable $e) {
        return $bare(503);
    }
    $method = (string)($server['REQUEST_METHOD'] ?? 'GET');
    if ($method !== 'GET' && $method !== 'HEAD') { return $bare(405, ['Allow' => 'GET, HEAD']); }
    $keys = array_keys($query); sort($keys);
    try {
        if ($keys === ['list'] && $query['list'] === '1') {
            $body = json_encode(['backups' => array_map(fn($n) => describe($outDir, $n), names($outDir))], JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES) . "\n";
            return ['status' => 200, 'headers' => $base + ['Content-Type' => 'application/json; charset=utf-8', 'Content-Length' => (string)strlen($body)], 'body' => $body, 'stream' => null];
        }
        if ($keys !== ['name'] || !is_string($query['name'])) { return $bare(400); }
        $name = $query['name'];
        if ($name === 'latest') { $name = names($outDir)[0] ?? ''; }
        if (!valid_name($name) || !in_array($name, names($outDir), true)) { return $bare(404); }
        // One open handle is hashed, measured and sent: a backup replaced meanwhile (a rename) cannot change what this answer says.
        $stream = @fopen($outDir . '/' . $name, 'rb');
        if ($stream === false) { return $bare(404); }
        $ctx = hash_init('sha256');
        hash_update_stream($ctx, $stream);
        $size = fstat($stream)['size'] ?? null;
        if (!is_int($size) || !rewind($stream)) { fclose($stream); return $bare(503); }
        return ['status' => 200, 'headers' => $base + ['Content-Type' => 'application/zip', 'Content-Length' => (string)$size,
            'X-Backup-Sha256' => hash_final($ctx), 'Content-Disposition' => 'attachment; filename="' . $name . '"'], 'body' => '', 'stream' => $stream];
    } catch (\Throwable $e) {
        return $bare(503);
    }
}

/** Sends answer() for the current request. No session is started and no cookie is read or set. */
function serve(string $outDir): void {
    @ini_set('zlib.output_compression', '0');   // Content-Length is the file's
    header_remove('X-Powered-By');
    $reply = answer($_SERVER, $_GET, $outDir, time());
    http_response_code($reply['status']);
    foreach ($reply['headers'] as $name => $value) { header($name . ': ' . $value); }
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'HEAD') { if ($reply['stream']) { fclose($reply['stream']); } return; }
    if ($reply['stream']) {
        while (ob_get_level() > 0) { ob_end_clean(); }
        fpassthru($reply['stream']);
        fclose($reply['stream']);
        return;
    }
    echo $reply['body'];
}

// ---------------------------------------------------------------- the job's bookkeeping

/** The app version this lib was released as: lib/version.txt (written by the build), else the source tree's package.json. */
function app_version(string $libDir): string {
    $v = trim((string)@file_get_contents($libDir . '/version.txt'));
    if ($v === '' && is_file($libDir . '/../../package.json')) { $v = (string)(json_decode((string)file_get_contents($libDir . '/../../package.json'), true)['version'] ?? ''); }
    return preg_match('/^\d+\.\d+\.\d+$/D', $v) === 1 ? $v : '0.0.0';
}

/** Records the last run in last-run.json (best effort: a failure to record never hides the run's own result). */
function record_run(string $outDir, int $now, string $result, string $detail): void {
    try { write_file($outDir . '/' . LAST_RUN_FILE, json_encode(['at' => iso($now), 'result' => $result, 'detail' => $detail], JSON_UNESCAPED_SLASHES) . "\n"); }
    catch (\Throwable $e) { /* reported by the caller's exit status */ }
}
