# MealMind

Recipes, a pantry and a shopping list.

## Disclaimer

Feel free to deploy this on your own website, build and deploy the iOS version, etc.

**This is a personal project to have some fun with claude code, which generated essentially all of the code, and the rest of this readme:**

## Quick start / Install

- Web: [seancheren.com/MealMind](https://seancheren.com/MealMind). Installs as a PWA. Sign in with a MindSuite account.
- macOS, Windows and Linux: part of MindSuite Desktop (`../Desktop/`), the suite's one desktop app. The standalone MealMind desktop app was retired on 2026-11-29; its last release pointed to MindSuite Desktop.
- iOS and Android: build from source, see Building.

## Platforms

- Web (PWA)
- iOS and Android
- macOS, Windows and Linux (in MindSuite Desktop)

## Usage

### Recipes

Browse recipes by folder. Open a recipe to cook or edit it, or use *From photo* to import one.

<picture><img src="docs/screenshots/mealmind-recipes-mobile.webp" width="320" alt="MealMind: recipes in folders, with ghormeh sabzi among the Persian main dishes"></picture>

### Recipe

Ingredients, quantities and steps.

<picture><img src="docs/screenshots/mealmind-recipe-mobile.webp" width="320" alt="MealMind: a ghormeh sabzi recipe with measured ingredients and steps"></picture>

### Meal Planning

See how many ingredients you still need for each recipe. *Can make now* shows recipes your pantry already covers. Tick several recipes and choose *Make shopping list* to review their combined ingredients.

### Pantry

What you have, typed in or scanned from a receipt. Pantry items are left off the shopping list.

<picture><img src="docs/screenshots/mealmind-pantry-mobile.webp" width="320" alt="MealMind: the pantry, sorted by kind"></picture>

### Shopping list

Ingredients combined and grouped by aisle.

<picture><img src="docs/screenshots/mealmind-shopping-mobile.webp" width="320" alt="MealMind: a shopping list made from the recipe, sorted by aisle"></picture>

## Notes

- Four tabs: Recipes · Meal Planning · Shopping · Pantry.
- Uses the MindSuite account. No server of its own; records live on CalMind's.

## Building

```sh
npm install
npm run export:web && node tools/patch-web-html.mjs app/dist/index.html
CALMIND_DATA_DIR=/tmp/mealmind-dev-data php -S 127.0.0.1:8792 e2e-router.php   # then http://127.0.0.1:8792/MealMind/
```

For local or native builds, `EXPO_PUBLIC_API_URL` can select another `/api/index.php` endpoint. Web deployment requires it unset and disables dotenv loading so the client follows the page's origin.

Deploy production with `./deploy.sh --yes-prod`, or TEST only with `./deploy.sh --test`. Each selects a fixed web root and its own CalMind API. `--dry-run` previews transfers; `--verify` checks the selected instance. `deploy.conf` supplies only the SSH login. TEST uses the same source and gates, without changing the release version or any account data.

Needs a sibling `../CalMind` checkout. Phones: `sh tools/build-platforms.sh --ios` or `--android`. Release: `npm run dtp` (or `tdtp`, tests first): deploy, tag, push, then the device builds. Desktop: MindSuite Desktop (`../Desktop/`, its own lane).

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md): the tree, the screens, accounts and store, deploy and release lanes.
- [AGENTS.md](AGENTS.md): rules for anyone, human or agent, changing the code.

## Contributing

Issues and pull requests are welcome. Read AGENTS.md first; `npm test` and `npm run typecheck` must pass. BSD 3-Clause, see [LICENSE](LICENSE).
