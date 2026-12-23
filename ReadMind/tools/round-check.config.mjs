// What tools/round-check.mjs shows AgentSuite's round-check: every ReadMind screen, in a dark theme and a light one, with
// its menus and windows open and its controls in each state (plain, selected, focused, armed, editing). A corner is
// judged the first time it is on screen, so a state that only recolours a control gets a scene that starts in it.
// A new control or state gets a stop here in the same change. An `ignore` entry needs a reason the owner would accept.
const BASE = process.env.READMIND_ROUND_URL || 'http://127.0.0.1:8801';
export const THEMES = ['midnight', 'sage'];   // the fixture readers' themes: a dark page and a light one

/** What the cover search answers (the app asks Open Library; the walk never does). */
const SEARCH = { ok: true, results: [
  { key: '/works/OL1W', title: 'The Dispossessed', author: 'Ursula K. Le Guin', cover: 101, year: 1974 },
  { key: '/works/OL2W', title: 'The Lathe of Heaven, with a subtitle long enough to wrap in the list', author: 'Ursula K. Le Guin', cover: 102, year: 1971 },
  { key: '/works/OL3W', title: 'A Wizard of Earthsea', author: 'Ursula K. Le Guin', cover: 103, year: 1968 },
] };

let cover = null;
/** First in every scene: nothing the walk does is stored (a refused save shows the page's own "Not saved"), and nothing leaves this machine. */
async function offline(page) {
  cover ??= await (await page.request.get(`${BASE}/fixture/cover.png`)).body();
  await page.route('**/*', async (route) => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== BASE) return request.resourceType() === 'image' ? route.fulfill({ contentType: 'image/png', body: cover }) : route.abort();
    if (request.method() === 'POST') return route.abort();
    if (url.searchParams.get('action') === 'search') return route.fulfill({ json: SEARCH });
    return route.continue();
  });
}
/** Press a two-press delete once, so it is armed (red), and take the pointer off it. */
async function arm(page, selector) {
  await page.locator(selector).first().click();
  await page.mouse.move(1, 1);
}

function scenesFor(theme) {
  const at = (query) => `${BASE}/ReadMind/?${query}&as=${theme}`;
  const scene = (name, query, prepare, steps = []) => ({ name: `${theme} ${name}`, url: at(query), prepare: async (page) => { await offline(page); if (prepare) await prepare(page); }, steps });
  return [
    scene('library', 'shelf=library', null, [
      async (page) => { await page.click('#sortBtn'); },                                                        // the sort menu
      async (page) => { await page.click('#sortBtn'); await page.focus('#userBtn'); await page.keyboard.press('ArrowDown'); },   // the account menu, a row focused from the keyboard
      async (page) => { await page.click('#setBtn'); },                                                         // settings, with the theme swatches
      async (page) => { await page.click('#setDone'); await page.click('#addBookBtn'); await page.fill('#q', 'le guin'); await page.waitForSelector('.rrow'); },   // the search window, its field focused
    ]),
    scene('library editing', 'shelf=library&edit=1', (page) => arm(page, '.bookcard .bdel'), [
      async (page) => { await page.locator('.stars.cardrate .star').nth(7).click(); await page.waitForSelector('#toast:not([hidden])'); },   // "Not saved"
    ]),
    scene('read', 'shelf=read&sort=stars&min=4'),
    scene('want', 'shelf=want'),
    scene('folder', 'shelf=library&folder=Science%20fiction'),
    scene('data', 'shelf=data'),
    scene('data list', 'shelf=data&metric=year'),
    scene('book', 'book=b1'),
    scene('book editing', 'book=b1&edit=1', async (page) => { await arm(page, '.ndel .del'); await page.focus('.newsection-form input'); }, [
      async (page) => { await page.click('#setCoverBtn'); },                                                    // the cover address field, focused
    ]),
    scene('chapters', 'book=b1&view=chapters&edit=1', (page) => arm(page, '.ndel .del')),
    scene('note', 'book=b1&note=n3', async (page) => {
      await page.click('.rt-body'); await page.click('.rt-btn[data-cmd="bold"]');                               // the body focused, Bold on
      await page.evaluate(() => { for (const id of ['saveMine', 'saveTheirs', 'saveSignin']) document.getElementById(id).hidden = false; });   // as after a save another tab got in ahead of
    }, [
      async (page) => { await page.click('#rtEntryBtn'); },                                                     // the quote window
    ]),
    scene('note quote stamped', 'book=b1&note=n1', async (page) => { await page.click('#rtEntryBtn'); await page.click('#rtStamp'); await page.focus('#rtPage'); }),
  ];
}

// ROUND_CHECK_PART=1/4 measures the second of four parts, to run them side by side (each needs its own READMIND_ROUND_PORT).
const [part, parts] = (process.env.ROUND_CHECK_PART || '0/1').split('/').map(Number);

export default {
  scenes: [...THEMES.flatMap(scenesFor), { name: 'licenses', url: `${BASE}/ReadMind/licenses.html` }].filter((scene, i) => i % parts === part),
  ignore: [
    { match: 'span.coverbox > img', reason: 'Not a corner: a cover photo at the size Open Library publishes it (the fixture cover is that size, 180px wide), shown larger on a sharp display. The rounded corner over it is the cover box\'s own clip and border, drawn at device pixels and measured as span.coverbox.' },
  ],
};
