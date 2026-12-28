# TaskMind

A private team task app, part of [MindSuite](../README.md).

<picture><img src="docs/screenshots/taskmind-board.webp" width="800" alt="TaskMind: a board for the LoopMind project, with columns from To do to Done"></picture>

## Platforms

- Web, iOS and Android
- macOS, Windows and Linux through [MindSuite Desktop](../Desktop/README.md)

## Key features

- Projects, tasks, subtasks, assignees, comments and activity.
- Four roles: owner, admin, member and viewer.
- Private projects that only their members can see.
- Only people on the team get in; there is no public sign-up or sharing.

<picture><img src="docs/screenshots/taskmind-task.webp" width="800" alt="TaskMind: one task open beside the board"></picture>

## Tech stack

- TypeScript with Expo / React Native (`apps/app`); the typed contract is `packages/core/src/model.ts`.
- A PHP API behind the MindSuite sign-in.
- Vitest, Playwright and PHP tests.

## Building

Needs Node 24+, PHP 8.2+ with OpenSSL and mbstring (and `php-cgi`), and a sibling `seancheren-site` checkout.

```sh
npm ci
npm run dev     # local preview on :8870 with disposable accounts
npm test
npm run build   # the web export
```

Native and deployment, releases and the backup copy are in the [guide](docs/GUIDE.md#native-and-deployment).

## Documentation

- [docs/GUIDE.md](docs/GUIDE.md): roles, architecture, privacy and deployment.
- [docs/GRADUATION.md](docs/GRADUATION.md): what is ported and what is next.
- [TESTING.md](TESTING.md): what the tests cover.
- [AGENTS.md](AGENTS.md): rules for anyone, human or agent, changing the code.

## Contributing

BSD 3-Clause, see [LICENSE](LICENSE).
