<?php
declare(strict_types=1);
// CalMind consumer boundary: PlanMind only READS CalMind's data dir (AGENTS.md, "CalMind consumer only"), except the one tick
// write in planner_calmind_tick.php (calmind-tick.php).
// 1. Every read path, run against a CalMind dir made read-only, leaves its listing, bytes and modes exactly as they were; the
//    planner's own writes (ticks and deletes of CalMind reminders, the show/hide preference) land in its own dirs.
// 2. The planner's data dir (where the marks file lives) is never CalMind's data dir or inside it, for every instance.
// 3. planner_calmind.php: no function but op_mark_calmind (the planner's own marks file) and op_set_calmind (a callback the
//    API hands it) names a filesystem write; the scan is proven to catch one.
// 4. planner_calmind.php calls no PlanMind function outside a short list of pure helpers (a write could hide in one).
// 5. api.php and bootstrap.php hand op_mark_calmind and calmind_marks the planner's dir, and CalMind's dir only to calmind_events,
//    calmind_tag and op_tick_calmind (the one write into CalMind: a tick of the person's own reminder, pinned by calmind-tick.php).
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
$tampered = str_replace('$seq = @file_get_contents($file . \'.seq\', false, null, 0, 32);', '@touch($file . \'.seq\'); $seq = @file_get_contents($file . \'.seq\', false, null, 0, 32);', $reader);
check($tampered !== $reader && ($writes($tampered)['calmind_tag'] ?? []) === ['touch'], 'the scan catches a write inside calmind_tag (the API hands it CalMind\'s dir)');

// ---- 4. The reader calls no PlanMind helper that could write ----
// Section 3 sees only calls made in planner_calmind.php. A reader that reached a write through another PlanMind function
// (pm_store_for, a store helper) would pass it, so every call to a function that is neither PHP's own nor defined in the
// reader must be on this list of pure helpers. Add to it only a function that touches no file.
$pure = ['pm_is_solo', 'pm_person_lists', 'today_in', 'valid_date'];
/** Per function of `$src`: calls to functions that are not PHP built-ins and are not defined in `$src`. */
$externals = function (string $src): array {
    $internal = array_flip(get_defined_functions()['internal']);
    $tokens = token_get_all($src);
    $local = [];
    foreach ($tokens as $i => $t) {
        if (!is_array($t) || $t[0] !== T_FUNCTION) { continue; }
        $j = $i + 1;
        while (isset($tokens[$j]) && is_array($tokens[$j]) && $tokens[$j][0] === T_WHITESPACE) { ++$j; }
        if (is_array($tokens[$j] ?? null) && $tokens[$j][0] === T_STRING) { $local[strtolower($tokens[$j][1])] = true; }
    }
    $found = []; $fn = '(top level)'; $depth = 0; $fnDepth = null; $pending = false; $named = false;
    foreach ($tokens as $i => $t) {
        if (is_array($t)) {
            if ($t[0] === T_FUNCTION && $fnDepth === null) { $pending = true; $named = false; continue; }
            if ($pending && !$named && $t[0] === T_STRING) { $fn = $t[1]; $named = true; continue; }
            if (in_array($t[0], [T_CURLY_OPEN, T_DOLLAR_OPEN_CURLY_BRACES], true)) { ++$depth; continue; }
            if (in_array($t[0], [T_STRING, T_NAME_QUALIFIED, T_NAME_FULLY_QUALIFIED], true)) {
                $j = $i + 1;
                while (isset($tokens[$j]) && is_array($tokens[$j]) && $tokens[$j][0] === T_WHITESPACE) { ++$j; }
                if (($tokens[$j] ?? null) !== '(') { continue; }
                $k = $i - 1;
                while (isset($tokens[$k]) && is_array($tokens[$k]) && $tokens[$k][0] === T_WHITESPACE) { --$k; }
                $prev = $tokens[$k] ?? null;
                if (is_array($prev) && in_array($prev[0], [T_NEW, T_FUNCTION, T_OBJECT_OPERATOR, T_NULLSAFE_OBJECT_OPERATOR, T_DOUBLE_COLON], true)) { continue; }
                $name = strtolower(substr(strrchr('\\' . $t[1], '\\'), 1));
                if (!isset($internal[$name]) && !isset($local[$name])) { $found[$fn][] = $name; }
            }
            continue;
        }
        if ($t === '{') { if ($pending) { $fnDepth = $depth; $pending = false; } ++$depth; }
        elseif ($t === '}') { --$depth; if ($fnDepth !== null && $depth === $fnDepth) { $fnDepth = null; $fn = '(top level)'; } }
        elseif ($t === ';' && $pending) { $pending = false; }
    }
    return $found;
};
$outside = [];
foreach (array_diff_key($externals($reader), $allowed) as $fn => $names) {
    foreach (array_diff($names, $pure) as $n) { $outside[] = "$fn -> $n"; }
}
check($outside === [], 'planner_calmind.php calls PlanMind helpers outside the pure list: ' . json_encode(array_values(array_unique($outside))));
$tampered = str_replace('function calmind_records(string $dir, string $user): array {', "function calmind_records(string \$dir, string \$user): array {\n    \\PlanMind\\pm_store_for(\$dir, \$user);", $reader);
check(in_array('pm_store_for', $externals($tampered)['calmind_records'] ?? [], true), 'the scan catches a reader that calls a store helper');

// ---- 5. The API hands the planner's dir to every write, and CalMind's dir only to the reader ----
// Section 1 calls op_mark_calmind with a dir the test picks; this pins what the API passes it on the host.
/** Problems in the wiring of `$files` (path => source). */
$wiring = function (array $files): array {
    $bad = [];
    foreach ($files as $path => $src) {
        foreach (['op_mark_calmind' => '~op_mark_calmind\s*\(\s*\$input\s*,\s*\$user\s*,\s*pm_calmind_marks_dir\(\)\s*\)~',
                  'calmind_marks' => '~calmind_marks\s*\(\s*pm_calmind_marks_dir\(\)\s*\)~'] as $fn => $ok) {
            $all = preg_match_all('~\b' . $fn . '\s*\(~', $src);
            $good = preg_match_all($ok, $src);
            if ($all !== $good) { $bad[] = "$path: $fn is handed a dir other than pm_calmind_marks_dir()"; }
        }
        $uses = preg_match_all('~\$calmindDir\b~', $src);
        // calmind_events and calmind_tag only read it (calmind_tag stats the stores and reads the .seq sidecars; sections 3 and 4 scan both).
        $reads = preg_match_all('~\b(?:calmind_events|calmind_tag)\s*\(\s*\$calmindDir\s*,~', $src) + preg_match_all('~\bop_tick_calmind\s*\(\s*\$input\s*,\s*\$user\s*,\s*\$calmindDir\s*\)~', $src) + preg_match_all('~^\$calmindDir = \\\\PlanMind\\\\calmind_dir\(\$instance\);$~m', $src);
        if ($uses !== $reads) { $bad[] = "$path: \$calmindDir is used other than as the reader's store (calmind_events, calmind_tag)"; }
        if (preg_match('~function pm_calmind_marks_dir\(\)[^{]*\{(.*?)\n\}~s', $src, $m) === 1
            && (!str_contains($m[1], '$planDir') || preg_match('~calmind_?dir~i', $m[1]) === 1)) {
            $bad[] = "$path: pm_calmind_marks_dir() is not the planner's dir";
        }
    }
    return $bad;
};
$server = realpath(__DIR__ . '/../..');
$sources = [];
$it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($server, FilesystemIterator::SKIP_DOTS));
foreach ($it as $f) {
    $p = str_replace('\\', '/', substr((string)$f, strlen($server) + 1));
    if (!str_ends_with($p, '.php') || str_starts_with($p, 'tools/') || $p === 'lib/planner_calmind.php') { continue; }
    $sources[$p] = (string)file_get_contents((string)$f);
}
check(isset($sources['public/PlanMind/api.php'], $sources['lib/bootstrap.php']), 'the wiring scan reads api.php and bootstrap.php');
check(str_contains($sources['lib/bootstrap.php'], 'function pm_calmind_marks_dir()'), 'bootstrap.php defines pm_calmind_marks_dir()');
check($wiring($sources) === [], 'CalMind wiring: ' . json_encode($wiring($sources)));
$api = $sources['public/PlanMind/api.php'];
foreach ([
    'a mark into CalMind\'s dir' => str_replace('op_mark_calmind($input, $user, pm_calmind_marks_dir())', 'op_mark_calmind($input, $user, $calmindDir)', $api),
    'marks read from CalMind\'s dir' => str_replace('calmind_marks(pm_calmind_marks_dir())', 'calmind_marks($calmindDir)', $api),
    'CalMind\'s dir handed to another call' => $api . "\n\\PlanMind\\op_set_calmind(\$input, \$user, fn() => file_put_contents(\$calmindDir . '/x', ''), 'x');\n",
    'CalMind\'s dir handed to calmind_tag as the planner\'s' => str_replace('pm_calmind_marks_dir(), $planDir, pm_today())', 'pm_calmind_marks_dir(), $calmindDir, pm_today())', $api),
] as $what => $tamperedApi) {
    check($tamperedApi !== $api && $wiring(['public/PlanMind/api.php' => $tamperedApi]) !== [], "the wiring scan catches $what");
}
$tamperedBoot = str_replace("? \$planDir . '/solo/' . \\PlanMind\\pm_solo_account() : \$planDir;", "? \$calmindDir : \$calmindDir;", $sources['lib/bootstrap.php']);
check($tamperedBoot !== $sources['lib/bootstrap.php'] && $wiring(['lib/bootstrap.php' => $tamperedBoot]) !== [], 'the wiring scan catches a marks dir that is CalMind\'s');
