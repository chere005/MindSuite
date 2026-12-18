<?php
declare(strict_types=1);
/*
 * The daily backup job (docs/BACKUP.md). Run it as the web user (the data directory's files are the web user's, mode 0600):
 * an NFSN scheduled task, "Run as web", hourly:
 *
 *   /usr/local/bin/php /home/protected/taskmind/releases/$(basename "$(readlink /home/public/TaskMind)")/lib/backup-job.php
 *
 * It makes today's (UTC) backup when there is none yet, and a fresh one in its place when `backup-now` is in the backup
 * directory (an on-demand run: `touch` it over SSH; the next run takes it and removes it) or with --replace. Then it keeps the
 * newest 30. Quiet on success unless --verbose or a terminal; any failure is one line on stderr and exit 1 (the host mails it).
 *
 *   --instance=test|dev   the test or dev instance's directories (default production)
 *   --data=DIR --out=DIR  other directories (default /home/protected/taskmind-data[-x] and /home/protected/taskmind-backup[-x])
 *   --keep=N              how many to keep (default 30)
 *   --replace             replace today's backup
 *   --verbose             say what was done
 */
namespace TaskMind\Backup;

if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/backup.php';

$opts = ['instance' => '', 'data' => null, 'out' => null, 'keep' => (string)KEEP, 'replace' => false, 'verbose' => false];
foreach (array_slice($argv, 1) as $arg) {
    if (preg_match('/^--(instance|data|out|keep)=(.+)$/D', $arg, $m) === 1) { $opts[$m[1]] = $m[2]; }
    elseif ($arg === '--replace' || $arg === '--verbose') { $opts[substr($arg, 2)] = true; }
    else { fwrite(STDERR, "backup-job: unknown argument $arg\n"); exit(2); }
}
if (!in_array($opts['instance'], ['', 'test', 'dev'], true) || preg_match('/^[1-9]\d{0,3}$/D', $opts['keep']) !== 1) {
    fwrite(STDERR, "backup-job: --instance is test or dev, --keep a number from 1\n"); exit(2);
}
$sfx = $opts['instance'] === '' ? '' : '-' . $opts['instance'];
$data = $opts['data'] ?? '/home/protected/taskmind-data' . $sfx;
$out = $opts['out'] ?? '/home/protected/taskmind-backup' . $sfx;
$now = time();
$flag = $out . '/' . RUN_NOW_FILE;
umask(0027);
ini_set('memory_limit', '512M');   // the data files and the zip are held in memory (FILE_BYTES_MAX)
try {
    $onDemand = is_file($flag);
    $r = make($data, $out, $now, app_version(__DIR__), $opts['replace'] || $onDemand, (int)$opts['keep']);
    if ($onDemand && !@unlink($flag)) { throw new \RuntimeException("Made {$r['name']} but cannot remove $flag."); }
    $line = "{$r['status']} {$r['name']} ({$r['bytes']} bytes, sha256 {$r['sha256']})" . ($r['pruned'] ? '; removed ' . implode(', ', $r['pruned']) : '');
    record_run($out, $now, 'ok', $line);
    if ($opts['verbose'] || stream_isatty(STDOUT)) { echo $line, "\n"; }
    exit(0);
} catch (\Throwable $e) {
    if (is_dir($out)) { record_run($out, $now, 'failed', $e->getMessage()); }
    fwrite(STDERR, 'TaskMind backup failed: ' . $e->getMessage() . "\n");
    exit(1);
}
