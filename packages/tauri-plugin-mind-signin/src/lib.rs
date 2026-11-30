//! System-browser sign-in for the PlanMind and TaskMind shells (seancheren-site docs/MINDSUITE-LOGIN.md, "Scoped sessions
//! for installed webviews").
//!
//! The shell's webview never renders an account page: its navigations go through [`protocol::classify`]. The neutral status
//! page `/account/app/native.php?app=<app>` offers "Sign in with MindSuite", which the shell turns into a PKCE S256 sign-in
//! in the system's authentication browser (ASWebAuthenticationSession on iOS, a Custom Tab on Android, the default browser
//! with a loopback return on the desktop). The code is redeemed at `/account/app/session.php` for a `native_<app>` credential
//! that only the webview's cookie store holds (Secure, HttpOnly, SameSite=Lax, host-only, the app's own path). The remote
//! page gets no IPC from this plugin and never sees a code, verifier or token. Nothing here logs one either.

use std::sync::atomic::{AtomicU64, Ordering};

use tauri::plugin::{Builder, TauriPlugin};
use tauri::webview::{PageLoadEvent, PageLoadPayload};
use tauri::{AppHandle, Manager, Runtime, Url, WebviewUrl, WebviewWindow};

pub mod protocol;
#[cfg(desktop)]
mod desktop;
// Began as a byte copy of the retired CalMind Tauri shell's signin.rs (the loopback listener and the browser opener).
#[cfg(desktop)]
#[allow(dead_code)]
mod loopback;
#[cfg(mobile)]
mod mobile;

use protocol::{AfterPurge, Nav};

/// What a shell is: its app name at the site, its display name, its bundle identifier (the phone's return scheme), the one
/// address it opens, the path the site's native cookie is fixed to (MSA_NATIVE_WEB_PATHS), and the label of its window.
#[derive(Clone, Debug)]
pub struct Shell {
    pub app: &'static str,
    pub name: &'static str,
    pub identifier: &'static str,
    pub start: Url,
    pub native_path: &'static str,
    pub window: &'static str,
}

impl Shell {
    fn origin(&self) -> String {
        protocol::origin(&self.start)
    }
    fn status(&self, status: Option<&str>) -> Url {
        protocol::status_page(&self.origin(), self.app, status).parse().expect("status page address")
    }
}

#[derive(Default)]
struct Flights {
    /// The latest sign-in; an older one that finishes late changes nothing.
    generation: AtomicU64,
    #[cfg(desktop)]
    cancel: std::sync::Mutex<Option<std::sync::Arc<std::sync::atomic::AtomicBool>>>,
}

/// The plugin: registers the phone halves (Swift, Kotlin) and the sign-in bookkeeping. It adds no webview command.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("mind-signin")
        .setup(|app, _api| {
            app.manage(Flights::default());
            #[cfg(mobile)]
            app.manage(mobile::init(app, _api)?);
            Ok(())
        })
        .build()
}

/// The marker that the first-run purge of the old full-account cookie has run in this install.
const PURGED_MARKER: &str = "mind-signin-purged-v1";

fn purge_marker<R: Runtime>(app: &AppHandle<R>) -> Option<std::path::PathBuf> {
    app.path().app_data_dir().ok().map(|d| d.join(PURGED_MARKER))
}

/// Where the window opens. On the first launch of this build it is the neutral status page, so no request to the app goes
/// out with an old full-account cookie; [`started`] then purges that cookie and opens the app.
pub fn first_url<R: Runtime>(app: &AppHandle<R>, shell: &Shell) -> WebviewUrl {
    match purge_marker(app) {
        Some(m) if m.exists() => WebviewUrl::External(shell.start.clone()),
        _ => WebviewUrl::External(shell.status(None)),
    }
}

/// After the window is built: the first-run purge (once per install), then the app.
pub fn started<R: Runtime>(window: &WebviewWindow<R>, shell: &Shell) {
    let app = window.app_handle().clone();
    let Some(marker) = purge_marker(&app) else { return };
    if marker.exists() {
        return;
    }
    let shell = shell.clone();
    tauri::async_runtime::spawn(async move {
        let mut tries = 0;
        loop {
            tries += 1;
            let result = purge_legacy(&app, &shell).await;
            match protocol::after_purge(&result, tries) {
                AfterPurge::MarkAndOpen => {
                    mark_purged(&marker);
                    navigate(&app, &shell, shell.start.clone());
                    return;
                }
                AfterPurge::Retry => {
                    let _ = tauri::async_runtime::spawn_blocking(|| std::thread::sleep(std::time::Duration::from_millis(500))).await;
                }
                // The window stays on the status page; a sign-in from there purges again, and so does the next launch.
                AfterPurge::Hold => return,
            }
        }
    });
}

fn mark_purged(marker: &std::path::Path) {
    if let Some(dir) = marker.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let _ = std::fs::write(marker, b"");
}

/// The webview's navigation rule: true loads it, anything else is refused and its action runs beside it.
pub fn navigation<R: Runtime>(app: AppHandle<R>, shell: Shell) -> impl Fn(&Url) -> bool + Send + 'static {
    move |url: &Url| {
        let nav = protocol::classify(&shell.start, shell.app, url);
        if nav == Nav::Allow {
            return true;
        }
        act(&app, &shell, nav, url);
        false
    }
}

/// The same rule for a load the navigation hook did not see (an Android redirect after a POST): it is replaced at once.
pub fn page_load<R: Runtime>(shell: Shell) -> impl Fn(WebviewWindow<R>, PageLoadPayload<'_>) + Send + Sync + 'static {
    move |window: WebviewWindow<R>, payload: PageLoadPayload<'_>| {
        if payload.event() != PageLoadEvent::Started {
            return;
        }
        let url = payload.url();
        if !matches!(url.scheme(), "http" | "https") {
            return;
        }
        match protocol::classify(&shell.start, shell.app, url) {
            Nav::Allow => {}
            Nav::Deny => navigate(window.app_handle(), &shell, shell.status(None)),
            nav => act(window.app_handle(), &shell, nav, url),
        }
    }
}

fn act<R: Runtime>(app: &AppHandle<R>, shell: &Shell, nav: Nav, url: &Url) {
    match nav {
        Nav::Allow | Nav::Deny => {}
        Nav::ShowSignin => navigate(app, shell, shell.status(None)),
        Nav::StartSignin => {
            let (app, shell) = (app.clone(), shell.clone());
            tauri::async_runtime::spawn(async move { sign_in(app, shell).await });
        }
        Nav::OpenExternal => {
            let (app, url) = (app.clone(), url.to_string());
            tauri::async_runtime::spawn(async move {
                #[cfg(desktop)]
                let _ = (&app, loopback::open_in_browser(&url));
                #[cfg(mobile)]
                let _ = mobile::open_external(&app, url).await;
            });
        }
    }
}

/// Load `url` in the shell's window, off the navigation callback (never from inside it).
fn navigate<R: Runtime>(app: &AppHandle<R>, shell: &Shell, url: Url) {
    let (app, label) = (app.clone(), shell.window);
    tauri::async_runtime::spawn(async move {
        if let Some(w) = app.get_webview_window(label) {
            let _ = w.navigate(url);
        }
    });
}

enum Outcome {
    Done,
    Cancelled,
    Failed,
}

/// One sign-in, end to end. Whatever happens, the window ends on the app or on the status page.
async fn sign_in<R: Runtime>(app: AppHandle<R>, shell: Shell) {
    let flights = app.state::<Flights>();
    let me = flights.generation.fetch_add(1, Ordering::SeqCst) + 1;
    navigate(&app, &shell, shell.status(Some("waiting")));
    let outcome = attempt(&app, &shell, me).await;
    if flights.generation.load(Ordering::SeqCst) != me {
        return; // a newer sign-in owns the window now
    }
    // The desktop's browser was in front: bring the shell back once the browser half is over.
    #[cfg(desktop)]
    if let Some(w) = app.get_webview_window(shell.window) {
        let _ = w.set_focus();
    }
    match outcome {
        Outcome::Done => navigate(&app, &shell, shell.start.clone()),
        Outcome::Cancelled => navigate(&app, &shell, shell.status(None)),
        Outcome::Failed => navigate(&app, &shell, shell.status(Some("error"))),
    }
}

async fn attempt<R: Runtime>(app: &AppHandle<R>, shell: &Shell, me: u64) -> Outcome {
    // A build that opens another path (TaskMind's /TaskMind/) can never use the cookie: say so without spending a code.
    if shell.start.path() != shell.native_path {
        return Outcome::Failed;
    }
    let Ok(pkce) = protocol::new_pkce() else { return Outcome::Failed };
    let origin = shell.origin();
    // 1. The browser half: a return address and what came back to it.
    #[cfg(desktop)]
    let back = desktop::authenticate(app, shell, &origin, &pkce, me).await;
    #[cfg(mobile)]
    let back = {
        let _ = me;
        let redirect = protocol::mobile_redirect(shell.identifier);
        let url = protocol::authorize_url(&origin, shell.app, &redirect, &pkce.state, &pkce.challenge);
        mobile::authenticate(app, url, shell.identifier.to_string()).await.map(|cb| cb.map(|cb| (redirect, cb)))
    };
    let (redirect, callback) = match back {
        Ok(Some(pair)) => pair,
        Ok(None) => return Outcome::Cancelled,
        Err(_) => return Outcome::Failed,
    };
    let code = match protocol::parse_callback(&callback, &redirect, &pkce.state) {
        protocol::Callback::Code(code) => code,
        protocol::Callback::Denied => return Outcome::Cancelled,
        protocol::Callback::Invalid => return Outcome::Failed,
    };
    drop(callback);
    // 2. The redemption, by the native layer: JSON, no Origin, no cookies.
    let body = protocol::redemption_body(&code, &pkce.verifier, &redirect);
    let endpoint = format!("{origin}/account/app/session.php");
    #[cfg(desktop)]
    let reply = desktop::redeem(endpoint, body).await;
    #[cfg(mobile)]
    let reply = mobile::redeem(app, endpoint, body).await;
    let Ok((200, reply)) = reply else { return Outcome::Failed };
    let Ok(cred) = protocol::check_reply(&reply, shell.app, shell.start.path()) else { return Outcome::Failed };
    // 3. The credential into the webview's own store, and the old full-account cookie out of it.
    if set_cookie(app, shell, &cred).await.is_err() {
        return Outcome::Failed;
    }
    // Fails closed: an old full-account cookie that could not be deleted keeps the app shut (the next launch purges again).
    if purge_legacy(app, shell).await.is_err() {
        return Outcome::Failed;
    }
    if let Some(marker) = purge_marker(app) {
        mark_purged(&marker);
    }
    Outcome::Done
}

async fn set_cookie<R: Runtime>(app: &AppHandle<R>, shell: &Shell, cred: &protocol::Credential) -> Result<(), String> {
    let secure = shell.start.scheme() == "https";
    #[cfg(mobile)]
    if cfg!(target_os = "android") {
        // wry's cookie calls are no-ops on Android: the plugin writes CookieManager itself and flushes it.
        let header = format!(
            "{}={}; Path={}; Max-Age=34560000;{} HttpOnly; SameSite=Lax",
            cred.cookie, cred.token, cred.path, if secure { " Secure;" } else { "" }
        );
        return mobile::set_cookie(app, format!("{}{}", shell.origin(), cred.path), header).await;
    }
    let window = app.get_webview_window(shell.window).ok_or("no window")?;
    let host = shell.start.host_str().ok_or("no host")?.to_string();
    let cookie = cookie::Cookie::build((cred.cookie.clone(), cred.token.clone()))
        .domain(host)
        .path(cred.path.clone())
        .secure(secure)
        .http_only(true)
        .same_site(cookie::SameSite::Lax)
        .max_age(cookie::time::Duration::days(400))
        .build();
    tauri::async_runtime::spawn_blocking(move || window.set_cookie(cookie).map_err(|_| "cookie".to_string()))
        .await
        .map_err(|_| "cookie".to_string())?
}

/// Delete every full-account cookie the start address would carry. A wrapper keeps only its app credential.
async fn purge_legacy<R: Runtime>(app: &AppHandle<R>, shell: &Shell) -> Result<(), String> {
    #[cfg(mobile)]
    if cfg!(target_os = "android") {
        for name in protocol::LEGACY_COOKIES {
            mobile::clear_cookie(app, format!("{}/", shell.origin()), name.to_string()).await?;
        }
        return Ok(());
    }
    let window = app.get_webview_window(shell.window).ok_or("no window")?;
    let start = shell.start.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let cookies = window.cookies_for_url(start).map_err(|_| "cookies".to_string())?;
        for c in cookies.into_iter().filter(|c| protocol::LEGACY_COOKIES.contains(&c.name())) {
            window.delete_cookie(c).map_err(|_| "cookies".to_string())?;
        }
        Ok(())
    })
    .await
    .map_err(|_| "cookies".to_string())?
}
