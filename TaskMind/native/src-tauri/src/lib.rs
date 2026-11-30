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

// The real-app update trial (ignored by default; tools/test-real-update.sh runs it against two signed builds).
#[cfg(all(test, target_os = "macos"))]
mod updater_real_app;

// Until the standalone web app is deployed at /TaskMind/, the shells open the working interim page that seancheren-site
// serves at /taskmind/ (same accounts, same session). A build still opens exactly one of the two paths, fixed at compile time.
const PRODUCTION: &str = "https://seancheren.com/taskmind/";
const APP_PATHS: [&str; 2] = ["/taskmind/", "/TaskMind/"];
// One address per build, fixed at compile time: a build can only reach the address it was built for.
const START: &str = match option_env!("TASKMIND_APP_URL") {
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
        && url.port() == Some(8870);
    (site || preview)
        && url.username().is_empty()
        && url.password().is_none()
        && APP_PATHS.contains(&url.path())
        && url.query().is_none()
        && url.fragment().is_none()
}

const APP: &str = "taskmind";

// The shell as the sign-in plugin sees it. The site fixes the native cookie to /taskmind/ (MSA_NATIVE_WEB_PATHS), so only a
// build that opens exactly that path can sign in.
fn shell(start: Url) -> Shell {
    Shell { app: APP, name: "TaskMind", identifier: "com.seancheren.taskmind", start, native_path: "/taskmind/", window: "main" }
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
    let start: Url = START.parse().expect("TASKMIND_APP_URL is not a URL");
    assert!(approved_start(&start), "TASKMIND_APP_URL is not an approved TaskMind address");
    tauri::Builder::default()
        .plugin(tauri_plugin_mind_signin::init())
        .setup(move |app| {
            // Before the window is built, so the window gets the "Check for Updates..." menu item. A config that is
            // not the strict one leaves the updater off and the app unaffected.
            #[cfg(any(target_os = "macos", windows))]
            updater::init(app, updater::Options::default())?;
            #[cfg(any(target_os = "macos", windows))]
            farewell::announce(app.handle(), "Open it in MindSuite and sign in with the same account: your tasks are kept on the server.");
            let shell = shell(start.clone());
            // The first launch of this build opens the status page, purges the old full-account cookie, then the app.
            let window = WebviewWindowBuilder::new(app, "main", tauri_plugin_mind_signin::first_url(app.handle(), &shell))
                .title("TaskMind")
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
        .expect("Unable to start TaskMind");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(input: &str) -> Url {
        input.parse().unwrap()
    }

    #[test]
    fn only_the_private_https_app_is_navigable() {
        let start = url("https://seancheren.com/TaskMind/");
        for input in ["https://seancheren.com/TaskMind/", "https://seancheren.com/TaskMind/?tab=board"] {
            assert!(allowed_url(&start, &url(input)), "{input}");
        }
        for input in ["http://seancheren.com/TaskMind/", "https://seancheren.com/", "https://evil.example/TaskMind/", "https://seancheren.com.evil.example/TaskMind/", "https://seancheren.com:8443/TaskMind/", "https://user@seancheren.com/TaskMind/", "https://seancheren.com/TaskMind/../status/", "https://test.seancheren.com/TaskMind/"] {
            assert!(!allowed_url(&start, &url(input)), "{input}");
        }
    }

    #[test]
    fn the_interim_page_is_what_a_build_opens_today() {
        let start = url(PRODUCTION);
        assert!(approved_start(&start));
        for input in ["https://seancheren.com/taskmind/", "https://seancheren.com/taskmind/?logout", "https://seancheren.com/taskmind/api.php"] {
            assert!(allowed_url(&start, &url(input)), "{input}");
        }
        for input in ["http://seancheren.com/taskmind/", "https://seancheren.com/", "https://seancheren.com/TaskMind/", "https://seancheren.com/taskmindx/", "https://seancheren.com/todo/", "https://seancheren.com/taskmind/../todo/", "https://evil.example/taskmind/", "https://seancheren.com.evil.example/taskmind/"] {
            assert!(!allowed_url(&start, &url(input)), "{input}");
        }
        assert!(approved_start(&url("https://test.seancheren.com/taskmind/")));
        assert!(!approved_start(&url("https://seancheren.com/taskmind")));
    }

    #[test]
    fn a_test_build_reaches_only_the_test_instance() {
        let start = url("https://test.seancheren.com/TaskMind/");
        assert!(allowed_url(&start, &url("https://test.seancheren.com/TaskMind/?tab=board")));
        for input in ["https://seancheren.com/TaskMind/", "http://test.seancheren.com/TaskMind/", "https://test.seancheren.com/", "https://test.seancheren.com.evil.example/TaskMind/"] {
            assert!(!allowed_url(&start, &url(input)), "{input}");
        }
    }

    #[test]
    fn account_pages_are_never_rendered_in_the_webview() {
        for start in ["https://seancheren.com/taskmind/", "https://seancheren.com/TaskMind/", "https://test.seancheren.com/TaskMind/"] {
            let start = url(start);
            let host = start.host_str().unwrap().to_string();
            for (path, want) in [
                ("/account/", Nav::OpenExternal),
                ("/account/?", Nav::OpenExternal),
                ("/account/?view=passkeys", Nav::OpenExternal),
                ("/account/?next=%2FTaskMind%2F", Nav::ShowSignin),
                ("/account/?native_signin=taskmind", Nav::StartSignin),
                ("/account/?native_signed_out=taskmind", Nav::ShowSignin),
                ("/account/?native_signin=planmind", Nav::Deny),
                ("/account/app/native.php?app=taskmind", Nav::Allow),
                ("/account/app/native.php?app=taskmind&status=waiting", Nav::Allow),
                ("/account/app/native.php?app=taskmind&status=error", Nav::Allow),
                ("/account/app/native.php?app=planmind", Nav::Deny),
                ("/account/app/?app=taskmind", Nav::Deny),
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
                format!("https://user:pw@{host}/account/?native_signin=taskmind"),
                format!("https://{host}@evil.example/account/"),
                format!("https://evil.example@{host}/account/"),
                format!("https://{host}.evil.example/account/"),
                format!("https://evil.example/account/?h={host}"),
                format!("https://evil.example/account/?native_signin=taskmind"),
            ];
            for input in other {
                // userinfo forms keep the username, so they are refused even when the host part matches.
                assert_eq!(nav(&start, &url(&input)), Nav::Deny, "{input}");
            }
        }
        // the other deployment's host is not reachable from a test build, nor the reverse
        assert_eq!(nav(&url("https://test.seancheren.com/TaskMind/"), &url("https://seancheren.com/account/")), Nav::Deny);
        assert_eq!(nav(&url("https://seancheren.com/taskmind/"), &url("https://test.seancheren.com/account/")), Nav::Deny);
        // start addresses do not widen
        assert!(!approved_start(&url("https://seancheren.com/account/")));
    }

    #[test]
    fn the_shell_names_this_app_and_its_native_path() {
        let s = shell(url(PRODUCTION));
        assert_eq!((s.app, s.identifier, s.native_path), ("taskmind", "com.seancheren.taskmind", "/taskmind/"));
        assert_eq!(s.start.path(), "/taskmind/", "the production build opens the path its native cookie is fixed to");
    }

    #[cfg(debug_assertions)]
    #[test]
    fn the_local_preview_may_reach_its_own_sign_in_page_only() {
        let start = url("http://127.0.0.1:8870/TaskMind/");
        assert_eq!(nav(&start, &url("http://127.0.0.1:8870/account/?native_signin=taskmind")), Nav::StartSignin);
        assert_eq!(nav(&start, &url("http://127.0.0.1:8870/account/")), Nav::OpenExternal);
        assert_eq!(nav(&start, &url("http://127.0.0.1:8871/account/")), Nav::Deny);
        assert_eq!(nav(&start, &url("https://127.0.0.1:8870/account/")), Nav::Deny);
    }

    #[test]
    fn only_approved_start_addresses_are_accepted() {
        for input in ["https://seancheren.com/TaskMind/", "https://test.seancheren.com/TaskMind/"] {
            assert!(approved_start(&url(input)), "{input}");
        }
        for input in ["http://seancheren.com/TaskMind/", "https://seancheren.com/", "https://seancheren.com/TaskMind", "https://seancheren.com/TaskMind/?x=1", "https://seancheren.com/TaskMind/#x", "https://user@seancheren.com/TaskMind/", "https://seancheren.com:8443/TaskMind/", "https://dev.seancheren.com/TaskMind/", "https://evil.example/TaskMind/", "http://127.0.0.1:8871/TaskMind/", "http://localhost:8870/TaskMind/"] {
            assert!(!approved_start(&url(input)), "{input}");
        }
    }

    #[cfg(debug_assertions)]
    #[test]
    fn debug_builds_may_open_the_local_preview() {
        let start = url("http://127.0.0.1:8870/TaskMind/");
        assert!(approved_start(&start));
        assert!(allowed_url(&start, &url("http://127.0.0.1:8870/TaskMind/api.php")));
        assert!(!allowed_url(&start, &url("http://127.0.0.1:8870/")));
        assert!(!allowed_url(&start, &url("https://seancheren.com/TaskMind/")));
    }

    #[cfg(not(debug_assertions))]
    #[test]
    fn release_builds_never_open_the_local_preview() {
        assert!(!approved_start(&url("http://127.0.0.1:8870/TaskMind/")));
    }
}
