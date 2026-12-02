<?php
declare(strict_types=1);

/**
 * Scratch directories for the shared sign-in's tests. msa_config() takes a POSIX absolute store root (the server is Linux),
 * and that check belongs to the sign-in contract (docs/AUTH-CONTRACT.md), so the tests adapt, never the library. On Windows
 * a temp directory is handed over without its drive letter and with forward slashes (a path from the drive root), which PHP
 * resolves against the current drive; the process moves to that drive's root first when it is on another one. On macOS and
 * Linux every path is returned unchanged.
 */

/** A new, empty 0700 directory under the system temp dir, named `$prefix` plus random hex, as msa_test_path() gives it. */
function msa_test_dir(string $prefix): string
{
    $dir = sys_get_temp_dir() . '/' . $prefix . bin2hex(random_bytes(8));
    mkdir($dir, 0700);
    return msa_test_path($dir);
}

/** `$path` as a drive-less, forward-slash path on Windows (see above); unchanged elsewhere. */
function msa_test_path(string $path): string
{
    if (PHP_OS_FAMILY !== 'Windows' || preg_match('#\A([A-Za-z]):[/\\\\]#', $path, $m) !== 1) { return $path; }
    $cwd = (string) getcwd();
    if (!preg_match('#\A' . $m[1] . ':#i', $cwd)) { chdir($m[1] . ':\\'); }
    $rooted = str_replace('\\', '/', substr($path, 2));
    if (file_exists($path) && realpath($rooted) !== realpath($path)) {
        throw new RuntimeException("$rooted does not resolve to $path");
    }
    return $rooted;
}
