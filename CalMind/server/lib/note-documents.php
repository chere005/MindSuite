<?php
/** Note bodies and attachments are immutable, account-owned parts. Sync carries the manifest. */

const NOTE_PART_BYTES = 49152;
const NOTE_DOCUMENT_BYTES = 33554432;
const NOTE_ATTACHMENT_BYTES = 16777216;
const NOTE_MAX_ATTACHMENTS = 24;
const NOTE_MAX_ACCOUNT_PARTS = 8192;

function note_parts_dir(array $cfg, string $owner): string
{
    return $cfg['data_dir'] . '/note-parts/' . hash('sha256', $owner);
}

/** The filename binds the upload's verified byte count as well as its digest. */
function note_part_file(array $cfg, string $owner, string $hash, int $size): string
{
    return note_parts_dir($cfg, $owner) . '/' . $hash . '.' . $size . '.json';
}

function note_part_valid(mixed $hash, mixed $size): bool
{
    return is_string($hash) && preg_match('/\A[a-f0-9]{64}\z/', $hash) === 1
        && is_int($size) && $size > 0 && $size <= NOTE_PART_BYTES;
}

/** Canonical part sizes, or null for a malformed reference. */
function note_content_parts(mixed $content, int $limit): ?array
{
    if (!is_array($content) || !is_int($content['bytes'] ?? null) || $content['bytes'] < 0 || $content['bytes'] > $limit
        || !is_array($content['parts'] ?? null) || !array_is_list($content['parts'])
        || count($content['parts']) !== intdiv($content['bytes'] + NOTE_PART_BYTES - 1, NOTE_PART_BYTES)) { return null; }
    $parts = [];
    foreach ($content['parts'] as $index => $hash) {
        $size = min(NOTE_PART_BYTES, $content['bytes'] - $index * NOTE_PART_BYTES);
        if (!note_part_valid($hash, $size)) { return null; }
        $parts[] = [$hash, $size];
    }
    return $parts;
}

const NOTE_ATTACHMENT_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf', 'text/plain'];
/** Unreferenced parts younger than this survive GC: a client uploads parts before the sync that names them. */
const NOTE_PART_GRACE = 3600;

/** The per-account part cap (instance config `note_part_cap`; tests shrink it through CALMIND_NOTE_PART_CAP). */
function note_part_cap(array $cfg): int
{
    return max(1, (int) ($cfg['note_part_cap'] ?? (getenv('CALMIND_NOTE_PART_CAP') ?: NOTE_MAX_ACCOUNT_PARTS)));
}

/** GC's grace in seconds (config `note_part_grace`; tests set CALMIND_NOTE_PART_GRACE=0). */
function note_part_grace(array $cfg): int
{
    $env = getenv('CALMIND_NOTE_PART_GRACE');
    return max(0, (int) ($cfg['note_part_grace'] ?? ($env !== false && $env !== '' ? $env : NOTE_PART_GRACE)));
}

/** Valid UTF-8 (the whole string, not a prefix), with no C0/C1 controls when $line. */
function note_utf8(string $text, bool $line = false): bool
{
    if (preg_match('//u', $text) !== 1) { return false; }
    return !$line || preg_match('/[\x{0}-\x{1f}\x{7f}-\x{9f}]/u', $text) !== 1;
}

/**
 * The manifest rebuilt from a fixed list of keys, or null when malformed. Nothing else a client sends inside
 * `document` is stored: no inline text, no paths, no extra fields that would ride the record to other devices.
 */
function note_document_canonical(mixed $document): ?array
{
    if (!is_array($document) || ($document['version'] ?? null) !== 1
        || !is_array($document['attachments'] ?? null) || !array_is_list($document['attachments'])
        || count($document['attachments']) > NOTE_MAX_ATTACHMENTS) { return null; }
    if (note_content_parts($document['text'] ?? null, NOTE_DOCUMENT_BYTES) === null) { return null; }
    $total = $document['text']['bytes'];
    $out = ['version' => 1, 'text' => ['bytes' => $document['text']['bytes'], 'parts' => $document['text']['parts']], 'attachments' => []];
    foreach ($document['attachments'] as $attachment) {
        $asset = note_content_parts($attachment, NOTE_ATTACHMENT_BYTES);
        if ($asset === null || $asset === [] || !is_string($attachment['name'] ?? null)
            || $attachment['name'] === '' || strlen($attachment['name']) > 255 || !note_utf8($attachment['name'], true)
            || !is_string($attachment['mime'] ?? null) || !in_array($attachment['mime'], NOTE_ATTACHMENT_MIMES, true)) { return null; }
        $total += $attachment['bytes'];
        if ($total > NOTE_DOCUMENT_BYTES) { return null; }
        $out['attachments'][] = ['name' => $attachment['name'], 'mime' => $attachment['mime'],
            'bytes' => $attachment['bytes'], 'parts' => $attachment['parts']];
    }
    return $out;
}

/** Every [hash, size] a manifest names (text first), or null for a malformed manifest. */
function note_document_parts(mixed $document): ?array
{
    $document = note_document_canonical($document);
    if ($document === null) { return null; }
    $parts = note_content_parts($document['text'], NOTE_DOCUMENT_BYTES);
    foreach ($document['attachments'] as $attachment) {
        array_push($parts, ...note_content_parts($attachment, NOTE_ATTACHMENT_BYTES));
    }
    return $parts;
}

/** The text a manifest names, read back from the owner's parts, or null when a part is missing. */
function note_document_text(array $cfg, string $owner, array $document): ?string
{
    $text = '';
    foreach (note_content_parts($document['text'], NOTE_DOCUMENT_BYTES) ?? [] as [$hash, $size]) {
        $part = note_part_read($cfg, $owner, $hash, $size);
        if ($part === null) { return null; }
        $text .= base64_decode($part, true);
    }
    return $text;
}

/**
 * The canonical manifest when it is publishable: all its immutable parts are in the owner's store and its text is
 * whole UTF-8 (parts split anywhere, so the check is on the joined text, never per part). Null otherwise.
 */
function note_document_ready(array $cfg, string $owner, mixed $document): ?array
{
    $document = note_document_canonical($document);
    if ($document === null) { return null; }
    foreach (note_document_parts($document) as [$hash, $size]) {
        if (!is_file(note_part_file($cfg, $owner, $hash, $size))) { return null; }
    }
    $text = note_document_text($cfg, $owner, $document);
    return $text !== null && note_utf8($text) ? $document : null;
}

/** The parts any live note of the owner names, as a set of filenames. */
function note_parts_referenced(array $cfg, string $owner): array
{
    $keep = [];
    foreach (rs_view($cfg, $owner, '')->all('note') as $record) {
        if (!empty($record['deleted'])) { continue; }
        foreach (note_document_parts($record['payload']['document'] ?? null) ?? [] as [$hash, $size]) {
            $keep[$hash . '.' . $size . '.json'] = true;
        }
    }
    return $keep;
}

/**
 * Delete parts no live note names and older than $grace seconds: an edited note's old revisions and a deleted
 * note's content. Caller holds the owner's part lock. Returns how many parts are left.
 */
function note_parts_gc_locked(array $cfg, string $owner, int $grace): int
{
    $files = glob(note_parts_dir($cfg, $owner) . '/*.json') ?: [];
    $keep = note_parts_referenced($cfg, $owner);
    $cutoff = time() - $grace;
    $left = 0;
    foreach ($files as $file) {
        if (!isset($keep[basename($file)]) && (int) @filemtime($file) <= $cutoff && @unlink($file)) { continue; }
        $left++;
    }
    return $left;
}

/** After a document write: collect once the store is three quarters of its cap, so old revisions do not fill the cap. */
function note_parts_gc(array $cfg, string $owner): void
{
    $dir = note_parts_dir($cfg, $owner);
    if (!is_dir($dir) || count(glob($dir . '/*.json') ?: []) < intdiv(note_part_cap($cfg) * 3, 4)) { return; }
    with_lock($cfg, 'note-parts-' . hash('sha256', $owner), fn() => note_parts_gc_locked($cfg, $owner, note_part_grace($cfg)));
}

/** Do not return bytes that fail the content-address check. */
function note_part_read(array $cfg, string $owner, string $hash, int $size): ?string
{
    $file = note_part_file($cfg, $owner, $hash, $size);
    if (!is_file($file)) { return null; }
    $data = store_read($cfg, $file)['data'] ?? null;
    $bytes = is_string($data) ? base64_decode($data, true) : false;
    if ($bytes === false || strlen($bytes) !== $size || !hash_equals($hash, hash('sha256', $bytes))) {
        throw new RuntimeException('a note document part failed its checksum');
    }
    return $data;
}

/** Immutable, bounded uploads. A caller can only write to its own account. */
function handle_note_part_put(array $cfg, array $in): never
{
    $owner = require_auth($cfg);
    $hash = $in['hash'] ?? null; $size = $in['size'] ?? null; $data = $in['data'] ?? null;
    if (!note_part_valid($hash, $size) || !is_string($data) || strlen($data) > 65536) { fail(400, 'invalid note part'); }
    $bytes = base64_decode($data, true);
    if ($bytes === false || strlen($bytes) !== $size || !hash_equals($hash, hash('sha256', $bytes))) { fail(400, 'wrong note part checksum'); }
    $data = base64_encode($bytes);
    with_lock($cfg, 'note-parts-' . hash('sha256', $owner), function () use ($cfg, $owner, $hash, $size, $data) {
        if (!account_exists($cfg, $owner)) { fail(401, 'account no longer exists'); }
        $dir = note_parts_dir($cfg, $owner);
        $path = note_part_file($cfg, $owner, $hash, $size);
        // An existing part is touched: a client re-offering it is about to name it, so GC's grace starts again.
        if (is_file($path)) { @touch($path); return; }
        if (count(glob($dir . '/*.json') ?: []) >= note_part_cap($cfg)
            && note_parts_gc_locked($cfg, $owner, note_part_grace($cfg)) >= note_part_cap($cfg)) {
            fail(413, 'note document storage is full');
        }
        store_write($cfg, $path, ['data' => $data]);
    });
    reply(200, ['ok' => true]);
}

/** A shared reader must name a currently visible note that actually references this part. */
function handle_note_part_get(array $cfg, array $in): never
{
    $viewer = require_auth($cfg);
    $hash = $in['hash'] ?? null; $size = $in['size'] ?? null;
    if (!note_part_valid($hash, $size)) { fail(400, 'invalid note part'); }
    $owner = $viewer;
    if (array_key_exists('partner', $in)) {
        $owner = $in['partner']; $id = $in['note'] ?? null;
        if (!is_string($owner) || !is_string($id) || !preg_match(REC_ID_RE, $id) || !share_mutual($cfg, $viewer, $owner)) {
            fail(403, 'not sharing this note');
        }
        $record = rs_view($cfg, $owner, '')->get($id);
        if (($record['type'] ?? null) !== 'note' || !empty($record['deleted'])
            || !share_in_scope(share_sel(share_of($cfg, $owner), $viewer), 'note', $id, $record['payload'])
            || !in_array([$hash, $size], note_document_parts($record['payload']['document'] ?? null) ?? [], true)) {
            fail(403, 'not sharing this note part');
        }
    }
    $data = note_part_read($cfg, $owner, $hash, $size);
    if ($data === null) { fail(404, 'note part is missing'); }
    reply(200, ['ok' => true, 'data' => $data]);
}

/** Account deletion removes parts along with the records. The upload lock excludes late arrivals. */
function note_parts_drop(array $cfg, string $owner): void
{
    $dir = note_parts_dir($cfg, $owner);
    if (!is_dir($dir)) { return; }
    with_lock($cfg, 'note-parts-' . hash('sha256', $owner), function () use ($dir) {
        foreach (glob($dir . '/*.json') ?: [] as $file) {
            if (is_file($file) && !unlink($file)) { throw new RuntimeException('could not delete a note part'); }
        }
        if (is_dir($dir) && !rmdir($dir)) { throw new RuntimeException('could not remove the note parts directory'); }
    });
}

/** A legacy client can read a small body, but cannot replace this manifest. */
function note_wire_record(array $cfg, string $owner, array $record, bool $documents): array
{
    $document = $record['type'] === 'note' ? ($record['payload']['document'] ?? null) : null;
    if ($documents || $document === null) { return $record; }
    $payload = $record['payload'];
    unset($payload['document']);
    $body = '';
    $notice = 'Open this note in an updated CalMind to see the full document.';
    $text = note_content_parts($document['text'] ?? null, NOTE_PART_BYTES);
    if ($text === null) {
        $body = $notice;
    } else {
        foreach ($text as [$hash, $size]) {
            $part = note_part_read($cfg, $owner, $hash, $size);
            if ($part === null) { $body = $notice; break; }
            $body .= base64_decode($part, true);
        }
        if (!empty($document['attachments'])) { $body .= "\n\n" . $notice; }
    }
    $payload['body'] = $body;
    $json = json_encode($payload);
    if ($json === false || strlen($json) > MAX_PAYLOAD) { $payload['body'] = $notice; }
    return ['payload' => $payload] + $record;
}

/**
 * Called only after the write has passed the note's existing sharing checks. Returns the canonical manifest once every
 * part is in the note owner's store, or null.
 */
function note_copy_parts(array $cfg, string $from, string $to, mixed $document): ?array
{
    $document = note_document_canonical($document);
    if ($document === null) { return null; }
    $parts = note_document_parts($document);
    $copied = with_lock($cfg, 'note-parts-' . hash('sha256', $to), function () use ($cfg, $from, $to, $parts) {
        if (!account_exists($cfg, $to)) { return false; }
        $missing = array_values(array_filter($parts, fn($p) => !is_file(note_part_file($cfg, $to, $p[0], $p[1]))));
        $count = count(glob(note_parts_dir($cfg, $to) . '/*.json') ?: []);
        if ($missing !== [] && $count + count($missing) > note_part_cap($cfg)) {
            $count = note_parts_gc_locked($cfg, $to, note_part_grace($cfg));
        }
        if ($count + count($missing) > note_part_cap($cfg)) { return false; }
        foreach ($parts as [$hash, $size]) {
            $path = note_part_file($cfg, $to, $hash, $size);
            if (is_file($path)) { @touch($path); continue; }
            $data = note_part_read($cfg, $from, $hash, $size);
            if ($data === null) { return false; }
            store_write($cfg, $path, ['data' => $data]);
        }
        return true;
    });
    return $copied ? note_document_ready($cfg, $to, $document) : null;
}
