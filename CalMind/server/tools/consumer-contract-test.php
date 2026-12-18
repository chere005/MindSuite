<?php
/**
 * The on-disk contract a READ-ONLY consumer of CalMind's store relies on
 * (PlanMind reads it as a file: PlanMind/server/lib/planner_calmind.php).
 * docs/consumer-contract.md is the prose; tools/fixtures/consumer-store/ is
 * the frozen store. A red test here means a change that breaks every consumer:
 * keep the format, or change the consumers first, on the owner's word.
 *
 *   php server/tools/consumer-contract-test.php
 */

$root = dirname(__DIR__);
require_once $root . '/lib/store.php';
require_once $root . '/lib/records.php';
require_once __DIR__ . '/fs-tools.php';

$fixture = __DIR__ . '/fixtures/consumer-store';
$pass = 0; $fail = 0;
function t(string $label, callable $fn): void
{
    global $pass, $fail;
    try { $fn(); $pass++; echo "  \033[32m✓\033[0m $label\n"; }
    catch (Throwable $e) { $fail++; echo "  \033[31m✗ $label — {$e->getMessage()}\033[0m\n"; }
}
function ok($cond, string $why): void { if (!$cond) { throw new RuntimeException($why); } }
function eq($want, $got, string $why = ''): void
{
    if ($want !== $got) { throw new RuntimeException("$why: expected " . var_export($want, true) . ", got " . var_export($got, true)); }
}

/** What a consumer does, written independently of store.php: ENC1: + base64(IV16 + AES-256-CBC), key = sha256(trim(.datakey)). */
function consumer_read(string $dir, string $user): array
{
    $raw = (string) file_get_contents($dir . '/records-' . $user . '.json');
    if (!str_starts_with($raw, 'ENC1:')) { throw new RuntimeException('no ENC1: prefix'); }
    $bin = base64_decode(substr($raw, 5), true);
    if ($bin === false || strlen($bin) <= 16) { throw new RuntimeException('not base64 of IV + ciphertext'); }
    $key = hash('sha256', trim((string) file_get_contents($dir . '/.datakey')), true);
    $json = openssl_decrypt(substr($bin, 16), 'aes-256-cbc', $key, OPENSSL_RAW_DATA, substr($bin, 0, 16));
    if ($json === false) { throw new RuntimeException('will not decrypt'); }
    $db = json_decode($json, true);
    if (!is_array($db)) { throw new RuntimeException('not JSON'); }
    return $db;
}

$expected = json_decode((string) file_get_contents($fixture . '/expected.json'), true);

echo "\n\033[1mconsumer contract: the frozen store\033[0m\n";
t('the fixture decodes, the consumer\'s way, to expected.json', function () use ($fixture, $expected) {
    ok(is_array($expected) && isset($expected['recs']), 'expected.json is a store');
    eq($expected, consumer_read($fixture, 'sample'), 'decoded');
});
t('CalMind\'s own read path reads the frozen store to the same records', function () use ($fixture, $expected) {
    $cfg = ['data_dir' => $fixture, 'storage' => 'json'];
    eq($expected, store_read($cfg, records_file($cfg, 'sample')), 'store_read');
    $view = rs_view($cfg, 'sample', '');
    eq($expected['recs'], $view->all(), 'rs_view all()');
    eq($expected['seq'], $view->seq(), 'seq');
});
t('the file is records-<user>.json in the data dir', function () {
    eq('/d/records-sample.json', records_file(['data_dir' => '/d'], 'sample'), 'name');
});
t('the default storage is the JSON file (a consumer reads files)', function () {
    $was = getenv('CALMIND_STORAGE');
    putenv('CALMIND_STORAGE');
    try {
        eq('json', rs_driver([]), 'no config, no env');
    } finally {
        if ($was !== false) { putenv('CALMIND_STORAGE=' . $was); }
    }
    $cfg = is_file(dirname(__DIR__) . '/lib/config.php') ? require dirname(__DIR__) . '/lib/config.php' : [];
    ok(!isset($cfg['storage']) || $cfg['storage'] === 'json', 'lib/config.php keeps the JSON store');
});

echo "\n\033[1mconsumer contract: the shape\033[0m\n";
t('{seq, recs: {id: {id, type, updated, deleted, payload, seq}}}', function () use ($expected) {
    eq(['seq', 'recs'], array_keys($expected), 'top level');
    foreach ($expected['recs'] as $id => $rec) {
        $keys = array_keys($rec);
        sort($keys);
        eq(['deleted', 'id', 'payload', 'seq', 'type', 'updated'], $keys, "keys of $id");
        eq($id, $rec['id'], 'keyed by id');
    }
});
t('reminder, folder, prefs_calendar and share payloads carry the fields a consumer reads', function () use ($expected) {
    $live = array_filter($expected['recs'], fn($r) => !$r['deleted']);
    $need = [
        'reminder' => ['text', 'due', 'time', 'done', 'repeat', 'folderId', 'sectionId', 'indent', 'ord'],
        'folder' => ['name', 'color', 'ord', 'app'],
        'calendar' => ['name', 'color', 'ord'],
        'event' => ['text', 'date', 'time', 'repeat', 'calendarId', 'ord'],
        'share' => ['partners', 'calendars', 'folders', 'notefolders'],
    ];
    $seen = [];
    foreach ($live as $id => $rec) {
        foreach ($need[$rec['type']] ?? [] as $f) { ok(array_key_exists($f, $rec['payload']), "$id ({$rec['type']}) has $f"); }
        $seen[$rec['type']] = true;
    }
    foreach (array_keys($need) as $type) { ok(isset($seen[$type]), "the fixture holds a $type"); }
    eq('pref', $expected['recs']['prefs_calendar']['type'] ?? null, 'prefs_calendar is the pref record');
    ok(is_array($expected['recs']['prefs_calendar']['payload']['folderModes'] ?? null), 'its folderModes is a map');
    eq('share', $expected['recs']['share']['type'] ?? null, 'share is the share record');
    ok(is_array($expected['recs']['share']['payload']['sel']['partner'] ?? null), 'per-partner sel');
});

echo "\n\033[1mconsumer contract: a store CalMind writes today\033[0m\n";
t('written through CalMind\'s real write path, it has the frozen shape and bytes decode the consumer\'s way', function () use ($fixture, $expected) {
    $dir = sys_get_temp_dir() . '/calmind-consumer-contract-' . getmypid();
    @mkdir($dir, 0700, true);
    try {
        copy($fixture . '/.datakey', $dir . '/.datakey');
        $cfg = ['data_dir' => $dir, 'storage' => 'json'];
        rs_tx($cfg, 'sample', '', function ($rs) use ($expected) {
            foreach ($expected['recs'] as $rec) { unset($rec['seq']); $rs->put($rec); }
        });
        eq($expected, consumer_read($dir, 'sample'), 'a fresh store matches the frozen one');
    } finally {
        tools_rmtree($dir);
    }
});

echo "\n────────────────────────────────\n$pass passed, $fail failed\n";
exit($fail === 0 ? 0 : 1);
