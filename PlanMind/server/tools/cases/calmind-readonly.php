<?php
declare(strict_types=1);
// CalMind consumer boundary: PlanMind only READS CalMind's data dir (AGENTS.md, "CalMind consumer only").
// 1. Every read path, run against a CalMind dir made read-only, leaves its listing, bytes and modes exactly as they were; the
//    planner's own writes (ticks and deletes of CalMind reminders, the show/hide preference) land in its own dirs.
// 2. The planner's data dir (where the marks file lives) is never CalMind's data dir or inside it, for every instance.
// 3. planner_calmind.php: no function but op_mark_calmind (the planner's own marks file) and op_set_calmind (a callback the
//    API hands it) names a filesystem write; the scan is proven to catch one.
use function PlanMind\{calmind_dir, calmind_events, calmind_folder_modes, calmind_marks, calmind_records, calmind_reminder_pieces, calmind_share, op_mark_calmind, op_set_calmind};

$people = harness_people();
[$owner, $partner] = [$people['owner'], $people['partner']];

// ---- 1. Reads leave CalMind's dir as it was ----
$cal = harness_dir();
file_put_contents("$cal/.datakey", bin2hex(random_bytes(32)) . "\n");
$write = function (string $user, array $recs) use ($cal): void {
    $key = trim((string)file_get_contents("$cal/.datakey"));
    $iv = random_bytes(16);
    $ct = openssl_encrypt(json_encode(['seq' => 3, 'recs' => $recs]), 'aes-256-cbc', hash('sha256', $key, true), OPENSSL_RAW_DATA, $iv);
    file_put_contents("$cal/records-$user.json", 'ENC1:' . base64_encode($iv . $ct));
};
$rec = fn(string $id, string $type, array $payload) => [$id => ['id' => $id, 'type' => $type, 'updated' => 1, 'deleted' => false, 'payload' => $payload]];
$base = $rec('f1', 'folder', ['name' => 'F', 'color' => '#111111', 'ord' => 'a', 'app' => 'reminders', 'rideAlong' => true])
    + $rec('c1', 'calendar', ['name' => 'C', 'color' => '#3366cc', 'ord' => 'a'])
    + $rec('e1', 'event', ['text' => 'E', 'date' => '2026-12-18', 'time' => '09:00', 'repeat' => null, 'calendarId' => 'c1', 'ord' => 'a'])
    + $rec('late', 'reminder', ['text' => 'L', 'due' => '2026-12-10', 'time' => null, 'done' => false, 'repeat' => null, 'folderId' => 'f1', 'ord' => 'a'])
    + $rec('wk', 'reminder', ['text' => 'W', 'due' => '2026-12-04', 'time' => '08:00', 'done' => false, 'repeat' => ['n' => 1, 'unit' => 'week'], 'folderId' => 'f1', 'ord' => 'b'])
    + $rec('u', 'reminder', ['text' => 'U', 'due' => null, 'time' => null, 'done' => false, 'repeat' => null, 'folderId' => 'f1', 'ord' => 'c'])
    + $rec('prefs_calendar', 'pref', ['folderModes' => ['f1' => 'all']]);
$write($owner, $base + $rec('share', 'share', ['partners' => [$partner], 'calendars' => ['c1'], 'folders' => ['f1'], 'notefolders' => []]));
$write($partner, $base + $rec('share', 'share', ['partners' => [$owner], 'calendars' => ['c1'], 'folders' => ['f1'], 'notefolders' => []]));

/** The dir as a consumer must leave it: every name, and each file's size, mode and SHA-256 (the dir's own mode too). */
$snapshot = function (string $dir): array {
    clearstatcache();
    $out = ['.' => fileperms($dir) & 0777];
    foreach (scandir($dir) ?: [] as $name) {
        if ($name === '.' || $name === '..') { continue; }
        $f = "$dir/$name";
        $out[$name] = [filesize($f), fileperms($f) & 0777, hash_file('sha256', $f), filemtime($f)];
    }
    return $out;
};
$posix = PHP_OS_FAMILY !== 'Windows';
$files = array_values(array_filter(scandir($cal) ?: [], fn($n) => $n !== '.' && $n !== '..'));
if ($posix) { foreach ($files as $n) { chmod("$cal/$n", 0400); } chmod($cal, 0500); }
$before = $snapshot($cal);
$marksDir = harness_dir();
try {
    $mine = calmind_records($cal, $owner);
    check(isset($mine['late'], $mine['wk'], $mine['share']), 'the read-only CalMind store reads');
    check(calmind_folder_modes($mine) === ['f1' => 'all'] && calmind_share($mine, $partner)['folders'] === ['f1'], 'its modes and share read');
    $rows = calmind_reminder_pieces($mine, $owner, null, calmind_folder_modes($mine), [], '2026-12-17', '2026-12-19', '2026-12-18');
    check(count(array_filter($rows, fn($r) => ($r['from'] ?? null) === '2026-12-10')) === 1, 'the late reminder is carried onto today');
    $all = calmind_events($cal, $owner, '2026-12-01', '2026-12-31', null, [], '2026-12-18');
    check(count($all['events']) === 2 && count($all['reminders']) > 3, 'events and reminders, both people, read from the read-only dir');
    op_mark_calmind(['id' => "$owner:late:2026-12-10", 'mark' => 'done', 'date' => '2026-12-18'], $owner, $marksDir);
    op_mark_calmind(['id' => "$partner:wk:2026-12-11", 'mark' => 'hidden', 'date' => '2026-12-18'], $owner, $marksDir);
    op_mark_calmind(['id' => "$owner:u:", 'mark' => 'open', 'date' => '2026-12-18'], $owner, $marksDir);
    $marks = calmind_marks($marksDir);
    check(count($marks) === 3, 'ticks and deletes of CalMind reminders are kept in the planner\'s marks file');
    $after = calmind_events($cal, $owner, '2026-12-01', '2026-12-31', null, $marks, '2026-12-18');
    check(!in_array("$partner:wk:2026-12-11", array_column($after['reminders'], 'id'), true), 'a planner delete hides that row in the planner');
    $stored = null;
    op_set_calmind(['hidden' => true], $owner, function (bool $h) use (&$stored) { $stored = $h; }, function () use (&$stored) { return $stored; });
    check($stored === true, 'the show/hide preference goes to the callback the API hands it');
} finally {
    $now = $snapshot($cal);
    if ($posix) { chmod($cal, 0700); foreach ($files as $n) { chmod("$cal/$n", 0600); } }
}
check($now === $before, 'CalMind\'s dir is byte for byte, mode for mode as it was: ' . json_encode(array_keys(array_diff_key($now, $before) + array_diff_key($before, $now))));
check(!is_file("$cal/calmind-reminders.json") && is_file("$marksDir/calmind-reminders.json"), 'the marks file is the planner\'s, not CalMind\'s');
// A tick into a dir that is CalMind's, read-only as on the host for anything but CalMind, is refused, not half-written.
if ($posix && function_exists('posix_geteuid') && posix_geteuid() !== 0) {
    chmod($cal, 0500);
    try { fails(fn() => op_mark_calmind(['id' => "$owner:late:2026-12-10", 'mark' => 'done', 'date' => '2026-12-18'], $owner, $cal)); }
    finally { chmod($cal, 0700); }
    check(!is_file("$cal/calmind-reminders.json"), 'nothing was written into the read-only CalMind dir');
}

// ---- 2. The planner's data dir is never CalMind's ----
$boot = (string)file_get_contents(__DIR__ . '/../../lib/bootstrap.php');
check(preg_match("~^\\\$planDir = getenv\\('PLANMIND_DATA_DIR'\\) \\?: '([^']+)' \\. \\\$instance;$~m", $boot, $m) === 1, 'bootstrap.php names the planner data dir as expected');
$planBase = $m[1];
check(str_contains($boot, '$calmindDir = \PlanMind\calmind_dir($instance);'), 'bootstrap.php reads CalMind through calmind_dir()');
$inside = fn(string $a, string $b) => $a === $b || str_starts_with(rtrim($a, '/') . '/', rtrim($b, '/') . '/');
$envDir = getenv('PLANMIND_CALMIND_DIR');
putenv('PLANMIND_CALMIND_DIR');
try {
    foreach (['', '-test', '-dev'] as $instance) {
        $planDir = $planBase . $instance; $calDir = calmind_dir($instance);
        check(!$inside($planDir, $calDir) && !$inside($calDir, $planDir), "instance '$instance': the planner dir $planDir and CalMind's $calDir are apart");
        check(!str_contains($planDir, 'calmind'), "instance '$instance': the planner dir names no CalMind path");
    }
} finally { if (is_string($envDir)) { putenv("PLANMIND_CALMIND_DIR=$envDir"); } }

// ---- 3. No write call in the reader ----
/** Names of filesystem writes called inside each function of `$src`, by function. */
$writes = function (string $src): array {
    $deny = ['file_put_contents', 'fopen', 'fwrite', 'fputs', 'atomic_write', 'with_file_lock', 'rename', 'unlink', 'mkdir', 'rmdir',
        'chmod', 'chown', 'chgrp', 'touch', 'copy', 'tempnam', 'tmpfile', 'symlink', 'link', 'store_write', 'flock', 'ftruncate'];
    $tokens = token_get_all($src);
    $found = []; $fn = '(top level)'; $depth = 0; $fnDepth = null; $pending = false; $named = false;
    foreach ($tokens as $i => $t) {
        if (is_array($t)) {
            if ($t[0] === T_FUNCTION && $fnDepth === null) { $pending = true; $named = false; continue; }
            if ($pending && !$named && $t[0] === T_STRING) { $fn = $t[1]; $named = true; continue; }
            if (in_array($t[0], [T_CURLY_OPEN, T_DOLLAR_OPEN_CURLY_BRACES], true)) { ++$depth; continue; }
            if (in_array($t[0], [T_STRING, T_NAME_QUALIFIED, T_NAME_FULLY_QUALIFIED], true)) {
                $name = strtolower(substr(strrchr('\\' . $t[1], '\\'), 1));
                $j = $i + 1;
                while (isset($tokens[$j]) && is_array($tokens[$j]) && $tokens[$j][0] === T_WHITESPACE) { ++$j; }
                $prev = $tokens[$i - 1] ?? null;
                $method = is_array($prev) && in_array($prev[0], [T_OBJECT_OPERATOR, T_NULLSAFE_OBJECT_OPERATOR, T_DOUBLE_COLON], true);
                if (!$method && ($tokens[$j] ?? null) === '(' && in_array($name, $deny, true)) { $found[$fn][] = $name; }
            }
            continue;
        }
        if ($t === '{') { if ($pending) { $fnDepth = $depth; $pending = false; } ++$depth; }
        elseif ($t === '}') { --$depth; if ($fnDepth !== null && $depth === $fnDepth) { $fnDepth = null; $fn = '(top level)'; } }
        elseif ($t === ';' && $pending) { $pending = false; }
    }
    return $found;
};
$reader = (string)file_get_contents(__DIR__ . '/../../lib/planner_calmind.php');
$found = $writes($reader);
$allowed = ['op_mark_calmind' => true, 'op_set_calmind' => true];
$bad = array_diff_key($found, $allowed);
check($bad === [], 'planner_calmind.php writes outside the planner\'s own marks: ' . json_encode($bad));
check(isset($found['op_mark_calmind']), 'the scan sees op_mark_calmind\'s own write (it reads the file it checks)');
$tampered = $reader . "\nfunction calmind_sneak(string \$dir): void { \\MindSuite\\Files\\atomic_write(\$dir . '/records-x.json', '{}'); @unlink(\$dir . '/.datakey'); }\n";
check(($writes($tampered)['calmind_sneak'] ?? []) === ['atomic_write', 'unlink'], 'the scan catches a write added to the reader');
$tampered = str_replace('function calmind_records(string $dir, string $user): array {', "function calmind_records(string \$dir, string \$user): array {\n    file_put_contents(\$dir . '/x', '');", $reader);
check(isset($writes($tampered)['calmind_records']), 'the scan catches a write inside an existing reader');
