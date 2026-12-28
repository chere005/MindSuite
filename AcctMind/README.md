# AcctMind

A ledger: transactions by account, and a two-level budget.

## Disclaimer

Feel free to deploy this on your own website, build and deploy the iOS version, etc.

**This is a personal project to have some fun with claude code, which generated essentially all of the code, and the rest of this readme:**

## Quick start / Install

- macOS, Windows and Linux: install MindSuite Desktop (`../Desktop/`), which includes AcctMind. The standalone AcctMind desktop app is retired.
- Web, iOS and Android: build from source, see Building. The web build signs in with a MindSuite account.

## Platforms

- Web
- iOS and Android
- macOS, Windows and Linux through MindSuite Desktop

## Usage

### Budget

Categories with lines under them. Adjust an allocation and see its target, spent and remaining.

<picture><img src="docs/screenshots/acctmind-budget-mobile.webp" width="320" alt="AcctMind: a monthly budget, with what is assigned, spent and left in each category"></picture>

### Transactions

Income and expenses by account, with dates, categories, balances and cleared status.

<picture><img src="docs/screenshots/acctmind-transactions-mobile.webp" width="320" alt="AcctMind: transactions in a checking account and on a card"></picture>

### Add a transaction

Name, date, category, description, amount.

<picture><img src="docs/screenshots/acctmind-add-transaction-mobile.webp" width="320" alt="AcctMind: a new transaction, with its name, date, category and amount"></picture>

## Notes

- No server, no database. The device holds the ledger.
- Optional sync: iPhone and iPad over the local network; iPhone and Mac through one file in iCloud Drive; the web app reads the iPhone's copy through CloudKit after an Apple ID sign-in. Android and the desktop off macOS do not sync.
- One TypeScript core (`packages/core`) shared by every platform.

## Building

```sh
npm install
npm run web          # Expo web on :8083
npm run test:dev     # under a minute, no browser
npm test             # everything
```

Deploy: copy `deploy.conf.sample` to `deploy.conf`, then `./deploy.sh` (sandbox, then production). Release: `npm run dtp` (or `tdtp`, tests first): web, tag, push, then iOS and Android (AGENTS.md). The desktop app ships with MindSuite Desktop.

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md): every screen, where data lives, sync, each platform, releases.
- [TESTING.md](TESTING.md): what the tests cover.
- [AGENTS.md](AGENTS.md): rules for anyone, human or agent, changing the code.

## Contributing

Issues and pull requests are welcome. Read AGENTS.md first; `npm test` must pass. BSD 3-Clause, see [LICENSE](LICENSE).
