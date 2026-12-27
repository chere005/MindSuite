# PlanMind

A private shared planner for two people, part of [MindSuite](../README.md). Any other MindSuite account gets a solo planner of its own.

<picture><img src="docs/screenshots/planmind-day.webp" width="800" alt="PlanMind: one day for two people, with a schedule, priorities, to-dos and notes"></picture>

## Platforms

- Web, iOS and Android
- macOS, Windows and Linux through [MindSuite Desktop](../Desktop/README.md)

<picture><img src="docs/screenshots/planmind-day-mobile.webp" width="320" alt="PlanMind: the day schedule on a phone"></picture>

## Key features

- **Day:** a schedule from 7am to 7am, five priorities, to-dos and notes.
- **Week and Month:** priorities, to-dos and notes, with the chore calendar in the month.
- **Chores:** a household chart with an A/B week rhythm.
- **Lists:** one per person, a Both view, and up to 12 custom lists.
- **CalMind:** its events and reminders show on the day, read-only.

## Tech stack

- TypeScript with Expo / React Native (`apps/app`); the rules live in `packages/core`.
- A PHP API. Data is one encrypted file (AES-256-GCM) outside the web root.
- Vitest, Playwright and PHP tests.

## Building

Needs Node 24, PHP 8.2+ with OpenSSL and mbstring, and a sibling `seancheren-site` checkout.

```sh
npm ci
npm run dev     # local preview with disposable accounts
npm test
npm run build   # the web export
```

Deploying, phone builds and Windows web releases are in the [guide](docs/GUIDE.md#native-and-deployment).

## Documentation

- [docs/GUIDE.md](docs/GUIDE.md): every screen, the limits, architecture, privacy and deployment.
- [TESTING.md](TESTING.md): what the tests cover.
- [AGENTS.md](AGENTS.md): rules for anyone, human or agent, changing the code.
