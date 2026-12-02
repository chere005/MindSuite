/**
 * The suite's sign-in words, defined once.
 *
 * Every app says the same thing for the same moment: "Sign in" and "Sign out" (never "Log in" or "Log out"), and a
 * session the server stopped honouring ends on one line, SESSION_ENDED, with a SIGN_IN action under a SIGN_IN_AGAIN
 * heading where the screen has one. The account is the MindSuite account, whichever app's server holds the data.
 * PHP pages (ReadMind, the site) cannot import this and carry the same words by hand.
 */
export const SIGN_IN = 'Sign in';
export const SIGN_OUT = 'Sign out';
export const SIGN_IN_AGAIN = 'Sign in again';
export const SESSION_ENDED = 'Your session has ended.';
export const ACCOUNT_NAME = 'MindSuite account';
