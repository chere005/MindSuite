<?php
/** Note document round trip through the real local API and disposable storage. */
$root = dirname(__DIR__);
$data = sys_get_temp_dir() . '/calmind-note-documents-test-' . bin2hex(random_bytes(8));
mkdir($data, 0700);
$socket = stream_socket_server('tcp://127.0.0.1:0');
$addr = stream_socket_get_name($socket, false);
fclose($socket);
$server = proc_open([PHP_BINARY, '-S', $addr, '-t', $root . '/public'],
    [1 => ['file', '/dev/null', 'w'], 2 => ['file', $data . '/php.log', 'w']], $pipes, null,
    array_merge(getenv(), ['CALMIND_DATA_DIR' => $data, 'CALMIND_PUBLIC_ACCOUNTS' => '0', 'CALMIND_SITE_LIB' => '']));
register_shutdown_function(function () use ($server, $data) {
    proc_terminate($server);
    proc_close($server);
    $files = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($data, FilesystemIterator::SKIP_DOTS), RecursiveIteratorIterator::CHILD_FIRST);
    foreach ($files as $file) { if ($file->isDir()) { rmdir($file->getPathname()); } else { unlink($file->getPathname()); } }
    rmdir($data);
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
    if ((int) ($match[1] ?? 0) !== $status) { throw new RuntimeException("$action expected $status, got " . ($match[1] ?? 'no reply')); }
    return json_decode($raw, true, flags: JSON_THROW_ON_ERROR);
}

function check_doc(bool $pass, string $description): void
{
    if (!$pass) { throw new RuntimeException($description); }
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

$alice = call_doc('signup', ['username' => 'alice', 'email' => 'alice@example.invalid', 'password' => 'fixture-password'])['token'];
$bob = call_doc('signup', ['username' => 'bob', 'email' => 'bob@example.invalid', 'password' => 'fixture-password'])['token'];
$long = str_repeat('CalMind 📸 é', 11000);
$text = upload_doc($long, $alice);
$image = upload_doc(str_repeat("\x00\x01\x02", 100), $alice) + ['name' => 'photo.jpg', 'mime' => 'image/jpeg'];
$document = ['version' => 1, 'text' => $text, 'attachments' => [$image]];
$note = ['type' => 'note', 'id' => 'doc-note', 'updated' => 1000, 'payload' => ['title' => 'Long note', 'body' => '', 'folderId' => 'work', 'document' => $document]];
$sync = ['note_documents' => 1, 'cursor' => 0];
$imageRequest = ['hash' => $image['parts'][0], 'size' => $image['bytes']];

call_doc('note_part_put', $imageRequest + ['data' => base64_encode('wrong')], 400, $alice);
$bad = $note;
$bad['payload']['document']['text']['parts'][0] = str_repeat('0', 64);
$reply = call_doc('sync', $sync + ['changes' => [$bad]], 200, $alice);
check_doc(($reply['rejectedWhy']['doc-note'] ?? null) === 'bad_document', 'a missing part rejects the note and leaves the batch usable');
$inline = ['type' => 'note', 'id' => 'inline-note', 'updated' => 1000, 'payload' => ['title' => 'Earlier format', 'body' => 'Earlier text']];
$reply = call_doc('sync', $sync + ['changes' => [$note, $inline]], 200, $alice);
check_doc($reply['changes'][0]['payload']['document'] === $document && $reply['changes'][0]['payload']['body'] === '', 'sync carries the manifest and preserves earlier inline notes');
$restored = '';
foreach ($text['parts'] as $i => $hash) {
    $restored .= base64_decode(call_doc('note_part_get', ['hash' => $hash, 'size' => min(49152, $text['bytes'] - $i * 49152)], 200, $alice)['data'], true);
}
check_doc($restored === $long, 'long Unicode text round trips across part boundaries');
$legacy = call_doc('sync', ['cursor' => 0], 200, $alice)['changes'][0]['payload'];
check_doc(isset($legacy['body']) && !isset($legacy['document']), 'old clients receive a readable projection');
$legacyWrite = $note;
$legacyWrite['updated']++;
unset($legacyWrite['payload']['document']);
check_doc(call_doc('sync', ['cursor' => 0, 'changes' => [$legacyWrite]], 200, $alice)['rejected'] === ['doc-note'], 'an old client cannot overwrite a document');
call_doc('note_part_get', $imageRequest, 404, $bob);
call_doc('note_part_get', $imageRequest + ['partner' => 'alice', 'note' => 'doc-note'], 403, $bob);
$share = fn($partner) => ['type' => 'share', 'id' => 'share', 'updated' => 1000,
    'payload' => ['partners' => [$partner], 'notefolders' => ['work']]];
call_doc('sync', $sync + ['changes' => [$share('bob')]], 200, $alice);
call_doc('sync', $sync + ['changes' => [$share('alice')]], 200, $bob);
check_doc(base64_decode(call_doc('note_part_get', $imageRequest + ['partner' => 'alice', 'note' => 'doc-note'], 200, $bob)['data'], true)
    === str_repeat("\x00\x01\x02", 100), 'a mutually shared note grants access to its own attachment');
call_doc('note_part_get', $imageRequest + ['partner' => 'alice', 'note' => 'inline-note'], 403, $bob);
$edit = $note;
$edit['updated']++;
$edit['payload']['document']['text'] = upload_doc('Changed by a partner', $bob);
call_doc('shared_put', ['partner' => 'alice', 'record' => $edit, 'note_documents' => 1], 200, $bob);
$newText = $edit['payload']['document']['text'];
check_doc(base64_decode(call_doc('note_part_get', ['hash' => $newText['parts'][0], 'size' => $newText['bytes']], 200, $alice)['data'], true)
    === 'Changed by a partner', 'a permitted shared edit copies immutable content to the note owner');
call_doc('delete_account', [], 200, $alice);
check_doc(!is_dir($data . '/note-parts/' . hash('sha256', 'alice')), 'deleting an account purges its note parts');
