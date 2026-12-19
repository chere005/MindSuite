<?php
declare(strict_types=1);
// The one write into CalMind (planner_calmind_tick.php): ticking the person's own reminder in PlanMind also completes it in CalMind,
// committed as CalMind's handle_sync would (newer stamp, seq and .seq bumped, encrypted store written whole under CalMind's lock),
// rolling repeats like core reminderToggle (packages/mind-core/spec/repeats.json "next" vectors replayed). Nothing else is written.
// When the CalMind checkout is a sibling (the monorepo), CalMind's OWN records.php reads back what was written, in a subprocess.
use function PlanMind\{calmind_events, calmind_next_due, calmind_records, calmind_tick, op_mark_calmind, op_tick_calmind};

$people = harness_people();
[$owner, $partner] = [$people['owner'], $people['partner']];
$cal = harness_dir();
file_put_contents("$cal/.datakey", bin2hex(random_bytes(32)) . "\n");
$put = function (string $user, array $recs, int $seq = 7) use ($cal): void {
    $key = trim((string)file_get_contents("$cal/.datakey"));
    $iv = random_bytes(16);
    $ct = openssl_encrypt(json_encode(['seq' => $seq, 'recs' => $recs], JSON_UNESCAPED_SLASHES), 'aes-256-cbc', hash('sha256', $key, true), OPENSSL_RAW_DATA, $iv);
    file_put_contents("$cal/records-$user.json", 'ENC1:' . base64_encode($iv . $ct));
};
$rec = fn(string $id, string $type, array $payload, int $updated = 1000, bool $deleted = false) =>
    [$id => ['id' => $id, 'type' => $type, 'updated' => $updated, 'deleted' => $deleted, 'payload' => $payload, 'seq' => 1]];
$rem = fn(string $id, array $over = [], int $updated = 1000, bool $deleted = false) =>
    $rec($id, 'reminder', $over + ['text' => strtoupper($id), 'due' => '2026-12-10', 'time' => null, 'done' => false, 'repeat' => null, 'folderId' => 'f1', 'ord' => 'a'], $updated, $deleted);
$base = $rec('f1', 'folder', ['name' => 'F', 'color' => '#111111', 'ord' => 'a', 'app' => 'reminders', 'rideAlong' => true])
    + $rec('e1', 'event', ['text' => 'E', 'date' => '2026-12-18', 'time' => '09:00', 'repeat' => null, 'calendarId' => 'c1', 'ord' => 'a'])
    + $rem('one') + $rem('open')
    + $rem('wk', ['due' => '2026-12-04', 'repeat' => ['n' => 1, 'unit' => 'week']])
    + $rem('ended', ['due' => '2026-12-04', 'repeat' => ['n' => 1, 'unit' => 'week', 'until' => '2026-12-10']])
    + $rem('mo', ['due' => '2026-01-31', 'repeat' => ['n' => 1, 'unit' => 'month']])
    + $rem('fin', ['done' => true]) + $rem('gone', [], 1000, true);
$stage = function () use ($put, $base, $owner, $partner): void { $put($owner, $base); $put($partner, $base); };
$stage();
$bytes = fn(string $user) => (string)file_get_contents("$cal/records-$user.json");
$recs = fn(string $user) => calmind_records($cal, $user);
$seqOf = fn(string $user) => (int)json_decode(openssl_decrypt(substr((string)base64_decode(substr($bytes($user), 5)), 16), 'aes-256-cbc',
    hash('sha256', trim((string)file_get_contents("$cal/.datakey")), true), OPENSSL_RAW_DATA, substr((string)base64_decode(substr($bytes($user), 5)), 0, 16)), true)['seq'];
$today = '2026-12-18';
$partnerBefore = $bytes($partner);

// A one-off tick completes it, with a newer stamp, seq + 1 and the sidecar in step; nothing else in the store moves.
$otherBefore = array_diff_key($recs($owner), ['one' => 1]);
check(calmind_tick($cal, $owner, 'one', $today, $today, 5000) === 'ticked', 'a one-off tick is done');
$r = $recs($owner);
check($r['one']['payload']['done'] === true && $r['one']['payload']['due'] === '2026-12-10', 'done, due untouched');
check($r['one']['updated'] === 5000 && $r['one']['seq'] === 8 && $seqOf($owner) === 8, 'stamped newer, seq 8');
check(trim((string)file_get_contents("$cal/records-$owner.json.seq")) === '8', 'the .seq sidecar is the new head');
check(json_encode(array_diff_key($r, ['one' => 1])) === json_encode($otherBefore), 'every other record is as it was');
check(array_keys($r['one']) === ['id', 'type', 'updated', 'deleted', 'payload', 'seq'], 'the row has CalMind\'s fixed keys');
check(array_keys($r['one']['payload']) === ['text', 'due', 'time', 'done', 'repeat', 'folderId', 'ord'], 'the payload keeps its keys and their order');
check($bytes($partner) === $partnerBefore, 'the other person\'s store is not touched');
// A stamp never goes backwards: a clock behind the record's own stamp still lands newer.
check(calmind_tick($cal, $owner, 'open', $today, $today, 10) === 'ticked' && $recs($owner)['open']['updated'] === 1001, 'a slow clock still stamps newer than the old row');
// And the PlanMind tick shows in CalMind's own day.
$day = calmind_events($cal, $owner, '2026-12-09', '2026-12-19', null, [], $today);
$rows = array_values(array_filter($day['reminders'], fn($x) => str_starts_with($x['id'], "$owner:one:")));
check(count($rows) === 1 && $rows[0]['done'] === true && $rows[0]['date'] === '2026-12-10', 'the planner day shows it done on its own day only: ' . json_encode($rows));

// Repeats roll like core reminderToggle: strictly after max(due, today, the ticked row's day); the series ending finishes it.
$stage();
check(calmind_tick($cal, $owner, 'wk', $today, $today, 5000) === 'rolled', 'a weekly repeat rolls');
check($recs($owner)['wk']['payload']['due'] === '2026-12-25' && $recs($owner)['wk']['payload']['done'] === false, 'to the occurrence after today, not after its due date');
check(calmind_tick($cal, $owner, 'wk', '2027-01-20', $today, 6000) === 'rolled' && $recs($owner)['wk']['payload']['due'] === '2027-01-22', 'a later row ticked rolls past that row');
check(calmind_tick($cal, $owner, 'ended', $today, $today, 5000) === 'ticked' && $recs($owner)['ended']['payload']['done'] === true, 'a series past its until finishes');
check(calmind_tick($cal, $owner, 'mo', $today, $today, 5000) === 'rolled' && $recs($owner)['mo']['payload']['due'] === '2026-12-31', 'a month repeat keeps the real 31st');

// Nothing to complete: no write at all.
$stage();
$before = $bytes($owner);
foreach (['fin' => 'already done', 'gone' => 'deleted', 'nope' => 'missing', 'e1' => 'not a reminder', 'f1' => 'a folder'] as $id => $why) {
    check(calmind_tick($cal, $owner, $id, $today, $today, 5000) === 'unchanged' && $bytes($owner) === $before, "$why: the store is left byte for byte");
}
$empty = harness_dir();
check(calmind_tick($empty, $owner, 'one', $today, $today) === 'unchanged' && !file_exists("$empty/records-$owner.json"), 'no store: none is made');

// The API half: only a tick of the person's own reminder reaches CalMind.
$partnerBefore = $bytes($partner);
foreach ([['mark' => 'open'], ['mark' => 'hidden']] as $extra) {
    check(op_tick_calmind(['id' => "$owner:open:2026-12-10", 'date' => $today] + $extra, $owner, $cal, $today) === null && $bytes($owner) === $before, "a {$extra['mark']} is never written to CalMind");
}
check(op_tick_calmind(['id' => "$partner:open:2026-12-10", 'mark' => 'done', 'date' => $today], $owner, $cal, $today) === null && $bytes($partner) === $partnerBefore, 'the other person\'s reminder is only ticked in the planner');
check(op_tick_calmind(['id' => "$owner:open:2026-12-10", 'mark' => 'done', 'date' => 'bad'], $owner, $cal, $today) === null, 'a bad date is not a tick');
check(op_tick_calmind(['id' => "$owner:open:2026-12-10", 'mark' => 'done', 'date' => $today], $owner, $cal, $today) === ['calmind' => 'ticked'] && $recs($owner)['open']['payload']['done'] === true, 'an own tick is made in CalMind');
check(op_tick_calmind(['id' => "$owner:open:2026-12-10", 'mark' => 'done', 'date' => $today], $owner, $cal, $today) === ['calmind' => 'unchanged'], 'a second tick changes nothing');
// A tick does not undo itself through the planner's marks, and an untick stays in the planner only.
$marksDir = harness_dir();
$afterTick = $bytes($owner);
op_mark_calmind(['id' => "$owner:open:2026-12-10", 'mark' => 'open', 'date' => $today], $owner, $marksDir);
check($bytes($owner) === $afterTick, 'an untick in the planner does not touch CalMind');

// Fail closed: a store that will not decrypt is an error, not an empty one, and is left as it was.
$stage();
$bad = substr($bytes($owner), 0, 5) . base64_encode(random_bytes(80));
file_put_contents("$cal/records-$owner.json", $bad);
fails(fn() => calmind_tick($cal, $owner, 'one', $today, $today), 'calmind:');
check($bytes($owner) === $bad, 'the unreadable store is not rewritten');
$stage();
file_put_contents("$cal/.datakey", "\n");
fails(fn() => calmind_tick($cal, $owner, 'one', $today, $today), 'data key missing');
file_put_contents("$cal/.datakey", bin2hex(random_bytes(32)) . "\n");
$stage();

// Parity with core: repeats.json "next" vectors (an expect equal to the start is "no next").
$spec = json_decode((string)file_get_contents(__DIR__ . '/../../../../packages/mind-core/spec/repeats.json'), true, 512, JSON_THROW_ON_ERROR);
check(count($spec['next']) >= 6, 'the next vectors are there');
foreach ($spec['next'] as $v) {
    $rep = ['n' => $v['n'], 'unit' => $v['unit']] + (isset($v['until']) ? ['until' => $v['until']] : []);
    $got = calmind_next_due($v['start'], $rep, $v['after']) ?? $v['start'];
    check($got === $v['expect'], "repeats.json next: {$v['name']} (got $got)");
}

// CalMind's own code reads the written store (the monorepo's sibling checkout), including its sequence head.
$records = __DIR__ . '/../../../../CalMind/server/lib/records.php';
if (is_file($records)) {
    $stage();
    calmind_tick($cal, $owner, 'one', $today, $today, 5000);
    $code = 'require ' . var_export($records, true) . '; $cfg = ["data_dir" => ' . var_export($cal, true) . ', "storage" => "json"];'
        . '$rs = rs_view($cfg, ' . var_export($owner, true) . ', ""); $row = $rs->get("one");'
        . 'echo json_encode(["seq" => $rs->seq(), "head" => rs_head($cfg, ' . var_export($owner, true) . ', ""), "done" => $row["payload"]["done"], "updated" => $row["updated"],'
        . '"since" => array_column($rs->since(7), "id")]);';
    // A temp script, not -r: Windows escapeshellarg turns every double quote in the code into a space.
    $script = tempnam(sys_get_temp_dir(), 'calmind-read');
    try {
        file_put_contents($script, '<?php ' . $code);
        $out = shell_exec(escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg($script) . ' 2>&1');
    } finally {
        @unlink($script);
    }
    $got = json_decode((string)$out, true);
    check(is_array($got) && $got === ['seq' => 8, 'head' => 8, 'done' => true, 'updated' => 5000, 'since' => ['one']], 'CalMind\'s own reader sees the tick as the one new change: ' . $out);
}

// Only planner_calmind_tick.php writes CalMind's files, and nothing else names it.
$tick = (string)file_get_contents(__DIR__ . '/../../lib/planner_calmind_tick.php');
$api = (string)file_get_contents(__DIR__ . '/../../public/PlanMind/api.php');
check(substr_count($api, 'op_tick_calmind($input, $user, $calmindDir)') === 1, 'api.php calls the tick once, for markCalmind only');
check(substr_count($tick, 'atomic_write(') === 2 && substr_count($tick, 'with_file_lock(') === 1, 'the tick writes only the store, its .seq sidecar, under CalMind\'s lock');
check(preg_match('~\.records-\' \. \$user \. \'\.lock~', $tick) === 1, 'the lock is CalMind\'s own for that store');
