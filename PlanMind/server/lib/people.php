<?php
declare(strict_types=1);
namespace PlanMind;

/**
 * The household's two accounts, by role: the one seam between the code, which speaks in roles (owner, partner, both), and the
 * accounts, which only the server's private config names: `'people' => ['owner' => <account>, 'partner' => <account>]` in the
 * site config (app_config()). Stored data stays keyed by the account ids (list ids, owners, createdBy/updatedBy, note keys, prefs,
 * CalMind's records-<id>.json); nothing here moves or renames it.
 *
 * Fail closed: without two distinct, well-formed accounts under `owner` and `partner`, pm_people() and everything built on it throws
 * a 503 `unavailable` before a store is read or written. pm_people_configured() is the public health answer (yes or no, never who).
 * Tests hand in the people their fixtures are written for through pm_people_use(); a request never calls it.
 *
 * Solo households: every signed-in account that is neither the owner nor the partner plans alone, in a store of its own
 * (pm_store_for(): `<data dir>/solo/<account id>/`). pm_household_resolve() decides once per request, from the gate's account and
 * before any store is opened; from then on pm_people() is `['owner' => account, 'partner' => null]`, pm_person_lists() is the one
 * account, and nothing here can name a "both" (pm_both_owners() throws). A missing or invalid `people` config is still a 503 for
 * everyone, the two people included. pm_solo_use() is the test seam; a request never calls it.
 */
final class People {
    /** What pm_people_use() handed in, when it did. */
    public static bool $given = false;
    public static mixed $value = null;
    /** The last raw value read and what it validated to, so the many checks of one request validate once. */
    public static mixed $raw = null;
    public static ?array $people = null;
    public static bool $known = false;
    /** The account whose solo household this request works in, or null for the owner and partner's household. */
    public static ?string $solo = null;
}

/** Whether an account id may be used as a person and in a path: lowercase, 1-32 chars, no reserved word. */
function pm_account_ok(mixed $id): bool {
    return is_string($id) && preg_match('/^[a-z][a-z0-9_-]{0,31}$/D', $id) === 1 && !in_array($id, ['both', 'all', 'owner', 'partner'], true);
}

/** Test seam: work in this account's solo household (null: the household again). */
function pm_solo_use(?string $account): void {
    if ($account !== null && !pm_account_ok($account)) { throw new \InvalidArgumentException('Bad solo account.'); }
    People::$solo = $account;
}

/** Whether this request is a solo household's. */
function pm_is_solo(): bool { return People::$solo !== null; }

/** The account of this request's solo household. Throws when the request is the household's. */
function pm_solo_account(): string { return People::$solo ?? throw new \LogicException('Not a solo household.'); }

/**
 * Decides, once per request and before any store is opened, whose household `$account` plans in: the configured owner and partner share
 * the household; any other well-formed account is solo. A config that does not name the two people is a 503 for everyone (nobody
 * falls through to solo). Returns false (nothing set) for an account id that may not be used as a person or in a path.
 */
function pm_household_resolve(mixed $account): bool {
    $people = pm_people_read();
    if ($people === null) { People::$solo = null; pm_people(); }
    if (!pm_account_ok($account)) { People::$solo = null; return false; }
    People::$solo = in_array($account, $people, true) ? null : $account;
    return true;
}

/** The store of `$account`'s household under data directory `$dir`: the shared one, or the solo directory (created 0700 on first need). */
function pm_store_for(string $dir, string $account): Store {
    if (!pm_household_resolve($account)) { throw new RequestError('Access denied.', 403, 'forbidden'); }
    if (People::$solo === null) { return new Store($dir); }
    // The data directory itself, like the household store's first lock does (atomic.php), when nothing has been stored yet.
    if (!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) { throw new \RuntimeException('Cannot create the planner storage.'); }
    $solo = $dir . '/solo';
    // Owner-only for everything the web user writes (the data files are 0600), but the directories stay group-searchable (0750 / 0710): the deploy
    // login reads the one plain tasks.version marker in each (tools/deploy.sh store_marker) and nothing else; it cannot list or read a solo store's files.
    foreach ([[$solo, 0750], [$solo . '/' . $account, 0710]] as [$path, $mode]) {
        if (!is_dir($path) && !@mkdir($path, $mode) && !is_dir($path)) { throw new \RuntimeException('Cannot create the solo storage.'); }
        if (!@chmod($path, $mode) && PHP_OS_FAMILY !== 'Windows') { throw new \RuntimeException('Cannot secure the solo storage.'); }
    }
    return new Store($solo . '/' . $account);
}

/** Test seam: use these people instead of the config's (null goes back to reading app_config()['people']). */
function pm_people_use(?array $people): void {
    People::$given = $people !== null;
    People::$value = $people;
    People::$known = false;
    People::$solo = null;
}

/** ['owner' => id, 'partner' => id] when the config names the two accounts correctly, else null. Never throws. */
function pm_people_read(): ?array {
    $raw = People::$given ? People::$value : (\function_exists('app_config') ? (\app_config()['people'] ?? null) : null);
    if (People::$known && People::$raw === $raw) { return People::$people; }
    $ok = fn(mixed $id): bool => is_string($id) && preg_match('/^[a-z][a-z0-9_-]{0,31}$/D', $id) === 1 && !in_array($id, ['both', 'all', 'owner', 'partner'], true);
    $people = is_array($raw) && count($raw) === 2 && $ok($raw['owner'] ?? null) && $ok($raw['partner'] ?? null) && $raw['owner'] !== $raw['partner']
        ? ['owner' => $raw['owner'], 'partner' => $raw['partner']] : null;
    [People::$raw, People::$people, People::$known] = [$raw, $people, true];
    return $people;
}

/** Whether the config names the two people (the public health flag). */
function pm_people_configured(): bool { return pm_people_read() !== null; }

/** ['owner' => id, 'partner' => id], or ['owner' => account, 'partner' => null] in a solo household. Throws a 503 `unavailable` when the config does not name the two people. */
function pm_people(): array {
    $people = pm_people_read();
    if ($people === null) {
        error_log('PlanMind people config missing or invalid');
        throw new RequestError('PlanMind is temporarily unavailable.', 503, 'unavailable');
    }
    return People::$solo !== null ? ['owner' => People::$solo, 'partner' => null] : $people;
}

/** The selection base a person starts on and falls back to: Both in the household, the person's own list when solo. */
function pm_default_base(): string { return People::$solo ?? 'both'; }

/** The household's two people's list ids in list order (a solo household's one) (MODEL['personRoles']: the partner's, then the owner's). */
function pm_person_lists(): array {
    $people = pm_people();
    if (People::$solo !== null) { return [People::$solo]; }
    return array_map(fn(string $role) => $people[$role], MODEL['personRoles']);
}

/** The owners of a linked item, ONE record of both people: their two ids, sorted (the canonical form). */
function pm_both_owners(): array {
    if (People::$solo !== null) { throw new \LogicException('A solo household has no Both.'); }
    $both = pm_person_lists();
    sort($both, SORT_STRING);
    return $both;
}

/** 'owner' or 'partner' for one of the two accounts, else null. */
function pm_role_of(mixed $id): ?string {
    $role = is_string($id) ? array_search($id, pm_people(), true) : false;
    return is_string($role) ? $role : null;
}
