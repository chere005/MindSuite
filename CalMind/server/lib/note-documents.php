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

/** Validate the complete manifest without trusting any supplied path, MIME, or size. */
function note_document_parts(mixed $document): ?array
{
    if (!is_array($document) || ($document['version'] ?? null) !== 1
        || !is_array($document['attachments'] ?? null) || !array_is_list($document['attachments'])
        || count($document['attachments']) > NOTE_MAX_ATTACHMENTS) { return null; }
    $parts = note_content_parts($document['text'] ?? null, NOTE_DOCUMENT_BYTES);
    if ($parts === null) { return null; }
    $total = $document['text']['bytes'];
    foreach ($document['attachments'] as $attachment) {
        $asset = note_content_parts($attachment, NOTE_ATTACHMENT_BYTES);
        if ($asset === null || $asset === [] || !is_string($attachment['name'] ?? null)
            || $attachment['name'] === '' || strlen($attachment['name']) > 255
            || !is_string($attachment['mime'] ?? null)
            || !in_array($attachment['mime'], ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf', 'text/plain'], true)) { return null; }
        $total += $attachment['bytes'];
        if ($total > NOTE_DOCUMENT_BYTES) { return null; }
        array_push($parts, ...$asset);
    }
    return $parts;
}

/** A manifest is publishable only once all its immutable parts are in the owner's store. */
function note_document_ready(array $cfg, string $owner, mixed $document): bool
{
    $parts = note_document_parts($document);
    if ($parts === null) { return false; }
    foreach ($parts as [$hash, $size]) {
        if (!is_file(note_part_file($cfg, $owner, $hash, $size))) { return false; }
    }
    return true;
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
        if (is_file($path)) { return; }
        if (count(glob($dir . '/*.json') ?: []) >= NOTE_MAX_ACCOUNT_PARTS) { fail(413, 'note document storage is full'); }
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

/** Called only after the write has passed the note's existing sharing checks. */
function note_copy_parts(array $cfg, string $from, string $to, mixed $document): bool
{
    $parts = note_document_parts($document);
    if ($parts === null) { return false; }
    return with_lock($cfg, 'note-parts-' . hash('sha256', $to), function () use ($cfg, $from, $to, $parts) {
        if (!account_exists($cfg, $to)) { return false; }
        $remaining = NOTE_MAX_ACCOUNT_PARTS - count(glob(note_parts_dir($cfg, $to) . '/*.json') ?: []);
        foreach ($parts as [$hash, $size]) {
            $path = note_part_file($cfg, $to, $hash, $size);
            if (is_file($path)) { continue; }
            $data = note_part_read($cfg, $from, $hash, $size);
            if ($data === null || $remaining <= 0) { return false; }
            store_write($cfg, $path, ['data' => $data]);
            $remaining--;
        }
        return true;
    });
}
