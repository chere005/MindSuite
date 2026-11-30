<?php
/**
 * Scratch-directory helpers for the server test tools, in PHP rather than
 * `rm -rf` / `cp -R` / `mkdir -m` through a shell: cmd.exe has none of them,
 * so on Windows the shell versions failed silently and left scratch behind.
 * Symlinks are removed, never followed.
 */

if (!function_exists('tools_rmtree')) {
    /** Removes each path and everything under it; a missing path is fine. */
    function tools_rmtree(string ...$paths): void
    {
        foreach ($paths as $path) {
            if (is_link($path)) { @unlink($path) || @rmdir($path); continue; }
            if (is_dir($path)) {
                foreach (scandir($path) ?: [] as $name) {
                    if ($name !== '.' && $name !== '..') { tools_rmtree($path . '/' . $name); }
                }
                @rmdir($path);
            } elseif (file_exists($path)) {
                if (!@unlink($path)) { @chmod($path, 0600); @unlink($path); }
            }
        }
    }

    /** Copies $from (a file or a directory tree) to $to, like `cp -R` into a destination that does not exist yet. */
    function tools_copytree(string $from, string $to): void
    {
        if (is_dir($from) && !is_link($from)) {
            if (!is_dir($to) && !mkdir($to, fileperms($from) & 0777, true)) { throw new RuntimeException("cannot create $to"); }
            foreach (scandir($from) ?: [] as $name) {
                if ($name !== '.' && $name !== '..') { tools_copytree($from . '/' . $name, $to . '/' . $name); }
            }
            return;
        }
        if (is_link($from) && PHP_OS_FAMILY !== 'Windows') {
            if (!symlink((string) readlink($from), $to)) { throw new RuntimeException("cannot link $to"); }
            return;
        }
        if (!copy($from, $to)) { throw new RuntimeException("cannot copy $from to $to"); }
        @chmod($to, fileperms($from) & 0777);
    }
}
