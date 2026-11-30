use tauri::{Url, WebviewWindowBuilder};
#[cfg(test)]
use tauri_plugin_mind_signin::protocol::{self, Nav};
use tauri_plugin_mind_signin::Shell;

// The shared updater (a byte copy of CalMind's): macOS and Windows have a feed entry; the Linux and mobile builds
// do not compile it (its plugins are macOS/Windows dependencies in Cargo.toml).
#[cfg(any(target_os = "macos", windows))]
mod updater;
// The last standalone desktop release: it points to MindSuite Desktop (src/farewell.rs). Not on iOS or Android.
#[cfg(any(target_os = "macos", windows))]
mod farewell;

const PRODUCTION: &str = "https://seancheren.com/PlanMind/";
// One address per build, fixed at compile time: a build can only reach the address it was built for.
const START: &str = match option_env!("PLANMIND_APP_URL") {
    Some(url) => url,
    None => PRODUCTION,
};

// Production, the test instance, and (debug builds only) the disposable local preview.
fn approved_start(url: &Url) -> bool {
    let site = url.scheme() == "https"
        && url.port_or_known_default() == Some(443)
        && matches!(url.host_str(), Some("seancheren.com" | "test.seancheren.com"));
    let preview = cfg!(debug_assertions)
        && url.scheme() == "http"
        && url.host_str() == Some("127.0.0.1")
        && url.port() == Some(5187);
    (site || preview)
        && url.username().is_empty()
        && url.password().is_none()
        && url.path() == "/PlanMind/"
        && url.query().is_none()
        && url.fragment().is_none()
}

const APP: &str = "planmind";

// The shell as the sign-in plugin sees it. The site fixes the native cookie to /PlanMind/ (MSA_NATIVE_WEB_PATHS), so only a
// build that opens exactly that path can sign in.
fn shell(start: Url) -> Shell {
    Shell { app: APP, name: "PlanMind", identifier: "com.seancheren.planmind", start, native_path: "/PlanMind/", window: "main" }
}

// The remote page has no native IPC permissions, and its navigations are judged by the sign-in plugin: the build's own
// origin, inside the app's own path, plus this app's neutral sign-in status page. An account page is never rendered here:
// the gate's /account/?next= shows the status page, its "Sign in" runs the system-browser sign-in, and any other account
// page opens in the system browser. So a password is never typed into this window.
#[cfg(test)]
fn nav(start: &Url, url: &Url) -> Nav {
    protocol::classify(start, APP, url)
}

#[cfg(test)]
fn allowed_url(start: &Url, url: &Url) -> bool {
    nav(start, url) == Nav::Allow
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let start: Url = START.parse().expect("PLANMIND_APP_URL is not a URL");
    assert!(approved_start(&start), "PLANMIND_APP_URL is not an approved PlanMind address");
    tauri::Builder::default()
        .plugin(tauri_plugin_mind_signin::init())
        .setup(move |app| {
            // Before the window is built, so the window gets the "Check for Updates..." menu item. A config that is
            // not the strict one leaves the updater off and the app unaffected.
            #[cfg(any(target_os = "macos", windows))]
            updater::init(app, updater::Options::default())?;
            #[cfg(any(target_os = "macos", windows))]
            farewell::announce(app.handle(), "Open it in MindSuite and sign in with the same account: your plans are kept on the server.");
            let shell = shell(start.clone());
            // The first launch of this build opens the status page, purges the old full-account cookie, then the app.
            let window = WebviewWindowBuilder::new(app, "main", tauri_plugin_mind_signin::first_url(app.handle(), &shell))
                .title("PlanMind")
                .on_navigation(tauri_plugin_mind_signin::navigation(app.handle().clone(), shell.clone()))
                .on_page_load(tauri_plugin_mind_signin::page_load(shell.clone()));
            // A phone's webview fills the screen; a desktop-sized frame there lays the page out 1120pt wide, off the screen.
            #[cfg(desktop)]
            let window = window.inner_size(1120.0, 820.0).min_inner_size(360.0, 540.0);
            let window = window.build()?;
            tauri_plugin_mind_signin::started(&window, &shell);
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Unable to start PlanMind");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(input: &str) -> Url {
        input.parse().unwrap()
    }

    #[test]
    fn only_the_private_https_app_is_navigable() {
        let start = url(PRODUCTION);
        for input in ["https://seancheren.com/PlanMind/", "https://seancheren.com/PlanMind/?day=2026-10-30"] {
            assert!(allowed_url(&start, &url(input)), "{input}");
        }
        for input in ["http://seancheren.com/PlanMind/", "https://seancheren.com/", "https://evil.example/PlanMind/", "https://seancheren.com.evil.example/PlanMind/", "https://seancheren.com:8443/PlanMind/", "https://user@seancheren.com/PlanMind/", "https://seancheren.com/PlanMind/../status/", "https://test.seancheren.com/PlanMind/"] {
            assert!(!allowed_url(&start, &url(input)), "{input}");
        }
    }

    #[test]
    fn a_test_build_reaches_only_the_test_instance() {
        let start = url("https://test.seancheren.com/PlanMind/");
        assert!(allowed_url(&start, &url("https://test.seancheren.com/PlanMind/?day=2026-10-30")));
        for input in ["https://seancheren.com/PlanMind/", "http://test.seancheren.com/PlanMind/", "https://test.seancheren.com/", "https://test.seancheren.com.evil.example/PlanMind/"] {
            assert!(!allowed_url(&start, &url(input)), "{input}");
        }
    }

    #[test]
    fn account_pages_are_never_rendered_in_the_webview() {
        for start in ["https://seancheren.com/PlanMind/", "https://test.seancheren.com/PlanMind/"] {
            let start = url(start);
            let host = start.host_str().unwrap().to_string();
            for (path, want) in [
                ("/account/", Nav::OpenExternal),
                ("/account/?", Nav::OpenExternal),
                ("/account/?view=passkeys", Nav::OpenExternal),
                ("/account/?next=%2FPlanMind%2F", Nav::ShowSignin),
                ("/account/?native_signin=planmind", Nav::StartSignin),
                ("/account/?native_signed_out=planmind", Nav::ShowSignin),
                ("/account/?native_signin=taskmind", Nav::Deny),
                ("/account/app/native.php?app=planmind", Nav::Allow),
                ("/account/app/native.php?app=planmind&status=waiting", Nav::Allow),
                ("/account/app/native.php?app=planmind&status=error", Nav::Allow),
                ("/account/app/native.php?app=taskmind", Nav::Deny),
                ("/account/app/?app=planmind", Nav::Deny),
                ("/account/app/session.php", Nav::Deny),
            ] {
                let input = format!("https://{host}{path}");
                assert_eq!(nav(&start, &url(&input)), want, "{input}");
            }
            for path in [
                "/account", "/accounts/", "/account/evil", "/account/evil/", "/account/../x", "/account/%2e%2e/x", "/account/..%2fx", "/account%2f", "/account%2F",
                "/%2faccount/", "//account/", "///account/", "/Account/", "/account//", "/account/#x", "/account/?a=1#x", "/x/account/",
            ] {
                let input = format!("https://{host}{path}");
                assert!(!allowed_url(&start, &url(&input)), "{input}");
                assert!(!matches!(nav(&start, &url(&input)), Nav::StartSignin | Nav::OpenExternal), "{input}");
            }
            let other = [
                format!("http://{host}/account/"),
                format!("https://{host}:8443/account/"),
                format!("https://user@{host}/account/"),
                format!("https://user:pw@{host}/account/?native_signin=planmind"),
                format!("https://{host}@evil.example/account/"),
                format!("https://evil.example@{host}/account/"),
                format!("https://{host}.evil.example/account/"),
                format!("https://evil.example/account/?h={host}"),
                format!("https://evil.example/account/?native_signin=planmind"),
            ];
            for input in other {
                // userinfo forms keep the username, so they are refused even when the host part matches.
                assert_eq!(nav(&start, &url(&input)), Nav::Deny, "{input}");
            }
        }
        // the other deployment's host is not reachable from a test build, nor the reverse
        assert_eq!(nav(&url("https://test.seancheren.com/PlanMind/"), &url("https://seancheren.com/account/")), Nav::Deny);
        assert_eq!(nav(&url("https://seancheren.com/PlanMind/"), &url("https://test.seancheren.com/account/")), Nav::Deny);
        // start addresses do not widen
        assert!(!approved_start(&url("https://seancheren.com/account/")));
    }

    #[test]
    fn the_shell_names_this_app_and_its_native_path() {
        let s = shell(url(PRODUCTION));
        assert_eq!((s.app, s.identifier, s.native_path), ("planmind", "com.seancheren.planmind", "/PlanMind/"));
        assert_eq!(s.start.path(), "/PlanMind/", "the production build opens the path its native cookie is fixed to");
    }

    #[cfg(debug_assertions)]
    #[test]
    fn the_local_preview_may_reach_its_own_sign_in_page_only() {
        let start = url("http://127.0.0.1:5187/PlanMind/");
        assert_eq!(nav(&start, &url("http://127.0.0.1:5187/account/?native_signin=planmind")), Nav::StartSignin);
        assert_eq!(nav(&start, &url("http://127.0.0.1:5187/account/")), Nav::OpenExternal);
        assert_eq!(nav(&start, &url("http://127.0.0.1:5188/account/")), Nav::Deny);
        assert_eq!(nav(&start, &url("https://127.0.0.1:5187/account/")), Nav::Deny);
    }

    #[test]
    fn only_approved_start_addresses_are_accepted() {
        for input in ["https://seancheren.com/PlanMind/", "https://test.seancheren.com/PlanMind/"] {
            assert!(approved_start(&url(input)), "{input}");
        }
        for input in ["http://seancheren.com/PlanMind/", "https://seancheren.com/", "https://seancheren.com/PlanMind", "https://seancheren.com/PlanMind/?x=1", "https://seancheren.com/PlanMind/#x", "https://user@seancheren.com/PlanMind/", "https://seancheren.com:8443/PlanMind/", "https://dev.seancheren.com/PlanMind/", "https://evil.example/PlanMind/", "http://127.0.0.1:5188/PlanMind/", "http://localhost:5187/PlanMind/"] {
            assert!(!approved_start(&url(input)), "{input}");
        }
    }

    #[cfg(debug_assertions)]
    #[test]
    fn debug_builds_may_open_the_local_preview() {
        let start = url("http://127.0.0.1:5187/PlanMind/");
        assert!(approved_start(&start));
        assert!(allowed_url(&start, &url("http://127.0.0.1:5187/PlanMind/api.php")));
        assert!(!allowed_url(&start, &url("http://127.0.0.1:5187/")));
        assert!(!allowed_url(&start, &url("https://seancheren.com/PlanMind/")));
    }

    #[cfg(not(debug_assertions))]
    #[test]
    fn release_builds_never_open_the_local_preview() {
        assert!(!approved_start(&url("http://127.0.0.1:5187/PlanMind/")));
    }
}
