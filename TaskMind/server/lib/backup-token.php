<?php
declare(strict_types=1);
/*
 * Mints, rotates or revokes the backup door's token (docs/BACKUP.md). Run over SSH as the site user:
 *
 *   php /home/protected/taskmind/releases/$(basename "$(readlink /home/public/TaskMind)")/lib/backup-token.php mint
 *
 *   status   whether a token is set, and since when
 *   mint     a new token when none is set
 *   rotate   a new token in place of the current one (the old one stops working at once)
 *   revoke   no token: every request is refused
 *   --instance=test|dev  --out=DIR   as for backup-job.php
 *   --pipe   allow printing the token when stdout is not a terminal
 *
 * The token (256 random bits, 64 hex) is printed once on stdout and stored nowhere: only its sha256 is written, to
 * token.sha256 in the backup directory (0640, readable by group web).
 */
namespace TaskMind\Backup;

if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/backup.php';

$cmd = null; $instance = ''; $out = null; $pipe = false;
foreach (array_slice($argv, 1) as $arg) {
    if (in_array($arg, ['status', 'mint', 'rotate', 'revoke'], true) && $cmd === null) { $cmd = $arg; }
    elseif (preg_match('/^--instance=(test|dev)$/D', $arg, $m) === 1) { $instance = '-' . $m[1]; }
    elseif (preg_match('/^--out=(.+)$/D', $arg, $m) === 1) { $out = $m[1]; }
    elseif ($arg === '--pipe') { $pipe = true; }
    else { $cmd = 'usage'; }
}
if ($cmd === null || $cmd === 'usage') { fwrite(STDERR, "usage: backup-token.php status|mint|rotate|revoke [--instance=test|dev] [--out=DIR] [--pipe]\n"); exit(2); }
$out = $out ?? '/home/protected/taskmind-backup' . $instance;
$file = $out . '/' . TOKEN_FILE;
if (!is_dir($out)) { fwrite(STDERR, "No backup directory at $out (docs/BACKUP.md, Install).\n"); exit(1); }
umask(0027);
$set = stored_hash($out) !== null;
switch ($cmd) {
    case 'status':
        echo $set ? 'Token set ' . iso((int)filemtime($file)) . ".\n" : (is_file($file) ? "token.sha256 is not a sha256; every request is refused.\n" : "No token: every request is refused.\n");
        exit(0);
    case 'revoke':
        if (file_exists($file) && !@unlink($file)) { fwrite(STDERR, "Cannot remove $file.\n"); exit(1); }
        echo "Revoked: every request is refused.\n";
        exit(0);
    case 'mint':
    case 'rotate':
        if ($cmd === 'mint' && $set) { fwrite(STDERR, "A token is already set; use rotate to replace it.\n"); exit(1); }
        if (!$pipe && !stream_isatty(STDOUT)) { fwrite(STDERR, "stdout is not a terminal; add --pipe to print the token anyway.\n"); exit(1); }
        try { $token = mint($out); }
        catch (\Throwable $e) { fwrite(STDERR, $e->getMessage() . "\n"); exit(1); }
        echo $token, "\n";
        fwrite(STDERR, ($cmd === 'rotate' ? 'Rotated; the old token no longer works. ' : '') . "Shown once. On the PC: Set-BackupToken.ps1.\n");
        exit(0);
}
