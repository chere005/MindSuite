import { AppState } from 'react-native';
import { isWeb } from './config';

type On = { visible(): void; hidden(): void; online(): void };

/** The browser's moments: the tab shown or hidden again, the network back. */
export function webLifecycle(on: On): () => void {
  const visibility = () => { if (!document.hidden) { on.visible(); } else { on.hidden(); } };
  const online = () => on.online();
  document.addEventListener('visibilitychange', visibility);
  window.addEventListener('online', online);
  return () => { document.removeEventListener('visibilitychange', visibility); window.removeEventListener('online', online); };
}
/** The app's: brought to the front again, or sent to the background. */
export function nativeLifecycle(on: On): () => void {
  const sub = AppState.addEventListener('change', s => { if (s === 'active') { on.visible(); } else if (s === 'background') { on.hidden(); } });
  return () => sub.remove();
}
export const lifecycle = isWeb ? webLifecycle : nativeLifecycle;
/** Whether the page or app is out of sight (a poll then waits). */
export const appHidden = () => (isWeb ? typeof document !== 'undefined' && document.hidden : AppState.currentState !== 'active');
