import { Platform } from 'react-native';

/**
 * Where TaskMind's API is. The web build is served by TaskMind's own index.php, so it talks to ./api.php beside the page
 * (same origin, the site's cookie session). A native build talks to the production host unless EXPO_PUBLIC_API_URL names
 * another instance at build time (https://test.seancheren.com/TaskMind/). It is always the app's page directory, ending in '/'.
 */
export const PROD_APP_URL = 'https://seancheren.com/TaskMind/';
export const isWeb = Platform.OS === 'web';
export function appUrl(): string {
  if (isWeb) { return './'; }
  const configured = process.env.EXPO_PUBLIC_API_URL;
  return configured && /^https?:\/\/[^/]+\/.*\/$/.test(configured) ? configured : PROD_APP_URL;
}

/** The same instance for the native credential, account pages, and existing team board. */
export function nativeAppLocation() {
  const { origin, pathname: path } = new URL(appUrl());
  const prefix = /^\/(test|dev)\//.test(path) ? `/${path.split('/')[1]}` : '';
  return { origin, path, prefix };
}
