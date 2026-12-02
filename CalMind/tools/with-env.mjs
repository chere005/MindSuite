#!/usr/bin/env node
// `node tools/with-env.mjs NAME=value [NAME=value ...] command [args ...]`: runs the command with those variables set.
// An npm script's inline `NAME=value command` is POSIX shell syntax; cmd.exe (npm's script shell on Windows) refuses it.
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
const env = { ...process.env };
while (args.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(args[0])) {
  const pair = args.shift();
  const at = pair.indexOf('=');
  env[pair.slice(0, at)] = pair.slice(at + 1);
}
if (!args.length) {
  console.error('usage: node tools/with-env.mjs NAME=value [NAME=value ...] command [args ...]');
  process.exit(2);
}
// The shell finds npm (npm.cmd on Windows) the way the script line would have; the arguments here are the package.json's own.
const result = spawnSync(args.join(' '), { stdio: 'inherit', env, shell: true });
if (result.error) { console.error(result.error.message); process.exit(1); }
process.exit(result.status ?? 1);
