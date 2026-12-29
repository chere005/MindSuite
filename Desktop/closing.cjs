'use strict';

// Before MindSuite closes (a quit, the window's close button, an update's restart), every open app is asked whether it holds words that
// are not saved. Electron closes a pane without its page's own "leave this page?" (webContents.close skips beforeunload unless told, and
// then has no window to ask in), so the pages are asked here first and the person once, for all of them, while everything is still open.

/**
 * Asks a page as leaving it would: true when it wants to stay. A page's own listeners also write down what they keep. `mindunsaved` is for a
 * page with an open form that a browser's own "leave this page?" would be too much for: it says so here and nowhere else.
 */
const LEAVING = `!['beforeunload', 'mindunsaved'].map(name => window.dispatchEvent(new Event(name, { cancelable: true }))).every(Boolean)`;
/** A page that does not answer (it hangs or crashed) cannot be asked and never holds the close up. */
const ANSWER_MS = 2000;
/** A write under way when the close was asked for is given this long to end before anyone is asked about it. */
const SETTLE_MS = 700;

const later = ms => new Promise(resolve => setTimeout(resolve, ms));

/** The keys of the apps whose page holds unsaved words. `panes`: [key, webContents] pairs. */
async function unsaved(panes, { answerMs = ANSWER_MS, settleMs = SETTLE_MS, wait = later } = {}) {
  const ask = async list => (await Promise.all(list.map(async pane => {
    const [, contents] = pane;
    if (contents.isDestroyed() || contents.isCrashed?.()) return null;
    const held = await Promise.race([contents.executeJavaScript(LEAVING).catch(() => false), wait(answerMs).then(() => false)]);
    return held === true ? pane : null;
  }))).filter(Boolean);
  let held = await ask([...panes]);
  if (held.length) { await wait(settleMs); held = await ask(held); }
  return held.map(([key]) => key);
}

const list = names => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

/** The one question. Escape and the first button keep everything open. */
function question(names, { updating = false } = {}) {
  return {
    type: 'warning', title: 'Not saved yet', message: `${list(names)} ${names.length === 1 ? 'has' : 'have'} words that are not saved.`,
    detail: updating ? 'Save them first, then choose Check for Updates to restart.' : 'Save them first, then close MindSuite.',
    buttons: ['Keep Writing', updating ? 'Restart Anyway' : 'Close Anyway'], defaultId: 0, cancelId: 0, noLink: true,
  };
}
const CLOSE = 1;

/** How often what the pages wrote into their own storage is put on the disk while MindSuite is in use. Chromium batches it, for minutes at worst, and a crash or a power cut takes the batch. */
const FLUSH_MS = 5000;
/** Puts the storage of every open app on the disk now. */
function writeDown(panes) {
  for (const own of new Set([...panes].filter(contents => !contents.isDestroyed()).map(contents => contents.session))) own.flushStorageData();
}

module.exports = { unsaved, question, writeDown, FLUSH_MS, CLOSE, LEAVING, ANSWER_MS, SETTLE_MS };
