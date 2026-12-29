/**
 * The text sizes of every sidebar on a computer, in every MindSuite app (Sean, 2026-12-29: sidebar text is the same size
 * everywhere). One file with a copy in each app; tools/check-shared.mjs keeps the copies alike and
 * tools/test-sidebar-text.mjs refuses a size typed into a sidebar instead of read from here. Phones have their own sizes.
 */
export const SIDEBAR_TEXT = {
  /** The app's name. */
  title: 18,
  /** A row: a section of the app, a folder, an account, a date. */
  row: 17,
  /** A row under another row: a section under its folder, an item in the navigator. */
  under: 16,
  /** What stands beside or above rows: counts, amounts, small headings, the search field, buttons. */
  small: 14,
  /** The line height of a row's texts, so a count sits level with its name. */
  line: 24,
};
