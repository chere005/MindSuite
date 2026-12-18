<?php
declare(strict_types=1);
/*
 * The daily backup job (docs/BACKUP.md). Run it as the web user (the data directory's files are the web user's, mode 0600):
 * an NFSN scheduled task, "Run as web", hourly:
 *
 *   /usr/local/bin/php /home/protected/taskmind/releases/$(basename "$(readlink /home/public/TaskMind)")/lib/backup-job.php
 *
 * It backs up the /TaskMind/ app's data directory and the interim board's taskmind*.json files (seancheren.com/taskmind/, the
 * site's data_dir, still encrypted; the site's data_key is not copied). It makes today's (UTC) backup when there is none yet, and a fresh one in its place when `backup-now` is in the backup
 * directory (an on-demand run: `touch` it over SSH; the next run takes it and removes it) or with --replace. Then it keeps the
 * newest 30. Quiet on success unless --verbose or a terminal. A failure is exit 1 and one line on stderr (the host mails it),
 * except the same failure again on the same UTC day, which only last-run.json records: one mail a day while it goes on.
 *
 *   --instance=test|dev   the test or dev instance's directories (default production)
 *   --data=DIR --out=DIR  other directories (default /home/protected/taskmind-data[-x] and /home/protected/taskmind-backup[-x])
 *   --site-data=DIR|none  the site's data_dir holding the interim board (default /home/protected/data[-x]); none leaves it out
 *   --keep=N              how many to keep (default 30)
 *   --replace             replace today's backup
 *   --verbose             say what was done
 */
namespace TaskMind\Backup;

if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/backup.php';

$opts = ['instance' => '', 'data' => null, 'out' => null, 'site-data' => null, 'keep' => (string)KEEP, 'replace' => false, 'verbose' => false];
foreach (array_slice($argv, 1) as $arg) {
    if (preg_match('/^--(instance|data|out|site-data|keep)=(.+)$/D', $arg, $m) === 1) { $opts[$m[1]] = $m[2]; }
    elseif ($arg === '--replace' || $arg === '--verbose') { $opts[substr($arg, 2)] = true; }
    else { fwrite(STDERR, "backup-job: unknown argument $arg\n"); exit(2); }
}
if (!in_array($opts['instance'], ['', 'test', 'dev'], true) || preg_match('/^[1-9]\d{0,3}$/D', $opts['keep']) !== 1) {
    fwrite(STDERR, "backup-job: --instance is test or dev, --keep a number from 1\n"); exit(2);
}
$sfx = $opts['instance'] === '' ? '' : '-' . $opts['instance'];
$data = $opts['data'] ?? '/home/protected/taskmind-data' . $sfx;
$out = $opts['out'] ?? '/home/protected/taskmind-backup' . $sfx;
$site = $opts['site-data'] ?? '/home/protected/data' . $sfx;
$site = $site === 'none' ? null : $site;
$now = time();
$flag = $out . '/' . RUN_NOW_FILE;
umask(0027);
ini_set('memory_limit', '512M');   // the data files and the zip are held in memory (FILE_BYTES_MAX)
try {
    $onDemand = is_file($flag);
    $r = make($data, $out, $now, app_version(__DIR__), $opts['replace'] || $onDemand, (int)$opts['keep'], ['/home/public'], $site);
    if ($onDemand && !@unlink($flag)) { throw new \RuntimeException("Made {$r['name']} but cannot remove $flag."); }
    $line = "{$r['status']} {$r['name']} ({$r['bytes']} bytes, sha256 {$r['sha256']})" . ($r['pruned'] ? '; removed ' . implode(', ', $r['pruned']) : '');
    record_run($out, $now, 'ok', $line);
    if ($opts['verbose'] || stream_isatty(STDOUT)) { echo $line, "\n"; }
    exit(0);
} catch (\Throwable $e) {
    $repeat = false;
    if (is_dir($out)) {
        $last = json_decode((string)@file_get_contents($out . '/' . LAST_RUN_FILE), true);
        $repeat = is_array($last) && ($last['result'] ?? '') === 'failed' && ($last['detail'] ?? null) === $e->getMessage()
            && substr((string)($last['at'] ?? ''), 0, 10) === gmdate('Y-m-d', $now);
        record_run($out, $now, 'failed', $e->getMessage());
    }
    if (!$repeat) { fwrite(STDERR, 'TaskMind backup failed: ' . $e->getMessage() . "\n"); }
    exit(1);
}
