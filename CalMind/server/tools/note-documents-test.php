<?php
/**
 * Note documents through the real local API, the shared sign-in fixture and disposable storage: parts, manifests,
 * legacy projection, sharing, UTF-8 and manifest hygiene, part GC under a shrunken cap, and purge. `npm run test:server`.
 */
$root = dirname(__DIR__);
$data = sys_get_temp_dir() . '/calmind-note-documents-test-' . bin2hex(random_bytes(8));
mkdir($data, 0700);
require_once __DIR__ . '/shared-fixture.php';
$fx = fx_shared($data . '-site');
const CAP = 12;
$socket = stream_socket_server('tcp://127.0.0.1:0');
$addr = stream_socket_get_name($socket, false);
fclose($socket);
$server = proc_open([PHP_BINARY, '-d', 'display_errors=1', '-d', 'error_reporting=E_ALL', '-S', $addr, '-t', $root . '/public'],
    [1 => ['file', '/dev/null', 'w'], 2 => ['file', $data . '/php.log', 'w']], $pipes, null,
    array_merge(getenv(), $fx['env'], ['CALMIND_DATA_DIR' => $data, 'CALMIND_PUBLIC_ACCOUNTS' => '0',
        'CALMIND_NOTE_PART_CAP' => (string) CAP, 'CALMIND_NOTE_PART_GRACE' => '0']));
register_shutdown_function(function () use ($server, $data) {
    proc_terminate($server);
    proc_close($server);
    exec('rm -rf ' . escapeshellarg($data) . ' ' . escapeshellarg($data . '-site'));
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
check_doc(call_doc('sync', ['cursor' => 0, 'changes' => [$legacyWrite]], 200, $alice)['rejected'] === ['doc-note'], 'an old client cannot overwrite a document');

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
$pulled = call_doc('shared_pull', ['note_documents' => 1], 200, $bob)['records'];
check_doc((array_values(array_filter($pulled, fn($r) => $r['id'] === 'doc-note'))[0]['payload']['document'] ?? null) === $document,
    'the shared preview carries the manifest');
$edit = $note;
$edit['updated']++;
$edit['payload']['body'] = 'inline copy from a partner';
$edit['payload']['document']['text'] = upload_doc('Changed by a partner', $bob);
call_doc('shared_put', ['partner' => 'alice', 'record' => $edit, 'note_documents' => 1], 200, $bob);
call_doc('shared_put', ['partner' => 'alice', 'record' => $edit], 409, $bob);
$newText = $edit['payload']['document']['text'];
check_doc(base64_decode(call_doc('note_part_get', ['hash' => $newText['parts'][0], 'size' => $newText['bytes']], 200, $alice)['data'], true)
    === 'Changed by a partner', 'a permitted shared edit copies immutable content to the note owner');
$stored = array_values(array_filter(call_doc('sync', $sync, 200, $alice)['changes'], fn($r) => $r['id'] === 'doc-note'))[0]['payload'];
check_doc($stored['body'] === '', 'a shared edit is stored without its inline body');
$sharedGone = $edit;
$sharedGone['updated']++;
$sharedGone['deleted'] = true;
$sharedGone['payload']['document']['text'] = ['bytes' => 3, 'parts' => [str_repeat('0', 64)]];
call_doc('shared_put', ['partner' => 'alice', 'record' => $sharedGone, 'note_documents' => 1], 200, $bob);
$stored = array_values(array_filter(call_doc('sync', $sync, 200, $alice)['changes'], fn($r) => $r['id'] === 'doc-note'))[0];
check_doc(!empty($stored['deleted']) && !isset($stored['payload']['document']), "a partner's delete naming missing parts is accepted, without a manifest");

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
call_doc('note_part_put', ['hash' => hash('sha256', 'over'), 'size' => 4, 'data' => base64_encode('over')], 413, $alice);
check_doc(parts_on_disk('alice') === CAP, 'a cap full of live parts refuses the upload (413) and evicts nothing');

// Purge in its own process: the site library this one loaded declares the same helpers as CalMind's lib.
$purge = 'require ' . var_export($root . '/lib/app.php', true) . '; purge_account_data(["data_dir" => ' . var_export($data, true) . '], "alice", "");';
exec(escapeshellarg(PHP_BINARY) . ' -r ' . escapeshellarg($purge) . ' 2>&1', $purgeOut, $purgeStatus);
check_doc($purgeStatus === 0, 'account purge runs (' . implode(' ', $purgeOut) . ')');
check_doc(!is_dir($data . '/note-parts/' . hash('sha256', 'alice')), 'deleting an account purges its note parts');
echo "  $passed passed\n";
