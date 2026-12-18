<?php
declare(strict_types=1);
// The backup door (docs/BACKUP.md): read-only, a bearer token only. It loads lib/backup.php alone: no site library, no session,
// no cookie, no workspace key. Like index.php and api.php it binds to its own release's lib by this directory's name.
$instance = preg_match('/^(test|dev)\.seancheren\.com(?::\d+)?$/i', $_SERVER['HTTP_HOST'] ?? '', $m) ? '-' . strtolower($m[1]) : '';
$stamp = preg_match('/^\d{14}-\d+$/', basename(__DIR__)) ? basename(__DIR__) : '';
$lib = getenv('TASKMIND_LIB_DIR') ?: ($stamp !== '' ? '/home/protected/taskmind' . $instance . '/releases/' . $stamp . '/lib' : '');
if ($lib === '' || !is_file($lib . '/backup.php')) { http_response_code(503); header('Cache-Control: no-store'); exit; }
require $lib . '/backup.php';
\TaskMind\Backup\serve(getenv('TASKMIND_BACKUP_DIR') ?: '/home/protected/taskmind-backup' . $instance);
