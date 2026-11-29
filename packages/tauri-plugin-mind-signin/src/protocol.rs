// The protocol half of the shells' sign-in: pure Rust, no tauri, so every rule here is a unit test.
//
// The shell opens the site's /account/app/ in the system's authentication browser (ASWebAuthenticationSession on iOS, a
// Custom Tab on Android, the default browser with a loopback return on the desktop) with a PKCE S256 challenge (RFC 7636)
// and a 256-bit state. The site answers with ONE code at the exact return address (RFC 8252: "<identifier>:/signin" on a
// phone, "http://127.0.0.1:<port>/signin" on the desktop). The shell redeems it at /account/app/session.php for a fixed
// native_<app> cookie, which it writes into its own webview. Nothing here logs or formats a code, verifier, token or the
// callback address.

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use sha2::{Digest, Sha256};
use url::Url;

/// One sign-in's secrets: the verifier stays in the shell, the challenge and state go to the site.
pub struct Pkce {
    pub verifier: String,
    pub challenge: String,
    pub state: String,
}

fn random_b64(bytes: usize) -> Result<String, String> {
    let mut buf = vec![0u8; bytes];
    getrandom::getrandom(&mut buf).map_err(|_| "no randomness".to_string())?;
    Ok(URL_SAFE_NO_PAD.encode(buf))
}

/// base64url(sha256(verifier)) without padding (RFC 7636 section 4.2).
pub fn s256(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

/// 32 random bytes each for the verifier and the state (43 characters of base64url), and the verifier's S256 challenge.
pub fn new_pkce() -> Result<Pkce, String> {
    let verifier = random_b64(32)?;
    let challenge = s256(&verifier);
    Ok(Pkce { verifier, challenge, state: random_b64(32)? })
}

/// The origin of a start address ("https://host[:port]"), with no path.
pub fn origin(start: &Url) -> String {
    let mut s = format!("{}://{}", start.scheme(), start.host_str().unwrap_or(""));
    if let Some(port) = start.port() {
        s.push_str(&format!(":{port}"));
    }
    s
}

/// The site's confirm page with every parameter encoded (the site's mss_app_signin_request reads exactly these five).
pub fn authorize_url(origin: &str, app: &str, redirect: &str, state: &str, challenge: &str) -> String {
    let query = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("app", app)
        .append_pair("redirect_uri", redirect)
        .append_pair("state", state)
        .append_pair("code_challenge", challenge)
        .append_pair("code_challenge_method", "S256")
        .finish();
    format!("{origin}/account/app/?{query}")
}

/// The private-use return of a phone build: its bundle identifier as the scheme, one slash (RFC 8252 section 7.1).
pub fn mobile_redirect(identifier: &str) -> String {
    format!("{identifier}:/signin")
}

/// The desktop's loopback return (RFC 8252 section 7.3).
pub fn loopback_redirect(port: u16) -> String {
    format!("http://127.0.0.1:{port}/signin")
}

/// What came back to the return address.
#[derive(Debug, PartialEq, Eq)]
pub enum Callback {
    /// The 64-hex code, for this sign-in's state.
    Code(String),
    /// The person said no, or the page sent an error for this state.
    Denied,
    /// Anything else: the wrong address, the wrong state, a malformed or repeated parameter.
    Invalid,
}

/// Equal without stopping at the first difference.
fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |d, (x, y)| d | (x ^ y)) == 0
}

/// Every parameter exactly once, as written (the code and the state are URL-safe; nothing is decoded).
fn params(query: &str) -> Option<Vec<(&str, &str)>> {
    let mut out: Vec<(&str, &str)> = Vec::new();
    for pair in query.split('&') {
        let (k, v) = pair.split_once('=')?;
        if out.iter().any(|(seen, _)| *seen == k) {
            return None;
        }
        out.push((k, v));
    }
    Some(out)
}

fn hex64(code: &str) -> bool {
    code.len() == 64 && code.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// The query string of a return address, when the address is exactly `expected_redirect` with a query and no fragment.
fn callback_query<'a>(url: &'a str, expected_redirect: &str) -> Option<&'a str> {
    let rest = url.strip_prefix(expected_redirect)?;
    let query = rest.strip_prefix('?')?;
    if query.contains('#') {
        return None;
    }
    Some(query)
}

/// Judge what the browser handed back. `url` is the whole callback address (a phone) or `expected_redirect` plus the
/// loopback listener's query (the desktop).
pub fn parse_callback(url: &str, expected_redirect: &str, state: &str) -> Callback {
    let Some(query) = callback_query(url, expected_redirect) else { return Callback::Invalid };
    let Some(pairs) = params(query) else { return Callback::Invalid };
    let get = |name: &str| pairs.iter().find(|(k, _)| *k == name).map(|(_, v)| *v);
    let Some(got_state) = get("state") else { return Callback::Invalid };
    if !same(got_state, state) {
        return Callback::Invalid;
    }
    match (get("code"), get("error")) {
        (Some(code), None) if pairs.len() == 2 && hex64(code) => Callback::Code(code.to_string()),
        (None, Some(error)) if pairs.len() == 2 && !error.is_empty() => Callback::Denied,
        _ => Callback::Invalid,
    }
}

/// The JSON session.php reads. The site derives the app and the cookie from the stored code alone.
pub fn redemption_body(code: &str, verifier: &str, redirect: &str) -> String {
    serde_json::json!({ "code": code, "verifier": verifier, "redirect_uri": redirect }).to_string()
}

/// The app credential session.php gave this shell.
#[derive(Debug, PartialEq, Eq)]
pub struct Credential {
    pub cookie: String,
    pub token: String,
    pub path: String,
}

/// Accept only the answer this build can use: ok, this app, `<instance cookie>_APP_<app>`, the build's own path exactly,
/// and a 64-hex token.
pub fn check_reply(body: &str, app: &str, start_path: &str) -> Result<Credential, String> {
    let bad = || Err("unusable sign-in reply".to_string());
    let v: serde_json::Value = match serde_json::from_str(body) {
        Ok(v) => v,
        Err(_) => return bad(),
    };
    let s = |k: &str| v.get(k).and_then(|x| x.as_str()).map(str::to_string);
    if v.get("ok").and_then(|x| x.as_bool()) != Some(true) || s("app").as_deref() != Some(app) {
        return bad();
    }
    let (Some(cookie), Some(token), Some(path)) = (s("cookie"), s("token"), s("path")) else { return bad() };
    let suffix = format!("_APP_{app}");
    let prefix_ok = cookie
        .strip_suffix(&suffix)
        .map_or(false, |p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_'));
    if !prefix_ok || path != start_path || !hex64(&token) {
        return bad();
    }
    Ok(Credential { cookie, token, path })
}

/// The instance's full-account cookie name behind an app cookie ("MSSESS_TEST_APP_planmind" -> "MSSESS_TEST").
pub fn legacy_cookie_name(cookie: &str, app: &str) -> Option<String> {
    cookie.strip_suffix(&format!("_APP_{app}")).filter(|p| !p.is_empty()).map(str::to_string)
}

/// The full-account cookies an old in-webview sign-in may have left, on any instance a build can open (all at path "/":
/// the shells open hosts, never a /test/ prefix). The first-run purge deletes them.
pub const LEGACY_COOKIES: [&str; 3] = ["MSSESS", "MSSESS_TEST", "MSSESS_DEV"];

/// How many times the first-run purge is tried in one launch before the shell gives up until the next launch.
pub const PURGE_TRIES: u32 = 3;

/// What the shell does after a first-run purge attempt.
#[derive(Debug, PartialEq, Eq)]
pub enum AfterPurge {
    /// The old cookies are gone: write the once-per-install marker and open the app.
    MarkAndOpen,
    /// The purge failed with tries left: try again.
    Retry,
    /// Every try this launch failed: no marker, no app. The window stays on the status page (which never carries a
    /// full-account cookie into the app) and the next launch tries again.
    Hold,
}

/// The first-run purge's rule, after try number `tries` (1-based): it fails closed, so a full-account cookie the purge could
/// not delete never reaches the app and the marker is never written over it.
pub fn after_purge<E>(result: &Result<(), E>, tries: u32) -> AfterPurge {
    match result {
        Ok(()) => AfterPurge::MarkAndOpen,
        Err(_) if tries < PURGE_TRIES => AfterPurge::Retry,
        Err(_) => AfterPurge::Hold,
    }
}

/// What a navigation in the shell's webview does.
#[derive(Debug, PartialEq, Eq)]
pub enum Nav {
    /// Load it in the webview: the app itself, and the neutral sign-in status page for this app.
    Allow,
    /// Refuse it.
    Deny,
    /// The status page's "Sign in with MindSuite": run the system-browser sign-in.
    StartSignin,
    /// Show the status page instead (the gate's redirect to /account/?next=, or the page after a native sign-out).
    ShowSignin,
    /// Another account page (settings, passkeys): the system browser opens it, never the webview.
    OpenExternal,
}

/// The status page this shell may show, with its optional status ("waiting" or "error").
pub fn status_page(origin: &str, app: &str, status: Option<&str>) -> String {
    match status {
        Some(s) => format!("{origin}/account/app/native.php?app={app}&status={s}"),
        None => format!("{origin}/account/app/native.php?app={app}"),
    }
}

/// Classify a navigation of the webview whose build opens `start`. Same origin only (scheme, host and port, no userinfo).
/// The webview never renders an account page itself, so a password is never typed into a wrapper.
pub fn classify(start: &Url, app: &str, url: &Url) -> Nav {
    let same_origin = url.scheme() == start.scheme()
        && url.host_str() == start.host_str()
        && url.port_or_known_default() == start.port_or_known_default()
        && url.username().is_empty()
        && url.password().is_none();
    if !same_origin {
        return Nav::Deny;
    }
    let base = start.path().trim_end_matches('/');
    let path = url.path();
    if path == base || path.starts_with(&format!("{base}/")) {
        return Nav::Allow;
    }
    if url.fragment().is_some() {
        return Nav::Deny;
    }
    let query = url.query();
    if path == "/account/app/native.php" {
        let waiting = format!("app={app}&status=waiting");
        let error = format!("app={app}&status=error");
        let plain = format!("app={app}");
        return match query {
            Some(q) if q == plain || q == waiting || q == error => Nav::Allow,
            _ => Nav::Deny,
        };
    }
    if path != "/account/" {
        return Nav::Deny;
    }
    match query {
        Some(q) if q == format!("native_signin={app}") => Nav::StartSignin,
        Some(q) if q == format!("native_signed_out={app}") => Nav::ShowSignin,
        Some(q) if q.starts_with("next=") => Nav::ShowSignin,
        Some(q) if q.starts_with("native_signin=") || q.starts_with("native_signed_out=") => Nav::Deny,
        _ => Nav::OpenExternal,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(s: &str) -> Url {
        s.parse().unwrap()
    }

    const STATE: &str = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ";
    const REDIRECT: &str = "com.seancheren.planmind:/signin";

    #[test]
    fn s256_matches_rfc7636_appendix_b() {
        assert_eq!(s256("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    }

    #[test]
    fn pkce_values_are_43_characters_of_base64url_and_fresh() {
        let a = new_pkce().unwrap();
        let b = new_pkce().unwrap();
        for v in [&a.verifier, &a.challenge, &a.state] {
            assert_eq!(v.len(), 43);
            assert!(v.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_'), "{v}");
        }
        assert_eq!(a.challenge, s256(&a.verifier));
        assert_ne!(a.verifier, b.verifier);
        assert_ne!(a.state, b.state);
        assert_ne!(a.verifier, a.state);
    }

    #[test]
    fn the_authorize_url_carries_the_five_parameters_encoded() {
        let u = authorize_url("https://seancheren.com", "planmind", REDIRECT, STATE, "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
        assert_eq!(
            u,
            "https://seancheren.com/account/app/?app=planmind&redirect_uri=com.seancheren.planmind%3A%2Fsignin&state=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&code_challenge_method=S256"
        );
        let parsed = url(&u);
        let q: Vec<(String, String)> = parsed.query_pairs().into_owned().collect();
        assert_eq!(q[1], ("redirect_uri".into(), REDIRECT.into()));
        // The desktop shell opens it through the loopback module's check, which allows exactly this page.
        #[cfg(desktop)]
        let desktop = authorize_url("https://test.seancheren.com", "taskmind", &loopback_redirect(51234), STATE, STATE);
        #[cfg(desktop)]
        assert!(crate::loopback::check_url(&desktop).is_ok(), "{desktop}");
    }

    /// The site's own request check accepts what the shells send (MIND_SITE_DIR=<seancheren-site checkout>; skipped without it).
    #[test]
    fn the_site_accepts_the_authorize_url() {
        let Some(site) = std::env::var_os("MIND_SITE_DIR") else { return };
        let page = std::path::Path::new(&site).join("lib/mindsuite-app-page.php");
        for (app, redirect) in [
            ("planmind", mobile_redirect("com.seancheren.planmind")),
            ("taskmind", mobile_redirect("com.seancheren.taskmind")),
            ("planmind", loopback_redirect(51234)),
        ] {
            let p = new_pkce().unwrap();
            let u = authorize_url("https://seancheren.com", app, &redirect, &p.state, &p.challenge);
            let query = u.split_once('?').unwrap().1.to_string();
            let code = format!(
                "require {:?}; parse_str($argv[1], $in); $r = mss_app_signin_request($in); echo $r['ok'] && $r['app'] === {:?} ? 'ok' : 'refused';",
                page.display().to_string(),
                app
            );
            let out = std::process::Command::new("php").arg("-r").arg(&code).arg(&query).output().expect("php");
            assert_eq!(String::from_utf8_lossy(&out.stdout), "ok", "{app} {redirect}: {}", String::from_utf8_lossy(&out.stderr));
            // A planmind return is never a taskmind one.
            let other = if app == "planmind" { "taskmind" } else { "planmind" };
            let swapped = query.replacen(&format!("app={app}"), &format!("app={other}"), 1);
            if !redirect.starts_with("http://") {
                let out = std::process::Command::new("php").arg("-r").arg(code.replace(&format!("{app:?}"), &format!("{other:?}"))).arg(&swapped).output().expect("php");
                assert_eq!(String::from_utf8_lossy(&out.stdout), "refused", "{other} with {redirect}");
            }
        }
    }

    #[test]
    fn origins_and_returns() {
        assert_eq!(origin(&url("https://seancheren.com/PlanMind/")), "https://seancheren.com");
        assert_eq!(origin(&url("http://127.0.0.1:5187/PlanMind/")), "http://127.0.0.1:5187");
        assert_eq!(mobile_redirect("com.seancheren.taskmind"), "com.seancheren.taskmind:/signin");
        assert_eq!(loopback_redirect(40001), "http://127.0.0.1:40001/signin");
        assert_eq!(status_page("https://x.example", "planmind", Some("waiting")), "https://x.example/account/app/native.php?app=planmind&status=waiting");
    }

    #[test]
    fn a_good_callback_gives_the_code() {
        let code = "0123456789abcdef".repeat(4);
        assert_eq!(parse_callback(&format!("{REDIRECT}?code={code}&state={STATE}"), REDIRECT, STATE), Callback::Code(code.clone()));
        assert_eq!(parse_callback(&format!("{REDIRECT}?state={STATE}&code={code}"), REDIRECT, STATE), Callback::Code(code.clone()));
        let lb = loopback_redirect(40001);
        assert_eq!(parse_callback(&format!("{lb}?code={code}&state={STATE}"), &lb, STATE), Callback::Code(code));
        assert_eq!(parse_callback(&format!("{REDIRECT}?error=access_denied&state={STATE}"), REDIRECT, STATE), Callback::Denied);
    }

    #[test]
    fn every_other_callback_is_invalid() {
        let code = "0123456789abcdef".repeat(4);
        let ok = format!("code={code}&state={STATE}");
        for bad in [
            format!("com.seancheren.taskmind:/signin?{ok}"),
            format!("com.seancheren.planmind://signin?{ok}"),
            format!("com.seancheren.planmind:/signin/?{ok}"),
            format!("com.seancheren.planmind:/signinx?{ok}"),
            format!("{REDIRECT}?{ok}#frag"),
            format!("{REDIRECT}#?{ok}"),
            format!("{REDIRECT}?code={code}&state={}", "x".repeat(43)),
            format!("{REDIRECT}?code={code}&state={STATE}x"),
            format!("{REDIRECT}?code={code}"),
            format!("{REDIRECT}?code={}&state={STATE}", &code[..63]),
            format!("{REDIRECT}?code={}&state={STATE}", code.to_uppercase()),
            format!("{REDIRECT}?code={code}&code={code}&state={STATE}"),
            format!("{REDIRECT}?code={code}&state={STATE}&state={STATE}"),
            format!("{REDIRECT}?code={code}&error=x&state={STATE}"),
            format!("{REDIRECT}?code={code}&state={STATE}&extra=1"),
            format!("{REDIRECT}?code={code}&state={STATE}&flag"),
            format!("{REDIRECT}?error=&state={STATE}"),
            format!("{REDIRECT}"),
            format!("{REDIRECT}?"),
            format!("http://127.0.0.1:40002/signin?{ok}"),
            String::new(),
        ] {
            assert_eq!(parse_callback(&bad, REDIRECT, STATE), Callback::Invalid, "{bad}");
        }
        let lb = loopback_redirect(40001);
        assert_eq!(parse_callback(&format!("http://127.0.0.1:40002/signin?{ok}"), &lb, STATE), Callback::Invalid);
    }

    #[test]
    fn the_redemption_body_is_the_three_fields() {
        let body: serde_json::Value = serde_json::from_str(&redemption_body("c", "v", REDIRECT)).unwrap();
        assert_eq!(body, serde_json::json!({ "code": "c", "verifier": "v", "redirect_uri": REDIRECT }));
    }

    fn reply(app: &str, cookie: &str, path: &str, token: &str) -> String {
        serde_json::json!({ "ok": true, "app": app, "cookie": cookie, "path": path, "token": token }).to_string()
    }

    #[test]
    fn only_this_builds_credential_is_accepted() {
        let token = "ab".repeat(32);
        assert_eq!(
            check_reply(&reply("planmind", "MSSESS_APP_planmind", "/PlanMind/", &token), "planmind", "/PlanMind/").unwrap(),
            Credential { cookie: "MSSESS_APP_planmind".into(), token: token.clone(), path: "/PlanMind/".into() }
        );
        assert!(check_reply(&reply("taskmind", "MSSESS_TEST_APP_taskmind", "/taskmind/", &token), "taskmind", "/taskmind/").is_ok());
        for (body, app, path) in [
            (reply("taskmind", "MSSESS_APP_taskmind", "/PlanMind/", &token), "planmind", "/PlanMind/"),
            (reply("planmind", "MSSESS_APP_taskmind", "/PlanMind/", &token), "planmind", "/PlanMind/"),
            (reply("planmind", "MSSESS", "/PlanMind/", &token), "planmind", "/PlanMind/"),
            (reply("planmind", "_APP_planmind", "/PlanMind/", &token), "planmind", "/PlanMind/"),
            (reply("planmind", "MS-SESS_APP_planmind", "/PlanMind/", &token), "planmind", "/PlanMind/"),
            (reply("planmind", "MSSESS_APP_planmind", "/", &token), "planmind", "/PlanMind/"),
            (reply("taskmind", "MSSESS_APP_taskmind", "/taskmind/", &token), "taskmind", "/TaskMind/"),
            (reply("taskmind", "MSSESS_APP_taskmind", "/TaskMind/", &token), "taskmind", "/taskmind/"),
            (reply("planmind", "MSSESS_APP_planmind", "/PlanMind/", &"AB".repeat(32)), "planmind", "/PlanMind/"),
            (reply("planmind", "MSSESS_APP_planmind", "/PlanMind/", &"ab".repeat(31)), "planmind", "/PlanMind/"),
            (reply("planmind", "MSSESS_APP_planmind", "/PlanMind/", "ab;Path=/"), "planmind", "/PlanMind/"),
            (r#"{"ok":false,"error":"x"}"#.to_string(), "planmind", "/PlanMind/"),
            ("not json".to_string(), "planmind", "/PlanMind/"),
            (serde_json::json!({"ok": "true", "app": "planmind", "cookie": "MSSESS_APP_planmind", "path": "/PlanMind/", "token": token}).to_string(), "planmind", "/PlanMind/"),
        ] {
            assert!(check_reply(&body, app, path).is_err(), "{body} for {app} at {path}");
        }
    }

    #[test]
    fn the_legacy_cookie_is_the_app_cookie_without_its_suffix() {
        assert_eq!(legacy_cookie_name("MSSESS_APP_planmind", "planmind").as_deref(), Some("MSSESS"));
        assert_eq!(legacy_cookie_name("MSSESS_TEST_APP_taskmind", "taskmind").as_deref(), Some("MSSESS_TEST"));
        assert_eq!(legacy_cookie_name("MSSESS_APP_planmind", "taskmind"), None);
        assert_eq!(legacy_cookie_name("_APP_planmind", "planmind"), None);
        for name in LEGACY_COOKIES {
            assert!(!name.contains("_APP_"));
        }
    }

    #[test]
    fn a_failed_purge_never_writes_the_marker_or_opens_the_app() {
        let ok: Result<(), String> = Ok(());
        let err: Result<(), String> = Err("cookies".into());
        assert_eq!(after_purge(&ok, 1), AfterPurge::MarkAndOpen);
        assert_eq!(after_purge(&ok, PURGE_TRIES), AfterPurge::MarkAndOpen);
        for tries in 1..PURGE_TRIES {
            assert_eq!(after_purge(&err, tries), AfterPurge::Retry);
        }
        assert_eq!(after_purge(&err, PURGE_TRIES), AfterPurge::Hold);
        assert_eq!(after_purge(&err, PURGE_TRIES + 1), AfterPurge::Hold);
    }

    #[test]
    fn classify_table() {
        for (start, app) in [("https://seancheren.com/PlanMind/", "planmind"), ("https://test.seancheren.com/taskmind/", "taskmind")] {
            let start = url(start);
            let host = start.host_str().unwrap().to_string();
            let base = start.path().to_string();
            let o = format!("https://{host}");
            let cases: Vec<(String, Nav)> = vec![
                (format!("{o}{base}"), Nav::Allow),
                (format!("{o}{base}?day=2026-10-30"), Nav::Allow),
                (format!("{o}{base}api.php"), Nav::Allow),
                (format!("{o}{}", base.trim_end_matches('/')), Nav::Allow),
                (format!("{o}/account/app/native.php?app={app}"), Nav::Allow),
                (format!("{o}/account/app/native.php?app={app}&status=waiting"), Nav::Allow),
                (format!("{o}/account/app/native.php?app={app}&status=error"), Nav::Allow),
                (format!("{o}/account/app/native.php?app=calmind"), Nav::Deny),
                (format!("{o}/account/app/native.php?app={app}&status=other"), Nav::Deny),
                (format!("{o}/account/app/native.php"), Nav::Deny),
                (format!("{o}/account/app/native.php?app={app}#x"), Nav::Deny),
                (format!("{o}/account/app/session.php"), Nav::Deny),
                (format!("{o}/account/app/?app={app}"), Nav::Deny),
                (format!("{o}/account/?native_signin={app}"), Nav::StartSignin),
                (format!("{o}/account/?native_signin=calmind"), Nav::Deny),
                (format!("{o}/account/?native_signed_out={app}"), Nav::ShowSignin),
                (format!("{o}/account/?native_signed_out=calmind"), Nav::Deny),
                (format!("{o}/account/?next=%2FPlanMind%2F"), Nav::ShowSignin),
                (format!("{o}/account/"), Nav::OpenExternal),
                (format!("{o}/account/?view=passkeys"), Nav::OpenExternal),
                (format!("{o}/account/#x"), Nav::Deny),
                (format!("{o}/account/?next=x#y"), Nav::Deny),
            ];
            for (input, want) in cases {
                assert_eq!(classify(&start, app, &url(&input)), want, "{input}");
            }
            for path in [
                "/account", "/accounts/", "/account/evil", "/account/evil/", "/account/../x", "/account/%2e%2e/x", "/account/..%2fx", "/account%2f",
                "/account%2F", "/%2faccount/", "//account/", "///account/", "/Account/", "/account//", "/x/account/", "/", "/todo/",
            ] {
                let input = format!("{o}{path}");
                assert_ne!(classify(&start, app, &url(&input)), Nav::Allow, "{input}");
                assert_ne!(classify(&start, app, &url(&input)), Nav::OpenExternal, "{input}");
                assert_ne!(classify(&start, app, &url(&input)), Nav::StartSignin, "{input}");
            }
            for input in [
                format!("http://{host}/account/?native_signin={app}"),
                format!("https://{host}:8443/account/"),
                format!("https://user@{host}/account/?native_signin={app}"),
                format!("https://user:pw@{host}{base}"),
                format!("https://{host}@evil.example/account/"),
                format!("https://evil.example@{host}/account/"),
                format!("https://{host}.evil.example{base}"),
                format!("https://evil.example/account/?native_signin={app}"),
                format!("http://{host}{base}"),
            ] {
                assert_eq!(classify(&start, app, &url(&input)), Nav::Deny, "{input}");
            }
        }
        // The other deployment's host is never reachable, nor the reverse.
        assert_eq!(classify(&url("https://test.seancheren.com/PlanMind/"), "planmind", &url("https://seancheren.com/PlanMind/")), Nav::Deny);
        assert_eq!(classify(&url("https://seancheren.com/taskmind/"), "taskmind", &url("https://test.seancheren.com/account/")), Nav::Deny);
        // TaskMind's interim page and the standalone app are two paths: a build opens one.
        assert_eq!(classify(&url("https://seancheren.com/taskmind/"), "taskmind", &url("https://seancheren.com/TaskMind/")), Nav::Deny);
        assert_eq!(classify(&url("https://seancheren.com/taskmind/"), "taskmind", &url("https://seancheren.com/taskmindx/")), Nav::Deny);
        // The local preview keeps its own port.
        let preview = url("http://127.0.0.1:5187/PlanMind/");
        assert_eq!(classify(&preview, "planmind", &url("http://127.0.0.1:5187/account/?native_signin=planmind")), Nav::StartSignin);
        assert_eq!(classify(&preview, "planmind", &url("http://127.0.0.1:5188/account/?native_signin=planmind")), Nav::Deny);
    }
}
