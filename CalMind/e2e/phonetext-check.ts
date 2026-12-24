import type { Page } from '@playwright/test';

/**
 * What a phone screen may not do: draw text under 13, cut a line without an ellipsis, run off the screen, or lay one text over
 * another. Elided rows (numberOfLines) are how long names are meant to end. Text covered by a sheet is not looked at.
 */
export function inspectText(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found: string[] = [];
    const texts: { el: HTMLElement; label: string; rects: DOMRect[] }[] = [];
    const vw = document.documentElement.clientWidth;
    const all = Array.from(document.querySelectorAll<HTMLElement>('body *'));
    for (const el of all) {
      const isField = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
      const own = isField ? (el as HTMLInputElement).value || (el as HTMLInputElement).placeholder
        : Array.from(el.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim();
      if (!own || el.closest('svg, style, script')) continue;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
      let hidden = false;
      for (let p: HTMLElement | null = el; p; p = p.parentElement) if (getComputedStyle(p).opacity === '0') hidden = true;
      if (hidden) continue;
      let rects: DOMRect[];
      if (isField) rects = [el.getBoundingClientRect()];
      else {
        const range = document.createRange();
        range.selectNodeContents(el);
        rects = Array.from(range.getClientRects()).filter((r) => r.width > 0.5 && r.height > 0.5);
      }
      if (!rects.length) continue;
      const box = el.getBoundingClientRect();
      // Only what is on top at its own middle: a sheet's backdrop hides the page under it.
      const x = Math.min(vw - 1, Math.max(0, Math.min(box.right, vw) - Math.min(box.width, vw) / 2));
      const y = box.top + box.height / 2;
      if (y < 0 || y > innerHeight) continue;
      const top = document.elementFromPoint(x, y);
      if (!top || !(top === el || el.contains(top) || top.contains(el))) continue;
      const label = `"${own.replace(/\s+/g, ' ').slice(0, 40)}"`;
      const size = parseFloat(style.fontSize);
      const icon = own.length <= 2 && !/[\p{L}\p{N}]/u.test(own);
      if (size < 13 && !icon) found.push(`${label} is ${size}px`);
      // 19 is a list page's section name (listlayout.ts, the owner 2026-12-23): between the folder's 20 and the items' 18.
      // MealMind's cook view reads across a kitchen: its steps were already 22.
      else if (!icon && size < 28 && ![13, 15, 18, 19, 20].includes(size) && !(size === 22 && el.closest('[data-testid="cook"]'))
        // MealMind's shopping aisle headings went 15 to 16 with the list pages' indents.
        && !(size === 16 && el.closest('[data-testid^="shopping-aisle-"]'))) found.push(`${label} is ${size}px, not one of the phone sizes`);
      // A heading or title is read whole; only list rows may end in an ellipsis.
      if (!isField && size >= 20 && el.scrollWidth > el.clientWidth + 1 && style.textOverflow === 'ellipsis') found.push(`${label} is a title cut short`);
      if (!isField) {
        const elided = (n: HTMLElement) => { const s = getComputedStyle(n); return s.textOverflow === 'ellipsis' || s.webkitLineClamp !== 'none'; };
        let ellipsis = false;
        // Past a scroller, what is out of sight that way is only scrolled away, not cut.
        let scrollsX = false;
        let scrollsY = false;
        for (let p: HTMLElement | null = el; p && p !== document.body; p = p.parentElement) {
          if (elided(p)) ellipsis = true;
          const s = getComputedStyle(p);
          const c = p.getBoundingClientRect();
          if (!scrollsX && !ellipsis && (s.overflowX === 'hidden' || s.overflowX === 'clip') && rects.some((r) => r.right > c.right + 1.5 || r.left < c.left - 1.5)) { found.push(`${label} is cut at the side`); break; }
          // A font's line box may stand a little outside a tight parent without a glyph being cut.
          if (!scrollsY && !ellipsis && (s.overflowY === 'hidden' || s.overflowY === 'clip') && rects.some((r) => r.bottom > c.bottom + 3 || r.top < c.top - 3)) { found.push(`${label} is cut at the top or bottom`); break; }
          if (s.overflowX === 'auto' || s.overflowX === 'scroll') scrollsX = true;
          if (s.overflowY === 'auto' || s.overflowY === 'scroll') scrollsY = true;
        }
        let sideways = false;
        for (let p = el.parentElement; p; p = p.parentElement) if (p.scrollWidth > p.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(p).overflowX)) sideways = true;
        // Only what shows: an elided line ends at its box, and lines past a clamp are not drawn.
        const clipped = rects.map((r) => new DOMRect(r.x, r.y, Math.min(r.width, box.right - r.x), ellipsis ? Math.min(r.height, box.bottom - r.y) : r.height))
          .filter((r) => r.width > 0 && r.height > 0);
        if (!sideways && clipped.some((r) => r.right > vw + 1 || r.left < -1)) found.push(`${label} runs off the screen`);
        texts.push({ el, label, rects: clipped });
      }
    }
    for (let i = 0; i < texts.length; i++) for (let j = i + 1; j < texts.length; j++) {
      const a = texts[i]!, b = texts[j]!;
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const over = a.rects.some((p) => b.rects.some((q) =>
        Math.min(p.right, q.right) - Math.max(p.left, q.left) > 2 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > Math.min(p.height, q.height) * 0.3));
      if (over) found.push(`${a.label} overlaps ${b.label}`);
    }
    return Array.from(new Set(found));
  });
}

/** The sizes the wide layout was written with, on the screens it shows first. A phone step (28, 20) in the wrong place shows here. */
export function inspectSizes(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const size = (id: string) => {
      const el = document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
      if (!el) return null;
      const text = el.matches('input,textarea') || Array.from(el.childNodes).some((n) => n.nodeType === 3) ? el
        : el.querySelector<HTMLElement>('[dir="auto"], input, textarea');
      return text ? parseFloat(getComputedStyle(text).fontSize) : null;
    };
    // A habit's name and a day-list line are a size up since the list pages' indents (the owner, 2026-12-23).
    const was: Record<string, number> = { 'quick-add': 14, 'cal-day-title': 15, 'habit-name': 17, 'dp-ev-body': 16 };
    return Object.entries(was).flatMap(([id, px]) => { const now = size(id); return now === null || now === px ? [] : [`${id} is ${now}px, was ${px}`]; });
  });
}
