# MindSuite releases

MindSuite and its apps version independently. After each app pushes its tag,
`tools/mindsuite-release.mjs record` updates `mindsuite.json`, adds an entry here and
tags the suite as `MindSuite/<x.y.z>`. Each new record normally advances the suite minor.

An optional `nextVersion` reserves a one-time major for the suite or a tag-only app.
The suite uses its target on the next new record. ReadMind uses its own target on
its next release. A retry of an already recorded tag leaves both targets alone.

MindSuiteDesktop (the Electron shell in `Desktop/`) is part of the suite from its first signed release. `mindsuite.json` carries it
at `MindSuiteDesktop/0.3.0`, the unsigned local build that was never tagged, so that the first signed release is recorded as an
advance: `node tools/mindsuite-release.mjs record MindSuiteDesktop MindSuiteDesktop/<x.y.0>` after its tag is on origin
(see docs/PUBLISH.md, MindSuite Desktop).

Independent platform releases live under an app's optional `platforms` map. For example,
`record DisplayMind windows-v0.3.0 --platform windows --app-repo <DisplayMind checkout>` records
`platforms.windows.tag` while preserving DisplayMind's existing `v1.0.0` Mac release. Platform
versions advance independently; release notes identify the platform explicitly.

CoreMind, the suite's shared tooling, was folded into the MindSuite root on 2026-11-29 (`tools/suite`,
`packages/mind-server/tools`) and left `mindsuite.json`; its last tag is `CoreMind/2.0.0`, and the Suite lines
below that name it are history.

NoteMind and ScrollMind were removed from MindSuite on 2026-12-08: they are standalone apps that MindSuite no longer knows
about (no `mindsuite.json` entry, no Desktop pane, no release call). Their entries and Suite lines below are history.

<!-- releases: newest first; written by tools/mindsuite-release.mjs -->

## MindSuite 5.75.0 (2026-12-30)

Matches CalMind 4.14.0: `CalMind/4.14.0`.

Suite: CalMind 4.14.0 · MealMind 4.10.0 · PlanMind 3.10.0 · TaskMind 3.1.0 · AcctMind 3.8.0 · MindSuiteDesktop 2.12.0 · ReadMind 3.4.0 · DisplayMind 3.2.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.74.0 (2026-12-30)

Matches PlanMind 3.10.0: `PlanMind/3.10.0`.

Suite: CalMind 4.13.0 · MealMind 4.10.0 · PlanMind 3.10.0 · TaskMind 3.1.0 · AcctMind 3.8.0 · MindSuiteDesktop 2.12.0 · ReadMind 3.4.0 · DisplayMind 3.2.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.73.0 (2026-12-30)

Matches CalMind 4.13.0: `CalMind/4.13.0`.

Suite: CalMind 4.13.0 · MealMind 4.10.0 · PlanMind 3.9.0 · TaskMind 3.1.0 · AcctMind 3.8.0 · MindSuiteDesktop 2.12.0 · ReadMind 3.4.0 · DisplayMind 3.2.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.72.0 (2026-12-30)

Matches MealMind 4.10.0: `MealMind/4.10.0`.

Suite: CalMind 4.12.0 · MealMind 4.10.0 · PlanMind 3.9.0 · TaskMind 3.1.0 · AcctMind 3.8.0 · MindSuiteDesktop 2.12.0 · ReadMind 3.4.0 · DisplayMind 3.2.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.71.0 (2026-12-30)

Matches PlanMind 3.9.0: `PlanMind/3.9.0`.

Suite: CalMind 4.12.0 · MealMind 4.9.0 · PlanMind 3.9.0 · TaskMind 3.1.0 · AcctMind 3.8.0 · MindSuiteDesktop 2.12.0 · ReadMind 3.4.0 · DisplayMind 3.2.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.70.0 (2026-12-30)

Matches MindSuiteDesktop 2.12.0: `MindSuiteDesktop/2.12.0`.

Suite: CalMind 4.12.0 · MealMind 4.9.0 · PlanMind 3.8.0 · TaskMind 3.1.0 · AcctMind 3.8.0 · MindSuiteDesktop 2.12.0 · ReadMind 3.4.0 · DisplayMind 3.2.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.69.0 (2026-12-30)

Matches AcctMind 3.8.0: `AcctMind/3.8.0`.

Suite: CalMind 4.12.0 · MealMind 4.9.0 · PlanMind 3.8.0 · TaskMind 3.1.0 · AcctMind 3.8.0 · MindSuiteDesktop 2.11.0 · ReadMind 3.4.0 · DisplayMind 3.2.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.68.0 (2026-12-29)

Matches MindSuiteDesktop 2.11.0: `MindSuiteDesktop/2.11.0`.

Suite: CalMind 4.12.0 · MealMind 4.9.0 · PlanMind 3.8.0 · TaskMind 3.1.0 · AcctMind 3.7.0 · MindSuiteDesktop 2.11.0 · ReadMind 3.4.0 · DisplayMind 3.2.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.67.0 (2026-12-29)

Matches MealMind 4.9.0: `MealMind/4.9.0`.

Suite: CalMind 4.12.0 · MealMind 4.9.0 · PlanMind 3.8.0 · TaskMind 3.1.0 · AcctMind 3.7.0 · MindSuiteDesktop 2.10.0 · ReadMind 3.4.0 · DisplayMind 3.2.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.66.0 (2026-12-29)

Matches CalMind 4.12.0: `CalMind/4.12.0`.

Suite: CalMind 4.12.0 · MealMind 4.8.0 · PlanMind 3.8.0 · TaskMind 3.1.0 · AcctMind 3.7.0 · MindSuiteDesktop 2.10.0 · ReadMind 3.4.0 · DisplayMind 3.2.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.65.0 (2026-12-29)

Matches AcctMind 3.7.0: `AcctMind/3.7.0`.

Suite: CalMind 4.11.0 · MealMind 4.8.0 · PlanMind 3.8.0 · TaskMind 3.1.0 · AcctMind 3.7.0 · MindSuiteDesktop 2.10.0 · ReadMind 3.4.0 · DisplayMind 3.2.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.64.0 (2026-12-29)

Matches MindSuiteDesktop 2.10.0: `MindSuiteDesktop/2.10.0`.

Suite: CalMind 4.11.0 · MealMind 4.8.0 · PlanMind 3.8.0 · TaskMind 3.1.0 · AcctMind 3.6.0 · MindSuiteDesktop 2.10.0 · ReadMind 3.4.0 · DisplayMind 3.2.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.63.0 (2026-12-29)

Matches AcctMind 3.6.0: `AcctMind/3.6.0`.

Suite: CalMind 4.11.0 · MealMind 4.8.0 · PlanMind 3.8.0 · TaskMind 3.1.0 · AcctMind 3.6.0 · MindSuiteDesktop 2.9.0 · ReadMind 3.4.0 · DisplayMind 3.2.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.62.0 (2026-12-29)

Matches PlanMind 3.8.0: `PlanMind/3.8.0`.

Suite: CalMind 4.11.0 · MealMind 4.8.0 · PlanMind 3.8.0 · TaskMind 3.1.0 · AcctMind 3.5.0 · MindSuiteDesktop 2.9.0 · ReadMind 3.4.0 · DisplayMind 3.2.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.61.0 (2026-12-29)

Matches MealMind 4.8.0: `MealMind/4.8.0`.

Suite: CalMind 4.11.0 · MealMind 4.8.0 · PlanMind 3.7.0 · TaskMind 3.1.0 · AcctMind 3.5.0 · MindSuiteDesktop 2.9.0 · ReadMind 3.4.0 · DisplayMind 3.2.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.60.0 (2026-12-29)

Matches MealMind 4.7.0: `MealMind/4.7.0`.

Suite: CalMind 4.11.0 · MealMind 4.7.0 · PlanMind 3.7.0 · TaskMind 3.1.0 · AcctMind 3.5.0 · MindSuiteDesktop 2.9.0 · ReadMind 3.4.0 · DisplayMind 3.2.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.59.0 (2026-12-29)

Matches CalMind 4.11.0: `CalMind/4.11.0`.

Suite: CalMind 4.11.0 · MealMind 4.6.0 · PlanMind 3.7.0 · TaskMind 3.1.0 · AcctMind 3.5.0 · MindSuiteDesktop 2.9.0 · ReadMind 3.4.0 · DisplayMind 3.2.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.58.0 (2026-12-29)

Matches MindSuiteDesktop 2.9.0: `MindSuiteDesktop/2.9.0`.

Suite: CalMind 4.10.0 · MealMind 4.6.0 · PlanMind 3.7.0 · TaskMind 3.1.0 · AcctMind 3.5.0 · MindSuiteDesktop 2.9.0 · ReadMind 3.4.0 · DisplayMind 3.2.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.57.0 (2026-12-29)

Matches AcctMind 3.5.0: `AcctMind/3.5.0`.

Suite: CalMind 4.10.0 · MealMind 4.6.0 · PlanMind 3.7.0 · TaskMind 3.1.0 · AcctMind 3.5.0 · MindSuiteDesktop 2.8.0 · ReadMind 3.4.0 · DisplayMind 3.2.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.56.0 (2026-12-29)

Matches PlanMind 3.7.0: `PlanMind/3.7.0`.

Suite: CalMind 4.10.0 · MealMind 4.6.0 · PlanMind 3.7.0 · TaskMind 3.1.0 · AcctMind 3.4.0 · MindSuiteDesktop 2.8.0 · ReadMind 3.4.0 · DisplayMind 3.2.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.55.0 (2026-12-28)

Matches MealMind 4.6.0: `MealMind/4.6.0`.

Suite: CalMind 4.10.0 · MealMind 4.6.0 · PlanMind 3.6.0 · TaskMind 3.1.0 · AcctMind 3.4.0 · MindSuiteDesktop 2.8.0 · ReadMind 3.4.0 · DisplayMind 3.2.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.54.0 (2026-12-28)

Matches MealMind 4.5.0: `MealMind/4.5.0`.

Suite: CalMind 4.10.0 · MealMind 4.5.0 · PlanMind 3.6.0 · TaskMind 3.1.0 · AcctMind 3.4.0 · MindSuiteDesktop 2.8.0 · ReadMind 3.4.0 · DisplayMind 3.2.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.53.0 (2026-12-28)

Matches CalMind 4.10.0: `CalMind/4.10.0`.

Suite: CalMind 4.10.0 · MealMind 4.4.0 · PlanMind 3.6.0 · TaskMind 3.1.0 · AcctMind 3.4.0 · MindSuiteDesktop 2.8.0 · ReadMind 3.4.0 · DisplayMind 3.2.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.52.0 (2026-12-28)

Matches CalMind 4.9.0: `CalMind/4.9.0`.

Suite: CalMind 4.9.0 · MealMind 4.4.0 · PlanMind 3.6.0 · TaskMind 3.1.0 · AcctMind 3.4.0 · MindSuiteDesktop 2.8.0 · ReadMind 3.4.0 · DisplayMind 3.2.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.51.0 (2026-12-28)

Matches DisplayMind 3.2.0: `v3.2.0` (DisplayMind repo).

Suite: CalMind 4.8.0 · MealMind 4.4.0 · PlanMind 3.6.0 · TaskMind 3.1.0 · AcctMind 3.4.0 · MindSuiteDesktop 2.8.0 · ReadMind 3.4.0 · DisplayMind 3.2.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.50.0 (2026-12-28)

Matches PlanMind 3.6.0: `PlanMind/3.6.0`.

Suite: CalMind 4.8.0 · MealMind 4.4.0 · PlanMind 3.6.0 · TaskMind 3.1.0 · AcctMind 3.4.0 · MindSuiteDesktop 2.8.0 · ReadMind 3.4.0 · DisplayMind 3.1.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.49.0 (2026-12-28)

Matches CalMind 4.8.0: `CalMind/4.8.0`.

Suite: CalMind 4.8.0 · MealMind 4.4.0 · PlanMind 3.5.0 · TaskMind 3.1.0 · AcctMind 3.4.0 · MindSuiteDesktop 2.8.0 · ReadMind 3.4.0 · DisplayMind 3.1.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.48.0 (2026-12-28)

Matches DisplayMind 3.1.0: `v3.1.0` (DisplayMind repo).

Suite: CalMind 4.7.0 · MealMind 4.4.0 · PlanMind 3.5.0 · TaskMind 3.1.0 · AcctMind 3.4.0 · MindSuiteDesktop 2.8.0 · ReadMind 3.4.0 · DisplayMind 3.1.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.47.0 (2026-12-27)

Matches DisplayMind 3.0.0: `v3.0.0` (DisplayMind repo).

Suite: CalMind 4.7.0 · MealMind 4.4.0 · PlanMind 3.5.0 · TaskMind 3.1.0 · AcctMind 3.4.0 · MindSuiteDesktop 2.8.0 · ReadMind 3.4.0 · DisplayMind 3.0.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.46.0 (2026-12-27)

Matches DisplayMind 2.7.0: `v2.7.0` (DisplayMind repo).

Suite: CalMind 4.7.0 · MealMind 4.4.0 · PlanMind 3.5.0 · TaskMind 3.1.0 · AcctMind 3.4.0 · MindSuiteDesktop 2.8.0 · ReadMind 3.4.0 · DisplayMind 2.7.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.45.0 (2026-12-26)

Matches MindSuiteDesktop 2.8.0: `MindSuiteDesktop/2.8.0`.

Suite: CalMind 4.7.0 · MealMind 4.4.0 · PlanMind 3.5.0 · TaskMind 3.1.0 · AcctMind 3.4.0 · MindSuiteDesktop 2.8.0 · ReadMind 3.4.0 · DisplayMind 2.6.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.44.0 (2026-12-26)

Matches CalMind 4.7.0: `CalMind/4.7.0`.

Suite: CalMind 4.7.0 · MealMind 4.4.0 · PlanMind 3.5.0 · TaskMind 3.1.0 · AcctMind 3.4.0 · MindSuiteDesktop 2.7.0 · ReadMind 3.4.0 · DisplayMind 2.6.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.43.0 (2026-12-23)

Matches MindSuiteDesktop 2.7.0: `MindSuiteDesktop/2.7.0`.

Suite: CalMind 4.6.0 · MealMind 4.4.0 · PlanMind 3.5.0 · TaskMind 3.1.0 · AcctMind 3.4.0 · MindSuiteDesktop 2.7.0 · ReadMind 3.4.0 · DisplayMind 2.6.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.42.0 (2026-12-23)

Matches PlanMind 3.5.0: `PlanMind/3.5.0`.

Suite: CalMind 4.6.0 · MealMind 4.4.0 · PlanMind 3.5.0 · TaskMind 3.1.0 · AcctMind 3.4.0 · MindSuiteDesktop 2.6.0 · ReadMind 3.4.0 · DisplayMind 2.6.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.41.0 (2026-12-23)

Matches AcctMind 3.4.0: `AcctMind/3.4.0`.

Suite: CalMind 4.6.0 · MealMind 4.4.0 · PlanMind 3.4.0 · TaskMind 3.1.0 · AcctMind 3.4.0 · MindSuiteDesktop 2.6.0 · ReadMind 3.4.0 · DisplayMind 2.6.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.40.0 (2026-12-23)

Matches MealMind 4.4.0: `MealMind/4.4.0`.

Suite: CalMind 4.6.0 · MealMind 4.4.0 · PlanMind 3.4.0 · TaskMind 3.1.0 · AcctMind 3.3.0 · MindSuiteDesktop 2.6.0 · ReadMind 3.4.0 · DisplayMind 2.6.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.39.0 (2026-12-23)

Matches CalMind 4.6.0: `CalMind/4.6.0`.

Suite: CalMind 4.6.0 · MealMind 4.3.0 · PlanMind 3.4.0 · TaskMind 3.1.0 · AcctMind 3.3.0 · MindSuiteDesktop 2.6.0 · ReadMind 3.4.0 · DisplayMind 2.6.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.38.0 (2026-12-23)

Matches MindSuiteDesktop 2.6.0: `MindSuiteDesktop/2.6.0`.

Suite: CalMind 4.5.0 · MealMind 4.3.0 · PlanMind 3.4.0 · TaskMind 3.1.0 · AcctMind 3.3.0 · MindSuiteDesktop 2.6.0 · ReadMind 3.4.0 · DisplayMind 2.6.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.37.0 (2026-12-23)

Matches PlanMind 3.4.0: `PlanMind/3.4.0`.

Suite: CalMind 4.5.0 · MealMind 4.3.0 · PlanMind 3.4.0 · TaskMind 3.1.0 · AcctMind 3.3.0 · MindSuiteDesktop 2.5.0 · ReadMind 3.4.0 · DisplayMind 2.6.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.36.0 (2026-12-23)

Matches MealMind 4.3.0: `MealMind/4.3.0`.

Suite: CalMind 4.5.0 · MealMind 4.3.0 · PlanMind 3.3.0 · TaskMind 3.1.0 · AcctMind 3.3.0 · MindSuiteDesktop 2.5.0 · ReadMind 3.4.0 · DisplayMind 2.6.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.35.0 (2026-12-23)

Matches ReadMind 3.4.0: `ReadMind/3.4.0`.

Suite: CalMind 4.5.0 · MealMind 4.2.0 · PlanMind 3.3.0 · TaskMind 3.1.0 · AcctMind 3.3.0 · MindSuiteDesktop 2.5.0 · ReadMind 3.4.0 · DisplayMind 2.6.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.34.0 (2026-12-23)

Matches AcctMind 3.3.0: `AcctMind/3.3.0`.

Suite: CalMind 4.5.0 · MealMind 4.2.0 · PlanMind 3.3.0 · TaskMind 3.1.0 · AcctMind 3.3.0 · MindSuiteDesktop 2.5.0 · ReadMind 3.3.0 · DisplayMind 2.6.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.33.0 (2026-12-23)

Matches CalMind 4.5.0: `CalMind/4.5.0`.

Suite: CalMind 4.5.0 · MealMind 4.2.0 · PlanMind 3.3.0 · TaskMind 3.1.0 · AcctMind 3.2.0 · MindSuiteDesktop 2.5.0 · ReadMind 3.3.0 · DisplayMind 2.6.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.32.0 (2026-12-23)

Matches MindSuiteDesktop 2.5.0: `MindSuiteDesktop/2.5.0`.

Suite: CalMind 4.4.0 · MealMind 4.2.0 · PlanMind 3.3.0 · TaskMind 3.1.0 · AcctMind 3.2.0 · MindSuiteDesktop 2.5.0 · ReadMind 3.3.0 · DisplayMind 2.6.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.31.0 (2026-12-23)

Matches DisplayMind 2.6.0: `v2.6.0` (DisplayMind repo).

Suite: CalMind 4.4.0 · MealMind 4.2.0 · PlanMind 3.3.0 · TaskMind 3.1.0 · AcctMind 3.2.0 · MindSuiteDesktop 2.4.0 · ReadMind 3.3.0 · DisplayMind 2.6.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.30.0 (2026-12-23)

Matches MindSuiteDesktop 2.4.0: `MindSuiteDesktop/2.4.0`.

Suite: CalMind 4.4.0 · MealMind 4.2.0 · PlanMind 3.3.0 · TaskMind 3.1.0 · AcctMind 3.2.0 · MindSuiteDesktop 2.4.0 · ReadMind 3.3.0 · DisplayMind 2.5.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.29.0 (2026-12-23)

Matches MindSuiteDesktop 2.3.0: `MindSuiteDesktop/2.3.0`.

Suite: CalMind 4.4.0 · MealMind 4.2.0 · PlanMind 3.3.0 · TaskMind 3.1.0 · AcctMind 3.2.0 · MindSuiteDesktop 2.3.0 · ReadMind 3.3.0 · DisplayMind 2.5.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.28.0 (2026-12-22)

Matches ReadMind 3.3.0: `ReadMind/3.3.0`.

Suite: CalMind 4.4.0 · MealMind 4.2.0 · PlanMind 3.3.0 · TaskMind 3.1.0 · AcctMind 3.2.0 · MindSuiteDesktop 2.2.0 · ReadMind 3.3.0 · DisplayMind 2.5.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.27.0 (2026-12-22)

Matches PlanMind 3.3.0: `PlanMind/3.3.0`.

Suite: CalMind 4.4.0 · MealMind 4.2.0 · PlanMind 3.3.0 · TaskMind 3.1.0 · AcctMind 3.2.0 · MindSuiteDesktop 2.2.0 · ReadMind 3.2.0 · DisplayMind 2.5.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.26.0 (2026-12-22)

Matches AcctMind 3.2.0: `AcctMind/3.2.0`.

Suite: CalMind 4.4.0 · MealMind 4.2.0 · PlanMind 3.2.0 · TaskMind 3.1.0 · AcctMind 3.2.0 · MindSuiteDesktop 2.2.0 · ReadMind 3.2.0 · DisplayMind 2.5.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.25.0 (2026-12-22)

Matches MealMind 4.2.0: `MealMind/4.2.0`.

Suite: CalMind 4.4.0 · MealMind 4.2.0 · PlanMind 3.2.0 · TaskMind 3.1.0 · AcctMind 3.1.0 · MindSuiteDesktop 2.2.0 · ReadMind 3.2.0 · DisplayMind 2.5.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.24.0 (2026-12-22)

Matches CalMind 4.4.0: `CalMind/4.4.0`.

Suite: CalMind 4.4.0 · MealMind 4.1.0 · PlanMind 3.2.0 · TaskMind 3.1.0 · AcctMind 3.1.0 · MindSuiteDesktop 2.2.0 · ReadMind 3.2.0 · DisplayMind 2.5.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.23.0 (2026-12-22)

Matches DisplayMind 2.5.0: `v2.5.0` (DisplayMind repo).

Suite: CalMind 4.3.0 · MealMind 4.1.0 · PlanMind 3.2.0 · TaskMind 3.1.0 · AcctMind 3.1.0 · MindSuiteDesktop 2.2.0 · ReadMind 3.2.0 · DisplayMind 2.5.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.22.0 (2026-12-22)

Matches DisplayMind 2.4.0: `v2.4.0` (DisplayMind repo).

Suite: CalMind 4.3.0 · MealMind 4.1.0 · PlanMind 3.2.0 · TaskMind 3.1.0 · AcctMind 3.1.0 · MindSuiteDesktop 2.2.0 · ReadMind 3.2.0 · DisplayMind 2.4.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.21.0 (2026-12-22)

Matches PlanMind 3.2.0: `PlanMind/3.2.0`.

Suite: CalMind 4.3.0 · MealMind 4.1.0 · PlanMind 3.2.0 · TaskMind 3.1.0 · AcctMind 3.1.0 · MindSuiteDesktop 2.2.0 · ReadMind 3.2.0 · DisplayMind 2.3.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.20.0 (2026-12-22)

Matches CalMind 4.3.0: `CalMind/4.3.0`.

Suite: CalMind 4.3.0 · MealMind 4.1.0 · PlanMind 3.1.0 · TaskMind 3.1.0 · AcctMind 3.1.0 · MindSuiteDesktop 2.2.0 · ReadMind 3.2.0 · DisplayMind 2.3.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.19.0 (2026-12-22)

Matches MindSuiteDesktop 2.2.0: `MindSuiteDesktop/2.2.0`.

Suite: CalMind 4.2.0 · MealMind 4.1.0 · PlanMind 3.1.0 · TaskMind 3.1.0 · AcctMind 3.1.0 · MindSuiteDesktop 2.2.0 · ReadMind 3.2.0 · DisplayMind 2.3.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.18.0 (2026-12-22)

Matches DisplayMind (Windows) 2.7.0: `windows-v2.7.0` (DisplayMind repo).

Suite: CalMind 4.2.0 · MealMind 4.1.0 · PlanMind 3.1.0 · TaskMind 3.1.0 · AcctMind 3.1.0 · MindSuiteDesktop 2.1.0 · ReadMind 3.2.0 · DisplayMind 2.3.0 · DisplayMind (Windows) 2.7.0.

## MindSuite 5.17.0 (2026-12-22)

Matches CalMind 4.2.0: `CalMind/4.2.0`.

Suite: CalMind 4.2.0 · MealMind 4.1.0 · PlanMind 3.1.0 · TaskMind 3.1.0 · AcctMind 3.1.0 · MindSuiteDesktop 2.1.0 · ReadMind 3.2.0 · DisplayMind 2.3.0 · DisplayMind (Windows) 2.6.0.

## MindSuite 5.16.0 (2026-12-22)

Matches DisplayMind 2.3.0: `v2.3.0` (DisplayMind repo).

Suite: CalMind 4.1.0 · MealMind 4.1.0 · PlanMind 3.1.0 · TaskMind 3.1.0 · AcctMind 3.1.0 · MindSuiteDesktop 2.1.0 · ReadMind 3.2.0 · DisplayMind 2.3.0 · DisplayMind (Windows) 2.6.0.

## MindSuite 5.15.0 (2026-12-22)

Matches ReadMind 3.2.0: `ReadMind/3.2.0`.

Suite: CalMind 4.1.0 · MealMind 4.1.0 · PlanMind 3.1.0 · TaskMind 3.1.0 · AcctMind 3.1.0 · MindSuiteDesktop 2.1.0 · ReadMind 3.2.0 · DisplayMind 2.2.0 · DisplayMind (Windows) 2.6.0.

## MindSuite 5.14.0 (2026-12-22)

Matches DisplayMind (Windows) 2.6.0: `windows-v2.6.0` (DisplayMind repo).

Suite: CalMind 4.1.0 · MealMind 4.1.0 · PlanMind 3.1.0 · TaskMind 3.1.0 · AcctMind 3.1.0 · MindSuiteDesktop 2.1.0 · ReadMind 3.1.0 · DisplayMind 2.2.0 · DisplayMind (Windows) 2.6.0.

## MindSuite 5.13.0 (2026-12-22)

Matches MindSuiteDesktop 2.1.0: `MindSuiteDesktop/2.1.0`.

Suite: CalMind 4.1.0 · MealMind 4.1.0 · PlanMind 3.1.0 · TaskMind 3.1.0 · AcctMind 3.1.0 · MindSuiteDesktop 2.1.0 · ReadMind 3.1.0 · DisplayMind 2.2.0 · DisplayMind (Windows) 2.5.0.

## MindSuite 5.12.0 (2026-12-22)

Matches AcctMind 3.1.0: `AcctMind/3.1.0`.

Suite: CalMind 4.1.0 · MealMind 4.1.0 · PlanMind 3.1.0 · TaskMind 3.1.0 · AcctMind 3.1.0 · MindSuiteDesktop 2.0.0 · ReadMind 3.1.0 · DisplayMind 2.2.0 · DisplayMind (Windows) 2.5.0.

## MindSuite 5.11.0 (2026-12-22)

Matches CalMind 4.1.0: `CalMind/4.1.0`.

Suite: CalMind 4.1.0 · MealMind 4.1.0 · PlanMind 3.1.0 · TaskMind 3.1.0 · AcctMind 3.0.0 · MindSuiteDesktop 2.0.0 · ReadMind 3.1.0 · DisplayMind 2.2.0 · DisplayMind (Windows) 2.5.0.

## MindSuite 5.10.0 (2026-12-22)

Matches TaskMind 3.1.0: `TaskMind/3.1.0`.

Suite: CalMind 4.0.0 · MealMind 4.1.0 · PlanMind 3.1.0 · TaskMind 3.1.0 · AcctMind 3.0.0 · MindSuiteDesktop 2.0.0 · ReadMind 3.1.0 · DisplayMind 2.2.0 · DisplayMind (Windows) 2.5.0.

## MindSuite 5.9.0 (2026-12-22)

Matches PlanMind 3.1.0: `PlanMind/3.1.0`.

Suite: CalMind 4.0.0 · MealMind 4.1.0 · PlanMind 3.1.0 · TaskMind 3.0.0 · AcctMind 3.0.0 · MindSuiteDesktop 2.0.0 · ReadMind 3.1.0 · DisplayMind 2.2.0 · DisplayMind (Windows) 2.5.0.

## MindSuite 5.8.0 (2026-12-22)

Matches MealMind 4.1.0: `MealMind/4.1.0`.

Suite: CalMind 4.0.0 · MealMind 4.1.0 · PlanMind 3.0.0 · TaskMind 3.0.0 · AcctMind 3.0.0 · MindSuiteDesktop 2.0.0 · ReadMind 3.1.0 · DisplayMind 2.2.0 · DisplayMind (Windows) 2.5.0.

## MindSuite 5.7.0 (2026-12-22)

Matches ReadMind 3.1.0: `ReadMind/3.1.0`.

Suite: CalMind 4.0.0 · MealMind 4.0.0 · PlanMind 3.0.0 · TaskMind 3.0.0 · AcctMind 3.0.0 · MindSuiteDesktop 2.0.0 · ReadMind 3.1.0 · DisplayMind 2.2.0 · DisplayMind (Windows) 2.5.0.

## MindSuite 5.6.0 (2026-12-22)

Matches MindSuiteDesktop 2.0.0: `MindSuiteDesktop/2.0.0`.

Suite: CalMind 4.0.0 · MealMind 4.0.0 · PlanMind 3.0.0 · TaskMind 3.0.0 · AcctMind 3.0.0 · MindSuiteDesktop 2.0.0 · ReadMind 3.0.0 · DisplayMind 2.2.0 · DisplayMind (Windows) 2.5.0.

## MindSuite 5.5.0 (2026-12-22)

Matches CalMind 4.0.0: `CalMind/4.0.0`.

Suite: CalMind 4.0.0 · MealMind 4.0.0 · PlanMind 3.0.0 · TaskMind 3.0.0 · AcctMind 3.0.0 · MindSuiteDesktop 1.8.0 · ReadMind 3.0.0 · DisplayMind 2.2.0 · DisplayMind (Windows) 2.5.0.

## MindSuite 5.4.0 (2026-12-22)

Matches AcctMind 3.0.0: `AcctMind/3.0.0`.

Suite: CalMind 3.9.0 · MealMind 4.0.0 · PlanMind 3.0.0 · TaskMind 3.0.0 · AcctMind 3.0.0 · MindSuiteDesktop 1.8.0 · ReadMind 3.0.0 · DisplayMind 2.2.0 · DisplayMind (Windows) 2.5.0.

## MindSuite 5.3.0 (2026-12-22)

Matches MealMind 4.0.0: `MealMind/4.0.0`.

Suite: CalMind 3.9.0 · MealMind 4.0.0 · PlanMind 3.0.0 · TaskMind 3.0.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.8.0 · ReadMind 3.0.0 · DisplayMind 2.2.0 · DisplayMind (Windows) 2.5.0.

## MindSuite 5.2.0 (2026-12-22)

Matches PlanMind 3.0.0: `PlanMind/3.0.0`.

Suite: CalMind 3.9.0 · MealMind 3.3.0 · PlanMind 3.0.0 · TaskMind 3.0.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.8.0 · ReadMind 3.0.0 · DisplayMind 2.2.0 · DisplayMind (Windows) 2.5.0.

## MindSuite 5.1.0 (2026-12-22)

Matches ReadMind 3.0.0: `ReadMind/3.0.0`.

Suite: CalMind 3.9.0 · MealMind 3.3.0 · PlanMind 2.7.0 · TaskMind 3.0.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.8.0 · ReadMind 3.0.0 · DisplayMind 2.2.0 · DisplayMind (Windows) 2.5.0.

## MindSuite 5.0.0 (2026-12-22)

Matches TaskMind 3.0.0: `TaskMind/3.0.0`.

Suite: CalMind 3.9.0 · MealMind 3.3.0 · PlanMind 2.7.0 · TaskMind 3.0.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.8.0 · ReadMind 2.0.0 · DisplayMind 2.2.0 · DisplayMind (Windows) 2.5.0.

## MindSuite 4.10.0 (2026-12-21)

Matches DisplayMind (Windows) 2.5.0: `windows-v2.5.0` (DisplayMind repo).

Suite: CalMind 3.9.0 · MealMind 3.3.0 · PlanMind 2.7.0 · TaskMind 2.3.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.8.0 · ReadMind 2.0.0 · DisplayMind 2.2.0 · DisplayMind (Windows) 2.5.0.

## MindSuite 4.9.0 (2026-12-21)

Matches DisplayMind 2.2.0: `v2.2.0` (DisplayMind repo).

Suite: CalMind 3.9.0 · MealMind 3.3.0 · PlanMind 2.7.0 · TaskMind 2.3.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.8.0 · ReadMind 2.0.0 · DisplayMind 2.2.0 · DisplayMind (Windows) 2.4.0.

## MindSuite 4.8.0 (2026-12-21)

Matches PlanMind 2.7.0: `PlanMind/2.7.0`.

Suite: CalMind 3.9.0 · MealMind 3.3.0 · PlanMind 2.7.0 · TaskMind 2.3.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.8.0 · ReadMind 2.0.0 · DisplayMind 2.1.0 · DisplayMind (Windows) 2.4.0.

## MindSuite 4.7.0 (2026-12-21)

Matches CalMind 3.9.0: `CalMind/3.9.0`.

Suite: CalMind 3.9.0 · MealMind 3.3.0 · PlanMind 2.6.0 · TaskMind 2.3.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.8.0 · ReadMind 2.0.0 · DisplayMind 2.1.0 · DisplayMind (Windows) 2.4.0.

## MindSuite 4.6.0 (2026-12-20)

Matches CalMind 3.8.0: `CalMind/3.8.0`.

Suite: CalMind 3.8.0 · MealMind 3.3.0 · PlanMind 2.6.0 · TaskMind 2.3.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.8.0 · ReadMind 2.0.0 · DisplayMind 2.1.0 · DisplayMind (Windows) 2.4.0.

## MindSuite 4.5.0 (2026-12-20)

Matches MealMind 3.3.0: `MealMind/3.3.0`.

Suite: CalMind 3.7.0 · MealMind 3.3.0 · PlanMind 2.6.0 · TaskMind 2.3.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.8.0 · ReadMind 2.0.0 · DisplayMind 2.1.0 · DisplayMind (Windows) 2.4.0.

## MindSuite 4.4.0 (2026-12-19)

Matches DisplayMind (Windows) 2.4.0: `windows-v2.4.0` (DisplayMind repo).

Suite: CalMind 3.7.0 · MealMind 3.2.0 · PlanMind 2.6.0 · TaskMind 2.3.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.8.0 · ReadMind 2.0.0 · DisplayMind 2.1.0 · DisplayMind (Windows) 2.4.0.

## MindSuite 4.3.0 (2026-12-19)

Matches MindSuiteDesktop 1.8.0: `MindSuiteDesktop/1.8.0`.

Suite: CalMind 3.7.0 · MealMind 3.2.0 · PlanMind 2.6.0 · TaskMind 2.3.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.8.0 · ReadMind 2.0.0 · DisplayMind 2.1.0 · DisplayMind (Windows) 2.3.0.

## MindSuite 4.2.0 (2026-12-19)

Matches CalMind 3.7.0: `CalMind/3.7.0`.

Suite: CalMind 3.7.0 · MealMind 3.2.0 · PlanMind 2.6.0 · TaskMind 2.3.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.7.0 · ReadMind 2.0.0 · DisplayMind 2.1.0 · DisplayMind (Windows) 2.3.0.

## MindSuite 4.1.0 (2026-12-19)

Matches MindSuiteDesktop 1.7.0: `MindSuiteDesktop/1.7.0`.

Suite: CalMind 3.6.0 · MealMind 3.2.0 · PlanMind 2.6.0 · TaskMind 2.3.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.7.0 · ReadMind 2.0.0 · DisplayMind 2.1.0 · DisplayMind (Windows) 2.3.0.

## MindSuite 4.0.0 (2026-12-18)

Matches PlanMind 2.6.0: `PlanMind/2.6.0`.

Suite: CalMind 3.6.0 · MealMind 3.2.0 · PlanMind 2.6.0 · TaskMind 2.3.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.6.0 · ReadMind 2.0.0 · DisplayMind 2.1.0 · DisplayMind (Windows) 2.3.0.

## MindSuite 3.35.0 (2026-12-18)

Matches CalMind 3.6.0: `CalMind/3.6.0`.

Suite: CalMind 3.6.0 · MealMind 3.2.0 · PlanMind 2.5.0 · TaskMind 2.3.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.6.0 · ReadMind 2.0.0 · DisplayMind 2.1.0 · DisplayMind (Windows) 2.3.0.

## MindSuite 3.34.0 (2026-12-18)

Matches PlanMind 2.5.0: `PlanMind/2.5.0`.

Suite: CalMind 3.5.0 · MealMind 3.2.0 · PlanMind 2.5.0 · TaskMind 2.3.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.6.0 · ReadMind 2.0.0 · DisplayMind 2.1.0 · DisplayMind (Windows) 2.3.0.

## MindSuite 3.33.0 (2026-12-18)

Matches MindSuiteDesktop 1.6.0: `MindSuiteDesktop/1.6.0`.

Suite: CalMind 3.5.0 · MealMind 3.2.0 · PlanMind 2.4.0 · TaskMind 2.3.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.6.0 · ReadMind 2.0.0 · DisplayMind 2.1.0 · DisplayMind (Windows) 2.3.0.

## MindSuite 3.32.0 (2026-12-18)

Matches PlanMind 2.4.0: `PlanMind/2.4.0`.

Suite: CalMind 3.5.0 · MealMind 3.2.0 · PlanMind 2.4.0 · TaskMind 2.3.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.5.0 · ReadMind 2.0.0 · DisplayMind 2.1.0 · DisplayMind (Windows) 2.3.0.

## MindSuite 3.31.0 (2026-12-18)

Matches CalMind 3.5.0: `CalMind/3.5.0`.

Suite: CalMind 3.5.0 · MealMind 3.2.0 · PlanMind 2.3.0 · TaskMind 2.3.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.5.0 · ReadMind 2.0.0 · DisplayMind 2.1.0 · DisplayMind (Windows) 2.3.0.

## MindSuite 3.30.0 (2026-12-18)

Matches TaskMind 2.3.0: `TaskMind/2.3.0`.

Suite: CalMind 3.4.0 · MealMind 3.2.0 · PlanMind 2.3.0 · TaskMind 2.3.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.5.0 · ReadMind 2.0.0 · DisplayMind 2.1.0 · DisplayMind (Windows) 2.3.0.

## MindSuite 3.29.0 (2026-12-18)

Matches MindSuiteDesktop 1.5.0: `MindSuiteDesktop/1.5.0`.

Suite: CalMind 3.4.0 · MealMind 3.2.0 · PlanMind 2.3.0 · TaskMind 2.2.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.5.0 · ReadMind 2.0.0 · DisplayMind 2.1.0 · DisplayMind (Windows) 2.3.0.

## MindSuite 3.28.0 (2026-12-18)

Matches TaskMind 2.2.0: `TaskMind/2.2.0`.

Suite: CalMind 3.4.0 · MealMind 3.2.0 · PlanMind 2.3.0 · TaskMind 2.2.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.4.0 · ReadMind 2.0.0 · DisplayMind 2.1.0 · DisplayMind (Windows) 2.3.0.

## MindSuite 3.27.0 (2026-12-18)

Matches MindSuiteDesktop 1.4.0: `MindSuiteDesktop/1.4.0`.

Suite: CalMind 3.4.0 · MealMind 3.2.0 · PlanMind 2.3.0 · TaskMind 2.1.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.4.0 · ReadMind 2.0.0 · DisplayMind 2.1.0 · DisplayMind (Windows) 2.3.0.

## MindSuite 3.26.0 (2026-12-18)

Matches MindSuiteDesktop 1.3.0: `MindSuiteDesktop/1.3.0`.

Suite: CalMind 3.4.0 · MealMind 3.2.0 · PlanMind 2.3.0 · TaskMind 2.1.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.3.0 · ReadMind 2.0.0 · DisplayMind 2.1.0 · DisplayMind (Windows) 2.3.0.

## MindSuite 3.25.0 (2026-12-18)

Matches CalMind 3.4.0: `CalMind/3.4.0`.

Suite: CalMind 3.4.0 · MealMind 3.2.0 · PlanMind 2.3.0 · TaskMind 2.1.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.2.0 · ReadMind 2.0.0 · DisplayMind 2.1.0 · DisplayMind (Windows) 2.3.0.

## MindSuite 3.24.0 (2026-12-18)

Matches TaskMind 2.1.0: `TaskMind/2.1.0`.

Suite: CalMind 3.3.0 · MealMind 3.2.0 · PlanMind 2.3.0 · TaskMind 2.1.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.2.0 · ReadMind 2.0.0 · DisplayMind 2.1.0 · DisplayMind (Windows) 2.3.0.

## MindSuite 3.23.0 (2026-12-18)

Matches PlanMind 2.3.0: `PlanMind/2.3.0`.

Suite: CalMind 3.3.0 · MealMind 3.2.0 · PlanMind 2.3.0 · TaskMind 2.0.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.2.0 · ReadMind 2.0.0 · DisplayMind 2.1.0 · DisplayMind (Windows) 2.3.0.

## MindSuite 3.22.0 (2026-12-18)

Matches CalMind 3.3.0: `CalMind/3.3.0`.

Suite: CalMind 3.3.0 · MealMind 3.2.0 · PlanMind 2.2.0 · TaskMind 2.0.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.2.0 · ReadMind 2.0.0 · DisplayMind 2.1.0 · DisplayMind (Windows) 2.3.0.

## MindSuite 3.21.0 (2026-12-18)

Matches PlanMind 2.2.0: `PlanMind/2.2.0`.

Suite: CalMind 3.2.0 · MealMind 3.2.0 · PlanMind 2.2.0 · TaskMind 2.0.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.2.0 · ReadMind 2.0.0 · DisplayMind 2.1.0 · DisplayMind (Windows) 2.3.0.

## MindSuite 3.20.0 (2026-12-18)

Matches CalMind 3.2.0: `CalMind/3.2.0`.

Suite: CalMind 3.2.0 · MealMind 3.2.0 · PlanMind 2.1.0 · TaskMind 2.0.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.2.0 · ReadMind 2.0.0 · DisplayMind 2.1.0 · DisplayMind (Windows) 2.3.0.

## MindSuite 3.19.0 (2026-12-16)

Matches DisplayMind 2.1.0: `v2.1.0` (DisplayMind repo).

Suite: CalMind 3.1.0 · MealMind 3.2.0 · PlanMind 2.1.0 · TaskMind 2.0.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.2.0 · ReadMind 2.0.0 · DisplayMind 2.1.0 · DisplayMind (Windows) 2.3.0.

## MindSuite 3.18.0 (2026-12-15)

Matches DisplayMind (Windows) 2.3.0: `windows-v2.3.0` (DisplayMind repo).

Suite: CalMind 3.1.0 · MealMind 3.2.0 · PlanMind 2.1.0 · TaskMind 2.0.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.2.0 · ReadMind 2.0.0 · DisplayMind 2.0.0 · DisplayMind (Windows) 2.3.0.

## MindSuite 3.17.0 (2026-12-15)

Matches CalMind 3.1.0: `CalMind/3.1.0`.

Suite: CalMind 3.1.0 · MealMind 3.2.0 · PlanMind 2.1.0 · TaskMind 2.0.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.2.0 · ReadMind 2.0.0 · DisplayMind 2.0.0 · DisplayMind (Windows) 2.2.0.

## MindSuite 3.16.0 (2026-12-14)

Matches MindSuiteDesktop 1.2.0: `MindSuiteDesktop/1.2.0`.

Suite: CalMind 3.0.0 · MealMind 3.2.0 · PlanMind 2.1.0 · TaskMind 2.0.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.2.0 · ReadMind 2.0.0 · DisplayMind 2.0.0 · DisplayMind (Windows) 2.2.0.

## MindSuite 3.15.0 (2026-12-14)

Matches MealMind 3.2.0: `MealMind/3.2.0`.

Suite: CalMind 3.0.0 · MealMind 3.2.0 · PlanMind 2.1.0 · TaskMind 2.0.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.1.0 · ReadMind 2.0.0 · DisplayMind 2.0.0 · DisplayMind (Windows) 2.2.0.

## MindSuite 3.14.0 (2026-12-14)

Matches MindSuiteDesktop 1.1.0: `MindSuiteDesktop/1.1.0`.

Suite: CalMind 3.0.0 · MealMind 3.1.0 · PlanMind 2.1.0 · TaskMind 2.0.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.1.0 · ReadMind 2.0.0 · DisplayMind 2.0.0 · DisplayMind (Windows) 2.2.0.

## MindSuite 3.13.0 (2026-12-14)

Matches MealMind 3.1.0: `MealMind/3.1.0`.

Suite: CalMind 3.0.0 · MealMind 3.1.0 · PlanMind 2.1.0 · TaskMind 2.0.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.0.0 · ReadMind 2.0.0 · DisplayMind 2.0.0 · DisplayMind (Windows) 2.2.0.

## MindSuite 3.12.0 (2026-12-14)

Matches PlanMind 2.1.0: `PlanMind/2.1.0`.

Suite: CalMind 3.0.0 · MealMind 3.0.0 · PlanMind 2.1.0 · TaskMind 2.0.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.0.0 · ReadMind 2.0.0 · DisplayMind 2.0.0 · DisplayMind (Windows) 2.2.0.

## MindSuite 3.11.0 (2026-12-13)

Matches DisplayMind (Windows) 2.2.0: `windows-v2.2.0` (DisplayMind repo).

Suite: CalMind 3.0.0 · MealMind 3.0.0 · PlanMind 2.0.0 · TaskMind 2.0.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.0.0 · ReadMind 2.0.0 · DisplayMind 2.0.0 · DisplayMind (Windows) 2.2.0.

## MindSuite 3.10.0 (2026-12-13)

Matches DisplayMind (Windows) 2.1.0: `windows-v2.1.0` (DisplayMind repo).

Suite: CalMind 3.0.0 · MealMind 3.0.0 · PlanMind 2.0.0 · TaskMind 2.0.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.0.0 · ReadMind 2.0.0 · DisplayMind 2.0.0 · DisplayMind (Windows) 2.1.0.

## MindSuite 3.9.0 (2026-12-13)

Matches DisplayMind (Windows) 2.0.0: `windows-v2.0.0` (DisplayMind repo).

Suite: CalMind 3.0.0 · MealMind 3.0.0 · PlanMind 2.0.0 · TaskMind 2.0.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.0.0 · ReadMind 2.0.0 · DisplayMind 2.0.0 · DisplayMind (Windows) 2.0.0.

## MindSuite 3.8.0 (2026-12-13)

Matches DisplayMind (Windows) 1.10.0: `windows-v1.10.0` (DisplayMind repo).

Suite: CalMind 3.0.0 · MealMind 3.0.0 · PlanMind 2.0.0 · TaskMind 2.0.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.0.0 · ReadMind 2.0.0 · DisplayMind 2.0.0 · DisplayMind (Windows) 1.10.0.

## MindSuite 3.7.0 (2026-12-13)

Matches MindSuiteDesktop 1.0.0: `MindSuiteDesktop/1.0.0`.

Suite: CalMind 3.0.0 · MealMind 3.0.0 · PlanMind 2.0.0 · TaskMind 2.0.0 · AcctMind 2.0.0 · MindSuiteDesktop 1.0.0 · ReadMind 2.0.0 · DisplayMind 2.0.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 3.6.0 (2026-12-13)

Matches ReadMind 2.0.0: `ReadMind/2.0.0`.

Suite: CalMind 3.0.0 · MealMind 3.0.0 · PlanMind 2.0.0 · TaskMind 2.0.0 · AcctMind 2.0.0 · MindSuiteDesktop 0.29.0 · ReadMind 2.0.0 · DisplayMind 2.0.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 3.5.0 (2026-12-13)

Matches TaskMind 2.0.0: `TaskMind/2.0.0`.

Suite: CalMind 3.0.0 · MealMind 3.0.0 · PlanMind 2.0.0 · TaskMind 2.0.0 · AcctMind 2.0.0 · MindSuiteDesktop 0.29.0 · ReadMind 1.5.0 · DisplayMind 2.0.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 3.4.0 (2026-12-13)

Matches PlanMind 2.0.0: `PlanMind/2.0.0`.

Suite: CalMind 3.0.0 · MealMind 3.0.0 · PlanMind 2.0.0 · TaskMind 1.10.0 · AcctMind 2.0.0 · MindSuiteDesktop 0.29.0 · ReadMind 1.5.0 · DisplayMind 2.0.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 3.3.0 (2026-12-13)

Matches AcctMind 2.0.0: `AcctMind/2.0.0`.

Suite: CalMind 3.0.0 · MealMind 3.0.0 · PlanMind 1.24.0 · TaskMind 1.10.0 · AcctMind 2.0.0 · MindSuiteDesktop 0.29.0 · ReadMind 1.5.0 · DisplayMind 2.0.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 3.2.0 (2026-12-12)

Matches MealMind 3.0.0: `MealMind/3.0.0`.

Suite: CalMind 3.0.0 · MealMind 3.0.0 · PlanMind 1.24.0 · TaskMind 1.10.0 · AcctMind 1.13.0 · MindSuiteDesktop 0.29.0 · ReadMind 1.5.0 · DisplayMind 2.0.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 3.1.0 (2026-12-12)

Matches CalMind 3.0.0: `CalMind/3.0.0`.

Suite: CalMind 3.0.0 · MealMind 2.18.0 · PlanMind 1.24.0 · TaskMind 1.10.0 · AcctMind 1.13.0 · MindSuiteDesktop 0.29.0 · ReadMind 1.5.0 · DisplayMind 2.0.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 3.0.0 (2026-12-12)

Matches DisplayMind 2.0.0: `v2.0.0` (DisplayMind repo).

Suite: CalMind 2.35.0 · MealMind 2.18.0 · PlanMind 1.24.0 · TaskMind 1.10.0 · AcctMind 1.13.0 · MindSuiteDesktop 0.29.0 · ReadMind 1.5.0 · DisplayMind 2.0.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.195.0 (2026-12-12)

Matches DisplayMind 1.10.0: `v1.10.0` (DisplayMind repo).

Suite: CalMind 2.35.0 · MealMind 2.18.0 · PlanMind 1.24.0 · TaskMind 1.10.0 · AcctMind 1.13.0 · MindSuiteDesktop 0.29.0 · ReadMind 1.5.0 · DisplayMind 1.10.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.194.0 (2026-12-12)

Matches MindSuiteDesktop 0.29.0: `MindSuiteDesktop/0.29.0`.

Suite: CalMind 2.35.0 · MealMind 2.18.0 · PlanMind 1.24.0 · TaskMind 1.10.0 · AcctMind 1.13.0 · MindSuiteDesktop 0.29.0 · ReadMind 1.5.0 · DisplayMind 1.9.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.193.0 (2026-12-12)

Matches CalMind 2.35.0: `CalMind/2.35.0`.

Suite: CalMind 2.35.0 · MealMind 2.18.0 · PlanMind 1.24.0 · TaskMind 1.10.0 · AcctMind 1.13.0 · MindSuiteDesktop 0.28.0 · ReadMind 1.5.0 · DisplayMind 1.9.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.192.0 (2026-12-10)

Matches MindSuiteDesktop 0.28.0: `MindSuiteDesktop/0.28.0`.

Suite: CalMind 2.34.0 · MealMind 2.18.0 · PlanMind 1.24.0 · TaskMind 1.10.0 · AcctMind 1.13.0 · MindSuiteDesktop 0.28.0 · ReadMind 1.5.0 · DisplayMind 1.9.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.191.0 (2026-12-10)

Matches PlanMind 1.24.0: `PlanMind/1.24.0`.

Suite: CalMind 2.34.0 · MealMind 2.18.0 · PlanMind 1.24.0 · TaskMind 1.10.0 · AcctMind 1.13.0 · MindSuiteDesktop 0.27.0 · ReadMind 1.5.0 · DisplayMind 1.9.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.190.0 (2026-12-10)

Matches CalMind 2.34.0: `CalMind/2.34.0`.

Suite: CalMind 2.34.0 · MealMind 2.18.0 · PlanMind 1.23.0 · TaskMind 1.10.0 · AcctMind 1.13.0 · MindSuiteDesktop 0.27.0 · ReadMind 1.5.0 · DisplayMind 1.9.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.189.0 (2026-12-10)

Matches CalMind 2.33.0: `CalMind/2.33.0`.

Suite: CalMind 2.33.0 · MealMind 2.18.0 · PlanMind 1.23.0 · TaskMind 1.10.0 · AcctMind 1.13.0 · MindSuiteDesktop 0.27.0 · ReadMind 1.5.0 · DisplayMind 1.9.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.188.0 (2026-12-10)

Matches CalMind 2.32.0: `CalMind/2.32.0`.

Suite: CalMind 2.32.0 · MealMind 2.18.0 · PlanMind 1.23.0 · TaskMind 1.10.0 · AcctMind 1.13.0 · MindSuiteDesktop 0.27.0 · ReadMind 1.5.0 · DisplayMind 1.9.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.187.0 (2026-12-09)

Matches MealMind 2.18.0: `MealMind/2.18.0`.

Suite: CalMind 2.31.0 · MealMind 2.18.0 · PlanMind 1.23.0 · TaskMind 1.10.0 · AcctMind 1.13.0 · MindSuiteDesktop 0.27.0 · ReadMind 1.5.0 · DisplayMind 1.9.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.186.0 (2026-12-09)

Matches MindSuiteDesktop 0.27.0: `MindSuiteDesktop/0.27.0`.

Suite: CalMind 2.31.0 · MealMind 2.17.0 · PlanMind 1.23.0 · TaskMind 1.10.0 · AcctMind 1.13.0 · MindSuiteDesktop 0.27.0 · ReadMind 1.5.0 · DisplayMind 1.9.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.185.0 (2026-12-08)

Matches AcctMind 1.13.0: `AcctMind/1.13.0`.

Suite: CalMind 2.31.0 · MealMind 2.17.0 · PlanMind 1.23.0 · TaskMind 1.10.0 · AcctMind 1.13.0 · NoteMind 1.43.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.26.0 · ReadMind 1.5.0 · DisplayMind 1.9.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.184.0 (2026-12-08)

Matches PlanMind 1.23.0: `PlanMind/1.23.0`.

Suite: CalMind 2.31.0 · MealMind 2.17.0 · PlanMind 1.23.0 · TaskMind 1.10.0 · AcctMind 1.12.0 · NoteMind 1.43.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.26.0 · ReadMind 1.5.0 · DisplayMind 1.9.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.183.0 (2026-12-08)

Matches PlanMind 1.22.0: `PlanMind/1.22.0`.

Suite: CalMind 2.31.0 · MealMind 2.17.0 · PlanMind 1.22.0 · TaskMind 1.10.0 · AcctMind 1.12.0 · NoteMind 1.43.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.26.0 · ReadMind 1.5.0 · DisplayMind 1.9.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.182.0 (2026-12-08)

Matches PlanMind 1.21.0: `PlanMind/1.21.0`.

Suite: CalMind 2.31.0 · MealMind 2.17.0 · PlanMind 1.21.0 · TaskMind 1.10.0 · AcctMind 1.12.0 · NoteMind 1.43.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.26.0 · ReadMind 1.5.0 · DisplayMind 1.9.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.181.0 (2026-12-08)

Matches DisplayMind 1.9.0: `v1.9.0` (DisplayMind repo).

Suite: CalMind 2.31.0 · MealMind 2.17.0 · PlanMind 1.20.0 · TaskMind 1.10.0 · AcctMind 1.12.0 · NoteMind 1.43.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.26.0 · ReadMind 1.5.0 · DisplayMind 1.9.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.180.0 (2026-12-08)

Matches PlanMind 1.20.0: `PlanMind/1.20.0`.

Suite: CalMind 2.31.0 · MealMind 2.17.0 · PlanMind 1.20.0 · TaskMind 1.10.0 · AcctMind 1.12.0 · NoteMind 1.43.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.26.0 · ReadMind 1.5.0 · DisplayMind 1.8.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.179.0 (2026-12-07)

Matches PlanMind 1.19.0: `PlanMind/1.19.0`.

Suite: CalMind 2.31.0 · MealMind 2.17.0 · PlanMind 1.19.0 · TaskMind 1.10.0 · AcctMind 1.12.0 · NoteMind 1.43.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.26.0 · ReadMind 1.5.0 · DisplayMind 1.8.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.178.0 (2026-12-07)

Matches MindSuiteDesktop 0.26.0: `MindSuiteDesktop/0.26.0`.

Suite: CalMind 2.31.0 · MealMind 2.17.0 · PlanMind 1.18.0 · TaskMind 1.10.0 · AcctMind 1.12.0 · NoteMind 1.43.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.26.0 · ReadMind 1.5.0 · DisplayMind 1.8.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.177.0 (2026-12-07)

Matches CalMind 2.31.0: `CalMind/2.31.0`.

Suite: CalMind 2.31.0 · MealMind 2.17.0 · PlanMind 1.18.0 · TaskMind 1.10.0 · AcctMind 1.12.0 · NoteMind 1.43.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.25.0 · ReadMind 1.5.0 · DisplayMind 1.8.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.176.0 (2026-12-07)

Matches PlanMind 1.18.0: `PlanMind/1.18.0`.

Suite: CalMind 2.30.0 · MealMind 2.17.0 · PlanMind 1.18.0 · TaskMind 1.10.0 · AcctMind 1.12.0 · NoteMind 1.43.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.25.0 · ReadMind 1.5.0 · DisplayMind 1.8.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.175.0 (2026-12-07)

Matches MealMind 2.17.0: `MealMind/2.17.0`.

Suite: CalMind 2.30.0 · MealMind 2.17.0 · PlanMind 1.17.0 · TaskMind 1.10.0 · AcctMind 1.12.0 · NoteMind 1.43.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.25.0 · ReadMind 1.5.0 · DisplayMind 1.8.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.174.0 (2026-12-07)

Matches AcctMind 1.12.0: `AcctMind/1.12.0`.

Suite: CalMind 2.30.0 · MealMind 2.16.0 · PlanMind 1.17.0 · TaskMind 1.10.0 · AcctMind 1.12.0 · NoteMind 1.43.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.25.0 · ReadMind 1.5.0 · DisplayMind 1.8.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.173.0 (2026-12-07)

Matches CalMind 2.30.0: `CalMind/2.30.0`.

Suite: CalMind 2.30.0 · MealMind 2.16.0 · PlanMind 1.17.0 · TaskMind 1.10.0 · AcctMind 1.11.0 · NoteMind 1.43.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.25.0 · ReadMind 1.5.0 · DisplayMind 1.8.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.172.0 (2026-12-07)

Matches PlanMind 1.17.0: `PlanMind/1.17.0`.

Suite: CalMind 2.29.0 · MealMind 2.16.0 · PlanMind 1.17.0 · TaskMind 1.10.0 · AcctMind 1.11.0 · NoteMind 1.43.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.25.0 · ReadMind 1.5.0 · DisplayMind 1.8.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.171.0 (2026-12-07)

Matches TaskMind 1.10.0: `TaskMind/1.10.0`.

Suite: CalMind 2.29.0 · MealMind 2.16.0 · PlanMind 1.16.0 · TaskMind 1.10.0 · AcctMind 1.11.0 · NoteMind 1.43.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.25.0 · ReadMind 1.5.0 · DisplayMind 1.8.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.170.0 (2026-12-07)

Matches CalMind 2.29.0: `CalMind/2.29.0`.

Suite: CalMind 2.29.0 · MealMind 2.16.0 · PlanMind 1.16.0 · TaskMind 1.9.0 · AcctMind 1.11.0 · NoteMind 1.43.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.25.0 · ReadMind 1.5.0 · DisplayMind 1.8.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.169.0 (2026-12-06)

Matches PlanMind 1.16.0: `PlanMind/1.16.0`.

Suite: CalMind 2.28.0 · MealMind 2.16.0 · PlanMind 1.16.0 · TaskMind 1.9.0 · AcctMind 1.11.0 · NoteMind 1.43.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.25.0 · ReadMind 1.5.0 · DisplayMind 1.8.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.168.0 (2026-12-06)

Matches PlanMind 1.15.0: `PlanMind/1.15.0`.

Suite: CalMind 2.28.0 · MealMind 2.16.0 · PlanMind 1.15.0 · TaskMind 1.9.0 · AcctMind 1.11.0 · NoteMind 1.43.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.25.0 · ReadMind 1.5.0 · DisplayMind 1.8.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.167.0 (2026-12-06)

Matches NoteMind 1.43.0: `v1.43.0` (NoteMind repo).

Suite: CalMind 2.28.0 · MealMind 2.16.0 · PlanMind 1.14.0 · TaskMind 1.9.0 · AcctMind 1.11.0 · NoteMind 1.43.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.25.0 · ReadMind 1.5.0 · DisplayMind 1.8.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.166.0 (2026-12-06)

Matches NoteMind 1.42.0: `v1.42.0` (NoteMind repo).

Suite: CalMind 2.28.0 · MealMind 2.16.0 · PlanMind 1.14.0 · TaskMind 1.9.0 · AcctMind 1.11.0 · NoteMind 1.42.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.25.0 · ReadMind 1.5.0 · DisplayMind 1.8.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.165.0 (2026-12-06)

Matches NoteMind 1.41.0: `v1.41.0` (NoteMind repo).

Suite: CalMind 2.28.0 · MealMind 2.16.0 · PlanMind 1.14.0 · TaskMind 1.9.0 · AcctMind 1.11.0 · NoteMind 1.41.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.25.0 · ReadMind 1.5.0 · DisplayMind 1.8.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.164.0 (2026-12-06)

Matches NoteMind 1.40.0: `v1.40.0` (NoteMind repo).

Suite: CalMind 2.28.0 · MealMind 2.16.0 · PlanMind 1.14.0 · TaskMind 1.9.0 · AcctMind 1.11.0 · NoteMind 1.40.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.25.0 · ReadMind 1.5.0 · DisplayMind 1.8.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.163.0 (2026-12-05)

Matches PlanMind 1.14.0: `PlanMind/1.14.0`.

Suite: CalMind 2.28.0 · MealMind 2.16.0 · PlanMind 1.14.0 · TaskMind 1.9.0 · AcctMind 1.11.0 · NoteMind 1.39.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.25.0 · ReadMind 1.5.0 · DisplayMind 1.8.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.162.0 (2026-12-05)

Matches MindSuiteDesktop 0.25.0: `MindSuiteDesktop/0.25.0`.

Suite: CalMind 2.28.0 · MealMind 2.16.0 · PlanMind 1.13.0 · TaskMind 1.9.0 · AcctMind 1.11.0 · NoteMind 1.39.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.25.0 · ReadMind 1.5.0 · DisplayMind 1.8.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.161.0 (2026-12-05)

Matches NoteMind 1.39.0: `v1.39.0` (NoteMind repo).

Suite: CalMind 2.28.0 · MealMind 2.16.0 · PlanMind 1.13.0 · TaskMind 1.9.0 · AcctMind 1.11.0 · NoteMind 1.39.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.24.0 · ReadMind 1.5.0 · DisplayMind 1.8.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.160.0 (2026-12-05)

Matches DisplayMind 1.8.0: `v1.8.0` (DisplayMind repo).

Suite: CalMind 2.28.0 · MealMind 2.16.0 · PlanMind 1.13.0 · TaskMind 1.9.0 · AcctMind 1.11.0 · NoteMind 1.38.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.24.0 · ReadMind 1.5.0 · DisplayMind 1.8.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.159.0 (2026-12-05)

Matches MindSuiteDesktop 0.24.0: `MindSuiteDesktop/0.24.0`.

Suite: CalMind 2.28.0 · MealMind 2.16.0 · PlanMind 1.13.0 · TaskMind 1.9.0 · AcctMind 1.11.0 · NoteMind 1.38.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.24.0 · ReadMind 1.5.0 · DisplayMind 1.7.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.158.0 (2026-12-05)

Matches NoteMind 1.38.0: `v1.38.0` (NoteMind repo).

Suite: CalMind 2.28.0 · MealMind 2.16.0 · PlanMind 1.13.0 · TaskMind 1.9.0 · AcctMind 1.11.0 · NoteMind 1.38.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.23.0 · ReadMind 1.5.0 · DisplayMind 1.7.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.157.0 (2026-12-05)

Matches NoteMind 1.37.0: `v1.37.0` (NoteMind repo).

Suite: CalMind 2.28.0 · MealMind 2.16.0 · PlanMind 1.13.0 · TaskMind 1.9.0 · AcctMind 1.11.0 · NoteMind 1.37.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.23.0 · ReadMind 1.5.0 · DisplayMind 1.7.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.156.0 (2026-12-05)

Matches MindSuiteDesktop 0.23.0: `MindSuiteDesktop/0.23.0`.

Suite: CalMind 2.28.0 · MealMind 2.16.0 · PlanMind 1.13.0 · TaskMind 1.9.0 · AcctMind 1.11.0 · NoteMind 1.36.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.23.0 · ReadMind 1.5.0 · DisplayMind 1.7.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.155.0 (2026-12-05)

Matches AcctMind 1.11.0: `AcctMind/1.11.0`.

Suite: CalMind 2.28.0 · MealMind 2.16.0 · PlanMind 1.13.0 · TaskMind 1.9.0 · AcctMind 1.11.0 · NoteMind 1.36.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.22.0 · ReadMind 1.5.0 · DisplayMind 1.7.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.154.0 (2026-12-05)

Matches NoteMind 1.36.0: `v1.36.0` (NoteMind repo).

Suite: CalMind 2.28.0 · MealMind 2.16.0 · PlanMind 1.13.0 · TaskMind 1.9.0 · AcctMind 1.10.0 · NoteMind 1.36.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.22.0 · ReadMind 1.5.0 · DisplayMind 1.7.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.153.0 (2026-12-05)

Matches CalMind 2.28.0: `CalMind/2.28.0`.

Suite: CalMind 2.28.0 · MealMind 2.16.0 · PlanMind 1.13.0 · TaskMind 1.9.0 · AcctMind 1.10.0 · NoteMind 1.35.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.22.0 · ReadMind 1.5.0 · DisplayMind 1.7.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.152.0 (2026-12-05)

Matches NoteMind 1.35.0: `v1.35.0` (NoteMind repo).

Suite: CalMind 2.27.0 · MealMind 2.16.0 · PlanMind 1.13.0 · TaskMind 1.9.0 · AcctMind 1.10.0 · NoteMind 1.35.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.22.0 · ReadMind 1.5.0 · DisplayMind 1.7.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.151.0 (2026-12-05)

Matches TaskMind 1.9.0: `TaskMind/1.9.0`.

Suite: CalMind 2.27.0 · MealMind 2.16.0 · PlanMind 1.13.0 · TaskMind 1.9.0 · AcctMind 1.10.0 · NoteMind 1.34.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.22.0 · ReadMind 1.5.0 · DisplayMind 1.7.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.150.0 (2026-12-05)

Matches PlanMind 1.13.0: `PlanMind/1.13.0`.

Suite: CalMind 2.27.0 · MealMind 2.16.0 · PlanMind 1.13.0 · TaskMind 1.8.0 · AcctMind 1.10.0 · NoteMind 1.34.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.22.0 · ReadMind 1.5.0 · DisplayMind 1.7.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.149.0 (2026-12-05)

Matches ScrollMind 2.10.0: `v2.10.0` (ScrollMind repo).

Suite: CalMind 2.27.0 · MealMind 2.16.0 · PlanMind 1.12.0 · TaskMind 1.8.0 · AcctMind 1.10.0 · NoteMind 1.34.0 · ScrollMind 2.10.0 · MindSuiteDesktop 0.22.0 · ReadMind 1.5.0 · DisplayMind 1.7.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.148.0 (2026-12-05)

Matches DisplayMind 1.7.0: `v1.7.0` (DisplayMind repo).

Suite: CalMind 2.27.0 · MealMind 2.16.0 · PlanMind 1.12.0 · TaskMind 1.8.0 · AcctMind 1.10.0 · NoteMind 1.34.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.22.0 · ReadMind 1.5.0 · DisplayMind 1.7.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.147.0 (2026-12-05)

Matches AcctMind 1.10.0: `AcctMind/1.10.0`.

Suite: CalMind 2.27.0 · MealMind 2.16.0 · PlanMind 1.12.0 · TaskMind 1.8.0 · AcctMind 1.10.0 · NoteMind 1.34.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.22.0 · ReadMind 1.5.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.146.0 (2026-12-05)

Matches MealMind 2.16.0: `MealMind/2.16.0`.

Suite: CalMind 2.27.0 · MealMind 2.16.0 · PlanMind 1.12.0 · TaskMind 1.8.0 · AcctMind 1.9.0 · NoteMind 1.34.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.22.0 · ReadMind 1.5.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.145.0 (2026-12-05)

Matches CalMind 2.27.0: `CalMind/2.27.0`.

Suite: CalMind 2.27.0 · MealMind 2.15.0 · PlanMind 1.12.0 · TaskMind 1.8.0 · AcctMind 1.9.0 · NoteMind 1.34.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.22.0 · ReadMind 1.5.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.144.0 (2026-12-05)

Matches ReadMind 1.5.0: `ReadMind/1.5.0`.

Suite: CalMind 2.26.0 · MealMind 2.15.0 · PlanMind 1.12.0 · TaskMind 1.8.0 · AcctMind 1.9.0 · NoteMind 1.34.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.22.0 · ReadMind 1.5.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.143.0 (2026-12-04)

Matches MindSuiteDesktop 0.22.0: `MindSuiteDesktop/0.22.0`.

Suite: CalMind 2.26.0 · MealMind 2.15.0 · PlanMind 1.12.0 · TaskMind 1.8.0 · AcctMind 1.9.0 · NoteMind 1.34.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.22.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.142.0 (2026-12-04)

Matches CalMind 2.26.0: `CalMind/2.26.0`.

Suite: CalMind 2.26.0 · MealMind 2.15.0 · PlanMind 1.12.0 · TaskMind 1.8.0 · AcctMind 1.9.0 · NoteMind 1.34.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.21.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.141.0 (2026-12-04)

Matches MealMind 2.15.0: `MealMind/2.15.0`.

Suite: CalMind 2.25.0 · MealMind 2.15.0 · PlanMind 1.12.0 · TaskMind 1.8.0 · AcctMind 1.9.0 · NoteMind 1.34.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.21.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.140.0 (2026-12-04)

Matches AcctMind 1.9.0: `AcctMind/1.9.0`.

Suite: CalMind 2.25.0 · MealMind 2.14.0 · PlanMind 1.12.0 · TaskMind 1.8.0 · AcctMind 1.9.0 · NoteMind 1.34.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.21.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.139.0 (2026-12-04)

Matches NoteMind 1.34.0: `v1.34.0` (NoteMind repo).

Suite: CalMind 2.25.0 · MealMind 2.14.0 · PlanMind 1.12.0 · TaskMind 1.8.0 · AcctMind 1.8.0 · NoteMind 1.34.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.21.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.138.0 (2026-12-04)

Matches MindSuiteDesktop 0.21.0: `MindSuiteDesktop/0.21.0`.

Suite: CalMind 2.25.0 · MealMind 2.14.0 · PlanMind 1.12.0 · TaskMind 1.8.0 · AcctMind 1.8.0 · NoteMind 1.33.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.21.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.137.0 (2026-12-04)

Matches AcctMind 1.8.0: `AcctMind/1.8.0`.

Suite: CalMind 2.25.0 · MealMind 2.14.0 · PlanMind 1.12.0 · TaskMind 1.8.0 · AcctMind 1.8.0 · NoteMind 1.33.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.20.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.136.0 (2026-12-04)

Matches MindSuiteDesktop 0.20.0: `MindSuiteDesktop/0.20.0`.

Suite: CalMind 2.25.0 · MealMind 2.14.0 · PlanMind 1.12.0 · TaskMind 1.8.0 · AcctMind 1.7.0 · NoteMind 1.33.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.20.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.135.0 (2026-12-04)

Matches NoteMind 1.33.0: `v1.33.0` (NoteMind repo).

Suite: CalMind 2.25.0 · MealMind 2.14.0 · PlanMind 1.12.0 · TaskMind 1.8.0 · AcctMind 1.7.0 · NoteMind 1.33.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.19.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.134.0 (2026-12-04)

Matches PlanMind 1.12.0: `PlanMind/1.12.0`.

Suite: CalMind 2.25.0 · MealMind 2.14.0 · PlanMind 1.12.0 · TaskMind 1.8.0 · AcctMind 1.7.0 · NoteMind 1.32.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.19.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.133.0 (2026-12-04)

Matches MealMind 2.14.0: `MealMind/2.14.0`.

Suite: CalMind 2.25.0 · MealMind 2.14.0 · PlanMind 1.11.0 · TaskMind 1.8.0 · AcctMind 1.7.0 · NoteMind 1.32.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.19.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.132.0 (2026-12-04)

Matches AcctMind 1.7.0: `AcctMind/1.7.0`.

Suite: CalMind 2.25.0 · MealMind 2.13.0 · PlanMind 1.11.0 · TaskMind 1.8.0 · AcctMind 1.7.0 · NoteMind 1.32.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.19.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.131.0 (2026-12-04)

Matches CalMind 2.25.0: `CalMind/2.25.0`.

Suite: CalMind 2.25.0 · MealMind 2.13.0 · PlanMind 1.11.0 · TaskMind 1.8.0 · AcctMind 1.6.0 · NoteMind 1.32.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.19.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.130.0 (2026-12-04)

Matches MindSuiteDesktop 0.19.0: `MindSuiteDesktop/0.19.0`.

Suite: CalMind 2.24.0 · MealMind 2.13.0 · PlanMind 1.11.0 · TaskMind 1.8.0 · AcctMind 1.6.0 · NoteMind 1.32.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.19.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.129.0 (2026-12-04)

Matches AcctMind 1.6.0: `AcctMind/1.6.0`.

Suite: CalMind 2.24.0 · MealMind 2.13.0 · PlanMind 1.11.0 · TaskMind 1.8.0 · AcctMind 1.6.0 · NoteMind 1.32.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.18.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.128.0 (2026-12-04)

Matches NoteMind 1.32.0: `v1.32.0` (NoteMind repo).

Suite: CalMind 2.24.0 · MealMind 2.13.0 · PlanMind 1.11.0 · TaskMind 1.8.0 · AcctMind 1.5.0 · NoteMind 1.32.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.18.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.127.0 (2026-12-04)

Matches CalMind 2.24.0: `CalMind/2.24.0`.

Suite: CalMind 2.24.0 · MealMind 2.13.0 · PlanMind 1.11.0 · TaskMind 1.8.0 · AcctMind 1.5.0 · NoteMind 1.31.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.18.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.126.0 (2026-12-04)

Matches CalMind 2.23.0: `CalMind/2.23.0`.

Suite: CalMind 2.23.0 · MealMind 2.13.0 · PlanMind 1.11.0 · TaskMind 1.8.0 · AcctMind 1.5.0 · NoteMind 1.31.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.18.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.125.0 (2026-12-04)

Matches MindSuiteDesktop 0.18.0: `MindSuiteDesktop/0.18.0`.

Suite: CalMind 2.22.0 · MealMind 2.13.0 · PlanMind 1.11.0 · TaskMind 1.8.0 · AcctMind 1.5.0 · NoteMind 1.31.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.18.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.124.0 (2026-12-04)

Matches NoteMind 1.31.0: `v1.31.0` (NoteMind repo).

Suite: CalMind 2.22.0 · MealMind 2.13.0 · PlanMind 1.11.0 · TaskMind 1.8.0 · AcctMind 1.5.0 · NoteMind 1.31.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.17.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.123.0 (2026-12-04)

Matches MealMind 2.13.0: `MealMind/2.13.0`.

Suite: CalMind 2.22.0 · MealMind 2.13.0 · PlanMind 1.11.0 · TaskMind 1.8.0 · AcctMind 1.5.0 · NoteMind 1.30.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.17.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.122.0 (2026-12-04)

Matches CalMind 2.22.0: `CalMind/2.22.0`.

Suite: CalMind 2.22.0 · MealMind 2.12.0 · PlanMind 1.11.0 · TaskMind 1.8.0 · AcctMind 1.5.0 · NoteMind 1.30.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.17.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.121.0 (2026-12-04)

Matches TaskMind 1.8.0: `TaskMind/1.8.0`.

Suite: CalMind 2.21.0 · MealMind 2.12.0 · PlanMind 1.11.0 · TaskMind 1.8.0 · AcctMind 1.5.0 · NoteMind 1.30.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.17.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.120.0 (2026-12-04)

Matches NoteMind 1.30.0: `v1.30.0` (NoteMind repo).

Suite: CalMind 2.21.0 · MealMind 2.12.0 · PlanMind 1.11.0 · TaskMind 1.7.0 · AcctMind 1.5.0 · NoteMind 1.30.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.17.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.119.0 (2026-12-04)

Adds local PlanMind and TaskMind web previews and a fast preflight for branch changes.

## MindSuite 1.118.0 (2026-12-04)

Matches NoteMind 1.29.0: `v1.29.0` (NoteMind repo).

Suite: CalMind 2.21.0 · MealMind 2.12.0 · PlanMind 1.11.0 · TaskMind 1.7.0 · AcctMind 1.5.0 · NoteMind 1.29.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.17.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.117.0 (2026-12-03)

Matches NoteMind 1.28.0: `v1.28.0` (NoteMind repo).

Suite: CalMind 2.21.0 · MealMind 2.12.0 · PlanMind 1.11.0 · TaskMind 1.7.0 · AcctMind 1.5.0 · NoteMind 1.28.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.17.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.116.0 (2026-12-03)

Matches NoteMind 1.27.0: `v1.27.0` (NoteMind repo).

Suite: CalMind 2.21.0 · MealMind 2.12.0 · PlanMind 1.11.0 · TaskMind 1.7.0 · AcctMind 1.5.0 · NoteMind 1.27.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.17.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.115.0 (2026-12-03)

Matches NoteMind 1.26.0: `v1.26.0` (NoteMind repo).

Suite: CalMind 2.21.0 · MealMind 2.12.0 · PlanMind 1.11.0 · TaskMind 1.7.0 · AcctMind 1.5.0 · NoteMind 1.26.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.17.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.114.0 (2026-12-03)

Matches MindSuiteDesktop 0.17.0: `MindSuiteDesktop/0.17.0`.

Suite: CalMind 2.21.0 · MealMind 2.12.0 · PlanMind 1.11.0 · TaskMind 1.7.0 · AcctMind 1.5.0 · NoteMind 1.25.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.17.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.113.0 (2026-12-03)

Matches NoteMind 1.25.0: `v1.25.0` (NoteMind repo).

Suite: CalMind 2.21.0 · MealMind 2.12.0 · PlanMind 1.11.0 · TaskMind 1.7.0 · AcctMind 1.5.0 · NoteMind 1.25.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.16.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.112.0 (2026-12-03)

Matches TaskMind 1.7.0: `TaskMind/1.7.0`.

Suite: CalMind 2.21.0 · MealMind 2.12.0 · PlanMind 1.11.0 · TaskMind 1.7.0 · AcctMind 1.5.0 · NoteMind 1.24.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.16.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.111.0 (2026-12-03)

Matches NoteMind 1.24.0: `v1.24.0` (NoteMind repo).

Suite: CalMind 2.21.0 · MealMind 2.12.0 · PlanMind 1.11.0 · TaskMind 1.6.0 · AcctMind 1.5.0 · NoteMind 1.24.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.16.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.110.0 (2026-12-03)

Matches PlanMind 1.11.0: `PlanMind/1.11.0`.

Suite: CalMind 2.21.0 · MealMind 2.12.0 · PlanMind 1.11.0 · TaskMind 1.6.0 · AcctMind 1.5.0 · NoteMind 1.23.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.16.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.109.0 (2026-12-03)

Matches MealMind 2.12.0: `MealMind/2.12.0`.

Suite: CalMind 2.21.0 · MealMind 2.12.0 · PlanMind 1.10.0 · TaskMind 1.6.0 · AcctMind 1.5.0 · NoteMind 1.23.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.16.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.108.0 (2026-12-03)

Matches NoteMind 1.23.0: `v1.23.0` (NoteMind repo).

Suite: CalMind 2.21.0 · MealMind 2.11.0 · PlanMind 1.10.0 · TaskMind 1.6.0 · AcctMind 1.5.0 · NoteMind 1.23.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.16.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.107.0 (2026-12-03)

Matches MealMind 2.11.0: `MealMind/2.11.0`.

Suite: CalMind 2.21.0 · MealMind 2.11.0 · PlanMind 1.10.0 · TaskMind 1.6.0 · AcctMind 1.5.0 · NoteMind 1.22.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.16.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.106.0 (2026-12-03)

Matches TaskMind 1.6.0: `TaskMind/1.6.0`.

Suite: CalMind 2.21.0 · MealMind 2.10.0 · PlanMind 1.10.0 · TaskMind 1.6.0 · AcctMind 1.5.0 · NoteMind 1.22.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.16.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.105.0 (2026-12-03)

Matches PlanMind 1.10.0: `PlanMind/1.10.0`.

Suite: CalMind 2.21.0 · MealMind 2.10.0 · PlanMind 1.10.0 · TaskMind 1.5.0 · AcctMind 1.5.0 · NoteMind 1.22.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.16.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.104.0 (2026-12-03)

Matches CalMind 2.21.0: `CalMind/2.21.0`.

Suite: CalMind 2.21.0 · MealMind 2.10.0 · PlanMind 1.9.0 · TaskMind 1.5.0 · AcctMind 1.5.0 · NoteMind 1.22.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.16.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.103.0 (2026-12-03)

Matches CalMind 2.20.0: `CalMind/2.20.0`.

Suite: CalMind 2.20.0 · MealMind 2.10.0 · PlanMind 1.9.0 · TaskMind 1.5.0 · AcctMind 1.5.0 · NoteMind 1.22.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.16.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.102.0 (2026-12-03)

Matches NoteMind 1.22.0: `v1.22.0` (NoteMind repo).

Suite: CalMind 2.19.0 · MealMind 2.10.0 · PlanMind 1.9.0 · TaskMind 1.5.0 · AcctMind 1.5.0 · NoteMind 1.22.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.16.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.101.0 (2026-12-02)

Matches CalMind 2.19.0: `CalMind/2.19.0`.

Suite: CalMind 2.19.0 · MealMind 2.10.0 · PlanMind 1.9.0 · TaskMind 1.5.0 · AcctMind 1.5.0 · NoteMind 1.21.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.16.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.100.0 (2026-12-02)

Matches NoteMind 1.21.0: `v1.21.0` (NoteMind repo).

Suite: CalMind 2.18.0 · MealMind 2.10.0 · PlanMind 1.9.0 · TaskMind 1.5.0 · AcctMind 1.5.0 · NoteMind 1.21.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.16.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.99.0 (2026-12-02)

Matches DisplayMind 1.6.0: `v1.6.0` (DisplayMind repo).

Suite: CalMind 2.18.0 · MealMind 2.10.0 · PlanMind 1.9.0 · TaskMind 1.5.0 · AcctMind 1.5.0 · NoteMind 1.20.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.16.0 · ReadMind 1.4.0 · DisplayMind 1.6.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.98.0 (2026-12-02)

Matches NoteMind 1.20.0: `v1.20.0` (NoteMind repo).

Suite: CalMind 2.18.0 · MealMind 2.10.0 · PlanMind 1.9.0 · TaskMind 1.5.0 · AcctMind 1.5.0 · NoteMind 1.20.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.16.0 · ReadMind 1.4.0 · DisplayMind 1.5.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.97.0 (2026-12-02)

Matches DisplayMind 1.5.0: `v1.5.0` (DisplayMind repo).

Suite: CalMind 2.18.0 · MealMind 2.10.0 · PlanMind 1.9.0 · TaskMind 1.5.0 · AcctMind 1.5.0 · NoteMind 1.19.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.16.0 · ReadMind 1.4.0 · DisplayMind 1.5.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.96.0 (2026-12-02)

Matches CalMind 2.18.0: `CalMind/2.18.0`.

Suite: CalMind 2.18.0 · MealMind 2.10.0 · PlanMind 1.9.0 · TaskMind 1.5.0 · AcctMind 1.5.0 · NoteMind 1.19.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.16.0 · ReadMind 1.4.0 · DisplayMind 1.4.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.95.0 (2026-12-02)

Matches DisplayMind 1.4.0: `v1.4.0` (DisplayMind repo).

Suite: CalMind 2.17.0 · MealMind 2.10.0 · PlanMind 1.9.0 · TaskMind 1.5.0 · AcctMind 1.5.0 · NoteMind 1.19.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.16.0 · ReadMind 1.4.0 · DisplayMind 1.4.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.94.0 (2026-12-02)

Matches NoteMind 1.19.0: `v1.19.0` (NoteMind repo).

Suite: CalMind 2.17.0 · MealMind 2.10.0 · PlanMind 1.9.0 · TaskMind 1.5.0 · AcctMind 1.5.0 · NoteMind 1.19.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.16.0 · ReadMind 1.4.0 · DisplayMind 1.3.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.93.0 (2026-12-02)

Matches DisplayMind 1.3.0: `v1.3.0` (DisplayMind repo).

Suite: CalMind 2.17.0 · MealMind 2.10.0 · PlanMind 1.9.0 · TaskMind 1.5.0 · AcctMind 1.5.0 · NoteMind 1.18.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.16.0 · ReadMind 1.4.0 · DisplayMind 1.3.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.92.0 (2026-12-02)

Matches DisplayMind 1.2.0: `v1.2.0` (DisplayMind repo).

Suite: CalMind 2.17.0 · MealMind 2.10.0 · PlanMind 1.9.0 · TaskMind 1.5.0 · AcctMind 1.5.0 · NoteMind 1.18.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.16.0 · ReadMind 1.4.0 · DisplayMind 1.2.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.91.0 (2026-12-02)

Matches NoteMind 1.18.0: `v1.18.0` (NoteMind repo).

Suite: CalMind 2.17.0 · MealMind 2.10.0 · PlanMind 1.9.0 · TaskMind 1.5.0 · AcctMind 1.5.0 · NoteMind 1.18.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.16.0 · ReadMind 1.4.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.90.0 (2026-12-02)

Matches MindSuiteDesktop 0.16.0: `MindSuiteDesktop/0.16.0`.

Suite: CalMind 2.17.0 · MealMind 2.10.0 · PlanMind 1.9.0 · TaskMind 1.5.0 · AcctMind 1.5.0 · NoteMind 1.17.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.16.0 · ReadMind 1.4.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.89.0 (2026-12-02)

Matches CalMind 2.17.0: `CalMind/2.17.0`.

Suite: CalMind 2.17.0 · MealMind 2.10.0 · PlanMind 1.9.0 · TaskMind 1.5.0 · AcctMind 1.5.0 · NoteMind 1.17.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.15.0 · ReadMind 1.4.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.88.0 (2026-12-02)

Matches NoteMind 1.17.0: `v1.17.0` (NoteMind repo).

Suite: CalMind 2.16.0 · MealMind 2.10.0 · PlanMind 1.9.0 · TaskMind 1.5.0 · AcctMind 1.5.0 · NoteMind 1.17.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.15.0 · ReadMind 1.4.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.87.0 (2026-12-02)

Matches CalMind 2.16.0: `CalMind/2.16.0`.

Suite: CalMind 2.16.0 · MealMind 2.10.0 · PlanMind 1.9.0 · TaskMind 1.5.0 · AcctMind 1.5.0 · NoteMind 1.16.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.15.0 · ReadMind 1.4.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.86.0 (2026-12-02)

Matches MindSuiteDesktop 0.15.0: `MindSuiteDesktop/0.15.0`.

Suite: CalMind 2.15.0 · MealMind 2.10.0 · PlanMind 1.9.0 · TaskMind 1.5.0 · AcctMind 1.5.0 · NoteMind 1.16.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.15.0 · ReadMind 1.4.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.85.0 (2026-12-02)

Matches NoteMind 1.16.0: `v1.16.0` (NoteMind repo).

Suite: CalMind 2.15.0 · MealMind 2.10.0 · PlanMind 1.9.0 · TaskMind 1.5.0 · AcctMind 1.5.0 · NoteMind 1.16.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.14.0 · ReadMind 1.4.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.84.0 (2026-12-02)

Matches NoteMind 1.15.0: `v1.15.0` (NoteMind repo).

Suite: CalMind 2.15.0 · MealMind 2.10.0 · PlanMind 1.9.0 · TaskMind 1.5.0 · AcctMind 1.5.0 · NoteMind 1.15.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.14.0 · ReadMind 1.4.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.83.0 (2026-12-02)

Matches ScrollMind 2.9.0: `v2.9.0` (ScrollMind repo).

Suite: CalMind 2.15.0 · MealMind 2.10.0 · PlanMind 1.9.0 · TaskMind 1.5.0 · AcctMind 1.5.0 · NoteMind 1.14.0 · ScrollMind 2.9.0 · MindSuiteDesktop 0.14.0 · ReadMind 1.4.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.82.0 (2026-12-02)

Matches ReadMind 1.4.0: `ReadMind/1.4.0`.

Suite: CalMind 2.15.0 · MealMind 2.10.0 · PlanMind 1.9.0 · TaskMind 1.5.0 · AcctMind 1.5.0 · NoteMind 1.14.0 · ScrollMind 2.8.0 · MindSuiteDesktop 0.14.0 · ReadMind 1.4.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.81.0 (2026-12-02)

Matches AcctMind 1.5.0: `AcctMind/1.5.0`.

Suite: CalMind 2.15.0 · MealMind 2.10.0 · PlanMind 1.9.0 · TaskMind 1.5.0 · AcctMind 1.5.0 · NoteMind 1.14.0 · ScrollMind 2.8.0 · MindSuiteDesktop 0.14.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.80.0 (2026-12-02)

Matches TaskMind 1.5.0: `TaskMind/1.5.0`.

Suite: CalMind 2.15.0 · MealMind 2.10.0 · PlanMind 1.9.0 · TaskMind 1.5.0 · AcctMind 1.4.0 · NoteMind 1.14.0 · ScrollMind 2.8.0 · MindSuiteDesktop 0.14.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.79.0 (2026-12-02)

Matches PlanMind 1.9.0: `PlanMind/1.9.0`.

Suite: CalMind 2.15.0 · MealMind 2.10.0 · PlanMind 1.9.0 · TaskMind 1.4.0 · AcctMind 1.4.0 · NoteMind 1.14.0 · ScrollMind 2.8.0 · MindSuiteDesktop 0.14.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.78.0 (2026-12-02)

Matches MealMind 2.10.0: `MealMind/2.10.0`.

Suite: CalMind 2.15.0 · MealMind 2.10.0 · PlanMind 1.8.0 · TaskMind 1.4.0 · AcctMind 1.4.0 · NoteMind 1.14.0 · ScrollMind 2.8.0 · MindSuiteDesktop 0.14.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.77.0 (2026-12-02)

Matches CalMind 2.15.0: `CalMind/2.15.0`.

Suite: CalMind 2.15.0 · MealMind 2.9.0 · PlanMind 1.8.0 · TaskMind 1.4.0 · AcctMind 1.4.0 · NoteMind 1.14.0 · ScrollMind 2.8.0 · MindSuiteDesktop 0.14.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.76.0 (2026-12-02)

Matches NoteMind 1.14.0: `v1.14.0` (NoteMind repo).

Suite: CalMind 2.14.0 · MealMind 2.9.0 · PlanMind 1.8.0 · TaskMind 1.4.0 · AcctMind 1.4.0 · NoteMind 1.14.0 · ScrollMind 2.8.0 · MindSuiteDesktop 0.14.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.75.0 (2026-12-02)

Matches MindSuiteDesktop 0.14.0: `MindSuiteDesktop/0.14.0`.

Suite: CalMind 2.14.0 · MealMind 2.9.0 · PlanMind 1.8.0 · TaskMind 1.4.0 · AcctMind 1.4.0 · NoteMind 1.13.0 · ScrollMind 2.8.0 · MindSuiteDesktop 0.14.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.74.0 (2026-12-02)

Matches TaskMind 1.4.0: `TaskMind/1.4.0`.

Suite: CalMind 2.14.0 · MealMind 2.9.0 · PlanMind 1.8.0 · TaskMind 1.4.0 · AcctMind 1.4.0 · NoteMind 1.13.0 · ScrollMind 2.8.0 · MindSuiteDesktop 0.13.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.73.0 (2026-12-02)

Matches PlanMind 1.8.0: `PlanMind/1.8.0`.

Suite: CalMind 2.14.0 · MealMind 2.9.0 · PlanMind 1.8.0 · TaskMind 1.3.0 · AcctMind 1.4.0 · NoteMind 1.13.0 · ScrollMind 2.8.0 · MindSuiteDesktop 0.13.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.72.0 (2026-12-02)

Matches NoteMind 1.13.0: `v1.13.0` (NoteMind repo).

Suite: CalMind 2.14.0 · MealMind 2.9.0 · PlanMind 1.7.0 · TaskMind 1.3.0 · AcctMind 1.4.0 · NoteMind 1.13.0 · ScrollMind 2.8.0 · MindSuiteDesktop 0.13.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.71.0 (2026-12-02)

Matches NoteMind 1.12.0: `v1.12.0` (NoteMind repo).

Suite: CalMind 2.14.0 · MealMind 2.9.0 · PlanMind 1.7.0 · TaskMind 1.3.0 · AcctMind 1.4.0 · NoteMind 1.12.0 · ScrollMind 2.8.0 · MindSuiteDesktop 0.13.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.70.0 (2026-12-02)

Matches NoteMind 1.11.0: `v1.11.0` (NoteMind repo).

Suite: CalMind 2.14.0 · MealMind 2.9.0 · PlanMind 1.7.0 · TaskMind 1.3.0 · AcctMind 1.4.0 · NoteMind 1.11.0 · ScrollMind 2.8.0 · MindSuiteDesktop 0.13.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.69.0 (2026-12-01)

Matches NoteMind 1.10.0: `v1.10.0` (NoteMind repo).

Suite: CalMind 2.14.0 · MealMind 2.9.0 · PlanMind 1.7.0 · TaskMind 1.3.0 · AcctMind 1.4.0 · NoteMind 1.10.0 · ScrollMind 2.8.0 · MindSuiteDesktop 0.13.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.68.0 (2026-12-01)

Matches NoteMind 1.9.0: `v1.9.0` (NoteMind repo).

Suite: CalMind 2.14.0 · MealMind 2.9.0 · PlanMind 1.7.0 · TaskMind 1.3.0 · AcctMind 1.4.0 · NoteMind 1.9.0 · ScrollMind 2.8.0 · MindSuiteDesktop 0.13.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.67.0 (2026-12-01)

Matches NoteMind 1.8.0: `v1.8.0` (NoteMind repo).

Suite: CalMind 2.14.0 · MealMind 2.9.0 · PlanMind 1.7.0 · TaskMind 1.3.0 · AcctMind 1.4.0 · NoteMind 1.8.0 · ScrollMind 2.8.0 · MindSuiteDesktop 0.13.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.66.0 (2026-12-01)

Matches MindSuiteDesktop 0.13.0: `MindSuiteDesktop/0.13.0`.

Suite: CalMind 2.14.0 · MealMind 2.9.0 · PlanMind 1.7.0 · TaskMind 1.3.0 · AcctMind 1.4.0 · NoteMind 1.7.0 · ScrollMind 2.8.0 · MindSuiteDesktop 0.13.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.65.0 (2026-12-01)

Matches TaskMind 1.3.0: `TaskMind/1.3.0`.

Suite: CalMind 2.14.0 · MealMind 2.9.0 · PlanMind 1.7.0 · TaskMind 1.3.0 · AcctMind 1.4.0 · NoteMind 1.7.0 · ScrollMind 2.8.0 · MindSuiteDesktop 0.12.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.64.0 (2026-12-01)

Matches PlanMind 1.7.0: `PlanMind/1.7.0`.

Suite: CalMind 2.14.0 · MealMind 2.9.0 · PlanMind 1.7.0 · TaskMind 1.2.0 · AcctMind 1.4.0 · NoteMind 1.7.0 · ScrollMind 2.8.0 · MindSuiteDesktop 0.12.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.63.0 (2026-12-01)

Matches MealMind 2.9.0: `MealMind/2.9.0`.

Suite: CalMind 2.14.0 · MealMind 2.9.0 · PlanMind 1.6.0 · TaskMind 1.2.0 · AcctMind 1.4.0 · NoteMind 1.7.0 · ScrollMind 2.8.0 · MindSuiteDesktop 0.12.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.62.0 (2026-12-01)

Matches CalMind 2.14.0: `CalMind/2.14.0`.

Suite: CalMind 2.14.0 · MealMind 2.8.0 · PlanMind 1.6.0 · TaskMind 1.2.0 · AcctMind 1.4.0 · NoteMind 1.7.0 · ScrollMind 2.8.0 · MindSuiteDesktop 0.12.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.61.0 (2026-12-01)

Matches ScrollMind 2.8.0: `v2.8.0` (ScrollMind repo).

Suite: CalMind 2.13.0 · MealMind 2.8.0 · PlanMind 1.6.0 · TaskMind 1.2.0 · AcctMind 1.4.0 · NoteMind 1.7.0 · ScrollMind 2.8.0 · MindSuiteDesktop 0.12.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.60.0 (2026-12-01)

Matches NoteMind 1.7.0: `v1.7.0` (NoteMind repo).

Suite: CalMind 2.13.0 · MealMind 2.8.0 · PlanMind 1.6.0 · TaskMind 1.2.0 · AcctMind 1.4.0 · NoteMind 1.7.0 · ScrollMind 2.7.0 · MindSuiteDesktop 0.12.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.59.0 (2026-12-01)

Matches ScrollMind 2.7.0: `v2.7.0` (ScrollMind repo).

Suite: CalMind 2.13.0 · MealMind 2.8.0 · PlanMind 1.6.0 · TaskMind 1.2.0 · AcctMind 1.4.0 · NoteMind 1.6.0 · ScrollMind 2.7.0 · MindSuiteDesktop 0.12.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.58.0 (2026-12-01)

Matches ScrollMind 2.6.0: `v2.6.0` (ScrollMind repo).

Suite: CalMind 2.13.0 · MealMind 2.8.0 · PlanMind 1.6.0 · TaskMind 1.2.0 · AcctMind 1.4.0 · NoteMind 1.6.0 · ScrollMind 2.6.0 · MindSuiteDesktop 0.12.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.57.0 (2026-12-01)

Matches MindSuiteDesktop 0.12.0: `MindSuiteDesktop/0.12.0`.

Suite: CalMind 2.13.0 · MealMind 2.8.0 · PlanMind 1.6.0 · TaskMind 1.2.0 · AcctMind 1.4.0 · NoteMind 1.6.0 · ScrollMind 2.5.0 · MindSuiteDesktop 0.12.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.56.0 (2026-12-01)

Matches CalMind 2.13.0: `CalMind/2.13.0`.

Suite: CalMind 2.13.0 · MealMind 2.8.0 · PlanMind 1.6.0 · TaskMind 1.2.0 · AcctMind 1.4.0 · NoteMind 1.6.0 · ScrollMind 2.5.0 · MindSuiteDesktop 0.11.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.55.0 (2026-12-01)

Matches MindSuiteDesktop 0.11.0: `MindSuiteDesktop/0.11.0`.

Suite: CalMind 2.12.0 · MealMind 2.8.0 · PlanMind 1.6.0 · TaskMind 1.2.0 · AcctMind 1.4.0 · NoteMind 1.6.0 · ScrollMind 2.5.0 · MindSuiteDesktop 0.11.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.54.0 (2026-12-01)

Matches ScrollMind 2.5.0: `v2.5.0` (ScrollMind repo).

Suite: CalMind 2.12.0 · MealMind 2.8.0 · PlanMind 1.6.0 · TaskMind 1.2.0 · AcctMind 1.4.0 · NoteMind 1.6.0 · ScrollMind 2.5.0 · MindSuiteDesktop 0.10.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.53.0 (2026-12-01)

Matches NoteMind 1.6.0: `v1.6.0` (NoteMind repo).

Suite: CalMind 2.12.0 · MealMind 2.8.0 · PlanMind 1.6.0 · TaskMind 1.2.0 · AcctMind 1.4.0 · NoteMind 1.6.0 · ScrollMind 2.4.0 · MindSuiteDesktop 0.10.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.52.0 (2026-12-01)

Matches NoteMind 1.5.0: `v1.5.0` (NoteMind repo).

Suite: CalMind 2.12.0 · MealMind 2.8.0 · PlanMind 1.6.0 · TaskMind 1.2.0 · AcctMind 1.4.0 · NoteMind 1.5.0 · ScrollMind 2.4.0 · MindSuiteDesktop 0.10.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.51.0 (2026-11-30)

Matches CalMind 2.12.0: `CalMind/2.12.0`.

Suite: CalMind 2.12.0 · MealMind 2.8.0 · PlanMind 1.6.0 · TaskMind 1.2.0 · AcctMind 1.4.0 · NoteMind 1.4.0 · ScrollMind 2.4.0 · MindSuiteDesktop 0.10.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.50.0 (2026-11-30)

Matches MindSuiteDesktop 0.10.0: `MindSuiteDesktop/0.10.0`.

Suite: CalMind 2.11.0 · MealMind 2.8.0 · PlanMind 1.6.0 · TaskMind 1.2.0 · AcctMind 1.4.0 · NoteMind 1.4.0 · ScrollMind 2.4.0 · MindSuiteDesktop 0.10.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.49.0 (2026-11-30)

Matches ScrollMind 2.4.0: `v2.4.0` (ScrollMind repo).

Suite: CalMind 2.11.0 · MealMind 2.8.0 · PlanMind 1.6.0 · TaskMind 1.2.0 · AcctMind 1.4.0 · NoteMind 1.4.0 · ScrollMind 2.4.0 · MindSuiteDesktop 0.9.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.48.0 (2026-11-30)

Matches MindSuiteDesktop 0.9.0: `MindSuiteDesktop/0.9.0`.

Suite: CalMind 2.11.0 · MealMind 2.8.0 · PlanMind 1.6.0 · TaskMind 1.2.0 · AcctMind 1.4.0 · NoteMind 1.4.0 · ScrollMind 2.3.0 · MindSuiteDesktop 0.9.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.47.0 (2026-11-30)

Matches CalMind 2.11.0: `CalMind/2.11.0`.

Suite: CalMind 2.11.0 · MealMind 2.8.0 · PlanMind 1.6.0 · TaskMind 1.2.0 · AcctMind 1.4.0 · NoteMind 1.4.0 · ScrollMind 2.3.0 · MindSuiteDesktop 0.8.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.46.0 (2026-11-30)

Matches MindSuiteDesktop 0.8.0: `MindSuiteDesktop/0.8.0`.

Suite: CalMind 2.10.0 · MealMind 2.8.0 · PlanMind 1.6.0 · TaskMind 1.2.0 · AcctMind 1.4.0 · NoteMind 1.4.0 · ScrollMind 2.3.0 · MindSuiteDesktop 0.8.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.45.0 (2026-11-30)

Matches MealMind 2.8.0: `MealMind/2.8.0`.

Suite: CalMind 2.10.0 · MealMind 2.8.0 · PlanMind 1.6.0 · TaskMind 1.2.0 · AcctMind 1.4.0 · NoteMind 1.4.0 · ScrollMind 2.3.0 · MindSuiteDesktop 0.7.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.44.0 (2026-11-30)

Matches NoteMind 1.4.0: `v1.4.0` (NoteMind repo).

Suite: CalMind 2.10.0 · MealMind 2.7.0 · PlanMind 1.6.0 · TaskMind 1.2.0 · AcctMind 1.4.0 · NoteMind 1.4.0 · ScrollMind 2.3.0 · MindSuiteDesktop 0.7.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.43.0 (2026-11-29)

Matches MindSuiteDesktop 0.7.0: `MindSuiteDesktop/0.7.0`.

Suite: CalMind 2.10.0 · MealMind 2.7.0 · PlanMind 1.6.0 · TaskMind 1.2.0 · AcctMind 1.4.0 · NoteMind 1.3.0 · ScrollMind 2.3.0 · MindSuiteDesktop 0.7.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.42.0 (2026-11-29)

Matches MealMind 2.7.0: `MealMind/2.7.0`.

Suite: CalMind 2.10.0 · MealMind 2.7.0 · PlanMind 1.6.0 · TaskMind 1.2.0 · AcctMind 1.4.0 · NoteMind 1.3.0 · ScrollMind 2.3.0 · MindSuiteDesktop 0.6.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.41.0 (2026-11-29)

Matches CalMind 2.10.0: `CalMind/2.10.0`.

Suite: CalMind 2.10.0 · MealMind 2.6.0 · PlanMind 1.6.0 · TaskMind 1.2.0 · AcctMind 1.4.0 · NoteMind 1.3.0 · ScrollMind 2.3.0 · MindSuiteDesktop 0.6.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.40.0 (2026-11-29)

Matches AcctMind 1.4.0: `AcctMind/1.4.0`.

Suite: CalMind 2.9.0 · MealMind 2.6.0 · PlanMind 1.6.0 · TaskMind 1.2.0 · AcctMind 1.4.0 · NoteMind 1.3.0 · ScrollMind 2.3.0 · MindSuiteDesktop 0.6.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.39.0 (2026-11-29)

Matches CalMind 2.9.0: `CalMind/2.9.0`.

Suite: CalMind 2.9.0 · MealMind 2.6.0 · PlanMind 1.6.0 · TaskMind 1.2.0 · AcctMind 1.3.0 · NoteMind 1.3.0 · ScrollMind 2.3.0 · MindSuiteDesktop 0.6.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.38.0 (2026-11-29)

Matches MealMind 2.6.0: `MealMind/2.6.0`.

Suite: CalMind 2.8.0 · MealMind 2.6.0 · PlanMind 1.6.0 · TaskMind 1.2.0 · AcctMind 1.3.0 · NoteMind 1.3.0 · ScrollMind 2.3.0 · MindSuiteDesktop 0.6.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.37.0 (2026-11-29)

Matches MindSuiteDesktop 0.6.0: `MindSuiteDesktop/0.6.0`.

Suite: CalMind 2.8.0 · MealMind 2.5.0 · PlanMind 1.6.0 · TaskMind 1.2.0 · AcctMind 1.3.0 · NoteMind 1.3.0 · ScrollMind 2.3.0 · MindSuiteDesktop 0.6.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.36.0 (2026-11-29)

Matches MindSuiteDesktop 0.5.0: `MindSuiteDesktop/0.5.0`.

Suite: CalMind 2.8.0 · MealMind 2.5.0 · PlanMind 1.6.0 · TaskMind 1.2.0 · AcctMind 1.3.0 · NoteMind 1.3.0 · ScrollMind 2.3.0 · MindSuiteDesktop 0.5.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.35.0 (2026-11-29)

Matches ScrollMind 2.3.0: `v2.3.0` (ScrollMind repo).

Suite: CalMind 2.8.0 · MealMind 2.5.0 · PlanMind 1.6.0 · TaskMind 1.2.0 · AcctMind 1.3.0 · NoteMind 1.3.0 · ScrollMind 2.3.0 · MindSuiteDesktop 0.4.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.34.0 (2026-11-29)

Matches PlanMind 1.6.0: `PlanMind/1.6.0`.

Suite: CalMind 2.8.0 · MealMind 2.5.0 · PlanMind 1.6.0 · TaskMind 1.2.0 · AcctMind 1.3.0 · NoteMind 1.3.0 · ScrollMind 2.2.0 · MindSuiteDesktop 0.4.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.33.0 (2026-11-29)

Matches CalMind 2.8.0: `CalMind/2.8.0`.

Suite: CalMind 2.8.0 · MealMind 2.5.0 · PlanMind 1.5.0 · TaskMind 1.2.0 · AcctMind 1.3.0 · NoteMind 1.3.0 · ScrollMind 2.2.0 · MindSuiteDesktop 0.4.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.32.0 (2026-11-29)

Matches MealMind 2.5.0: `MealMind/2.5.0`.

Suite: CalMind 2.7.0 · MealMind 2.5.0 · PlanMind 1.5.0 · TaskMind 1.2.0 · AcctMind 1.3.0 · NoteMind 1.3.0 · ScrollMind 2.2.0 · MindSuiteDesktop 0.4.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.31.0 (2026-11-29)

Matches ReadMind 1.3.0: `ReadMind/1.3.0`.

Suite: CalMind 2.7.0 · MealMind 2.4.0 · PlanMind 1.5.0 · TaskMind 1.2.0 · AcctMind 1.3.0 · NoteMind 1.3.0 · ScrollMind 2.2.0 · MindSuiteDesktop 0.4.0 · ReadMind 1.3.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0.

## MindSuite 1.30.0 (2026-11-29)

Matches TaskMind 1.2.0: `TaskMind/1.2.0`.

Suite: CalMind 2.7.0 · MealMind 2.4.0 · PlanMind 1.5.0 · TaskMind 1.2.0 · AcctMind 1.3.0 · NoteMind 1.3.0 · ScrollMind 2.2.0 · MindSuiteDesktop 0.4.0 · ReadMind 1.2.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0 · CoreMind 2.0.0.

## MindSuite 1.29.0 (2026-11-29)

Matches PlanMind 1.5.0: `PlanMind/1.5.0`.

Suite: CalMind 2.7.0 · MealMind 2.4.0 · PlanMind 1.5.0 · TaskMind 1.1.0 · AcctMind 1.3.0 · NoteMind 1.3.0 · ScrollMind 2.2.0 · MindSuiteDesktop 0.4.0 · ReadMind 1.2.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0 · CoreMind 2.0.0.

## MindSuite 1.28.0 (2026-11-29)

Matches MealMind 2.4.0: `MealMind/2.4.0`.

Suite: CalMind 2.7.0 · MealMind 2.4.0 · PlanMind 1.4.0 · TaskMind 1.1.0 · AcctMind 1.3.0 · NoteMind 1.3.0 · ScrollMind 2.2.0 · MindSuiteDesktop 0.4.0 · ReadMind 1.2.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0 · CoreMind 2.0.0.

## MindSuite 1.27.0 (2026-11-29)

Matches CalMind 2.7.0: `CalMind/2.7.0`.

Suite: CalMind 2.7.0 · MealMind 2.3.0 · PlanMind 1.4.0 · TaskMind 1.1.0 · AcctMind 1.3.0 · NoteMind 1.3.0 · ScrollMind 2.2.0 · MindSuiteDesktop 0.4.0 · ReadMind 1.2.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0 · CoreMind 2.0.0.

## MindSuite 1.26.0 (2026-11-29)

Matches AcctMind 1.3.0: `AcctMind/1.3.0`.

Suite: CalMind 2.6.0 · MealMind 2.3.0 · PlanMind 1.4.0 · TaskMind 1.1.0 · AcctMind 1.3.0 · NoteMind 1.3.0 · ScrollMind 2.2.0 · MindSuiteDesktop 0.4.0 · ReadMind 1.2.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0 · CoreMind 2.0.0.

## MindSuite 1.25.0 (2026-11-29)

Matches ReadMind 1.2.0: `ReadMind/1.2.0`.

Suite: CalMind 2.6.0 · MealMind 2.3.0 · PlanMind 1.4.0 · TaskMind 1.1.0 · AcctMind 1.2.0 · NoteMind 1.3.0 · ScrollMind 2.2.0 · MindSuiteDesktop 0.4.0 · ReadMind 1.2.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0 · CoreMind 2.0.0.

## MindSuite 1.24.0 (2026-11-29)

Matches CalMind 2.6.0: `CalMind/2.6.0`.

Suite: CalMind 2.6.0 · MealMind 2.3.0 · PlanMind 1.4.0 · TaskMind 1.1.0 · AcctMind 1.2.0 · NoteMind 1.3.0 · ScrollMind 2.2.0 · MindSuiteDesktop 0.4.0 · ReadMind 1.1.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0 · CoreMind 2.0.0.

## MindSuite 1.23.0 (2026-11-28)

Matches CalMind 2.5.0: `CalMind/2.5.0`.

Suite: CalMind 2.5.0 · MealMind 2.3.0 · PlanMind 1.4.0 · TaskMind 1.1.0 · AcctMind 1.2.0 · NoteMind 1.3.0 · ScrollMind 2.2.0 · MindSuiteDesktop 0.4.0 · ReadMind 1.1.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0 · CoreMind 2.0.0.

## MindSuite 1.22.0 (2026-11-28)

Matches DisplayMind 1.1.0: `v1.1.0` (DisplayMind repo).

Suite: CalMind 2.4.0 · MealMind 2.3.0 · PlanMind 1.4.0 · TaskMind 1.1.0 · AcctMind 1.2.0 · NoteMind 1.3.0 · ScrollMind 2.2.0 · MindSuiteDesktop 0.4.0 · ReadMind 1.1.0 · DisplayMind 1.1.0 · DisplayMind (Windows) 0.3.0 · CoreMind 2.0.0.

## MindSuite 1.21.0 (2026-11-28)

Matches NoteMind 1.3.0: `v1.3.0` (NoteMind repo).

Suite: CalMind 2.4.0 · MealMind 2.3.0 · PlanMind 1.4.0 · TaskMind 1.1.0 · AcctMind 1.2.0 · NoteMind 1.3.0 · ScrollMind 2.2.0 · MindSuiteDesktop 0.4.0 · ReadMind 1.1.0 · DisplayMind 1.0.0 · DisplayMind (Windows) 0.3.0 · CoreMind 2.0.0.

## MindSuite 1.20.0 (2026-11-25)

Matches PlanMind 1.4.0: `PlanMind/1.4.0`.

Suite: CalMind 2.4.0 · MealMind 2.3.0 · PlanMind 1.4.0 · TaskMind 1.1.0 · AcctMind 1.2.0 · NoteMind 1.2.0 · ScrollMind 2.2.0 · MindSuiteDesktop 0.4.0 · ReadMind 1.1.0 · DisplayMind 1.0.0 · DisplayMind (Windows) 0.3.0 · CoreMind 2.0.0.

## MindSuite 1.19.0 (2026-11-25)

Matches DisplayMind (Windows) 0.3.0: `windows-v0.3.0` (DisplayMind repo).

Suite: CalMind 2.4.0 · MealMind 2.3.0 · PlanMind 1.3.0 · TaskMind 1.1.0 · AcctMind 1.2.0 · NoteMind 1.2.0 · ScrollMind 2.2.0 · MindSuiteDesktop 0.4.0 · ReadMind 1.1.0 · DisplayMind 1.0.0 · DisplayMind (Windows) 0.3.0 · CoreMind 2.0.0.

## MindSuite 1.18.0 (2026-11-25)

Matches PlanMind 1.3.0: `PlanMind/1.3.0`.

Suite: CalMind 2.4.0 · MealMind 2.3.0 · PlanMind 1.3.0 · TaskMind 1.1.0 · AcctMind 1.2.0 · NoteMind 1.2.0 · ScrollMind 2.2.0 · MindSuiteDesktop 0.4.0 · ReadMind 1.1.0 · DisplayMind 1.0.0 · CoreMind 2.0.0.

## MindSuite 1.17.0 (2026-11-25)

Matches MindSuiteDesktop 0.4.0: `MindSuiteDesktop/0.4.0`.

Suite: CalMind 2.4.0 · MealMind 2.3.0 · PlanMind 1.2.0 · TaskMind 1.1.0 · AcctMind 1.2.0 · NoteMind 1.2.0 · ScrollMind 2.2.0 · MindSuiteDesktop 0.4.0 · ReadMind 1.1.0 · DisplayMind 1.0.0 · CoreMind 2.0.0.

## MindSuite 1.16.0 (2026-11-25)

Matches TaskMind 1.1.0: `TaskMind/1.1.0`.

Suite: CalMind 2.4.0 · MealMind 2.3.0 · PlanMind 1.2.0 · TaskMind 1.1.0 · AcctMind 1.2.0 · NoteMind 1.2.0 · ScrollMind 2.2.0 · MindSuiteDesktop 0.3.0 · ReadMind 1.1.0 · DisplayMind 1.0.0 · CoreMind 2.0.0.

## MindSuite 1.15.0 (2026-11-25)

Matches CalMind 2.4.0: `CalMind/2.4.0`.

Suite: CalMind 2.4.0 · MealMind 2.3.0 · PlanMind 1.2.0 · TaskMind 1.0.0 · AcctMind 1.2.0 · NoteMind 1.2.0 · ScrollMind 2.2.0 · MindSuiteDesktop 0.3.0 · ReadMind 1.1.0 · DisplayMind 1.0.0 · CoreMind 2.0.0.

## MindSuite 1.14.0 (2026-11-25)

Matches AcctMind 1.2.0: `AcctMind/1.2.0`.

Suite: CalMind 2.3.0 · MealMind 2.3.0 · PlanMind 1.2.0 · TaskMind 1.0.0 · AcctMind 1.2.0 · NoteMind 1.2.0 · ScrollMind 2.2.0 · MindSuiteDesktop 0.3.0 · ReadMind 1.1.0 · DisplayMind 1.0.0 · CoreMind 2.0.0.

## MindSuite 1.13.0 (2026-11-25)

Matches MealMind 2.3.0: `MealMind/2.3.0`.

Suite: CalMind 2.3.0 · MealMind 2.3.0 · PlanMind 1.2.0 · TaskMind 1.0.0 · AcctMind 1.1.0 · NoteMind 1.2.0 · ScrollMind 2.2.0 · MindSuiteDesktop 0.3.0 · ReadMind 1.1.0 · DisplayMind 1.0.0 · CoreMind 2.0.0.

## MindSuite 1.12.0 (2026-11-25)

Matches ReadMind 1.1.0: `ReadMind/1.1.0`.

Suite: CalMind 2.3.0 · MealMind 2.2.0 · PlanMind 1.2.0 · TaskMind 1.0.0 · AcctMind 1.1.0 · NoteMind 1.2.0 · ScrollMind 2.2.0 · MindSuiteDesktop 0.3.0 · ReadMind 1.1.0 · DisplayMind 1.0.0 · CoreMind 2.0.0.

## MindSuite 1.11.0 (2026-11-25)

Matches ScrollMind 2.2.0: `v2.2.0` (ScrollMind repo).

Suite: CalMind 2.3.0 · MealMind 2.2.0 · PlanMind 1.2.0 · TaskMind 1.0.0 · AcctMind 1.1.0 · NoteMind 1.2.0 · ScrollMind 2.2.0 · ReadMind 1.0.0 · DisplayMind 1.0.0 · CoreMind 2.0.0.

## MindSuite 1.10.0 (2026-11-25)

Matches PlanMind 1.2.0: `PlanMind/1.2.0`.

Suite: CalMind 2.3.0 · MealMind 2.2.0 · PlanMind 1.2.0 · TaskMind 1.0.0 · AcctMind 1.1.0 · NoteMind 1.2.0 · ScrollMind 2.0.0 · ReadMind 1.0.0 · DisplayMind 1.0.0 · CoreMind 2.0.0.

## MindSuite 1.9.0 (2026-11-25)

Matches NoteMind 1.2.0: `v1.2.0` (NoteMind repo).

Suite: CalMind 2.3.0 · MealMind 2.2.0 · PlanMind 1.1.0 · TaskMind 1.0.0 · AcctMind 1.1.0 · NoteMind 1.2.0 · ScrollMind 2.0.0 · ReadMind 1.0.0 · DisplayMind 1.0.0 · CoreMind 2.0.0.

## MindSuite 1.8.0 (2026-11-23)

Matches AcctMind 1.1.0: `AcctMind/1.1.0`.

Suite: CalMind 2.3.0 · MealMind 2.2.0 · PlanMind 1.1.0 · TaskMind 1.0.0 · AcctMind 1.1.0 · NoteMind 1.1.0 · ScrollMind 2.0.0 · ReadMind 1.0.0 · DisplayMind 1.0.0 · CoreMind 2.0.0.

## MindSuite 1.7.0 (2026-11-23)

Matches PlanMind 1.1.0: `PlanMind/1.1.0`.

Suite: CalMind 2.3.0 · MealMind 2.2.0 · PlanMind 1.1.0 · TaskMind 1.0.0 · AcctMind 1.0.0 · NoteMind 1.1.0 · ScrollMind 2.0.0 · ReadMind 1.0.0 · DisplayMind 1.0.0 · CoreMind 2.0.0.

## MindSuite 1.6.0 (2026-11-23)

Matches CalMind 2.3.0: `CalMind/2.3.0`.

Suite: CalMind 2.3.0 · MealMind 2.2.0 · PlanMind 1.0.0 · TaskMind 1.0.0 · AcctMind 1.0.0 · NoteMind 1.1.0 · ScrollMind 2.0.0 · ReadMind 1.0.0 · DisplayMind 1.0.0 · CoreMind 2.0.0.

## MindSuite 1.5.0 (2026-11-23)

Matches MealMind 2.2.0: `MealMind/2.2.0`.

Suite: CalMind 2.2.0 · MealMind 2.2.0 · PlanMind 1.0.0 · TaskMind 1.0.0 · AcctMind 1.0.0 · NoteMind 1.1.0 · ScrollMind 2.0.0 · ReadMind 1.0.0 · DisplayMind 1.0.0 · CoreMind 2.0.0.

## MindSuite 1.4.0 (2026-11-22)

Matches CalMind 2.2.0: `CalMind/2.2.0`.

Suite: CalMind 2.2.0 · MealMind 2.1.0 · PlanMind 1.0.0 · TaskMind 1.0.0 · AcctMind 1.0.0 · NoteMind 1.1.0 · ScrollMind 2.0.0 · ReadMind 1.0.0 · DisplayMind 1.0.0 · CoreMind 2.0.0.

## MindSuite 1.3.0 (2026-11-22)

Matches MealMind 2.1.0: `MealMind/2.1.0`.

Suite: CalMind 2.1.0 · MealMind 2.1.0 · PlanMind 1.0.0 · TaskMind 1.0.0 · AcctMind 1.0.0 · NoteMind 1.1.0 · ScrollMind 2.0.0 · ReadMind 1.0.0 · DisplayMind 1.0.0 · CoreMind 2.0.0.

## MindSuite 1.2.0 (2026-11-22)

Matches CalMind 2.1.0: `CalMind/2.1.0`.

Suite: CalMind 2.1.0 · MealMind 2.0.0 · PlanMind 1.0.0 · TaskMind 1.0.0 · AcctMind 1.0.0 · NoteMind 1.1.0 · ScrollMind 2.0.0 · ReadMind 1.0.0 · DisplayMind 1.0.0 · CoreMind 2.0.0.

## MindSuite 1.1.0 (2026-11-22)

Matches NoteMind 1.1.0: `v1.1.0` (NoteMind repo).

Suite: CalMind 2.0.0 · MealMind 2.0.0 · PlanMind 1.0.0 · TaskMind 1.0.0 · AcctMind 1.0.0 · NoteMind 1.1.0 · ScrollMind 2.0.0 · ReadMind 1.0.0 · DisplayMind 1.0.0 · CoreMind 2.0.0.

## MindSuite 1.0.0 (2026-11-22)

The first numbered MindSuite release: every app at its first release after a major-version bump. The MindSuite web shell (/MindSuite/) was the seancheren-site repository at tag 0.88.0.

| App | Version | Tag |
|---|---|---|
| CalMind | 2.0.0 | `CalMind/2.0.0` |
| MealMind | 2.0.0 | `MealMind/2.0.0` |
| PlanMind | 1.0.0 | `PlanMind/1.0.0` |
| TaskMind | 1.0.0 | `TaskMind/1.0.0` |
| AcctMind | 1.0.0 | `AcctMind/1.0.0` |
| NoteMind | 1.0.0 | `v1.0.0` (NoteMind repo) |
| ScrollMind | 2.0.0 | `v2.0.0` (ScrollMind repo) |
| ReadMind | 1.0.0 | `ReadMind/1.0.0` |
| DisplayMind | 1.0.0 | `v1.0.0` (DisplayMind repo) |
| CoreMind | 2.0.0 | `CoreMind/2.0.0` |
