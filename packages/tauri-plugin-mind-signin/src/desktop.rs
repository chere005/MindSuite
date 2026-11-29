// The desktop half: the system browser and a one-shot loopback listener (RFC 8252 section 7.3, CalMind's own listener in
// loopback.rs), then the redemption POST with reqwest (macOS and Windows, where the shells already link it).

use std::sync::atomic::Ordering;
use std::time::Duration;

use tauri::{AppHandle, Manager, Runtime};

use crate::{loopback, protocol, Flights, Shell};

/// How long the browser half may take before the shell gives up and shows the error page.
const LIMIT: Duration = Duration::from_secs(10 * 60);

/// Open the confirm page in the default browser and wait for the return. Ok(None) is a cancel (a newer sign-in took over).
pub(crate) async fn authenticate<R: Runtime>(
    app: &AppHandle<R>,
    shell: &Shell,
    origin: &str,
    pkce: &protocol::Pkce,
    _me: u64,
) -> Result<Option<(String, String)>, String> {
    let pending = loopback::listen(&pkce.state)?;
    let redirect = protocol::loopback_redirect(pending.port());
    {
        // One wait at a time: a second "Sign in" (the person closed the browser tab) ends the first one's wait.
        let flights = app.state::<Flights>();
        let mut slot = flights.cancel.lock().map_err(|_| "lock".to_string())?;
        if let Some(old) = slot.replace(pending.canceller()) {
            old.store(true, Ordering::SeqCst);
        }
    }
    loopback::open_in_browser(&protocol::authorize_url(origin, shell.app, &redirect, &pkce.state, &pkce.challenge))?;
    let name = shell.name;
    let got = tauri::async_runtime::spawn_blocking(move || loopback::wait(pending, LIMIT, name))
        .await
        .map_err(|_| "wait".to_string())??;
    Ok(got.map(|query| (redirect.clone(), format!("{redirect}?{query}"))))
}

/// POST the JSON body; (status, body). No Origin header, no cookies, no redirects followed.
#[cfg(any(target_os = "macos", windows))]
pub(crate) async fn redeem(endpoint: String, body: String) -> Result<(u16, String), String> {
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|_| "client".to_string())?;
    let reply = client
        .post(endpoint)
        .header("Content-Type", "application/json")
        .body(body)
        .send()
        .await
        .map_err(|_| "network".to_string())?;
    let status = reply.status().as_u16();
    let text = reply.text().await.map_err(|_| "network".to_string())?;
    Ok((status, text))
}

/// A Linux build links no HTTPS client: it ends on the sign-in error page.
#[cfg(not(any(target_os = "macos", windows)))]
pub(crate) async fn redeem(_endpoint: String, _body: String) -> Result<(u16, String), String> {
    Err("no HTTPS client on this platform".to_string())
}
