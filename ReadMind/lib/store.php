<?php
/**
 * Encrypted-at-rest JSON storage.
 *
 * All app data goes through store_read()/store_write(). Files are written as
 * AES-256-CBC ciphertext (prefixed "ENC1:") so the raw JSON isn't sitting in
 * plaintext on disk. Reads transparently accept BOTH encrypted files and legacy
 * plaintext JSON, so existing data keeps working and re-encrypts on next write.
 *
 * A file that is there but cannot be read (cut short, empty, another key) is an
 * error, never an empty shelf: read as empty, the next save would write over
 * everything it held. Every write is a whole new file renamed into place, so a
 * reader sees the old one or the new one, and changes hold store_lock().
 *
 * This is BASIC protection: the key lives alongside the data (config `data_key`,
 * or an auto-generated data/.datakey). Good enough to stop casual reading of
 * other people's files; real per-user security comes later.
 */

require_once __DIR__ . '/atomic.php';

/** 32-byte key derived from config `data_key`, or an auto-generated data/.datakey. */
function data_key(): string
{
    static $key = null;
    if ($key !== null) {
        return $key;
    }
    $cfg    = app_config();
    $secret = (string) ($cfg['data_key'] ?? '');
    if ($secret === '') {
        $keyFile = rtrim($cfg['data_dir'], '/') . '/.datakey';
        // Made under a lock, so two first requests agree on one key.
        if (!is_file($keyFile)) {
            \MindSuite\Files\with_file_lock($keyFile . '.lock', function () use ($keyFile) {
                clearstatcache();
                if (is_file($keyFile)) { return; }
                // A new key beside files an earlier one encrypted would make them all unreadable for good.
                foreach (glob(dirname($keyFile) . '/*.json') ?: [] as $f) {
                    if (file_get_contents($f, false, null, 0, 5) === 'ENC1:') { throw new RuntimeException('The data key is missing.'); }
                }
                // Linked into place, not renamed: a link never replaces a key that is there after all.
                \MindSuite\Files\atomic_write($keyFile . '.new', bin2hex(random_bytes(32)));
                @link($keyFile . '.new', $keyFile);
                @unlink($keyFile . '.new');
            });
        }
        $secret = trim((string) @file_get_contents($keyFile));
        if ($secret === '') { throw new RuntimeException('The data key cannot be read.'); }
    }
    $key = hash('sha256', $secret, true);
    return $key;
}

function store_encrypt(string $plain): string
{
    $iv = random_bytes(16);
    $ct = openssl_encrypt($plain, 'aes-256-cbc', data_key(), OPENSSL_RAW_DATA, $iv);
    if ($ct === false) { throw new RuntimeException('Cannot encrypt a data file.'); }
    return 'ENC1:' . base64_encode($iv . $ct);
}

function store_decrypt(string $raw): string
{
    $raw = ltrim($raw);
    if (strncmp($raw, 'ENC1:', 5) !== 0) {
        return $raw;                      // legacy plaintext JSON — return as-is
    }
    $blob = base64_decode(substr(trim($raw), 5), true);
    if ($blob === false || strlen($blob) < 17) {
        return '';
    }
    $pt = openssl_decrypt(substr($blob, 16), 'aes-256-cbc', data_key(), OPENSSL_RAW_DATA, substr($blob, 0, 16));
    return $pt === false ? '' : $pt;
}

/** Read a JSON data file (encrypted or legacy plaintext) into an array. No file is an empty one; an unreadable file throws. */
function store_read(string $file): array
{
    if (!is_file($file)) {
        return [];
    }
    $data = json_decode(store_decrypt((string) @file_get_contents($file)), true);
    if (!is_array($data)) { throw new RuntimeException('A data file cannot be read: ' . basename($file)); }
    return $data;
}

/** Write an array as an encrypted JSON data file, whole or not at all. */
function store_write(string $file, array $data): void
{
    $json = json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    \MindSuite\Files\atomic_write($file, store_encrypt($json));
}

/** Hold one reader's lock until this request ends: a change is a read, an edit and a write, and nobody else's may fall between. */
function store_lock(string $file): void
{
    static $held = [];
    \MindSuite\Files\ensure_directory(dirname($file));
    $held[$file] = @fopen($file, 'c');
    if ($held[$file] === false || !flock($held[$file], LOCK_EX)) { throw new RuntimeException('Cannot lock the data files.'); }
    @chmod($file, 0600);
}
