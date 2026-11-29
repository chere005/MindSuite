// swift-tools-version:5.3
// The iOS half of tauri-plugin-mind-signin: ASWebAuthenticationSession, the redemption POST and the system browser.
// tauri-plugin's build links it into the shell's Rust library; ../.tauri/tauri-api is copied in by that build (ignored).

import PackageDescription

let package = Package(
  name: "tauri-plugin-mind-signin",
  platforms: [
    .macOS(.v10_13),
    .iOS(.v13),
  ],
  products: [
    .library(name: "tauri-plugin-mind-signin", type: .static, targets: ["tauri-plugin-mind-signin"])
  ],
  dependencies: [
    .package(name: "Tauri", path: "../.tauri/tauri-api")
  ],
  targets: [
    .target(name: "tauri-plugin-mind-signin", dependencies: [.byName(name: "Tauri")], path: "Sources")
  ]
)
