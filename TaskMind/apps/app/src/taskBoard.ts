import { Linking } from 'react-native';
import { TASK_BOARD_URL } from './config';

export async function openTaskBoard(): Promise<boolean> {
  try {
    await Linking.openURL(TASK_BOARD_URL);
    return true;
  } catch {
    return false;
  }
}
