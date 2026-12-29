/**
 * Say so while a form holds something the person changed and has not saved.
 *
 * Its words exist only in that form, and closing MindSuite would take them
 * along without a word. So before it closes it sends every app's page a
 * cancelable `mindunsaved` (Desktop/closing.cjs), and canceling that makes it
 * ask the person first. `beforeunload` is not answered: a browser's own "leave
 * this page?" over a half-typed name would be too much.
 */
import { useEffect } from 'react';
import { Platform } from 'react-native';

export function useUnsaved(changed: boolean): void {
  useEffect(() => {
    if (Platform.OS !== 'web' || !changed) return undefined;
    const stay = (event: Event) => event.preventDefault();
    window.addEventListener('mindunsaved', stay);
    return () => window.removeEventListener('mindunsaved', stay);
  }, [changed]);
}
