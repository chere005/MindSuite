// No webview commands: the remote page gets no IPC from this plugin, so the shells' capabilities stay empty. The Swift and
// Kotlin halves live here (ios/, android/), never in the shells' regenerated gen/ folders.
fn main() {
    tauri_plugin::Builder::new(&[]).android_path("android").ios_path("ios").build();
}
