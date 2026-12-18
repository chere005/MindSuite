<?php
declare(strict_types=1);
// CalMind consumer contract: the store PlanMind reads is CalMind's frozen one (server/tools/fixtures/calmind-store/, a byte copy
// of CalMind/server/tools/fixtures/consumer-store/ kept by tools/shared-files.json; CalMind/docs/consumer-contract.md). A red run
// here means CalMind changed what a consumer may rely on, or PlanMind stopped reading it: fix the reader, never CalMind.
// Fail closed: a store that exists but will not read is an error, never an empty day.
use function PlanMind\{calmind_events, calmind_folder_modes, calmind_records, calmind_share};

$fixture = __DIR__ . '/../fixtures/calmind-store';
foreach (['records-sample.json', '.datakey', 'expected.json'] as $f) { check(is_file("$fixture/$f"), "the frozen CalMind store lacks $f"); }
$owner = harness_people()['owner'];
$expected = json_decode((string)file_get_contents("$fixture/expected.json"), true, 512, JSON_THROW_ON_ERROR);
check(is_array($expected['recs'] ?? null) && $expected['recs'] !== [], 'expected.json holds records');
check(str_starts_with((string)file_get_contents("$fixture/records-sample.json"), 'ENC1:'), 'the frozen store is ENC1, as CalMind writes it');

/** A CalMind data dir holding the frozen store as `$user`'s (CalMind names the file records-<user>.json). */
$dirWith = function (string $user, ?string $records = null, ?string $key = null) use ($fixture): string {
    $dir = harness_dir();
    file_put_contents("$dir/.datakey", $key ?? (string)file_get_contents("$fixture/.datakey"));
    file_put_contents("$dir/records-$user.json", $records ?? (string)file_get_contents("$fixture/records-sample.json"));
    return $dir;
};

// The frozen store reads to exactly what CalMind's own read path gives.
$dir = $dirWith($owner);
$recs = calmind_records($dir, $owner);
check(json_encode($recs) === json_encode($expected['recs']), 'the frozen CalMind store reads to expected.json');
check(is_array($recs['prefs_calendar']['payload']['folderModes'] ?? null) && calmind_folder_modes($recs) === $expected['recs']['prefs_calendar']['payload']['folderModes'], 'prefs_calendar.folderModes is where the planner reads it');
check(is_array($recs['share']['payload']['partners'] ?? null) && is_array(calmind_share($recs, 'anyone')['folders']), 'the share record is where the planner reads it');
$types = array_count_values(array_map(fn($r) => $r['type'], array_filter($recs, fn($r) => empty($r['deleted']))));
foreach (['reminder', 'folder', 'event', 'calendar'] as $t) { check(($types[$t] ?? 0) > 0, "the frozen store holds a $t"); }
foreach (array_filter($recs, fn($r) => ($r['type'] ?? '') === 'reminder' && empty($r['deleted'])) as $id => $r) {
    foreach (['text', 'due', 'time', 'done', 'repeat', 'folderId', 'ord'] as $field) { check(array_key_exists($field, $r['payload']), "reminder $id has $field"); }
}
// And reads into reminders on CalMind's calendar (its prefs decide which folders), with nothing thrown.
$day = calmind_events($dir, $owner, '2026-12-01', '2026-12-31', null, [], '2026-12-18');
check(is_array($day['reminders']) && is_array($day['events']), 'the frozen store reads as a planner day');

// Fail closed.
$enc = (string)file_get_contents("$fixture/records-sample.json");
fails(fn() => calmind_records($dirWith($owner, substr($enc, 0, 30)), $owner), 'calmind: store');
fails(fn() => calmind_records($dirWith($owner, substr($enc, 0, 5 + 64)), $owner), 'decrypt');
fails(fn() => calmind_records($dirWith($owner, 'ENC1:abc'), $owner), 'truncated');
// A fixed wrong key: a random one passes the PKCS7 padding check about 1 run in 250 and reads as 'not JSON'.
$wrongKey = str_repeat('0', 64);
$encBin = (string)base64_decode(substr($enc, 5), true);
check(openssl_decrypt(substr($encBin, 16), 'aes-256-cbc', hash('sha256', $wrongKey, true), OPENSSL_RAW_DATA, substr($encBin, 0, 16)) === false,
    'the fixed wrong key fails padding on the frozen store');
fails(fn() => calmind_records($dirWith($owner, null, $wrongKey), $owner), 'decrypt');
fails(fn() => calmind_records($dirWith($owner, null, "\n"), $owner), 'data key missing');
fails(fn() => calmind_records($dirWith($owner, '{"recs": '), $owner), 'not JSON');
fails(fn() => calmind_events($dirWith($owner, null, $wrongKey), $owner, '2026-12-18', '2026-12-18', null, [], '2026-12-18'), 'decrypt');
check(calmind_records(harness_dir(), $owner) === [], 'no store file is no records');

// The default today is CalMind's (America/Chicago), not UTC: a caller that passes none gets the day CalMind's server has.
$src = (string)file_get_contents(__DIR__ . '/../../lib/planner_calmind.php');
check(!str_contains($src, "gmdate('Y-m-d')"), 'planner_calmind.php never takes today from UTC');
$late = $dirWith($owner, 'ENC1:' . base64_encode(($iv = random_bytes(16)) . openssl_encrypt(json_encode(['seq' => 1, 'recs' => [
    'f' => ['id' => 'f', 'type' => 'folder', 'updated' => 1, 'payload' => ['name' => 'f', 'color' => '#111111', 'ord' => 'a', 'app' => 'reminders']],
    'r' => ['id' => 'r', 'type' => 'reminder', 'updated' => 1, 'payload' => ['text' => 'r', 'due' => '2026-01-01', 'time' => null, 'done' => false, 'repeat' => null, 'folderId' => 'f', 'ord' => 'a']],
]]), 'aes-256-cbc', hash('sha256', trim((string)file_get_contents("$fixture/.datakey")), true), OPENSSL_RAW_DATA, $iv)));
$before = PlanMind\today_in('America/Chicago');
$from = PlanMind\calmind_add($before, -1); $to = PlanMind\calmind_add($before, 1);
$carried = array_column(array_filter(calmind_events($late, $owner, $from, $to)['reminders'], fn($r) => isset($r['from'])), 'date');
$after = PlanMind\today_in('America/Chicago');
check($carried === [$before] || $carried === [$after], 'with no today given, the late reminder is carried onto Chicago\'s today: ' . json_encode($carried));
