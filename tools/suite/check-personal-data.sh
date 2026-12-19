#!/bin/sh
# Does any tracked file carry a device, a team, a person or a machine path?
#
#   sh tools/suite/check-personal-data.sh              check the tracked files of this suite checkout
#   sh tools/suite/check-personal-data.sh --self-test  prove the check on a scratch repo (no real data read)
#
# Machine- and person-specific values live in the untracked
# <app>/.local/machine.env (CalMind/tools/machine-env.sh). This check fails when a
# tracked file contains:
#   - a UDID-shaped string (8 hex, a dash, 16 hex) other than the all-zero placeholders
#   - an Apple team id in a team context (DEVELOPMENT_TEAM, appleTeamId, APPLE_TEAM_ID=, <ID>.com.<bundle>)
#   - a gmail address
#   - a /Users/<name>/ path other than the placeholders (alice, example, runner, Shared, you)
#   - any value present in a machine file on this Mac (the app .local/machine.env files of this
#     checkout and of the main checkout a worktree hangs off, plus MIND_MACHINE_ENV; and
#     the values in the apps' deploy.conf files)
#   - any whitespace-free token whose SHA-256 is listed in a LOCAL, untracked hash list
#     (.local/personal-data.sha256 at the suite root of this checkout or of the main checkout a worktree hangs
#     off, or the file named by MIND_PERSONAL_HASHES). The list is never committed: a tracked list of
#     plain SHA-256 digests of short names is a dictionary-attack oracle, so a checkout without the
#     file (CI, a fresh clone) skips this one rule and says so.
#   - a tracked file that is itself a list of value digests (5 or more lines that are a bare SHA-256)
# A LOCAL, untracked allow list (~/Library/Application Support/MindSuite/personal-allow.sha256, or the file named
# by MIND_PERSONAL_ALLOW; same shape as needle-allow.sha256) lets a known false positive pass the last two value
# rules (machine-file value, hash list) and nothing else. Each entry is sha256(path NUL line), which clears that exact
# line in that exact file, or sha256(path NUL lowercase token-or-value), which clears that token or machine value
# anywhere in that one file. The same text in any other path still fails. MIND_PERSONAL_PATHS names a file of
# "<scanned path> TAB <real path>" lines (public-scan.sh writes it for the blobs it scans as b/<oid>.txt): an entry
# must then hold for every real path of the blob.
# Output never prints a matched personal value, only file:line and which rule matched.
set -e
cd "$(dirname "$0")/../.."
. tools/suite/python.sh
mind_python || exit 1
exec $MIND_PYTHON - "$@" <<'PY'
import hashlib, os, re, subprocess, sys, tempfile

HERE = os.getcwd()                       # the suite root
SUITE = HERE
HASH_NAME = os.path.join('.local', 'personal-data.sha256')
ALLOW_DEFAULT = os.path.expanduser('~/Library/Application Support/MindSuite/personal-allow.sha256')
# Where the list sat before CoreMind was folded into the suite root (2026-11-29); still read if present.
LEGACY_HASH_NAME = os.path.join('CoreMind', '.local', 'personal-data.sha256')
DIGEST_LINE = re.compile(r'^[0-9a-fA-F]{64}(\s|$)')

UDID = re.compile(r'(?<![0-9A-Za-z])[0-9A-Fa-f]{8}-[0-9A-Fa-f]{16}(?![0-9A-Za-z])')
UDID40 = re.compile(r'(?<![0-9A-Za-z])[0-9A-Fa-f]{40}(?![0-9A-Za-z])')
TEAM = [
    re.compile(r'(?:DEVELOPMENT_TEAM|APPLE_DEVELOPMENT_TEAM|APPLE_TEAM_ID|appleTeamId|developmentTeam)["\']?\s*[=:]\s*["\']?([A-Z0-9]{10})\b'),
    re.compile(r'(?<![A-Za-z0-9])([A-Z0-9]{10})\.com\.[a-z]'),
]
GMAIL = re.compile(r'@gmail' + r'\.com', re.I)
HOMEPATH = re.compile(r'/Users/([A-Za-z0-9._-]+)')
OK_HOME = {'alice', 'example', 'runner', 'Shared', 'you', 'me', 'name', 'user', 'username'}
OK_TEAM = {'TEAMID0000'}
TOKEN = re.compile(r'[A-Za-z0-9_\-]+')


def tracked(root):
    out = subprocess.run(['git', '-C', root, 'ls-files', '-z'], capture_output=True, check=True).stdout
    return [p for p in out.decode('utf-8', 'replace').split('\0') if p]


def read_text(root, p):
    fp = os.path.join(root, p)
    if not os.path.isfile(fp) or os.path.islink(fp) or os.path.getsize(fp) > 4_000_000:
        return None
    b = open(fp, 'rb').read()
    if b'\0' in b:
        return None
    return b.decode('utf-8', 'replace')


def env_values(path, only=None):
    vals = []
    try:
        for line in open(path, encoding='utf-8'):
            line = line.strip()
            if not line or line.startswith('#') or '=' not in line:
                continue
            k, v = line.split('=', 1)
            v = v.strip().strip('"').strip("'")
            if k.endswith('_PHONES') or len(v) < 5 or (only and not only(k)):
                continue
            vals.append(v)
    except OSError:
        pass
    return vals


def local_roots(root):
    roots = [root]
    try:
        common = subprocess.run(['git', '-C', root, 'rev-parse', '--git-common-dir'], capture_output=True, text=True).stdout.strip()
        if common:
            main = os.path.dirname(os.path.abspath(os.path.join(root, common)))
            if main not in roots:
                roots.append(main)
    except Exception:
        pass
    return roots


def local_value_files(root):
    files = []
    for r in local_roots(root):
        for app in ('CalMind', 'MealMind', 'AcctMind', 'PlanMind', 'TaskMind', 'ReadMind'):
            files.append(os.path.join(r, app, '.local', 'machine.env'))
            files.append(os.path.join(r, app, 'deploy.conf'))
            files.append(os.path.join(r, app, 'server', 'deploy.conf'))
    if os.environ.get('MIND_MACHINE_ENV'):
        files.append(os.environ['MIND_MACHINE_ENV'])
    return files


def hash_files(root):
    files = [os.path.join(r, n) for r in local_roots(root) for n in (HASH_NAME, LEGACY_HASH_NAME)]
    if os.environ.get('MIND_PERSONAL_HASHES'):
        files.append(os.environ['MIND_PERSONAL_HASHES'])
    return files


def load_hashes(root):
    found, hashes = [], set()
    for f in hash_files(root):
        try:
            got = {l.split()[0] for l in open(f) if l.strip() and not l.startswith('#')}
        except OSError:
            continue
        found.append(f)
        hashes |= got
    return hashes, found


def load_allow(path=None):
    p = path or os.environ.get('MIND_PERSONAL_ALLOW') or ALLOW_DEFAULT
    got = set()
    try:
        for l in open(p):
            w = l.split()
            if w and re.fullmatch(r'[0-9a-f]{64}', w[0]):
                got.add(w[0])
    except OSError:
        pass
    return got


def load_path_map(path=None):
    """{scanned path: [real path, ...]} from MIND_PERSONAL_PATHS (lines "scanned TAB real"; repeat a scanned path per real path)."""
    p = path or os.environ.get('MIND_PERSONAL_PATHS')
    got = {}
    if not p:
        return got
    with open(p, encoding='utf-8', errors='replace') as f:
        for l in f:
            l = l.rstrip('\n')
            if '\t' in l:
                k, v = l.split('\t', 1)
                got.setdefault(k, []).append(v)
    return got


def sha(s):
    return hashlib.sha256(s.encode('utf-8', 'replace')).hexdigest()


def scan(root, local_values, hashes, skip=(), allow=(), paths=None):
    findings = []
    lowered = [v.lower() for v in local_values]
    memo = {}  # token -> on the hash list; the same token always gives the same answer
    allow = set(allow)
    paths = paths or {}
    for p in tracked(root):
        if p in skip:
            continue
        text = read_text(root, p)
        if text is None:
            continue
        real = paths.get(p) or [p]

        def allowed(s):
            # an entry must hold at every real path of the file (a blob shared by two paths passes only if both allow it)
            return bool(allow) and all(sha(r + '\0' + s) in allow for r in real)
        low_text = text.lower()
        values_here = [v for v in lowered if v in low_text]  # a value absent from the file is on none of its lines
        digests = [n for n, line in enumerate(text.split('\n'), 1) if DIGEST_LINE.match(line)]
        if len(digests) >= 5:
            findings.append((p, digests[0], 'a tracked list of value digests'))
        for n, line in enumerate(text.split('\n'), 1):
            def hit(rule):
                findings.append((p, n, rule))
            for m in UDID.finditer(line):
                if not m.group(0).startswith('00000000-'):
                    hit('UDID-shaped string')
            for rx in TEAM:
                for m in rx.finditer(line):
                    if m.group(1) not in OK_TEAM:
                        hit('Apple team id')
            if GMAIL.search(line):
                hit('gmail address')
            for m in HOMEPATH.finditer(line):
                if m.group(1) not in OK_HOME and not m.group(1).startswith('<'):
                    hit('home-directory path')
            low = line.lower()
            if UDID40.search(line) and re.search(r'udid|device', low):
                hit('UDID-shaped string (40 hex)')
            if allowed(line):
                continue  # only the value rules below are skipped; the shape rules above always ran
            for v in values_here:
                if v in low and not allowed(v):
                    hit('a value from a local machine file')
            if hashes:
                for t in TOKEN.findall(line):
                    if len(t) < 4:
                        continue
                    if allowed(t.lower()):
                        continue
                    h = memo.get(t)
                    if h is None:
                        h = memo[t] = (hashlib.sha256(t.encode()).hexdigest() in hashes
                                       or hashlib.sha256(t.lower().encode()).hexdigest() in hashes)
                    if h:
                        hit('a scrubbed value (hash list)')
    return findings


def run(root):
    values = set()
    for f in local_value_files(root):
        deploy = os.path.basename(f) == 'deploy.conf'
        values.update(env_values(f, (lambda k: k == 'SSH_DEST' or k.endswith('_DEPLOY_HOST')) if deploy else None))
    # a value the placeholder sample also carries is not personal
    sample = os.path.join(root, 'CalMind', 'tools', 'machine.env.sample')
    values -= set(env_values(sample))
    values = {v for v in values if 'example' not in v and 'your-existing' not in v and 'region' not in v}
    hashes, found = load_hashes(root)
    allow = load_allow()
    findings = scan(root, values, hashes, allow=allow, paths=load_path_map())
    seen = sorted(set(findings))
    for p, n, rule in seen:
        print('  FAIL %s:%d — %s' % (p, n, rule))
    note = '%d digest(s) from %d local hash list(s)' % (len(hashes), len(found)) if found else 'no local hash list here, that rule skipped'
    if allow:
        note += ', %d local allow entr%s' % (len(allow), 'y' if len(allow) == 1 else 'ies')
    print('check-personal-data: %d value(s) from local machine files compared, %s, %d finding(s)' % (len(values), note, len(seen)))
    return 1 if seen else 0


def self_test():
    tmp = tempfile.mkdtemp(prefix='personaldata.')
    subprocess.run(['git', 'init', '-q', tmp], check=True)
    ok = True

    def case(name, content, want, local=(), hashes=(), allow=(), path='f.txt', paths=None):
        nonlocal ok
        subprocess.run(['git', '-C', tmp, 'rm', '-rqf', '--cached', '--ignore-unmatch', '.'], check=True)
        fp = os.path.join(tmp, path)
        os.makedirs(os.path.dirname(fp), exist_ok=True)
        open(fp, 'w').write(content)
        subprocess.run(['git', '-C', tmp, 'add', path], check=True)
        got = bool(scan(tmp, set(local), set(hashes), allow=allow, paths=paths))
        good = got == want
        ok = ok and good
        print('  %s %s' % ('ok  ' if good else 'FAIL', name))

    hexs = '0123' + 'ABCD' + '-' + '0123456789ABCDEF'
    case('a UDID-shaped string is refused', 'phone ' + hexs + '\n', True)
    case('the zero placeholder UDID is allowed', 'phone 00000000-0000000000000001\n', False)
    case('a team id in DEVELOPMENT_TEAM is refused', 'DEVELOPMENT_TEAM = ' + 'ABCDE12345' + ';\n', True)
    case('a team id in an appID is refused', '"' + 'ABCDE12345' + '.com.example.app"\n', True)
    case('the placeholder team id is allowed', 'APPLE_TEAM_ID=TEAMID0000\n', False)
    case('a gmail address is refused', 'mail me at x' + '@gmail' + '.com\n', True)
    case('a home path is refused', 'cd /Users/' + 'bob' + '/code\n', True)
    case('the placeholder home path is allowed', 'cd /Users/alice/code\n', False)
    case('a value from a local machine file is refused', 'name: Some Phone Name\n', True, local=['Some Phone Name'])
    case('a value not in the local file passes', 'name: Other\n', False, local=['Some Phone Name'])
    h = hashlib.sha256(b'Quuxington').hexdigest()
    case('a token on the hash list is refused', 'about Quuxington today\n', True, hashes=[h])
    case('a token on the hash list is refused in any letter case', 'about quuxington today\n', True, hashes=[hashlib.sha256(b'quuxington').hexdigest()])
    case('a local value is refused in any letter case', 'name: SOME PHONE NAME\n', True, local=['Some Phone Name'])
    case('a tracked list of value digests is refused', ''.join(hashlib.sha256(b'v%d' % i).hexdigest() + '\n' for i in range(5)), True)
    case('a few digests in a file are allowed', ''.join(hashlib.sha256(b'v%d' % i).hexdigest() + '\n' for i in range(4)), False)
    case('a 40-hex UDID on a device line is refused', 'udid ' + 'a1' * 20 + '\n', True)
    case('a 40-hex commit hash alone passes', 'commit ' + 'a1' * 20 + '\n', False)
    case('a token off the hash list passes', 'about Quuxingtons today\n', False, hashes=[h])
    # the local allow list: sha256(path NUL line) or sha256(path NUL lowercase token), scoped to that one path
    words = 'data/words.txt'
    line = 'maple Quuxington'
    by_line = [sha(words + '\0' + line)]
    by_token = [sha(words + '\0' + 'quuxington')]
    by_value = [sha(words + '\0' + 'some phone name')]
    case('an allowed line in data/words.txt passes the hash list', line + '\n', False, hashes=[h], allow=by_line, path=words)
    case('an allowed line in data/words.txt passes a machine value', 'maple Some Phone Name\n', False,
         local=['Some Phone Name'], allow=[sha(words + '\0' + 'maple Some Phone Name')], path=words)
    case('the same allowed line in another path still fails', line + '\n', True, hashes=[h], allow=by_line, path='data/other.txt')
    case('the same allowed line under another directory still fails', line + '\n', True, hashes=[h], allow=by_line, path='x/data/words.txt')
    case('another line in the allowed file still fails', 'winter Quuxington\n', True, hashes=[h], allow=by_line, path=words)
    case('a machine value elsewhere still fails', 'name: Some Phone Name\n', True, local=['Some Phone Name'], allow=by_line, path='README.md')
    case('a machine value on another line of the allowed file still fails', 'x Some Phone Name\n', True,
         local=['Some Phone Name'], allow=by_line, path=words)
    case('an allowed token passes in its own file', 'more Quuxington\n', False, hashes=[h], allow=by_token, path=words)
    case('an allowed token still fails in another file', 'more Quuxington\n', True, hashes=[h], allow=by_token, path='data/blocked.txt')
    case('an allowed machine value passes in its own file', 'x Some Phone Name\n', False, local=['Some Phone Name'], allow=by_value, path=words)
    case('an allowed machine value still fails in another file', 'x Some Phone Name\n', True, local=['Some Phone Name'], allow=by_value, path='notes.txt')
    case('an allowed line never clears a UDID on it', line + ' ' + hexs + '\n', True, allow=[sha(words + '\0' + line + ' ' + hexs)], path=words)
    case('an allowed line never clears a home path on it', line + ' /Users/' + 'bob' + '/x\n', True,
         allow=[sha(words + '\0' + line + ' /Users/' + 'bob' + '/x')], path=words)
    # a scanned blob (b/<oid>.txt) is judged at its real paths: every one of them must allow it
    case('a blob whose only real path is allowed passes', line + '\n', False, hashes=[h], allow=by_line, path='b/1.txt',
         paths={'b/1.txt': [words]})
    case('a blob also at another real path still fails', line + '\n', True, hashes=[h], allow=by_line, path='b/1.txt',
         paths={'b/1.txt': [words, 'docs/words.txt']})
    case('a blob judged by its scanned name does not match the real path', line + '\n', True, hashes=[h], allow=by_line, path='b/1.txt')
    # the allow list and the path map are read from local files; comments skipped
    af = os.path.join(tmp, 'allow.sha256')
    open(af, 'w').write('# comment\n' + by_line[0] + '  data/words.txt line\n')
    pf = os.path.join(tmp, 'paths.tsv')
    open(pf, 'w').write('b/1.txt\t' + words + '\nb/1.txt\tdocs/w.txt\n')
    good = load_allow(af) == set(by_line) and load_path_map(pf) == {'b/1.txt': [words, 'docs/w.txt']}
    good = good and load_allow(os.path.join(tmp, 'absent')) == set()
    ok = ok and good
    print('  %s %s' % ('ok  ' if good else 'FAIL', 'a local allow list and a path map are loaded, comments skipped'))
    subprocess.run(['git', '-C', tmp, 'rm', '-rqf', '--cached', '--ignore-unmatch', '.'], check=True)
    # the hash list is local: found beside a checkout (or named by the environment), absent means skipped
    home = tempfile.mkdtemp(prefix='personaldata.home.')
    subprocess.run(['git', 'init', '-q', home], check=True)
    os.makedirs(os.path.join(home, '.local'))
    got, found = load_hashes(home)
    good = not got and not found
    ok = ok and good
    print('  %s %s' % ('ok  ' if good else 'FAIL', 'no local hash list: nothing loaded, nothing fails'))
    open(os.path.join(home, '.local', 'personal-data.sha256'), 'w').write('# comment\n' + h + '  Quuxington\n')
    got, found = load_hashes(home)
    good = got == {h} and len(found) == 1
    ok = ok and good
    print('  %s %s' % ('ok  ' if good else 'FAIL', 'a local hash list is loaded, comments skipped'))
    # the findings never print the value
    fp = os.path.join(tmp, 'f.txt')
    open(fp, 'w').write('x ' + hexs + '\n')
    subprocess.run(['git', '-C', tmp, 'add', 'f.txt'], check=True)
    printed = repr(scan(tmp, set(), set()))
    good = hexs not in printed
    ok = ok and good
    print('  %s findings carry no matched value' % ('ok  ' if good else 'FAIL'))
    return 0 if ok else 1


if '--self-test' in sys.argv[1:]:
    sys.exit(self_test())
sys.exit(run(SUITE))
PY
