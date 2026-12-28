# MindSuite

Productivity tools bundled in one place, primarily for desktop. Small apps that share one account, one codebase and one release lane.

This is a personal project to have some fun with Claude Code, which generated essentially all of the code.

<picture><img src="docs/screenshots/mindsuite-split-view.webp" width="800" alt="MindSuite: PlanMind and TaskMind side by side in one window, with tabs for all five apps"></picture>

## Apps

| App | What it is |
| --- | --- |
| [CalMind](CalMind/README.md) | Reminders, calendar, notes and habits |
| [MealMind](MealMind/README.md) | Recipes, a pantry and a shopping list |
| [PlanMind](PlanMind/README.md) | A shared day, week and month planner |
| [TaskMind](TaskMind/README.md) | Team tasks |
| [AcctMind](AcctMind/README.md) | A ledger with a two-level budget |
| [ReadMind](ReadMind/README.md) | A bookshelf with notes |
| [MindSuite Desktop](Desktop/README.md) | The apps in one window, with tabs and split view |

## Key features

- One account signs in to every app.
- Most apps run on the web, iOS and Android from one codebase.
- One desktop app for macOS, Windows and Linux that updates itself.
- Shared code is copied, not linked, and a check keeps the copies identical.

## Tech stack

- **Apps:** TypeScript with Expo / React Native. ReadMind is plain PHP.
- **Servers:** PHP.
- **Desktop:** Electron.
- **Shared code:** `packages/mind-core` (TypeScript) and `packages/mind-server` (PHP).
- **Tests:** Vitest, Playwright and PHP scripts.

## Building

Each app keeps its own package manager and toolchain, and its README has the exact commands. For example:

```sh
npm --prefix CalMind install
npm --prefix CalMind run web
npm --prefix CalMind test
```

From the suite root:

```sh
npm ci --prefix tools/suite   # tools the shared checks borrow
npm test                      # shared PHP and TypeScript tests
npm run preflight             # checks the checkout; deploys nothing
```

Releases are tagged `AppName/x.y.0`.

## Documentation

- [docs/GUIDE.md](docs/GUIDE.md): shared code, tooling, hooks and releases in detail.
- [docs/SUITE-RELEASE.md](docs/SUITE-RELEASE.md): how a release runs.
- [AGENTS.md](AGENTS.md): rules for anyone, human or agent, changing the code.

## Contributing

Feel free to clone the suite and copy the shared code into your own apps. BSD 3-Clause, see [LICENSE](LICENSE).
