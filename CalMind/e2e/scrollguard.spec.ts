/**
 * Screen scroll views use `Scroll`; shared chrome and the watch set the same
 * indicator policy at their platform-specific scroll containers.
 *
 * The owner, 2026-08-12: "don't scroll if there's nothing to scroll on all of the
 * app". The shared wrapper carries the no-bounce rule and hides indicators;
 * the failure mode is that the NEXT screen forgets one of them.
 * There were 21 ScrollViews when this was asked for; a fix applied 21 times
 * is a fix that lasts until the 22nd.
 *
 * So the prop lives in ui.tsx's `Scroll` and this reads the source to keep it
 * the only door. Source rather than behaviour, deliberately and for the same
 * reason clocksetting.spec.ts reads source: bounce is a NATIVE behaviour that
 * a browser cannot show — react-native-web ignores the prop entirely, because
 * a div with overflow does not rubber-band. Driving screens here would prove
 * nothing about the thing being asked for.
 */
import { test, expect } from '@playwright/test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const SRC = join(__dirname, '..', 'apps', 'app', 'src');

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.tsx') || p.endsWith('.ts')) out.push(p);
  }
  return out;
}

test('no screen renders a bare ScrollView outside the shared chrome', () => {
  const offenders: string[] = [];
  for (const f of walk(SRC)) {
    // ui.tsx is where Scroll is defined; it is the one place that may.
    if (f.endsWith(`${join('src', 'ui.tsx')}`)) continue;
    // SuiteTopBar (the account menu's own height-capped list) and WideFrame
    // (the wide layout's sidebar) are shared suite presentation files; they
    // carry the same indicator policy directly.
    if (f.endsWith(join('components', 'SuiteTopBar.tsx')) || f.endsWith(join('components', 'WideFrame.tsx'))) continue;
    const src = readFileSync(f, 'utf8');
    if (src.includes('<ScrollView')) offenders.push(f.slice(f.indexOf('apps/')));
  }
  expect(offenders, 'use Scroll from ui.tsx — it carries the app scroll policy').toEqual([]);
});

test('Scroll actually applies its platform-wide scroll policy', () => {
  const ui = readFileSync(join(SRC, 'ui.tsx'), 'utf8');
  const fn = ui.slice(ui.indexOf('export function Scroll'));
  expect(fn.slice(0, 400), 'no bounce when there is nothing to scroll').toContain('alwaysBounceVertical={false}');
  // NOT bounces={false}: that would kill the bounce on a long list too, where
  // it is the platform saying you have reached the end.
  expect(fn.slice(0, 400), 'a scrollable list still bounces at its end').not.toContain('bounces={false}');
  expect(fn.slice(0, 400), 'vertical scrollbars stay hidden').toContain('showsVerticalScrollIndicator={false}');
  expect(fn.slice(0, 400), 'horizontal scrollbars stay hidden').toContain('showsHorizontalScrollIndicator={false}');
});

test('the shared chrome scroll views also hide both indicators', () => {
  for (const file of ['SuiteTopBar.tsx', 'WideFrame.tsx']) {
    const source = readFileSync(join(SRC, 'components', file), 'utf8');
    expect(source, `${file} hides vertical indicators`).toContain('showsVerticalScrollIndicator={false}');
    expect(source, `${file} hides horizontal indicators`).toContain('showsHorizontalScrollIndicator={false}');
  }
});

test('every watch ScrollView and List hides its scroll indicators', () => {
  const watch = join(__dirname, '..', 'apps', 'app', 'targets', 'watch');
  const files = ['WatchTabs.swift', 'ReminderListView.swift'];
  for (const file of files) {
    const source = readFileSync(join(watch, file), 'utf8');
    const scrollViews = source.match(/\b(?:ScrollView|List)\s*\{/g) ?? [];
    const hidden = source.match(/\.scrollIndicators\(\.hidden\)/g) ?? [];
    expect(hidden.length, `${file} hides every scroll indicator`).toBe(scrollViews.length);
  }
});
