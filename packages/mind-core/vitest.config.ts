/**
 * The core suite's clock, pinned where every platform can read it.
 *
 * The `test` script used to be `TZ=America/Chicago vitest`, a POSIX env
 * prefix that cmd.exe (npm's script shell on Windows) reads as a command
 * name, so the suite never ran there. Setting it here works on every shell:
 * this file is loaded in vitest's main process before any worker starts or
 * any test module is imported, and the workers inherit the environment.
 *
 * Why Chicago: the server keeps America/Chicago, and test/gridfuzz.test.ts
 * catches a local-midnight bug only outside UTC. test/timezone.test.ts
 * asserts the pin took, so a pin that silently stops applying fails loudly.
 */
process.env.TZ = 'America/Chicago';

// No `vitest/config` import: this package has no node_modules of its own (the
// runner lives in tools/suite/node_modules), so a bare specifier would not resolve.
// Worker threads, not forked processes: process start-up dominated the run. They
// share this process, so the TZ pin above holds; a test that changes process-wide
// state (env, TZ, cwd) would leak to other files here, and none does.
// testTimeout only catches a hang. The fuzzed suites take a second or two alone and passed vitest's 5 s on a busy build
// machine, which stopped a release (2026-12-28). No test here judges speed by it.
export default { test: { pool: 'threads', testTimeout: 30_000 } };
