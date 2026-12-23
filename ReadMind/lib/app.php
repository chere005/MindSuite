<?php
/**
 * ReadMind's one lib — config, the sign-in gate, and the small helpers the page needs. owner request, 2026-08-23:
 * "make a clone of the site's bookshelf that uses calmind logins and call the new repo ReadMind".
 *
 * NO ACCOUNTS HERE. This app has no account store, no signup flow and no password to hash, on purpose. Sign-in is the
 * suite's one shared sign-in (seancheren-site docs/MINDSUITE-LOGIN.md, "The app entry points"), the only one there is:
 * the site's door, mss_app_gate_with(), is asked on every request and either ends it (303 to /account/?next=, 401 JSON
 * for a background call, 403 for a post that fails its checks, 503 when the instance is off, ReadMind is held or the
 * store cannot be read) or names the signed-in account and its CSRF token. This app has no sign-in form, takes no
 * password and starts no PHP session. Where the site's library or its configuration is missing, or older than the door,
 * every request is a logged 503 (the old login through CalMind's API is retired).
 *
 * THE BASELINE for how to work in this repo is ~/GIT/AgentSuite/AGENTS.md.
 */

require_once __DIR__ . '/store.php';
require_once __DIR__ . '/hitlog.php';

/**
 * Which instance this request is — '' is production, 'test'/'dev' the
 * sandboxes. Same three signals as the site's pages: the directory the
 * code runs from, the request path, and the subdomain the rewrite serves.
 */
function bm_instance(): string
{
    $host = strtolower((string) ($_SERVER['HTTP_HOST'] ?? ''));
    foreach (['test', 'dev'] as $i) {
        if (preg_match('#/' . $i . '/#', __DIR__ . '/') === 1
            || strncmp($_SERVER['REQUEST_URI'] ?? '', '/' . $i . '/', strlen($i) + 2) === 0
            || strncmp($host, $i . '.', strlen($i) + 1) === 0) { return $i; }
    }
    return '';
}

/**
 * Config, derived rather than kept: this app has no secrets of its own. The
 * data key lives beside the data (store.php generates data/.datakey on first
 * use), and the one thing per instance is WHERE data lives and WHICH CalMind
 * answers logins — each instance signs in against its own CalMind, so a test
 * login can never be a production login.
 */
function app_config(): array
{
    static $cfg = null;
    if ($cfg !== null) { return $cfg; }
    $inst = bm_instance();
    $suffix = $inst === '' ? '' : '-' . $inst;
    $onHost = is_dir('/home/protected');
    $cfg = [
        'base'     => $inst === '' ? '' : '/' . $inst,
        'data_dir' => $onHost ? '/home/protected/readmind-data' . $suffix
                              : dirname(__DIR__) . '/data' . $suffix,
        'data_key' => '',
    ];
    // The harness's scratch data dir: the whole seam it needs.
    if (($dd = getenv('READMIND_TEST_DATA')) !== false && $dd !== '') { $cfg['data_dir'] = $dd; }
    $cfg['people'] = app_people();
    return $cfg;
}

/**
 * The role-to-id map from the private config file (config.php beside the app,
 * /home/protected/readmind-config.php on the host, READMIND_CONFIG overrides):
 * ['people' => ['owner' => '<account id>']]. Missing or invalid gives [], and
 * the owner hit-log lane then simply does not exist. This is the one seam.
 */
function app_people(): array
{
    $file = getenv('READMIND_CONFIG');
    if ($file === false || $file === '') {
        $file = is_dir('/home/protected') ? '/home/protected/readmind-config.php' : dirname(__DIR__) . '/config.php';
    }
    if (!is_file($file) || !is_readable($file)) { return []; }
    try {
        $c = (static function (string $f) { return include $f; })($file);
    } catch (\Throwable $e) {
        return [];
    }
    $o = is_array($c) ? ($c['people']['owner'] ?? null) : null;
    if (!is_string($o) || preg_match('/^[a-z0-9_-][a-z0-9_.-]{0,63}$/i', $o) !== 1) { return []; }
    return ['owner' => $o];
}

function suite_base(): string
{
    $b = trim((string) (app_config()['base'] ?? ''), '/');
    return $b === '' ? '' : '/' . $b;
}

// ------------------------------------------------------------------------------------------------ the shared sign-in
//
// Only the site's gate file is loaded, never its auth.php: that library defines app_config(), suite_base(),
// current_user(), user_data_file(), store_*() and hit_*() too, so loading both is a fatal "Cannot redeclare", and its
// app_config() (the site's data directory and key) is not this app's. The door takes the site's configuration as an
// argument (mss_app_gate_with(), a caller that already holds it), so this app reads the instance's own config.php,
// which is where the site's own app_config() reads it from, and hands it over.

/** Stop the request with a plain-text refusal that no cache may keep. */
function bm_refuse(int $status, string $text): never
{
    http_response_code($status);
    header('Content-Type: text/plain; charset=utf-8');
    header('Cache-Control: no-store, private');
    exit($text . "\n");
}

/**
 * The page this app is served at (its directory, from the request path only), for the return target after the account
 * page's sign-in and sign-out. The site's mss_next() still has the last word: anything that is not a plain path on this
 * origin and instance falls back to the suite's home.
 */
function bm_page_path(): string
{
    $path = (string) parse_url((string) ($_SERVER['REQUEST_URI'] ?? ''), PHP_URL_PATH);
    $dir  = substr($path, 0, (int) strrpos($path, '/') + 1);
    return $dir === '' || $dir === '/' ? '/ReadMind/' : $dir;
}

/**
 * Where this instance's copy of the site library is: /home/protected/lib, lib-test or lib-dev on the host, or the
 * directory READMIND_SITE_LIB names (the test harness; the web server never sets it). Null where there is none to ask,
 * a machine that is not the host: no shared sign-in can exist there.
 */
function bm_site_lib(): ?string
{
    $env = getenv('READMIND_SITE_LIB');
    if (is_string($env) && $env !== '') { return $env; }
    if (!is_dir('/home/protected')) { return null; }
    $inst = bm_instance();
    return '/home/protected/lib' . ($inst === '' ? '' : '-' . $inst);
}

/**
 * The shared sign-in's answer for this request, the only sign-in there is, asked once, before any session is read.
 * It returns ['user', 'csrf', 'signout' => ['action', 'next', 'account']] for a request that holds a valid shared cookie
 * session (never a bearer, scoped or not; never a PHP session). `signout` is where the page's Sign out form posts and
 * where the account page then sends the browser (the sign-in that returns here). Without a session the gate ends the
 * request itself; an instance that is off or ReadMind held is the gate's 503. Anything else that keeps it from answering
 * (no site library on this machine, the gate file or the configuration missing or broken, a library older than the door,
 * a configuration for another instance, an answer without an account or a token) is a logged 503 here.
 */
function bm_gate(): array
{
    static $gate = null;
    if ($gate !== null) { return $gate; }
    $dir = bm_site_lib();
    try {
        if ($dir === null) { throw new RuntimeException('there is no site library on this machine'); }
        $door = $dir . '/mindsuite-site-auth.php';
        if (!is_file($door)) { throw new RuntimeException("the site library has no gate file at $dir"); }
        // An older site library's mss_auth_input() reads a sign-up code constant from its auth.php. This app never signs
        // anyone up, so an empty code (sign-up refused) is exactly right.
        if (!defined('SIGNUP_CODE')) { define('SIGNUP_CODE', ''); }
        require_once $door;
        // Older than the door: there is no sign-in to ask.
        if (!function_exists('mss_app_gate_with')) { throw new RuntimeException('the site library has no gate (older than the door)'); }
        $file = $dir . '/config.php';
        if (!is_file($file)) { throw new RuntimeException("the site library has no configuration at $dir"); }
        $site = (static function (string $f) { return require $f; })($file);
        if (!is_array($site)) { throw new RuntimeException('the site configuration is not an array'); }
        $inst = bm_instance();
        // The instance this app thinks it is serving must be the instance the configuration is for: the switch, the hold,
        // the store and the cookie all come from it.
        if (mss_instance($site) !== ($inst === '' ? 'prod' : $inst)) { throw new RuntimeException('the site configuration is for another instance'); }
        $answer = mss_app_gate_with($site, 'readmind', ['next' => bm_page_path()]);
    } catch (Throwable $e) {
        error_log('ReadMind sign-in unavailable: ' . get_class($e) . ': ' . $e->getMessage());
        bm_refuse(503, 'ReadMind: sign-in is temporarily unavailable.');
    }
    $user = is_array($answer) ? ($answer['user'] ?? null) : null;
    $csrf = is_array($answer) ? ($answer['csrf'] ?? null) : null;
    if (!is_string($user) || preg_match('/\A[a-z0-9_-]{2,20}\z/', $user) !== 1 || !is_string($csrf) || $csrf === '') {
        error_log('ReadMind shared sign-in gave an unusable answer');
        bm_refuse(503, 'ReadMind: sign-in is temporarily unavailable.');
    }
    $account = mss_url_prefix($site, $_SERVER) . '/account/';
    return $gate = ['user' => $user, 'csrf' => $csrf, 'signout' => [
        'action' => $account, 'next' => mss_account_url($site, $_SERVER, bm_page_path()), 'account' => $account]];
}

/** Where Sign out posts (see bm_gate()). */
function bm_signout(): array
{
    return bm_gate()['signout'];
}

/**
 * This request's path without its query, for the redirects that must come back to this page (after a post, a sign-in or
 * a sign-out). The page was cloned from the site's bookshelf, which had this helper in its auth library; this app has
 * no such library, so the call in public/index.php was left without a function and every post action ended in a fatal
 * error. Leading slashes and backslashes collapse to one slash (a browser reads `/\host` as `//host`), so a request line
 * like `//host/x` can never turn the redirect into a protocol-relative one.
 */
function bm_self_path(): string
{
    $uri  = (string) ($_SERVER['REQUEST_URI'] ?? '/');
    $q    = strpos($uri, '?');
    $path = $q === false ? $uri : substr($uri, 0, $q);
    return '/' . ltrim($path, "/\\");
}

function current_user(): ?string
{
    return $_SESSION['user'] ?? null;
}

/**
 * Per-user data file, filename-safe. The name is squeezed to [A-Za-z0-9_-], the same contract as the site's.
 *
 * ONE name, ONE file, spelled exactly. A reader is filed under the spelling their account has (CalMind's reply while
 * ReadMind keeps its own sign-in, the shared account's lowercase id under the shared one) and nothing is looked up by
 * case: CalMind matches usernames exactly, so 'Alex' and 'alex' can be two people, and a lookup that fell back to "the
 * one file that differs only in case" would hand one of them the other's shelf (anyone can register the lowercase twin
 * of an existing account). A shelf filed under another case therefore stays unseen, never merged, renamed or deleted;
 * the shared importer refuses mixed-case CalMind names for the same reason, and moving such a shelf is the operator's
 * word, not a guess made here on every request.
 */
function user_data_file(string $dir, string $base, ?string $user = null): string
{
    $u    = $user ?? (current_user() ?? 'default');
    $safe = preg_replace('/[^A-Za-z0-9_-]/', '_', $u);
    return rtrim($dir, '/') . "/{$base}-{$safe}.json";
}

/** The file whose lock covers every change to one reader's data (store_lock()). */
function user_lock_file(string $dir): string
{
    return dirname(user_data_file($dir, 'lock')) . '/.' . basename(user_data_file($dir, 'lock'), '.json');
}

/** The gate: it returns for a signed-in reader, and the site's door (or a 503) ends the request for anyone else. */
function require_login(string $area): void
{
    // The shared sign-in (see bm_gate()) is the only way in: this app has no form and no session of its own. What a
    // signed-in reader's session holds is a plain array for this one request, built from the gate's answer alone, so
    // nothing the browser sends can fill it, and the page and its helpers read it as they always have.
    $gate = bm_gate();
    $_SESSION = ['user' => $gate['user'], 'csrf' => $gate['csrf']];
    hit_log('ReadMind', $gate['user']);
}

/**
 * ReadMind's settings window — the shell of the suite's (same ids, so the
 * page's own theme-picker script binds unchanged) with the parts that cannot
 * be true here cut out. No password form: the password is a CalMind account's
 * (the suite account), and the one place to
 * change it is CalMind (or the account page). No suite theme row: this app's
 * themes are the book themes the $extra slot carries.
 */
function settings_modal_html(string $extra = ''): string
{
    $u = htmlspecialchars(current_user() ?? '', ENT_QUOTES);
    $so = bm_signout();
    $kind = 'your MindSuite account';
    $note = 'Password and sign-in changes live on the <a href="' . htmlspecialchars($so['account'], ENT_QUOTES) . '">account page</a> — this app stores no password.';
    return <<<HTML
<div class="setmodal-backdrop" id="setBackdrop">
  <div class="setmodal">
    <h2>Settings</h2>
    <p class="setwho">Signed in as <strong>{$u}</strong> &middot; {$kind}</p>
    <p class="setnote">{$note}</p>
    {$extra}
    <div class="setactions">
      <button type="button" class="setact setdone" id="setDone" title="Done" aria-label="Done">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5"
             stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>
      </button>
    </div>
  </div>
</div>
HTML;
}

function settings_modal_styles(): string
{
    return <<<'CSS'
    .setmodal-backdrop { position: fixed; inset: 0; background: rgba(0,0,0,0.55); display: none;
                         align-items: center; justify-content: center; z-index: 60; }
    .setmodal-backdrop.open { display: flex; }
    .setmodal { background: var(--surface, #1d2124); border: var(--ring) solid var(--line, #32383c);
                border-radius: 14px; padding: 1.4rem 1.6rem; width: min(340px, 88vw); }
    .setmodal h2 { margin: 0 0 0.3rem; font-size: 1.05rem; }
    .setmodal .setwho { margin: 0; color: var(--text-dim, #a9a59a); font-size: 0.85rem; }
    .setmodal .setnote { margin: 0.5rem 0 0; color: var(--muted, #726e64); font-size: 0.78rem; }
    .setmodal .setnote a { color: var(--accent, #5fb6ac); }
    .setmodal .setactions { display: flex; justify-content: flex-end; margin-top: 1.2rem; }
    .setmodal .setact { background: var(--accent, #5fb6ac); color: var(--accent-ink, #0d1f1d);
                        border: 0; border-radius: 999px; padding: 0.5rem 0.9rem; cursor: pointer;
                        display: inline-flex; align-items: center; }
CSS;
}

function settings_modal_script(): string
{
    return <<<'JS'
<script>(function () {
  var btn = document.getElementById('setBtn'), back = document.getElementById('setBackdrop');
  if (!btn || !back) { return; }
  var close = function () {
    var wasOpen = back.classList.contains('open');
    back.classList.remove('open');
    var user = document.getElementById('userBtn'); if (wasOpen && user && user.closest('.ms-app-bar')) { user.focus(); }
  };
  btn.addEventListener('click', function (e) {
    e.stopPropagation();
    var menu = document.getElementById('userMenu'); if (menu) { menu.hidden = true; }
    var user = document.getElementById('userBtn'); if (user) { user.setAttribute('aria-expanded', 'false'); }
    back.classList.add('open');
  });
  document.getElementById('setDone').addEventListener('click', close);
  back.addEventListener('click', function (e) { if (e.target === back) { close(); } });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { close(); } });
})();</script>
JS;
}

/** Per-user prefs file — the book theme lives in it, same as the bookshelf's. */
function theme_file(): string
{
    return user_data_file(app_config()['data_dir'], 'prefs');
}

/**
 * The suite theme layer, deliberately empty. The book themes are COMPLETE
 * palettes — every variable the page reads — so the suite's base layer would
 * only paint variables the very next rule overwrites. The page hides the
 * suite theme row for the same reason; this keeps the same call sites as the
 * bookshelf so a future diff between the two stays readable.
 */
function theme_css(): string { return ''; }

/**
 * Two-press delete, used everywhere instead of a confirm() box or an Undo button.
 * Mark any delete control `needs-confirm`: the first press arms it (fills red), the
 * second goes through. Arming disarms itself after a few seconds, and only one
 * control is ever armed, so a stray tap can't leave a landmine somewhere off screen.
 *
 * Emit these in pages that don't already use chrome_styles()/chrome_script().
 */
function confirm_delete_styles(): string
{
    return <<<CSS
    .needs-confirm.armed {
      background: #b3261e; border-color: #f66; color: #fff; font-weight: 700;
    }
    .needs-confirm.armed:hover { background: #d0342c; border-color: #f88; color: #fff; }
    CSS;
}

function confirm_delete_script(): string
{
    // Capture phase, so this runs before the page's own submit/click handlers.
    return <<<'JS'
<script>(function () {
  var armed = null, timer = null;
  // Tell the server this was confirmed. Destructive handlers refuse without it, so a
  // stale or broken page can't delete anything on a single tap.
  function confirmed(b) {
    if (b.form && !b.form.querySelector('input[name="confirm"]')) {
      var c = document.createElement('input');
      c.type = 'hidden'; c.name = 'confirm'; c.value = '1';
      b.form.appendChild(c);
    }
    disarm();
  }
  function disarm() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (armed) { armed.classList.remove('armed'); armed = null; }
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('.needs-confirm');
    if (!b) { disarm(); return; }          // tapping anything else calls it off
    if (b === armed) { confirmed(b); return; }   // second press: let the click through
    if (b.closest('.swiped')) { confirmed(b); return; }   // the swipe was the first press
    e.preventDefault();
    e.stopPropagation();
    disarm();
    armed = b;
    // The button keeps its own label — arming just fills it red. A × that turned into
    // the word "Delete?" resized the row it sat in and read as a different control.
    b.classList.add('armed');
    timer = setTimeout(disarm, 4000);
  }, true);
})();</script>
JS;
}

/**
 * Carry edit mode through a POST. Any form submitted while editing picks up an
 * `edit` field, so the handler's redirect can hand edit mode back and you aren't
 * dropped out of it just for adding something.
 *
 * This posted flag is the ONLY thing that may put edit mode in a redirect: the
 * server echoes it and never originates it, so the sole ways into edit mode are the
 * gestures (long-press / double-click). A handler that appended edit=1 on its own
 * meant a swipe-delete — made from outside edit mode on purpose — dumped you into it.
 */
function keep_edit_script(): string
{
    // Both halves are needed: the submit listener covers real submits, and the patched
    // prototype covers programmatic form.submit() (the rename fields' Enter/blur, the
    // pencil window's Save), which fires no submit event at all — without it, gating
    // the server on the posted flag would kick you out of edit mode on every rename.
    return <<<'JS'
<script>(function () {
  function stamp(f) {
    if (!f || f.tagName !== 'FORM') { return; }
    if (!document.body.classList.contains('editing')) { return; }
    if (f.querySelector('input[name="edit"]')) { return; }
    var i = document.createElement('input');
    i.type = 'hidden'; i.name = 'edit'; i.value = '1';
    f.appendChild(i);
  }
  document.addEventListener('submit', function (e) { stamp(e.target); }, true);
  var native = HTMLFormElement.prototype.submit;
  HTMLFormElement.prototype.submit = function () { stamp(this); return native.apply(this, arguments); };
})();</script>
JS;
}
