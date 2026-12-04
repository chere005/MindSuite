import { Platform } from 'react-native';

/**
 * Where TaskMind's API is. The web build is served by TaskMind's own index.php, so it talks to ./api.php beside the page
 * (same origin, the site's cookie session). A native build talks to the production host unless EXPO_PUBLIC_API_URL names
 * another instance at build time (https://test.seancheren.com/TaskMind/). It is always the app's page directory, ending in '/'.
 */
const PROD_ORIGIN = 'https://seancheren.com';
export const PROD_APP_URL = `${PROD_ORIGIN}/TaskMind/`;
export const TASK_BOARD_URL = `${PROD_ORIGIN}/taskmind/`;
export const isWeb = Platform.OS === 'web';
export function appUrl(): string {
  if (isWeb) { return './'; }
  const configured = process.env.EXPO_PUBLIC_API_URL;
  return configured && /^https?:\/\/[^/]+\/.*\/$/.test(configured) ? configured : PROD_APP_URL;
}
