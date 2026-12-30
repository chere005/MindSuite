<?php
/**
 * Note documents through the real local API, the shared sign-in fixture and disposable storage: parts, manifests,
 * legacy projection, sharing, UTF-8 and manifest hygiene, part GC under a shrunken cap, and purge. `npm run test:server`.
 */
$root = dirname(__DIR__);
$data = sys_get_temp_dir() . '/calmind-note-documents-test-' . bin2hex(random_bytes(8));
mkdir($data, 0700);
require_once __DIR__ . '/shared-fixture.php';
require_once __DIR__ . '/fs-tools.php';
$fx = fx_shared($data . '-site');
const CAP = 12;
$socket = stream_socket_server('tcp://127.0.0.1:0');
$addr = stream_socket_get_name($socket, false);
fclose($socket);
$server = proc_open([PHP_BINARY, '-d', 'display_errors=1', '-d', 'error_reporting=E_ALL', '-S', $addr, '-t', $root . '/public'],
    [1 => ['file', PHP_OS_FAMILY === 'Windows' ? 'NUL' : '/dev/null', 'w'], 2 => ['file', $data . '/php.log', 'w']], $pipes, null,
    array_merge(getenv(), $fx['env'], ['CALMIND_DATA_DIR' => $data, 'CALMIND_PUBLIC_ACCOUNTS' => '0',
        'CALMIND_NOTE_PART_CAP' => (string) CAP, 'CALMIND_NOTE_PART_GRACE' => '0']));
register_shutdown_function(function () use ($server, $data) {
    proc_terminate($server);
    proc_close($server);
    tools_rmtree($data, $data . '-site');
});
[$host, $port] = explode(':', $addr);
for ($i = 0; $i < 100; $i++) {
    $probe = @fsockopen($host, (int) $port, $errno, $error, 0.1);
    if ($probe !== false) { fclose($probe); break; }
    usleep(20000);
}

function call_doc(string $action, array $fields, int $status = 200, ?string $token = null): array
{
    global $addr;
    $headers = "Content-Type: application/json\r\n" . ($token === null ? '' : "Authorization: Bearer $token\r\n");
    $ctx = stream_context_create(['http' => ['method' => 'POST', 'header' => $headers,
        'content' => json_encode(['action' => $action] + $fields, JSON_THROW_ON_ERROR), 'ignore_errors' => true]]);
    $raw = file_get_contents("http://$addr/api/index.php", false, $ctx);
    preg_match('#^HTTP/\S+ (\d{3})#', $http_response_header[0] ?? '', $match);
    if ((int) ($match[1] ?? 0) !== $status) { throw new RuntimeException("$action expected $status, got " . ($match[1] ?? 'no reply') . ': ' . substr((string) $raw, 0, 200)); }
    return json_decode($raw, true, flags: JSON_THROW_ON_ERROR);
}

$passed = 0;
function check_doc(bool $pass, string $description): void
{
    global $passed;
    if (!$pass) { throw new RuntimeException($description); }
    $passed++;
    echo "  ok   $description\n";
}

function upload_doc(string $bytes, string $token): array
{
    $parts = [];
    foreach (str_split($bytes, 49152) as $chunk) {
        if ($chunk === '') { break; }
        $parts[] = $hash = hash('sha256', $chunk);
        call_doc('note_part_put', ['hash' => $hash, 'size' => strlen($chunk), 'data' => base64_encode($chunk)], 200, $token);
    }
    return ['bytes' => strlen($bytes), 'parts' => $parts];
}

function account_doc(string $name): string
{
    global $fx;
    fx_account($fx['acfg'], $name, 'fixture-password');
    return call_doc('login', ['username' => $name, 'password' => 'fixture-password'])['token'];
}

function parts_on_disk(string $owner): int
{
    global $data;
    return count(glob($data . '/note-parts/' . hash('sha256', $owner) . '/*.json') ?: []);
}

echo "\nnote documents\n";
$alice = account_doc('alice');
$bob = account_doc('bob');
check_doc((call_doc('spaces', [])['note_documents'] ?? null) === 1, 'the server says it takes note documents');
// 3 bytes × 11000 + emoji: a 4-byte character lands across the 48 KiB part boundary, so UTF-8 is checked on the whole.
$long = 'ab ' . str_repeat('CalMind 📸 é', 11000);
$text = upload_doc($long, $alice);
check_doc(count($text['parts']) > 2 && preg_match('//u', substr($long, 0, 49152)) !== 1, 'the long note splits mid-character');
$image = ['name' => 'photo.jpg', 'mime' => 'image/jpeg'] + upload_doc(str_repeat("\x00\x01\x02", 100), $alice);
$document = ['version' => 1, 'text' => $text, 'attachments' => [$image]];
$note = ['type' => 'note', 'id' => 'doc-note', 'updated' => 1000, 'payload' => ['title' => 'Long note', 'body' => '', 'folderId' => 'work', 'document' => $document]];
$sync = ['note_documents' => 1, 'cursor' => 0];
$imageRequest = ['hash' => $image['parts'][0], 'size' => $image['bytes']];

call_doc('note_part_put', $imageRequest + ['data' => base64_encode('wrong')], 400, $alice);
call_doc('note_part_put', ['hash' => '../' . str_repeat('a', 61), 'size' => 3, 'data' => base64_encode('abc')], 400, $alice);
$bad = $note;
$bad['payload']['document']['text']['parts'][0] = str_repeat('0', 64);
$reply = call_doc('sync', $sync + ['changes' => [$bad]], 200, $alice);
check_doc(($reply['rejectedWhy']['doc-note'] ?? null) === 'bad_document', 'a missing part rejects the note and leaves the batch usable');
$inline = ['type' => 'note', 'id' => 'inline-note', 'updated' => 1000, 'payload' => ['title' => 'Earlier format', 'body' => 'Earlier text']];
$smuggled = $note;
$smuggled['payload']['body'] = 'a second inline copy';
$smuggled['payload']['document']['inline'] = 'text that must not ride the manifest';
$smuggled['payload']['document']['attachments'][0]['path'] = '/etc/passwd';
$reply = call_doc('sync', $sync + ['changes' => [$smuggled, $inline]], 200, $alice);
check_doc($reply['changes'][0]['payload']['document'] === $document && $reply['changes'][0]['payload']['body'] === '',
    'the stored manifest is canonical: inline body and unknown keys are stripped');
check_doc($reply['changes'][1]['payload']['body'] === 'Earlier text', 'earlier inline notes are untouched');
$restored = '';
foreach ($text['parts'] as $i => $hash) {
    $restored .= base64_decode(call_doc('note_part_get', ['hash' => $hash, 'size' => min(49152, $text['bytes'] - $i * 49152)], 200, $alice)['data'], true);
}
check_doc($restored === $long, 'long Unicode text round trips across part boundaries');

$broken = $note;
$broken['id'] = 'broken-utf8';
$broken['payload']['document'] = ['version' => 1, 'text' => upload_doc("caf\xc3", $alice), 'attachments' => []];
check_doc((call_doc('sync', $sync + ['changes' => [$broken]], 200, $alice)['rejectedWhy']['broken-utf8'] ?? null) === 'bad_document',
    'text that is not whole UTF-8 is refused');
$named = $note;
$named['id'] = 'bad-name';
$named['payload']['document'] = ['version' => 1, 'text' => upload_doc('ok', $alice), 'attachments' => [['name' => "a\x00b"] + $image]];
check_doc((call_doc('sync', $sync + ['changes' => [$named]], 200, $alice)['rejectedWhy']['bad-name'] ?? null) === 'bad_document',
    'an attachment name with a control character is refused');

$legacy = call_doc('sync', ['cursor' => 0], 200, $alice)['changes'];
$legacyDoc = array_values(array_filter($legacy, fn($r) => $r['id'] === 'doc-note'))[0]['payload'];
check_doc(isset($legacyDoc['body']) && !isset($legacyDoc['document']), 'old clients receive a readable projection');
$legacyWrite = $note;
$legacyWrite['updated']++;
unset($legacyWrite['payload']['document']);
check_doc(call_doc('sync', ['cursor' => 0, 'changes' => [$legacyWrite]], 200, $alice)['rejected'] === ['doc-note'],
    'an old client that was only sent the notice (the text is too long for it) cannot overwrite the document');

// An old build edits a small document note with a photo: accepted, stored as a document, the photo kept.
$small = $note;
$small['id'] = 'small-doc';
$small['payload']['document'] = ['version' => 1, 'text' => upload_doc('Two lines ✓', $alice), 'attachments' => [$image]];
call_doc('sync', $sync + ['changes' => [$small]], 200, $alice);
$seen = array_values(array_filter(call_doc('sync', ['cursor' => 0], 200, $alice)['changes'], fn($r) => $r['id'] === 'small-doc'))[0];
check_doc($seen['payload']['body'] === "Two lines ✓\n\n" . 'Open this note in an updated CalMind to see the full document.',
    'an old client is sent the text and the notice for a note with a photo');
$seen['updated']++;
$seen['payload']['body'] = str_replace('Two lines ✓', 'Edited on an old build 📱', $seen['payload']['body']);
check_doc(call_doc('sync', ['cursor' => 0, 'changes' => [$seen]], 200, $alice)['rejected'] === [], "an old client's edit of a document note is accepted");
$stored = array_values(array_filter(call_doc('sync', $sync, 200, $alice)['changes'], fn($r) => $r['id'] === 'small-doc'))[0]['payload'];
$storedText = $stored['document']['text'];
check_doc($stored['body'] === '' && $stored['document']['attachments'] === [$image]
    && base64_decode(call_doc('note_part_get', ['hash' => $storedText['parts'][0], 'size' => $storedText['bytes']], 200, $alice)['data'], true)
        === 'Edited on an old build 📱',
    "…stored as a document with the old client's text (the notice stripped) and the photo kept");

// A damaged part on the server is a missing part, never a 500: old clients still sync (the notice), a document sync
// refuses the note, and the next upload repairs the file.
$damaged = $note;
$damaged['id'] = 'damaged-doc';
$damagedText = upload_doc('Damaged on disk ✓', $alice);
$damaged['payload']['document'] = ['version' => 1, 'text' => $damagedText, 'attachments' => []];
call_doc('sync', $sync + ['changes' => [$damaged]], 200, $alice);
$damagedFile = $data . '/note-parts/' . hash('sha256', 'alice') . '/' . $damagedText['parts'][0] . '.' . $damagedText['bytes'] . '.json';
file_put_contents($damagedFile, '{"data":"' . base64_encode('torn write!!!!!!!!') . '"}');
$legacyAll = call_doc('sync', ['cursor' => 0], 200, $alice)['changes'];
check_doc(array_values(array_filter($legacyAll, fn($r) => $r['id'] === 'damaged-doc'))[0]['payload']['body']
    === 'Open this note in an updated CalMind to see the full document.', "a damaged part: an old client's full sync is 200, with the notice");
call_doc('note_part_get', ['hash' => $damagedText['parts'][0], 'size' => $damagedText['bytes']], 404, $alice);
$damaged['updated']++;
check_doc((call_doc('sync', $sync + ['changes' => [$damaged]], 200, $alice)['rejectedWhy']['damaged-doc'] ?? null) === 'bad_document',
    'a document sync naming a damaged part refuses that note');
upload_doc('Damaged on disk ✓', $alice);
check_doc(call_doc('sync', $sync + ['changes' => [$damaged]], 200, $alice)['rejected'] === [], 'uploading the part again repairs the file and the note syncs');

// Formatting characters (bidi overrides) in an attachment name are refused: it is a download filename.
$bidi = $note;
$bidi['id'] = 'bidi-name';
$bidi['payload']['document'] = ['version' => 1, 'text' => upload_doc('ok', $alice), 'attachments' => [['name' => "photo\u{202E}gpj.exe"] + $image]];
check_doc((call_doc('sync', $sync + ['changes' => [$bidi]], 200, $alice)['rejectedWhy']['bidi-name'] ?? null) === 'bad_document',
    'an attachment name with a bidi override is refused');

// The GC/commit race: sync holds the owner's part lock (which GC needs) through its commit. Held here, a sync waits.
$lockFile = $data . '/.note-parts-' . hash('sha256', 'alice') . '.lock';
$lock = fopen($lockFile, 'c');
flock($lock, LOCK_EX);
$client = stream_socket_client("tcp://$addr");
$payload = json_encode(['action' => 'sync', 'note_documents' => 1, 'cursor' => 0, 'changes' => [$damaged]]);
fwrite($client, "POST /api/index.php HTTP/1.0\r\nHost: $addr\r\nContent-Type: application/json\r\nAuthorization: Bearer $alice\r\nContent-Length: "
    . strlen($payload) . "\r\n\r\n" . $payload);
$read = [$client]; $none = null;
check_doc(stream_select($read, $none, $none, 0, 600000) === 0, 'a sync waits for the note part lock that GC runs under');
flock($lock, LOCK_UN);
fclose($lock);
stream_set_timeout($client, 10);
check_doc(str_contains(stream_get_contents($client), '200 OK'), '…and completes once it is free');
// And the parts a sync accepts are touched, so GC's grace (an hour in production) starts again for them.
touch($damagedFile, time() - 7200);
clearstatcache();
$damaged['updated']++;
call_doc('sync', $sync + ['changes' => [$damaged]], 200, $alice);
clearstatcache();
check_doc(filemtime($damagedFile) >= time() - 5, 'a part a sync accepts is touched');

// Batched part reads: one request for several parts, null for a missing one.
$batch = call_doc('note_part_get', ['parts' => [[$text['parts'][0], 49152], [str_repeat('0', 64), 3], [$image['parts'][0], $image['bytes']]]], 200, $alice)['data'];
check_doc(base64_decode($batch[0], true) === substr($long, 0, 49152) && $batch[1] === null
    && base64_decode($batch[2], true) === str_repeat("\x00\x01\x02", 100), 'a batched part read returns each part, null when missing');
call_doc('note_part_get', ['parts' => array_fill(0, 17, [$image['parts'][0], $image['bytes']])], 400, $alice);

// A delete whose manifest the server cannot vouch for (its parts collected, or an old client's) is still a delete.
$gone = $note;
$gone['id'] = 'gone-parts';
call_doc('sync', $sync + ['changes' => [$gone]], 200, $alice);
$gone['updated']++;
$gone['deleted'] = true;
$gone['payload']['document']['text'] = ['bytes' => 3, 'parts' => [str_repeat('0', 64)]];
check_doc(call_doc('sync', $sync + ['changes' => [$gone]], 200, $alice)['rejected'] === [],
    'a tombstone naming missing parts is accepted, not wedged');
$oldDel = $note;
$oldDel['id'] = 'old-delete';
call_doc('sync', $sync + ['changes' => [$oldDel]], 200, $alice);
$oldDel['updated']++;
$oldDel['deleted'] = true;
unset($oldDel['payload']['document']);
$after = call_doc('sync', ['cursor' => 0, 'changes' => [$oldDel]], 200, $alice);
$stored = array_values(array_filter($after['changes'], fn($r) => $r['id'] === 'old-delete'))[0];
check_doc($after['rejected'] === [] && !empty($stored['deleted']), 'an old client can delete a document note');

call_doc('note_part_get', $imageRequest, 404, $bob);
call_doc('note_part_get', $imageRequest + ['partner' => 'alice', 'note' => 'doc-note'], 403, $bob);
$share = fn($partner) => ['type' => 'share', 'id' => 'share', 'updated' => 1000,
    'payload' => ['partners' => [$partner], 'notefolders' => ['work']]];
call_doc('sync', $sync + ['changes' => [$share('bob')]], 200, $alice);
call_doc('sync', $sync + ['changes' => [$share('alice')]], 200, $bob);
check_doc(base64_decode(call_doc('note_part_get', $imageRequest + ['partner' => 'alice', 'note' => 'doc-note'], 200, $bob)['data'], true)
    === str_repeat("\x00\x01\x02", 100), 'a mutually shared note grants access to its own attachment');
call_doc('note_part_get', $imageRequest + ['partner' => 'alice', 'note' => 'inline-note'], 403, $bob);
call_doc('note_part_get', ['parts' => [[$image['parts'][0], $image['bytes']], [$text['parts'][0], 49152]], 'partner' => 'alice', 'note' => 'doc-note'], 200, $bob);
call_doc('note_part_get', ['parts' => [[$image['parts'][0], $image['bytes']], [$storedText['parts'][0], $storedText['bytes']]],
    'partner' => 'alice', 'note' => 'doc-note'], 403, $bob);
// A partner cannot claim a part the owner holds for another note by naming its hash in a shared note's manifest.
$private = ['type' => 'note', 'id' => 'private-note', 'updated' => 1000, 'payload' => ['title' => 'Private', 'body' => '', 'folderId' => 'home',
    'document' => ['version' => 1, 'text' => upload_doc('Private text ✓', $alice), 'attachments' => [['name' => 'secret.png', 'mime' => 'image/png'] + upload_doc('secret bytes', $alice)]]]];
call_doc('sync', $sync + ['changes' => [$private]], 200, $alice);
$secret = $private['payload']['document']['attachments'][0];
$claim = $note;
$claim['updated'] += 5;
$claim['payload']['document']['attachments'] = [$image, $secret];
call_doc('shared_put', ['partner' => 'alice', 'record' => $claim, 'note_documents' => 1], 409, $bob);
call_doc('note_part_get', ['hash' => $secret['parts'][0], 'size' => $secret['bytes'], 'partner' => 'alice', 'note' => 'doc-note'], 403, $bob);
check_doc(true, "a partner naming a hash the owner holds for an unshared note is refused (409) and cannot read it (403)");
$pulled = call_doc('shared_pull', ['note_documents' => 1], 200, $bob)['records'];
check_doc((array_values(array_filter($pulled, fn($r) => $r['id'] === 'doc-note'))[0]['payload']['document'] ?? null) === $document,
    'the shared preview carries the manifest');
$edit = $note;
$edit['updated']++;
$edit['payload']['body'] = 'inline copy from a partner';
$edit['payload']['document']['text'] = upload_doc('Changed by a partner', $bob);
call_doc('shared_put', ['partner' => 'alice', 'record' => ['seen' => array_column($pulled, 'seen', 'id')['doc-note']] + $edit, 'note_documents' => 1], 200, $bob);
call_doc('shared_put', ['partner' => 'alice', 'record' => $edit], 409, $bob);
$newText = $edit['payload']['document']['text'];
check_doc(base64_decode(call_doc('note_part_get', ['hash' => $newText['parts'][0], 'size' => $newText['bytes']], 200, $alice)['data'], true)
    === 'Changed by a partner', 'a permitted shared edit copies immutable content to the note owner');
$stored = array_values(array_filter(call_doc('sync', $sync, 200, $alice)['changes'], fn($r) => $r['id'] === 'doc-note'))[0]['payload'];
check_doc($stored['body'] === '', 'a shared edit is stored without its inline body');
// The note's other version, sent before the note is written over, names an image only that note's owner holds.
$copy = ['id' => 'doc-copy', 'updated' => $edit['updated'] + 1] + $edit;
$copy['payload']['title'] = 'Kept beside it';
$put = fn(array $r, array $more, int $status) => call_doc('shared_put', ['partner' => 'alice', 'record' => $r, 'note_documents' => 1, 'base' => 0] + $more, $status, $bob);
$put($copy, [], 409);
$put($copy, ['copy_of' => 'private-note'], 409);
$stolen = $copy;
$stolen['payload']['document']['attachments'] = [$image, $secret];
$put($stolen, ['copy_of' => 'private-note'], 409);
$put($stolen, ['copy_of' => 'doc-note'], 409);
check_doc(true, 'a copy may not name parts of a note its writer cannot read, nor any without saying which note it is of');
$put($copy, ['copy_of' => 'doc-note'], 200);
check_doc(base64_decode(call_doc('note_part_get', $imageRequest + ['partner' => 'alice', 'note' => 'doc-copy'], 200, $bob)['data'], true)
    === str_repeat("\x00\x01\x02", 100), 'a copy of a shared note keeps its attachment');
// A write made on a version the owner has changed since: what is stored comes back, as a document or, to an old app, as text.
$reply = $put(['updated' => $edit['updated'] + 5] + $note, ['base' => $note['updated']], 200);
check_doc(($reply['unseen'] ?? null) === ['doc-note'] && $reply['changes'][0]['payload']['document']['text'] === $newText, 'an unseen document note comes back with its manifest');
$plain = $note;
$plain['updated'] += 9;
$plain['payload']['body'] = 'typed in an old app';
unset($plain['payload']['document']);
$reply = call_doc('shared_put', ['partner' => 'alice', 'record' => $plain, 'base' => $note['updated']], 200, $bob);
check_doc(str_starts_with($reply['changes'][0]['payload']['body'], 'Changed by a partner') && !isset($reply['changes'][0]['payload']['document']), 'and as text without note_documents');
$sharedGone = $edit;
$sharedGone['updated']++;
$sharedGone['deleted'] = true;
$sharedGone['payload']['document']['text'] = ['bytes' => 3, 'parts' => [str_repeat('0', 64)]];
call_doc('shared_put', ['partner' => 'alice', 'record' => $sharedGone, 'note_documents' => 1], 200, $bob);
$stored = array_values(array_filter(call_doc('sync', $sync, 200, $alice)['changes'], fn($r) => $r['id'] === 'doc-note'))[0];
check_doc(!empty($stored['deleted']) && !isset($stored['payload']['document']), "a partner's delete naming missing parts is accepted, without a manifest");

// An app from before `merges` writes over a revision it has not pulled (lib/keep.php): that one is kept beside it with its
// text and its image, and collection leaves both. As a document, and as the inline text of a still older build.
$old = ['type' => 'note', 'id' => 'old-doc', 'updated' => 3000, 'payload' => ['title' => 'Trip', 'body' => '', 'folderId' => 'work',
    'document' => ['version' => 1, 'text' => upload_doc('Pack.', $alice), 'attachments' => [$image]]]];
$rev = function (int $by, string $text) use ($old, $alice) {
    $r = $old; $r['updated'] += $by; $r['payload']['document']['text'] = upload_doc($text, $alice);
    return $r;
};
$typed = $old; $typed['updated'] += 30; $typed['payload']['body'] = 'Typed inline.'; unset($typed['payload']['document']);
$same = fn() => array_replace_recursive($rev(2, 'Pack the tent.'), ['payload' => ['ord' => 'W']]);
// Each write's text is uploaded only when it goes: a part nothing names yet is collected at once here.
foreach ([[fn() => $rev(20, 'Buy tickets.'), ['note_documents' => 1], ['Buy tickets.', 'Pack the tent.']], [fn() => $typed, [], ['Pack the tent.', 'Typed inline.']], [$same, ['note_documents' => 1], ['Pack the tent.']]] as $n => [$write, $as, $want]) {
    $id = "old-doc-$n";
    $at = call_doc('sync', $sync + ['changes' => [['id' => $id] + $old]], 200, $alice)['cursor'];
    call_doc('sync', ['note_documents' => 1, 'merges' => 1, 'cursor' => $at, 'changes' => [['id' => $id] + $rev(1, 'Pack the tent.')]], 200, $alice);
    call_doc('sync', $as + ['cursor' => $at, 'changes' => [['id' => $id] + $write()]], 200, $alice);
    $kept = array_values(array_filter(call_doc('sync', $sync, 200, $alice)['changes'], fn($r) => empty($r['deleted']) && str_starts_with($r['payload']['title'] ?? '', 'Trip')));
    $said = array_map(fn($r) => implode('', array_map(fn($p) => base64_decode(call_doc('note_part_get', ['hash' => $p, 'size' => $r['payload']['document']['text']['bytes']], 200, $alice)['data']),
        $r['payload']['document']['text']['parts'])), $kept);
    sort($said);
    check_doc($said === $want, "an older app over an unseen revision: " . json_encode($said));
    foreach ($kept as $r) { check_doc(($r['payload']['document']['attachments'][0]['parts'] ?? null) === $image['parts'], 'with the image'); }
    call_doc('sync', $sync + ['changes' => array_map(fn($r) => ['updated' => $r['updated'] + 1, 'deleted' => true] + $r, $kept)], 200, $alice);
}

// A partner's revisions are collected on the owner's account too (GC after a shared edit), not left to fill the cap.
$sharedRev = ['type' => 'note', 'id' => 'shared-rev', 'updated' => 2000, 'payload' => ['title' => 'Shared revisions', 'body' => '', 'folderId' => 'work',
    'document' => ['version' => 1, 'text' => upload_doc('rev start', $alice), 'attachments' => []]]];
call_doc('sync', $sync + ['changes' => [$sharedRev]], 200, $alice);
$most = 0;
for ($i = 0; $i < CAP + 2; $i++) {
    $sharedRev['updated']++;
    $sharedRev['payload']['document']['text'] = upload_doc("partner revision $i", $bob);
    call_doc('shared_put', ['partner' => 'alice', 'record' => $sharedRev, 'note_documents' => 1], 200, $bob);
    $most = max($most, parts_on_disk('alice'));
}
check_doc($most < intdiv(CAP * 3, 4), "a partner's old revisions are collected on the owner's account (at most $most parts)");

// GC: the cap is CAP parts and grace is 0. Alice's live notes name 1 text part + the image; the long note's old
// revision (3 parts) and the refused notes' uploads are garbage, so revisions keep fitting instead of wedging.
$revision = $edit;
for ($i = 0; $i < CAP + 4; $i++) {
    $revision['updated']++;
    $revision['payload']['document']['text'] = upload_doc("Revision $i ✓", $alice);
    $reply = call_doc('sync', $sync + ['changes' => [$revision]], 200, $alice);
    if ($reply['rejected'] !== []) { throw new RuntimeException("revision $i refused"); }
}
check_doc(parts_on_disk('alice') <= CAP, 'old revisions are collected, so the cap never wedges sync (' . parts_on_disk('alice') . ' parts)');
check_doc(base64_decode(call_doc('note_part_get', ['hash' => $revision['payload']['document']['text']['parts'][0],
    'size' => $revision['payload']['document']['text']['bytes']], 200, $alice)['data'], true) === 'Revision ' . (CAP + 3) . ' ✓',
    'the live revision survives collection');
call_doc('note_part_get', $imageRequest, 200, $alice);
// Fill the cap with parts live notes name; then the next upload is refused rather than evicting live content.
for ($i = 0; parts_on_disk('alice') < CAP; $i++) {
    $filler = ['type' => 'note', 'id' => "filler-$i", 'updated' => 1000,
        'payload' => ['title' => 'f', 'body' => '', 'folderId' => 'work', 'document' => ['version' => 1, 'text' => upload_doc("filler $i", $alice), 'attachments' => []]]];
    call_doc('sync', $sync + ['changes' => [$filler]], 200, $alice);
}
$full = call_doc('note_part_put', ['hash' => hash('sha256', 'over'), 'size' => 4, 'data' => base64_encode('over')], 413, $alice);
check_doc(parts_on_disk('alice') === CAP, 'a cap full of live parts refuses the upload (413) and evicts nothing');
check_doc(($full['reason'] ?? null) === 'storage_full' && $full['ok'] === false && $full['error'] === 'note document storage is full',
    'a full part store says so by reason (storage_full), so the app does not call the note too long');

// Purge in its own process: the site library this one loaded declares the same helpers as CalMind's lib.
$purge = 'require ' . var_export($root . '/lib/app.php', true) . '; purge_account_data(["data_dir" => ' . var_export($data, true) . '], "alice", "");';
// An argv array, no shell: cmd.exe would strip the code's double quotes.
$purgeProc = proc_open([PHP_BINARY, '-r', $purge], [1 => ['pipe', 'w'], 2 => ['redirect', 1]], $purgePipes);
$purgeOut = trim((string) stream_get_contents($purgePipes[1]));
fclose($purgePipes[1]);
$purgeStatus = proc_close($purgeProc);
check_doc($purgeStatus === 0, 'account purge runs (' . preg_replace('/\s+/', ' ', $purgeOut) . ')');
check_doc(!is_dir($data . '/note-parts/' . hash('sha256', 'alice')), 'deleting an account purges its note parts');
echo "  $passed passed\n";
