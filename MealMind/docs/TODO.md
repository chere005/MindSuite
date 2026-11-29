# MealMind backlog

- **Copy down CalMind's held unread snapshot.** `readMealStorage` (`app/src/storage.ts`) returns null when storage refuses the read, so `signIn` and boot in `app/src/store.tsx` start an empty engine and the first save after the sync writes over the unread snapshot, unsent edits and all. CalMind's `readCachedSnapshot` / `openAccountCache` / `holdAccountRef` (hold the key, retry the read before each save, merge on success, count refused launches) is the fix to copy, with its `e2e/snapfirst.spec.ts`.
