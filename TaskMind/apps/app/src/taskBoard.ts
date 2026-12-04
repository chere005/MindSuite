import { Linking } from 'react-native';
import { nativeAppLocation } from './config';
import { signInNative } from './session';

export async function openTaskBoard(): Promise<boolean> {
  try {
    const { origin, prefix } = nativeAppLocation();
    await Linking.openURL(`${origin}${prefix}/taskmind/`);
    return true;
  } catch {
    return false;
  }
}

export async function signInToTaskBoard() {
  const result = await signInNative();
  if (result.kind !== 'ok') return result;

  // The ordinary browser uses its own site session. Keep the native app credential in SecureStore.
  return { kind: 'ok', opened: await openTaskBoard() } as const;
}
