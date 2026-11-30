import type { Page } from '@playwright/test';

/**
 * The page talks to a server from before note documents: `spaces` does not offer them, so the app sends notes inline
 * and the 64KB record limit (and its refusal, split and status) is what it meets. A server that does take documents
 * stores a long note in parts and never refuses it for length (e2e/notedocs.spec.ts).
 */
export async function olderServer(page: Page): Promise<void> {
  await page.route('**/api/index.php', async (route) => {
    let action = '';
    try { action = String((route.request().postDataJSON() as { action?: unknown } | null)?.action ?? ''); } catch { /* not JSON */ }
    if (action !== 'spaces') return route.continue();
    const reply = await route.fetch();
    const body = await reply.json() as Record<string, unknown>;
    delete body.note_documents;
    return route.fulfill({ response: reply, json: body });
  });
}
