/**
 * The in-app browser reader, web half. Inside MindSuite Desktop it is
 * MindSuite's hidden, private window (Desktop/pagereader.cjs), reached through
 * the one bridge MindSuite gives the MealMind view
 * (window.mindsuiteDesktop.readPage, Desktop/mealmind-preload.cjs) and handed
 * the same page scripts the phone's WebView runs (pagereader.ts). A plain
 * browser has no such reader: its CORS rule keeps a page from reading another
 * site, which is why the web build goes server, then the Internet Archive's
 * copy, then Paste text.
 */
import { useEffect, useMemo, type ReactNode } from 'react';
import type { LinkReader } from '../linkimport';
import { desktopPageReader } from '../pagereader';

export function usePageReader(): { reader: LinkReader | undefined; element: ReactNode } {
  const reader = useMemo(() => desktopPageReader(), []);
  // Leaving the editor mid-read ends MindSuite's hidden window now, not when its time runs out.
  useEffect(() => () => reader?.cancel(), [reader]);
  return { reader, element: null };
}
