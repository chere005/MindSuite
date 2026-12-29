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

/**
 * Valid UTF-8 (the whole string, not a prefix). When $line: no C0/C1 controls and no format characters (\p{Cf}: bidi
 * overrides such as U+202E make "photo\u{202E}gpj.exe" display as something else, and a name is a download filename).
 */
function note_utf8(string $text, bool $line = false): bool
{
    if (preg_match('//u', $text) !== 1) { return false; }
    return !$line || preg_match('/[\x{0}-\x{1f}\x{7f}-\x{9f}\p{Cf}]/u', $text) !== 1;
}

/** The note owner's part lock. Lock order is parts, then records: a sync or a shared edit takes this one first. */
function note_parts_lock(array $cfg, string $owner, callable $fn): mixed
{
    return with_lock($cfg, 'note-parts-' . hash('sha256', $owner), $fn);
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

/**
 * Whether the text a manifest names is whole UTF-8, read part by part: never the whole text in memory (it may be 32 MB,
 * and every document note in every batch is checked). Parts split anywhere, so a character cut by a part boundary is
 * carried into the next part, and only a complete prefix is checked each time. False when a part is missing or damaged.
 */
function note_document_text_valid(array $cfg, string $owner, array $document): bool
{
    $carry = '';
    foreach (note_content_parts($document['text'], NOTE_DOCUMENT_BYTES) ?? [] as [$hash, $size]) {
        $part = note_part_read($cfg, $owner, $hash, $size);
        if ($part === null) { return false; }
        $chunk = $carry . base64_decode($part, true);
        $cut = note_utf8_complete($chunk);
        if (preg_match('//u', substr($chunk, 0, $cut)) !== 1) { return false; }
        $carry = substr($chunk, $cut);
    }
    return $carry === '';
}

/** The length of $bytes up to the last whole character: a lead byte whose sequence runs past the end is left out. */
function note_utf8_complete(string $bytes): int
{
    $length = strlen($bytes);
    for ($back = 1; $back <= min(3, $length); $back++) {
        $byte = ord($bytes[$length - $back]);
        if (($byte & 0xc0) === 0x80) { continue; }           // a continuation byte: look further back
        if ($byte < 0xc0) { return $length; }                 // ASCII: everything before it is complete
        $need = $byte >= 0xf0 ? 4 : ($byte >= 0xe0 ? 3 : 2);
        return $need > $back ? $length - $back : $length;
    }
    return $length;                                           // nothing to carry; //u judges what is there
}

/**
 * The canonical manifest when it is publishable: all its immutable parts are in the owner's store and its text is
 * whole UTF-8. Null otherwise. The caller holds the owner's part lock (note_parts_lock) through its commit, so GC cannot
 * run between this check and the record that names the parts; each part is also touched, so GC's grace starts again
 * for a part an earlier revision named (text reverted, an attachment re-used from a deleted note).
 */
function note_document_ready(array $cfg, string $owner, mixed $document): ?array
{
    $document = note_document_canonical($document);
    if ($document === null) { return null; }
    foreach (note_document_parts($document) as [$hash, $size]) {
        if (!is_file(note_part_file($cfg, $owner, $hash, $size))) { return null; }
    }
    if (!note_document_text_valid($cfg, $owner, $document)) { return null; }
    foreach (note_document_parts($document) as [$hash, $size]) { @touch(note_part_file($cfg, $owner, $hash, $size)); }
    return $document;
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
    note_parts_lock($cfg, $owner, fn() => note_parts_gc_locked($cfg, $owner, note_part_grace($cfg)));
}

/**
 * The part's base64, or null when it is missing OR fails the content-address check (a torn write, disk damage). A
 * damaged part is treated as missing everywhere, never as a 500: the note is refused as bad_document, the client
 * uploads the part again and note_part_put replaces the damaged file; an old client's projection shows the notice.
 */
function note_part_read(array $cfg, string $owner, string $hash, int $size): ?string
{
    $file = note_part_file($cfg, $owner, $hash, $size);
    if (!is_file($file)) { return null; }
    try {
        $data = store_read($cfg, $file)['data'] ?? null;
    } catch (Throwable) {
        return null;
    }
    $bytes = is_string($data) ? base64_decode($data, true) : false;
    if ($bytes === false || strlen($bytes) !== $size || !hash_equals($hash, hash('sha256', $bytes))) { return null; }
    return $data;
}

/** Write one verified part into $owner's store. Caller holds the part lock. False when the store is full. */
function note_part_store_locked(array $cfg, string $owner, string $hash, int $size, string $data): bool
{
    $path = note_part_file($cfg, $owner, $hash, $size);
    // An existing part is touched (a client re-offering it is about to name it, so GC's grace starts again) when it is
    // whole; a damaged one is replaced.
    if (is_file($path) && note_part_read($cfg, $owner, $hash, $size) !== null) { @touch($path); return true; }
    if (!is_file($path) && count(glob(note_parts_dir($cfg, $owner) . '/*.json') ?: []) >= note_part_cap($cfg)
        && note_parts_gc_locked($cfg, $owner, note_part_grace($cfg)) >= note_part_cap($cfg)) {
        return false;
    }
    store_write($cfg, $path, ['data' => $data]);
    return true;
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
    note_parts_lock($cfg, $owner, function () use ($cfg, $owner, $hash, $size, $data) {
        if (!account_exists($cfg, $owner)) { fail(401, 'account no longer exists'); }
        // `reason` is the machine-readable half: a client tells a full account from a too-long note by it (old clients
        // read any 413 as too long and ignore the extra field).
        if (!note_part_store_locked($cfg, $owner, $hash, $size, $data)) {
            reply(413, ['ok' => false, 'error' => 'note document storage is full', 'reason' => 'storage_full']);
        }
    });
    reply(200, ['ok' => true]);
}

/** How many parts one note_part_get may ask for: 16 × 48 KiB is under 1 MiB of base64 per reply. */
const NOTE_PARTS_PER_GET = 16;

/**
 * One part ({hash, size}: its base64, 404 when missing) or a batch ({parts: [[hash, size], …]}: base64 or null for each,
 * in order), so a first sync of a long note is a few requests, not one per 48 KiB. A shared reader must name a currently
 * visible note that actually references every part it asks for.
 */
function handle_note_part_get(array $cfg, array $in): never
{
    $viewer = require_auth($cfg);
    $batch = array_key_exists('parts', $in);
    $wanted = $batch ? $in['parts'] : [[$in['hash'] ?? null, $in['size'] ?? null]];
    if (!is_array($wanted) || !array_is_list($wanted) || $wanted === [] || count($wanted) > NOTE_PARTS_PER_GET) {
        fail(400, 'invalid note parts');
    }
    foreach ($wanted as $part) {
        if (!is_array($part) || !array_is_list($part) || count($part) !== 2 || !note_part_valid($part[0], $part[1])) {
            fail(400, 'invalid note part');
        }
    }
    $owner = $viewer;
    if (array_key_exists('partner', $in)) {
        $owner = $in['partner']; $id = $in['note'] ?? null;
        if (!is_string($owner) || !is_string($id) || !preg_match(REC_ID_RE, $id) || !share_mutual($cfg, $viewer, $owner)) {
            fail(403, 'not sharing this note');
        }
        $record = rs_view($cfg, $owner, '')->get($id);
        $named = ($record['type'] ?? null) === 'note' ? note_document_parts($record['payload']['document'] ?? null) ?? [] : [];
        if (($record['type'] ?? null) !== 'note' || !empty($record['deleted'])
            || !share_in_scope(share_sel(share_of($cfg, $owner), $viewer), 'note', $id, $record['payload'])) {
            fail(403, 'not sharing this note part');
        }
        foreach ($wanted as $part) {
            if (!in_array($part, $named, true)) { fail(403, 'not sharing this note part'); }
        }
    }
    $data = array_map(fn($part) => note_part_read($cfg, $owner, $part[0], $part[1]), $wanted);
    if ($batch) { reply(200, ['ok' => true, 'data' => $data]); }
    if ($data[0] === null) { fail(404, 'note part is missing'); }
    reply(200, ['ok' => true, 'data' => $data[0]]);
}

/** Account deletion removes parts along with the records. The upload lock excludes late arrivals. */
function note_parts_drop(array $cfg, string $owner): void
{
    $dir = note_parts_dir($cfg, $owner);
    if (!is_dir($dir)) { return; }
    note_parts_lock($cfg, $owner, function () use ($dir) {
        foreach (glob($dir . '/*.json') ?: [] as $file) {
            if (is_file($file) && !unlink($file)) { throw new RuntimeException('could not delete a note part'); }
        }
        if (is_dir($dir) && !rmdir($dir)) { throw new RuntimeException('could not remove the note parts directory'); }
    });
}

const NOTE_LEGACY_NOTICE = 'Open this note in an updated CalMind to see the full document.';

/**
 * What an old client (no note_documents) is sent for a document note: the text inline when it fits an old client's
 * record (MAX_PAYLOAD of JSON, so up to 64 KB of text and often less once escaped), with the notice appended when the
 * note has attachments; the notice alone when the text does not fit or a part is missing. Such a client can write the
 * note back: note_inline_document.
 */
function note_wire_record(array $cfg, string $owner, array $record, bool $documents): array
{
    $document = $record['type'] === 'note' ? ($record['payload']['document'] ?? null) : null;
    if ($documents || $document === null) { return $record; }
    $payload = $record['payload'];
    unset($payload['document']);
    $body = '';
    $text = note_content_parts($document['text'] ?? null, MAX_PAYLOAD);
    if ($text === null) {
        $body = NOTE_LEGACY_NOTICE;
    } else {
        foreach ($text as [$hash, $size]) {
            $part = note_part_read($cfg, $owner, $hash, $size);
            if ($part === null) { $body = NOTE_LEGACY_NOTICE; break; }
            $body .= base64_decode($part, true);
        }
        if ($body !== NOTE_LEGACY_NOTICE && !empty($document['attachments'])) { $body .= "\n\n" . NOTE_LEGACY_NOTICE; }
    }
    $payload['body'] = $body;
    $json = json_encode($payload);
    if ($json === false || strlen($json) > MAX_PAYLOAD) { $payload['body'] = NOTE_LEGACY_NOTICE; }
    return ['payload' => $payload] + $record;
}

/**
 * An old client's inline edit of a document note, as a document: its body split into parts in the owner's store and
 * the stored manifest's attachments kept. Old builds keep editing the notes a new build turned into documents (iOS
 * lags the web), instead of a refusal they misread as "too long". Null (the edit is refused, bad_document) when that
 * client was only ever sent the notice (note_wire_record): accepting its text would replace a note it never saw.
 * Caller holds the owner's part lock.
 */
function note_inline_document(array $cfg, string $owner, array $current, mixed $body): ?array
{
    $stored = note_document_canonical($current['payload']['document'] ?? null);
    if ($stored === null || !is_string($body) || !note_utf8($body)) { return null; }
    $sent = note_wire_record($cfg, $owner, $current, false)['payload']['body'];
    if ($sent === NOTE_LEGACY_NOTICE) { return null; }
    $suffix = "\n\n" . NOTE_LEGACY_NOTICE;
    if ($stored['attachments'] !== [] && str_ends_with($body, $suffix)) { $body = substr($body, 0, -strlen($suffix)); }
    $parts = [];
    foreach ($body === '' ? [] : str_split($body, NOTE_PART_BYTES) as $chunk) {
        $hash = hash('sha256', $chunk);
        if (!note_part_store_locked($cfg, $owner, $hash, strlen($chunk), base64_encode($chunk))) { return null; }
        $parts[] = $hash;
    }
    return note_document_ready($cfg, $owner, ['version' => 1, 'text' => ['bytes' => strlen($body), 'parts' => $parts],
        'attachments' => $stored['attachments']]);
}

/**
 * A partner's document edit, made publishable in the note owner's ($to) store. Called only after the write has passed
 * the note's sharing checks, with $to's part lock held. A part is accepted only when it is in the writer's own store
 * (and is copied over) or is already named by the note as stored, or by $source, the note this one was copied from, which
 * the caller has checked the writer may read: a part the owner holds for some OTHER note is never granted to a partner who
 * names its hash (then reads it through note_part_get on this note). Null when refused.
 */
function note_copy_parts_locked(array $cfg, string $from, string $to, mixed $document, ?array $current, ?array $source = null): ?array
{
    $document = note_document_canonical($document);
    if ($document === null || !account_exists($cfg, $to)) { return null; }
    $named = [];
    foreach ([$current, $source] as $note) {
        if ($note === null || !empty($note['deleted'])) { continue; }
        array_push($named, ...(note_document_parts($note['payload']['document'] ?? null) ?? []));
    }
    foreach (note_document_parts($document) as [$hash, $size]) {
        $data = note_part_read($cfg, $from, $hash, $size);
        if ($data !== null) {
            if (!note_part_store_locked($cfg, $to, $hash, $size, $data)) { return null; }
        } elseif (!in_array([$hash, $size], $named, true)) {
            return null;
        }
    }
    return note_document_ready($cfg, $to, $document);
}
