# MindSuite Desktop

One app that opens every MindSuite app in one window: CalMind, MealMind, PlanMind, TaskMind and AcctMind.

## Quick start / Install

Download it from the [MindSuite releases](https://github.com/chere005/MindSuite/releases) page, under `MindSuiteDesktop/<version>`. It updates itself.

## Platforms

- macOS (Apple silicon and Intel)
- Windows (x64)
- Linux (x64)

## Key features

- Tabs and split view (`Ctrl+\` on Windows and Linux).
- One sign-in covers every app.
- The CalMind tab is the installed CalMind app itself, never a second copy.
- AcctMind is built in and works with no network.
- An update brings CalMind up to date first.

## Tech stack

- Electron, packaged with electron-builder and updated with electron-updater.
- A plain HTML, CSS and JavaScript shell; no framework.
- Tests on Node's built-in test runner.

## Building

Needs Node 22.12 or newer. From the suite root:

```sh
npm --prefix AcctMind run export:web
npm --prefix Desktop ci
npm --prefix Desktop run check
npm --prefix Desktop run build:mac   # or build:windows, build:linux
```

`build:mac` makes an ad hoc-signed universal app in `Desktop/dist/mac-universal/`. Signed releases are in the [guide](docs/GUIDE.md#signed-release-local-only).

## Documentation

- [docs/GUIDE.md](docs/GUIDE.md): how the apps are hosted, sign-in, updates, builds and releases.
