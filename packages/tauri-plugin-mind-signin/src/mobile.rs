// The phone half: typed calls into the Swift (ios/) and Kotlin (android/) plugin classes. Each call blocks on the native side,
// so it runs on a blocking thread, never the main one. All validation stays in protocol.rs; the native code only opens the
// browser, posts and writes cookies.

use serde::{Deserialize, Serialize};
use tauri::plugin::{PluginApi, PluginHandle};
use tauri::{AppHandle, Manager, Runtime};

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_mind_signin);

pub(crate) struct Native<R: Runtime>(PluginHandle<R>);

pub(crate) fn init<R: Runtime, C: serde::de::DeserializeOwned>(
    _app: &AppHandle<R>,
    api: PluginApi<R, C>,
) -> Result<Native<R>, Box<dyn std::error::Error>> {
    #[cfg(target_os = "android")]
    let handle = api.register_android_plugin("com.seancheren.mindsignin", "SigninPlugin")?;
    #[cfg(target_os = "ios")]
    let handle = api.register_ios_plugin(init_plugin_mind_signin)?;
    Ok(Native(handle))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AuthArgs {
    url: String,
    callback_scheme: String,
}

#[derive(Deserialize)]
struct AuthReply {
    url: Option<String>,
    cancelled: Option<bool>,
}

#[derive(Serialize)]
struct RedeemArgs {
    url: String,
    body: String,
}

#[derive(Deserialize)]
struct RedeemReply {
    status: u16,
    body: String,
}

#[derive(Serialize)]
struct CookieArgs {
    url: String,
    header: String,
}

#[derive(Serialize)]
struct ClearArgs {
    url: String,
    name: String,
}

#[derive(Serialize)]
struct UrlArgs {
    url: String,
}

async fn call<R: Runtime, A: Serialize + Send + 'static, T: serde::de::DeserializeOwned + Send + 'static>(
    app: &AppHandle<R>,
    command: &'static str,
    args: A,
) -> Result<T, String> {
    let handle = app.state::<Native<R>>().0.clone();
    tauri::async_runtime::spawn_blocking(move || handle.run_mobile_plugin::<T>(command, args).map_err(|_| command.to_string()))
        .await
        .map_err(|_| command.to_string())?
}

/// The authentication browser on the confirm page; Ok(Some(callback address)), Ok(None) when the person closed it.
pub(crate) async fn authenticate<R: Runtime>(app: &AppHandle<R>, url: String, scheme: String) -> Result<Option<String>, String> {
    let reply: AuthReply = call(app, "authenticate", AuthArgs { url, callback_scheme: scheme }).await?;
    if reply.cancelled == Some(true) {
        return Ok(None);
    }
    reply.url.map(Some).ok_or_else(|| "no callback".to_string())
}

pub(crate) async fn redeem<R: Runtime>(app: &AppHandle<R>, url: String, body: String) -> Result<(u16, String), String> {
    let reply: RedeemReply = call(app, "redeem", RedeemArgs { url, body }).await?;
    Ok((reply.status, reply.body))
}

#[cfg_attr(target_os = "ios", allow(dead_code))]
pub(crate) async fn set_cookie<R: Runtime>(app: &AppHandle<R>, url: String, header: String) -> Result<(), String> {
    call::<R, _, serde_json::Value>(app, "setCookie", CookieArgs { url, header }).await.map(|_| ())
}

#[cfg_attr(target_os = "ios", allow(dead_code))]
pub(crate) async fn clear_cookie<R: Runtime>(app: &AppHandle<R>, url: String, name: String) -> Result<(), String> {
    call::<R, _, serde_json::Value>(app, "clearCookie", ClearArgs { url, name }).await.map(|_| ())
}

pub(crate) async fn open_external<R: Runtime>(app: &AppHandle<R>, url: String) -> Result<(), String> {
    call::<R, _, serde_json::Value>(app, "openExternal", UrlArgs { url }).await.map(|_| ())
}
