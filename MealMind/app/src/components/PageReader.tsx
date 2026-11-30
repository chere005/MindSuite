/**
 * The phone's in-app browser reader (iOS WKWebView, Android WebView): loads a
 * recipe link in a hidden, private WebView and hands back the page's markup.
 * The third reader in linkimport.ts, after the server and the device's own
 * fetch(); pagereader.ts says why, and holds the scripts it runs and the job
 * logic (createPageReadController).
 *
 * Bounded and isolated:
 *  - mounted only while one read is running, unmounted after (and when the
 *    screen goes), so nothing of the page lives on;
 *  - incognito, third-party cookies off. On iOS that is a non-persistent data
 *    store of its own. On ANDROID the WebView's cookie jar is process-wide:
 *    `incognito` clears it (all of the app's WebView cookies) and the page's
 *    cookies land in it for the read; this app keeps no WebView sign-in, so
 *    nothing of ours is lost;
 *  - http(s) only, in every frame and wherever the page sends it, and NOTHING
 *    handed to the OS: no app links, intent:, tel:, itms-apps: (see
 *    READER_WEBVIEW_PROPS for why originWhitelist is ['*']); no new windows;
 *  - READER_TIMEOUT_MS in all; then what is there is read, or the read fails;
 *  - not visible, not touchable, not announced by the screen reader.
 *
 * The web build has its own file (PageReader.web.tsx): MindSuite Desktop's
 * hidden window, or no reader at all in a plain browser.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import type { LinkReader } from '../linkimport';
import { READER_WEBVIEW_PROPS, createPageReadController, webViewWatchScript, type PageReadController, type ReaderJob } from '../pagereader';

export function usePageReader(): { reader: LinkReader | undefined; element: ReactNode } {
  const [job, setJob] = useState<ReaderJob | null>(null);
  const view = useRef<WebView>(null);
  const ctl = useRef<{ c: PageReadController; reader: LinkReader } | null>(null);
  if (!ctl.current) {
    const c = createPageReadController({ show: setJob, inject: (js) => view.current?.injectJavaScript(js) });
    ctl.current = { c, reader: (url) => c.read(url) };
  }
  const c = ctl.current.c;
  // Leaving the screen mid-read settles the read now, not 25 s later.
  useEffect(() => () => c.dispose(), [c]);

  const element = job ? (
    <View style={s.hidden} pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <WebView
        key={job.tag}
        ref={view}
        source={{ uri: job.url }}
        injectedJavaScript={webViewWatchScript(job.tag)}
        onMessage={(e: WebViewMessageEvent) => c.message(e.nativeEvent.data)}
        {...READER_WEBVIEW_PROPS}
        originWhitelist={[...READER_WEBVIEW_PROPS.originWhitelist]}
        onError={() => c.fail('that page did not open')}
        onContentProcessDidTerminate={() => c.fail('that page stopped loading')}
        onRenderProcessGone={() => c.fail('that page stopped loading')}
        style={s.web}
      />
    </View>
  ) : null;

  return { reader: ctl.current.reader, element };
}

const s = StyleSheet.create({
  // A phone-sized page (some sites lay out nothing at 0×0), off to the side and see-through.
  hidden: { position: 'absolute', left: -2000, top: 0, width: 390, height: 844, opacity: 0 },
  web: { width: 390, height: 844 },
});
