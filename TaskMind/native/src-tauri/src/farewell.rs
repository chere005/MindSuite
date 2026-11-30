// The last release of this standalone desktop app (shared byte for byte by every Tauri desktop shell; tools/shared-files.json).
//
// Since 2026-11-29 every desktop app of the suite lives in MindSuite Desktop, one app for macOS, Windows and Linux. This
// build still works as it did, but on each launch it says where the app went, and its "Get MindSuite" opens MindSuite's
// download page (a fixed address, nothing from the page) in the system browser. No release follows this one.
//
// macOS and Windows only, like the updater: they are the builds that receive this release as an update.

use std::process::Command;
use std::time::Duration;
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

/// MindSuite Desktop's release page: the installers for macOS (Apple silicon), Windows and Linux.
pub const DOWNLOAD: &str = "https://github.com/chere005/MindSuite/releases/tag/MindSuiteDesktop/0.6.0";

/// What the notice says for the app called `name`; `data` is the app's own sentence about its data.
pub fn message(name: &str, data: &str) -> String {
    format!(
        "{name} for the desktop is now part of MindSuite: one app with all of the suite's apps, for Mac, Windows and Linux. \
         This copy of {name} keeps working but gets no more updates.\n\n{data}"
    )
}

/// Show the notice once, a moment after launch (the window first), from its own thread. The app's name is its product
/// name (tauri.conf.json), so shells that share their main.rs say their own.
pub fn announce<R: Runtime>(app: &AppHandle<R>, data: &'static str) {
    let name = app.config().product_name.clone().unwrap_or_else(|| app.package_info().name.clone());
    if app.try_state::<tauri_plugin_dialog::Dialog<R>>().is_none() && app.plugin(tauri_plugin_dialog::init()).is_err() {
        eprintln!("farewell: no dialog");
        return;
    }
    let app = app.clone();
    let _ = std::thread::Builder::new().name("farewell".into()).spawn(move || {
        std::thread::sleep(Duration::from_secs(2));
        app.dialog()
            .message(message(&name, data))
            .title(format!("{name} has moved to MindSuite"))
            .kind(MessageDialogKind::Info)
            .buttons(MessageDialogButtons::OkCancelCustom("Get MindSuite".into(), "Not Now".into()))
            .show(|get| {
                if get {
                    open_download();
                }
            });
    });
}

/// Open DOWNLOAD in the default browser: no shell, the address as one argument.
fn open_download() {
    let mut cmd = if cfg!(target_os = "macos") {
        Command::new("open")
    } else {
        let mut c = Command::new("rundll32.exe");
        c.arg("url.dll,FileProtocolHandler");
        c
    };
    if let Ok(mut child) = cmd.arg(DOWNLOAD).spawn() {
        std::thread::spawn(move || {
            let _ = child.wait();
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_notice_names_the_app_and_points_at_one_fixed_https_page() {
        let text = message("CalMind", "Sign in with the same account.");
        assert!(text.starts_with("CalMind for the desktop is now part of MindSuite"));
        assert!(text.ends_with("Sign in with the same account."));
        assert!(DOWNLOAD.starts_with("https://github.com/") && DOWNLOAD.contains("/releases/tag/MindSuiteDesktop/"));
        assert!(!DOWNLOAD.contains(' ') && !DOWNLOAD.contains('"'));
    }
}
