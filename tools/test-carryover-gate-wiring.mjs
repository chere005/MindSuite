// CalMind's carry-over gate is wired into every path that ships CalMind code, before that path's first upload, and no flag
// can route around it (AGENTS.md: CalMind's most critical feature). A static read of each lane file, run by preflight
// (--fast too): the gate call is there, it precedes the first upload, it is not inside an if/case on a lane flag, and a
// failure ends the run. The checker is proven on tampered copies.
//
//   node --test tools/test-carryover-gate-wiring.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => readFileSync(join(ROOT, file), 'utf8');
/** A lane flag: a gate inside a test of one of these is a gate some run skips. */
const FLAG = /QUICK|GESTURES|DRY|FULL|PLATFORMS|ONLY|SKIP|FORCE/;

/**
 * The lines of a shell script with the stack of if/case/loop conditions open at each, comments and here-documents left out.
 * `fn` marks a function's definition and body: it runs where it is called, not where it stands.
 * @returns {{ n: number, text: string, open: string[], fn: boolean }[]}
 */
export function shellLines(src) {
  const out = [];
  const stack = [];
  let heredoc = null;
  let fnEnd = null;
  src.split('\n').forEach((raw, i) => {
    if (heredoc) { if ((heredoc.dash ? raw.trim() : raw) === heredoc.word) heredoc = null; return; }
    const text = raw.replace(/^\s*#.*$/, '');
    if (!text.trim()) return;
    const def = /^(\s*)[A-Za-z_][A-Za-z0-9_]*\s*\(\)\s*\{(.*)$/.exec(text);
    const fn = fnEnd !== null || !!def;
    if (fnEnd !== null && new RegExp(`^${fnEnd}\\}\\s*$`).test(text)) fnEnd = null;
    else if (def && !/\}\s*$/.test(def[2])) fnEnd = def[1];
    out.push({ n: i + 1, text, open: [...stack], fn });
    const doc = /<<(-?)\s*['"]?([A-Za-z_][A-Za-z0-9_]*)['"]?/.exec(text);
    if (doc) heredoc = { dash: doc[1] === '-', word: doc[2] };
    const words = [...text.matchAll(/(?:^|[;&|({]\s*|\b(?:then|else|do)\s+)(if|elif|case|while|until|for)\b|\b(fi|esac|done)\b(?=\s*(?:$|[;)&|]))/g)];
    for (const w of words) {
      if (w[1] === 'elif') { stack.pop(); stack.push(text); }
      else if (w[1]) stack.push(text);
      else stack.pop();
    }
  });
  return out;
}

/**
 * Problems with one gate call in a shell lane: `call` finds the gate line, `upload` the lines that ship something.
 * @returns {string[]}
 */
export function shellProblems(src, { call, upload, name = 'gate' }) {
  const lines = shellLines(src);
  const at = lines.find((l) => call.test(l.text));
  if (!at) return [`${name}: no gate call`];
  const problems = [];
  // A line that only says what it would do (echo, printf) uploads nothing.
  const first = lines.find((l) => !l.fn && upload.test(l.text) && !/\b(echo|printf)\b/.test(l.text));
  if (first && first.n < at.n) problems.push(`${name}: the gate (line ${at.n}) comes after an upload (line ${first.n}: ${first.text.trim()})`);
  if (at.fn) problems.push(`${name}: the gate (line ${at.n}) is inside a function`);
  const flagged = at.open.find((c) => FLAG.test(c));
  if (flagged) problems.push(`${name}: the gate sits inside "${flagged.trim()}"`);
  const before = at.text.slice(0, at.text.search(/carryover-gate|\$GATE/));
  if (/&&|\|\|/.test(before) || FLAG.test(before)) problems.push(`${name}: the gate line is conditional: ${at.text.trim()}`);
  if (!/\|\|\s*(\{[^}]*exit [1-9]|exit [1-9])/.test(at.text) && !/\|\|\s*\{\s*$/.test(at.text)) problems.push(`${name}: a failed gate does not end the run`);
  return problems;
}

const SH = [
  {
    file: 'CalMind/server/deploy.sh',
    upload: /^\s*(rsync\s|ssh\s+(?!-O\b))|\bupload_to\s+"/,
    calls: { core: /sh tools\/carryover-gate\.sh --core \|\|/, server: /sh tools\/carryover-gate\.sh --server \|\|/, dist: /sh tools\/carryover-gate\.sh --dist \|\|/ },
  },
  {
    file: 'CalMind/server/deploy-test.sh',
    upload: /^\s*(rsync\s|ssh\s+(?!-O\b))/,
    calls: { core: /sh tools\/carryover-gate\.sh --core \|\|/, server: /sh tools\/carryover-gate\.sh --server \|\|/, dist: /sh tools\/carryover-gate\.sh --dist \|\|/ },
  },
  { file: 'CalMind/tools/dtp.sh', upload: /\bgit push\b|server\/deploy\.sh/, calls: { core: /sh tools\/carryover-gate\.sh --core \|\|/ } },
  {
    file: 'CalMind/tools/build-platforms.sh',
    upload: /heavy_lock "|devicectl|release:mac|publish:mac|gh workflow run/,
    calls: { core: /sh tools\/carryover-gate\.sh --core \|\|/ },
  },
  { file: 'CalMind/tools/build-platforms.sh', upload: /heavy_lock "CalMind iOS"|devicectl/, calls: { native: /sh tools\/carryover-gate\.sh --native \|\|/ } },
  { file: 'CalMind/tools/build-platforms.sh', upload: /release:mac|publish:mac/, calls: { dist: /sh tools\/carryover-gate\.sh --dist \|\|/ } },
  { file: 'tools/suite/dtp.sh', upload: /sh tools\/t?dtp\.sh|build-platforms\.sh/, calls: { core: /sh "\$GATE" --core \|\|/ } },
  { file: 'tools/suite/deploy.sh', upload: /server\/deploy\.sh|\.\/deploy\.sh|tools\/deploy\.sh|check:mind-core/, calls: { core: /sh "\$GATE" --core \|\|/ } },
];

test('every shell lane that ships CalMind runs the gate first, unconditionally, and stops on a failure', () => {
  for (const { file, upload, calls } of SH) {
    const src = read(file);
    for (const [name, call] of Object.entries(calls)) assert.deepEqual(shellProblems(src, { call, upload, name: `${file} ${name}` }), []);
  }
  for (const file of ['tools/suite/dtp.sh', 'tools/suite/deploy.sh']) {
    const src = read(file);
    assert.match(src, /^GATE="\$PARENT\/CalMind\/tools\/carryover-gate\.sh"$/m, `${file} runs the CalMind being shipped`);
    assert.match(src, /^\[ -f "\$GATE" \] \|\| \{ echo "[^"]*is missing[^"]*" >&2; exit 1; \}$/m, `${file} refuses when the gate is missing`);
  }
});

test('the checker catches a gate that is missing, late, behind a flag or ignored', () => {
  const call = /sh tools\/carryover-gate\.sh --core \|\|/, upload = /^\s*rsync\s/;
  const good = 'set -e\nsh tools/carryover-gate.sh --core || { echo no >&2; exit 1; }\nrsync -a a b:c\n';
  assert.deepEqual(shellProblems(good, { call, upload }), []);
  assert.match(shellProblems('rsync -a a b:c\n', { call, upload })[0], /no gate call/);
  assert.match(shellProblems('rsync -a a b:c\nsh tools/carryover-gate.sh --core || exit 1\n', { call, upload })[0], /after an upload/);
  assert.match(shellProblems('if [ "$QUICK" = 0 ]; then\n  sh tools/carryover-gate.sh --core || exit 1\nfi\nrsync -a a b:c\n', { call, upload })[0], /inside/);
  assert.match(shellProblems('case "$GESTURES" in\n  1) sh tools/carryover-gate.sh --core || exit 1 ;;\nesac\n', { call, upload })[0], /inside/);
  assert.match(shellProblems('[ "$DRY" = 1 ] || sh tools/carryover-gate.sh --core || exit 1\n', { call, upload })[0], /conditional/);
  assert.match(shellProblems('sh tools/carryover-gate.sh --core || true\n', { call, upload })[0], /does not end the run/);
  // A closed one-line if, a here-document and a comment do not leave the gate "inside" anything.
  assert.deepEqual(shellProblems('if [ "$QUICK" = 1 ]; then echo q; fi\ncat <<EOF\nif x\nEOF\n# if [ "$DRY" = 1 ]; then\nsh tools/carryover-gate.sh --core || exit 1\n', { call, upload }), []);
  // The real deploy.sh with its gate wrapped in --quick, or moved below its first rsync, is caught.
  const real = read('CalMind/server/deploy.sh');
  const core = /sh tools\/carryover-gate\.sh --core \|\|/;
  const deployUpload = SH[0].upload;
  const wrapped = real.replace(/^(sh tools\/carryover-gate\.sh --core .*)$/m, 'if [ "$QUICK" = 0 ]; then\n$1\nfi');
  assert.notEqual(wrapped, real);
  assert.match(shellProblems(wrapped, { call: core, upload: deployUpload }).join(), /inside/);
  const lines = real.split('\n');
  const gateAt = lines.findIndex((l) => core.test(l));
  const moved = [...lines.slice(0, gateAt), ...lines.slice(gateAt + 1)];
  const intoFn = [...moved];
  intoFn.splice(intoFn.findIndex((l) => /^\s*rsync\s/.test(l)) + 1, 0, lines[gateAt]);
  assert.match(shellProblems(intoFn.join('\n'), { call: core, upload: deployUpload }).join(), /inside a function/);
  moved.splice(moved.findIndex((l) => /\bupload_to\s+"/.test(l)) + 1, 0, lines[gateAt]);
  assert.match(shellProblems(moved.join('\n'), { call: core, upload: deployUpload }).join(), /after an upload/);
  assert.match(shellProblems(real.replace(core, 'echo'), { call: core, upload: deployUpload }).join(), /no gate call/);
});

test('MindSuite Desktop runs the gate before building, and its publishers refuse a release without it', () => {
  const mac = read('Desktop/tools/release-mac.cjs');
  const build = mac.split('\n').find((l) => l.includes('electron-builder --mac'));
  assert.ok(build && build.indexOf('calmind-carryover-gate.cjs runtime/calmind') > build.indexOf('${stage}')
    && build.indexOf('calmind-carryover-gate.cjs runtime/calmind') < build.indexOf('electron-builder'), 'release-mac: stage, gate, build');
  assert.ok(mac.indexOf('checkGate(gates, staged)') > 0 && mac.indexOf('checkGate(gates, staged)') < mac.indexOf("'--no-install'"), 'release-mac checks the gate before signing');
  assert.match(mac, /hosted: \{ calmind: staged\.calmind \}, gates,/);

  const pub = read('Desktop/tools/publish-desktop.cjs');
  const fn = pub.slice(pub.indexOf('async function publish('));
  assert.ok(fn.indexOf('checkGate(record.gates, record.hosted)') > 0 && fn.indexOf('checkGate(record.gates, record.hosted)') < fn.indexOf('gh(['), 'publish-desktop checks the gate before GitHub');

  const ci = read('Desktop/tools/release-ci.cjs');
  const asm = ci.slice(ci.indexOf('function assemble('), ci.indexOf('async function publish('));
  assert.ok(asm.indexOf("checkGate(gate, { calmind: manifest.calmind }, { scope: 'core' })") < asm.indexOf('fs.copyFileSync'), 'assemble checks the gate first');
  assert.match(asm, /gates: gate,/);
  const ciPub = ci.slice(ci.indexOf('async function publish('));
  assert.ok(ciPub.indexOf("checkGate(record.gates, record.hosted, { scope: 'core' })") > 0 && ciPub.indexOf("checkGate(record.gates, record.hosted, { scope: 'core' })") < ciPub.indexOf('gh(['), 'release-ci publish checks the gate before GitHub');

  const tool = read('Desktop/tools/calmind-carryover-gate.cjs');
  assert.doesNotMatch(tool, /process\.env/, 'no variable switches the Desktop gate off');
  assert.match(tool, /step\(exec, gate, \['--core'\]\);\n\s*step\(exec, gate, \['--dist', web\]\);/);
  assert.match(tool, /step\(exec, gate, \['--core'\]\);\n\s*step\(exec, gate, \['--core-of', tree\]\);/);
});

test('CalMind\'s own desktop release runs the gate before building, and its publisher refuses a release without it', () => {
  const mac = read('CalMind/apps/desktop/tools/release-mac.cjs');
  const core = mac.indexOf("run('sh', [gateScript, '--core']"), dist = mac.indexOf("run('sh', [gateScript, '--dist']");
  assert.ok(core > 0 && dist > core && dist < mac.indexOf('build:mac'), 'release-mac: --core and --dist before the build');
  assert.ok(mac.indexOf('the one the carry-over gate passed') < mac.indexOf("'--no-install'"), 'release-mac: the packed export is the gated one, checked before signing');
  const pub = read('CalMind/apps/desktop/tools/publish-desktop.cjs');
  const fn = pub.slice(pub.indexOf('async function publish('));
  const refuse = fn.indexOf("gate.carryover !== 'passed'");
  assert.ok(refuse > 0 && refuse < fn.indexOf('gh(['), 'publish-desktop refuses a release with no passed gate before GitHub');
});

/** The run lines of a workflow step, and whether it can be skipped or ignored. */
function step(yaml, name) {
  const lines = yaml.split('\n');
  const at = lines.findIndex((l) => l.trim() === `- name: ${name}`);
  if (at < 0) return null;
  const indent = lines[at].indexOf('-');
  let end = at + 1;
  while (end < lines.length && !(lines[end].trim() && lines[end].search(/\S/) <= indent)) end++;
  const body = lines.slice(at + 1, end).join('\n');
  return { at, body, skippable: /^\s*(if|continue-on-error):/m.test(body) };
}

test('the release workflows run the gate before staging, building or publishing, with no way around it', () => {
  const cal = read('.github/workflows/calmind-desktop-release.yml');
  const calGate = step(cal, 'Carry-over gate');
  assert.ok(calGate && !calGate.skippable && /sh tools\/carryover-gate\.sh --core\b/.test(calGate.body), 'calmind-desktop-release: an unconditional gate step');
  assert.ok(calGate.at < step(cal, 'Stage and package').at, 'calmind-desktop-release: before staging');

  const desk = read('.github/workflows/desktop-release.yml');
  const deskGate = step(desk, 'Carry-over gate');
  assert.ok(deskGate && !deskGate.skippable, 'desktop-release: an unconditional gate step');
  assert.match(deskGate.body, /calmind-carryover-gate\.cjs --core-only --core-of "\$RUNNER_TEMP\/CalMindPin" --out "\$RUNNER_TEMP\/carryover-gate\.json"/);
  assert.ok(step(desk, 'The pinned CalMind desktop app').at < deskGate.at && deskGate.at < step(desk, 'Stage and package').at, 'desktop-release: after the pin is checked out, before staging');
  assert.match(step(desk, 'Assemble the release files').body, /--gate "\$RUNNER_TEMP\/carryover-gate\.json"/);
});

test('the gate script takes no skip', () => {
  const src = read('CalMind/tools/carryover-gate.sh');
  const code = src.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  const assigned = new Set([...code.matchAll(/(?:^|[\s;(])([A-Z_][A-Z0-9_]*)=/g)].map((m) => m[1]));
  const read_ = new Set([...code.matchAll(/\$\{?([A-Z_][A-Z0-9_]*)/g)].map((m) => m[1]));
  const outside = [...read_].filter((v) => !assigned.has(v) && !['TMPDIR', 'JSON'].includes(v));
  assert.deepEqual(outside, [], 'the gate reads no variable it does not set itself (TMPDIR aside)');
  assert.match(src, /^\s*\*\) fail "unknown argument: \$MODE/m, 'an unknown flag fails');
  assert.match(code, /--core\|--native\)/);
  assert.doesNotMatch(code, /exit 0/, 'no early pass');
});

test('the standing rules still say it', () => {
  assert.match(read('AGENTS.md'), /CalMind\/tools\/carryover-gate\.sh` must pass before any CalMind deploy[^\n]*never skip or weaken it/);
  assert.match(read('AGENTS.md'), /PlanMind is only a consumer of CalMind data/);
  assert.match(read('CalMind/AGENTS.md'), /\*\*Carry-over gate:\*\*[^\n]*No flag skips it/);
  assert.match(read('CalMind/AGENTS.md'), /\*\*PlanMind is only a consumer\*\*/);
  assert.match(read('PlanMind/AGENTS.md'), /\*\*CalMind consumer only:\*\*/);
  assert.match(read('PlanMind/AGENTS.md'), /carry-over gate \(`\.\.\/CalMind\/tools\/carryover-gate\.sh`\)/);
});
