import { createRequire } from 'node:module';
import { test } from '@playwright/test';
const { quiet } = createRequire(import.meta.url)('../../tools/quiet-time.cjs');

/**
 * Judge elapsed time in quiet time (tools/quiet-time.sh says what that is). `body` runs with `judged` true and holds its
 * limits; it may run twice, so it must not trip over its own first run. On a machine too busy to judge it runs once with
 * `judged` false, without the limits, and the test is then reported as skipped with the reason and the measured load.
 */
export async function inQuiet(body: (judged: boolean) => Promise<void>): Promise<void> {
  const info = test.info();
  info.setTimeout(info.timeout + 400_000); // waiting for quiet time is bounded: at most two waits of three minutes
  const { skip } = await quiet(info.title, () => body(true));
  if (!skip) return;
  await body(false);
  console.log(`SKIPPED ${skip}`);
  info.skip(true, skip);
}
