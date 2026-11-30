# Recipe links: why imports fail, measured

Survey of 2026-11-29, after "import from a link" failed more and more often (the search that kept failing was
*corned beef hash*). 75 real recipe pages across popular sites, long-tail blogs, non-English sites, a grocer, a
Substack and a Medium post, 18 of them the top results for corned beef hash. Corpus, scripts and how to re-run
them: `MealMind/tools/recipe-url-survey/`. No page copies are kept; parser fixtures are written in the shape of
the pages, with made-up text (`packages/mind-core/test/recipeshapes.test.ts`).

## Where the import stood

The importer's path: `RecipeEditor` → server action `recipe_fetch` → `fetch_url()` (CalMind `fetchurl.php`)
on the web host → HTML back to the app → `recipeFromHtml` (mind-core).

From the **production host** (datacenter address), with the shipped `fetch_url()` and the shipped parser:
**48 of 75** links gave a recipe. The 27 failures, by cause:

| cause | links | what it is |
|---|---:|---|
| People Inc 402 | 10 | allrecipes, seriouseats, simplyrecipes, eatingwell, thespruceeats: a Cloudflare bot-management page answering 402 to every non-browser client, naming People Inc support and content licensing. Every People Inc site checked answers the host this way: allrecipes, simplyrecipes, seriouseats, eatingwell, foodandwine, marthastewart, thespruceeats, bhg, southernliving, realsimple, people.com. (myrecipes.com answered 200.) |
| Cloudflare challenge | 5 | cookieandkate, bigoven, 101cookbooks, thecountrycook, medium: `cf-mitigated: challenge`, a JavaScript page |
| 403, no challenge page | 4 | foodnetwork ×3 (needs compression offered, below), chefkoch.de |
| page arrived, parser found no recipe | 6 | microdata only ×2 (smittenkitchen's Jetpack block, heinens.com), unquoted `type=application/ld+json` ×1 (loveandlemons, minified Yoast), JSON-LD with raw newlines inside strings ×1 (inspiredtaste), Ingredients/Directions headings over plain lists ×1 (joshuaweissman, Webflow), prose post ×1 (Substack) |
| Vercel challenge / 429 | 1 | food52 |
| Cloudflare block | 1 | maangchi |

From **this Mac** (residential address), same code: 58 of 75. The People Inc wall let it through during the run
but refused the same Mac with 402 earlier the same evening, and thekitchn served the host at first and refused it
(PerimeterX 403) an hour later. The blocks are reputation-based and move: "more and more often" is what that looks
like from the app.

## What each candidate measure did (host, recipes read of 75)

| measure | result | verdict |
|---|---:|---|
| shipped `fetch_url` (v0) | 48 | |
| + Accept-Encoding (curl decodes) | 51 (+3) | **shipped**: foodnetwork's three links answer 403 to a client that does not offer compression and 200 to one that does; Accept and Accept-Language alone changed nothing |
| + honest MealMind User-Agent | 51 (±0) | shipped anyway: the request should say what it is |
| desktop Chrome header set (UA, Sec-Fetch-\*, Sec-CH-UA…) | 37 (−11) | **rejected**: a browser UA from a non-browser TLS stack is exactly what Cloudflare challenges (17 challenges instead of 5). Measured once; the variant is no longer in `fetch.php`, and a server posing as a browser is not a request this project makes |
| + HTTP/2 and a cookie jar across redirects | 50 (−1) | no gain (the −1 is thekitchn turning on the host mid-run) |
| + one retry on 429/503 with backoff, 30 s timeout | 50 | no gain: one 429 (food52) stayed 429; the slowest page took 2.2 s |
| same-site fallbacks for every failure: AMP link, `/amp/`, `?amp=1`, WordPress REST, WPRM/Tasty print, `?format=json`, `?print=1` | 0 of 25 rescued | **rejected**: blocked sites block those URLs too; the rest return the same page |
| parser: lenient JSON, unquoted attribute, URL-form `@type`/`mainEntity`, microdata, h-recipe, headed lists | +5 | **shipped**: every arrived-but-unparsed page except the Substack prose. No page the old parser read changed its result (380 bodies compared). |
| **server total, this branch (v7)** | **56** | foodnetwork read, 5 parse fixes (55 in the first run, when thekitchn refused the host; it served the host in both later runs) |
| the reader's own device: URLSession, the client the iOS app's `fetch()` runs on (`urlsession.swift`), honest app UA | **69** | **shipped as the second reader** on iOS and Android: all 10 People Inc links, the Cloudflare-challenged blogs, maangchi and chefkoch read. It lost tasteofhome ×2 (Cloudflare block) and cookpad (a JS-only page), which the server reads |
| server, then device | **72** | the import's order now |
| in-app browser: a hidden, private browser window running the page's own JavaScript (measured first with WKWebView in the Tauri desktop shell on this Mac; since the fold, Chromium in MindSuite Desktop, `Desktop/pagereader.cjs`; `components/PageReader*.tsx`, `pagereader.ts`) | **73** | **shipped as the third reader** on iOS, Android and MindSuite Desktop: everything the device read plus food52 (the Vercel check clears itself in a browser), tasteofhome ×2 and cookpad. Median 0.6 s a link, 90th percentile 1.3 s; the slowest was a page that never settled (25 s) |
| **server, then device, then in-app browser** | **73** | the import's order now; the server goes first because it is fastest and is the only reader on the plain web build |
| Paste text | any | **shipped** for every platform: the web build cannot reach a site that refuses servers (CORS forbids the browser), so this is its fallback |

| Internet Archive's copy, last of all (`recipe_archive`, owner's yes of 2026-11-29) | 60 alone; **+16** on the web build, **+0** on phones and desktop | **shipped as the last fallback**, asked for only after every other reader failed (below) |

Left unread by every client: the Substack and Medium posts, which carry no recipe markup at all (the archive has
no copy of the Medium post, and its copy of the Substack post is the same prose); Paste text reads those.

### The Internet Archive fallback

The owner approved it on 2026-11-29 ("yes"). It runs only when the server, the device and the in-app browser have
all failed to find a recipe, so a link goes to archive.org only when nothing else worked. The client asks the server
(`recipe_archive`, signed in, counted with `recipe_fetch` under the public-accounts hourly cap); the server asks
`archive.org/wayback/available?url=<link>`, takes only the 14-digit timestamp of an archived 200 from the answer,
and fetches `web.archive.org/web/<timestamp>id_/<link>` (the page as archived, no toolbar), both through the guarded
`fetch_url` with the recipe options and a `hosts` list that refuses any hop off `archive.org` / `web.archive.org`.
The editor then says the recipe came from the Internet Archive's copy, with that copy's date, and that it may be
older than the page. A link that is not a public page's is answered "no copy" without any request, so it never
reaches archive.org: a private or `localhost` address, a local-network name (`router.lan`, `nas.local`, `.internal`,
`.home.arpa`, a one-word host), a name that resolves to any private address, and a link with a credential in its
query (`token=`, `access_token=`, `sig=`...). A name that no longer resolves is asked about: a site that has gone is
what the archive is for. One link is one import against the hourly limit: `recipe_fetch` leaves a receipt for that
link, and its archive step spends it instead of a second import.

Measured from this Mac on 2026-11-29 (`archive.php`, `archive-analyse.mjs`), one link at a time:

| | links |
|---|---:|
| archive has a copy | 61 of 75 |
| the copy reads as a recipe | 60 of 75 (median 1.3 s a link, both requests) |
| of the 20 links the host's fetch fails in the per-link table (the web build's only other reader) | **16 rescued**: People Inc ×10, cookieandkate, maangchi, chefkoch, 101cookbooks, thecountrycook, food52; not: thekitchn, bigoven, medium (no copy), substack (no recipe) |
| of the 2 links every live reader fails | 0 |

Copies dated from 2023-09-11 to 2026-11-28; the oldest rescued is thespruceeats' (2023). So the web build reads
about 72 of 75 with the archive behind the server, where it read 56; phones and MindSuite Desktop stay at 73.

### MindSuite Desktop's reader (after the desktop fold)

CalMind's and MealMind's Tauri shells shipped their farewell releases (CalMind 2.9.0, MealMind 2.6.0), so the
desktop reader moved into MindSuite Desktop (Electron): `Desktop/pagereader.cjs`, reached from the hosted MealMind
through `Desktop/mealmind-preload.cjs` (`window.mindsuiteDesktop.readPage`; not `__TAURI__`, which MealMind reads as
the standalone shell). The Tauri `pagereader.rs` and `read_page` are gone. Measured over the corpus with
`reader-run.cjs` (Chromium 44, hidden):

| pass | read | what changed |
|---|---:|---|
| 1 | 71 | first build; smittenkitchen and food52 timed out (the window answered nothing) |
| 2 | 72 | a window silent from the start is replaced once; minimalistbaker timed out (silent after a first answer) |
| 3 | **73** | a window silent for 7 s in a row is replaced once; median 0.9 s a link, 90th percentile 4.3 s, slowest 11 s |

Isolation: one hidden, unfocusable window per read, destroyed after it; an in-memory session (`mindsuite-pagereader`,
no `persist:`) shared with no app and cleared before and after every read; sandboxed renderer, context isolation, no
preload, no Node, no `<webview>`, no dialogs, no devtools; http(s) to public hosts only at the start, on every
navigation and redirect in every frame and on every request (loopback, private, link-local and `localhost` refused);
local-network names (`router.lan`, `nas.local`, `.internal`, `.home.arpa`, a one-word host) refused by name, every
other name looked up (`session.resolveHost`) before its request goes and refused if any answer is private, and each
response's own address checked before the page sees it (DNS rebinding ends the read); no proxy, and WebRTC limited to
proxied UDP (none), since its traffic never passes the request filter; no popups, downloads, permissions, client
certificates or HTTP sign-in; audio muted; one read at a time, the next waiting for the cancelled one's clean-up so
it never clears the new read's session; cancelled when the recipe editor closes (`cancelRead`) or MealMind's view
closes; only MealMind's own main frame on its own address is answered. Tested with fakes
(`Desktop/test/pagereader.test.cjs`, in the root preflight) and in real Electron against a loopback server
(`npm --prefix Desktop run test:pagereader`).

### The in-app browser reader

Measured on 2026-11-29 from this Mac with the Tauri desktop shell's debug run (WKWebView; that shell is since retired, and MindSuite Desktop's reader is measured above), four passes over the 75 links:

| pass | read | what changed |
|---|---:|---|
| 1 | 69 | first build; 4 links timed out with the page loaded |
| 2 | 67 | snapshot asked three times instead of once; 7 timeouts, different links |
| 3 | 68 | App Nap held off during a read; 5 timeouts, different links again |
| 4 | **73** | a window that answers no evaluation for 7 s is replaced once: 0 timeouts |

The timeouts were not the sites: the debug log showed the window answering nothing at all (no URL, no state) for the
whole 25 s, about one window in fifteen, and the same link read at once in the next window. The phone's WebView is
`react-native-webview`; it was not measured on a phone or a simulator here (the iOS project generated and its pods
installed, with `react-native-webview` 13.16.1 in them, but the disk had too little room left for a simulator
build). Its page scripts are the same file, and the in-page part of the logic is the same expressions.

Isolation, on every platform: one private (incognito) browser per read, removed after it (and when the screen
goes); http(s) only at the start and on every navigation, in every frame; nothing handed to the operating system
(`originWhitelist` is `['*']` so react-native-webview never calls `Linking.openURL` for a page-chosen `tel:`,
`itms-apps:` or app link, and `readerMayLoad` refuses them; tested against the library's own handler); no new
windows, downloads, file access or location; no sound (the phone's `mediaPlaybackRequiresUserAction`, the desktop window's audio
muted); on the desktop the reader's window has no preload and no bridge at all (MindSuite Desktop, above). Cookies:
iOS and the desktop give each read a store of its own. **Android's WebView cookie jar is process-wide**: `incognito` clears all of it and the page's cookies sit
in it during the read; MealMind keeps no WebView sign-in, so nothing of its own is lost. The device reader sends
and keeps no cookies (`credentials: 'omit'`). A page that wants a person to confirm something (a CAPTCHA) is not
solved: the reader reports it and Paste text opens. A recipe page that only carries a check WIDGET (a Turnstile
box on its comment form, Cloudflare's `challenge-platform` script) is the page: recipe markup is looked for first,
and a snapshot with a recipe in it is always the answer.

No server-side bot-detection evasion was tried or built: no TLS impersonation, no proxies, no challenge solving.

## Per link

host v0 = production host, shipped code; host v7 = production host, this branch's fetch and parser; Mac v0 =
this Mac, shipped code; device = URLSession on this Mac, this branch's parser.

| link | host v0 | host v7 | Mac v0 | device | recipe read |
|---|---|---|---|---|---|
| [allrecipes-cookies](https://www.allrecipes.com/recipe/10813/best-chocolate-chip-cookies/) | People Inc 402 | People Inc 402 | ok | ok | Best Chocolate Chip Cookies 11/9 |
| [allrecipes-meatloaf](https://www.allrecipes.com/recipe/16354/easy-meatloaf/) | People Inc 402 | People Inc 402 | ok | ok | Easy Meatloaf 9/5 |
| [nyt-cookies](https://cooking.nytimes.com/recipes/1015819-chocolate-chip-cookies) | ok | ok | ok | ok | Best Chocolate Chip Cookies 11/4 |
| [seriouseats-cookies](https://www.seriouseats.com/the-food-lab-best-chocolate-chip-cookie-recipe) | People Inc 402 | People Inc 402 | ok | ok | The Food Lab’s Chocolate Chip Cookies 11/6 |
| [bbcgoodfood-scones](https://www.bbcgoodfood.com/recipes/classic-scones-jam-clotted-cream) | ok | ok | ok | ok | Classic scones with jam & clotted cream 9/6 |
| [bbcgoodfood-cake](https://www.bbcgoodfood.com/recipes/easy-chocolate-cake) | ok | ok | ok | ok | Easy chocolate cake 16/11 |
| [foodnetwork-chicken](https://www.foodnetwork.com/recipes/ina-garten/perfect-roast-chicken-recipe-1940592) | 403 other | ok | 403 other | ok | Perfect Roast Chicken 11/3 |
| [epicurious-mousse](https://www.epicurious.com/recipes/food/views/ba-syn-2-ingredient-chocolate-mousse) | ok | ok | ok | ok | 2-Ingredient Chocolate Mousse 4/3 |
| [bonappetit-cookies](https://www.bonappetit.com/recipe/bas-best-chocolate-chip-cookies) | ok | ok | ok | ok | BA’s Best Chocolate Chip Cookies 10/4 |
| [kingarthur-cookies](https://www.kingarthurbaking.com/recipes/classic-chocolate-chip-cookies-recipe) | ok | ok | ok | ok | Classic Chocolate Chip Cookies 12/13 |
| [smittenkitchen-cake](https://smittenkitchen.com/2009/11/gingerbread-apple-upside-down-cake/) | no recipe: microdata itemprop=recipeIngredient | ok | no recipe: microdata itemprop=recipeIngredient | ok | Gingerbread Apple Upside-Down Cake 17/7 |
| [budgetbytes-pasta](https://www.budgetbytes.com/one-pot-creamy-cajun-chicken-pasta/) | ok | ok | ok | ok | One Pot Cajun Chicken Pasta 17/9 |
| [simplyrecipes-guac](https://www.simplyrecipes.com/recipes/perfect_guacamole/) | People Inc 402 | People Inc 402 | ok | ok | How to Make the Best Guacamole 10/5 |
| [delish-tilapia](https://www.delish.com/cooking/recipe-ideas/a19665918/oven-baked-tilapia-recipe/) | ok | ok | ok | ok | Baked Tilapia 9/3 |
| [tasty-cookies](https://tasty.co/recipe/the-best-chewy-chocolate-chip-cookies) | ok | ok | ok | ok | The Best Chewy Chocolate Chip Cookies Recipe by  10/9 |
| [thekitchn-cheesecake](https://www.thekitchn.com/cinnamon-roll-cheesecake-recipe-23847065) | ok | PerimeterX | ok | ok | Cinnamon Roll Cheesecake 22/28 |
| [food52-pumpkinpie](https://food52.com/recipes/90648-milk-bar-pumpkin-pie) | Vercel challenge | Vercel challenge | Vercel challenge | Vercel challenge |  |
| [bbcfood-cake](https://www.bbc.co.uk/food/recipes/easy_chocolate_cake_31070) | ok | ok | ok | ok | Easy chocolate cake 12/9 |
| [jamieoliver-tikka](https://www.jamieoliver.com/recipes/chicken/chicken-tikka-masala/) | ok | ok | ok | ok | Chicken tikka masala 25/10 |
| [recipetineats-butterchicken](https://www.recipetineats.com/butter-chicken/) | ok | ok | ok | ok | Butter Chicken 17/7 |
| [minimalistbaker-soup](https://minimalistbaker.com/cozy-curry-noodle-soup-thai-inspired/) | ok | ok | ok | ok | Cozy Curry Noodle Soup (Thai-Inspired) 18/8 |
| [cookieandkate-lentil](https://cookieandkate.com/best-lentil-soup-recipe/) | Cloudflare challenge | Cloudflare challenge | Cloudflare challenge | ok | Best Lentil Soup 16/7 |
| [halfbaked-crostini](https://www.halfbakedharvest.com/beef-tenderloin-crostini/) | ok | ok | ok | ok | Beef Tenderloin Crostini with Parmesan Wine Crea 15/1 |
| [pinchofyum-cookies](https://pinchofyum.com/the-best-soft-chocolate-chip-cookies) | ok | ok | ok | ok | The Best Soft Chocolate Chip Cookies 9/5 |
| [loveandlemons-hummus](https://www.loveandlemons.com/hummus-recipe/) | no recipe: JSON-LD missed (unquoted type= or deeper node) | ok | no recipe: JSON-LD missed (unquoted type= or deeper node) | ok | BEST Hummus 9/2 |
| [sallys-cookies](https://sallysbakingaddiction.com/chewy-chocolate-chip-cookies/) | ok | ok | ok | ok | Chewy Chocolate Chip Cookies 10/7 |
| [atk-cookies](https://www.americastestkitchen.com/recipes/9431-perfect-chocolate-chip-cookies) | ok | ok | ok | ok | Lemon-Poached Halibut with Roasted Fingerling Po 8/3 |
| [cooksillustrated-cookies](https://www.cooksillustrated.com/recipes/6815-perfect-chocolate-chip-cookies) | ok | ok | ok | ok | Parmesan-Rosemary Potato Tots 8/4 |
| [eatingwell-soup](https://www.eatingwell.com/recipe/280997/vegetable-barley-soup/) | People Inc 402 | People Inc 402 | ok | ok | Vegetable Barley Soup 16/2 |
| [bettycrocker-cookies](https://www.bettycrocker.com/recipes/homemade-chocolate-chip-cookies/77c14e03-d8b0-4844-846d-f19304f61c57) | ok | ok | ok | ok | Homemade Chocolate Chip Cookies 10/7 |
| [tasteofhome-lasagna](https://www.tasteofhome.com/recipes/best-lasagna/) | ok | ok | ok | Cloudflare block | Best Lasagna 18/5 |
| [weissman-biscuits](https://www.joshuaweissman.com/recipes/best-homemade-flaky-biscuits-ever) | no recipe: headed lists only | ok | no recipe: headed lists only | ok | The Best Flaky Biscuits Ever 14/10 |
| [justonecookbook-chicken](https://www.justonecookbook.com/butter-shoyu-chicken/) | ok | ok | ok | ok | Butter Shoyu Chicken 10/16 |
| [maangchi-jjigae](https://www.maangchi.com/recipe/kimchi-jjigae) | Cloudflare block | Cloudflare block | Cloudflare challenge | ok | Kimchi stew (Kimchi-jjigae) 10/6 |
| [indianhealthy-biryani](https://www.indianhealthyrecipes.com/chicken-biryani-recipe/) | ok | ok | ok | ok | Chicken Biryani Recipe 27/24 |
| [hebbars-paneer](https://hebbarskitchen.com/paneer-butter-masala-recipe/) | ok | ok | ok | ok | Paneer Butter Masala Recipe - Restaurant Style 26/15 |
| [vegrecipesofindia-cake](https://www.vegrecipesofindia.com/basic-eggless-chocolate-cake-recipe/) | ok | ok | ok | ok | Eggless Chocolate Cake Recipe (Soft & Moist) 13/36 |
| [chefkoch-linsen](https://www.chefkoch.de/rezepte/1890031307634949/Linsen-mit-Spaetzle.html) | 403 other | 403 other | 403 other | ok | Linsen mit Spätzle von dergert 19/8 |
| [marmiton-crepes](https://www.marmiton.org/recettes/recette_pate-a-crepes_12372.aspx) | ok | ok | ok | ok | La meilleure recette de pâte à crêpes 7/5 |
| [giallozafferano-carbonara](https://ricette.giallozafferano.it/Spaghetti-alla-Carbonara.html) | ok | ok | ok | ok | Spaghetti alla Carbonara 5/6 |
| [cookpad-bananabread](https://cookpad.com/eng/recipes/341837) | ok | ok | ok | no recipe: JS-only shell | Mike's Banana Bread French Toast 8/5 |
| [woksoflife-kungpao](https://thewoksoflife.com/kung-pao-chicken/) | ok | ok | ok | ok | Kung Pao Chicken Recipe - Chinese Restaurant Qua 20/7 |
| [skinnytaste-casserole](https://www.skinnytaste.com/bacon-spinach-breakfast-casserole/) | ok | ok | ok | ok | Bacon Spinach Breakfast Casserole with Gruyère 9/11 |
| [gimmesomeoven-beef](https://www.gimmesomeoven.com/beef-and-broccoli-recipe/) | ok | ok | ok | ok | Beef and Broccoli 18/7 |
| [inspiredtaste-hummus](https://www.inspiredtaste.net/15938/easy-and-smooth-hummus-recipe/) | no recipe: JSON-LD needs lenient JSON | ok | no recipe: JSON-LD needs lenient JSON | ok | Easy Hummus (Better than Store-Bought) 9/5 |
| [spendwithpennies-meatloaf](https://www.spendwithpennies.com/best-meatloaf-recipe/) | ok | ok | ok | ok | The Best Meatloaf Recipe 14/7 |
| [twopeas-guac](https://www.twopeasandtheirpod.com/best-guacamole/) | ok | ok | ok | ok | Best Guacamole 7/2 |
| [lebovitz-cake](https://www.davidlebovitz.com/buckwheat-chocolate-cake-recipe/) | ok | ok | ok | ok | Chocolate-Buckwheat Cake 9/5 |
| [pioneerwoman-cookies](https://www.thepioneerwoman.com/food-cooking/recipes/a11399/brown-sugar-oatmeal-cookies/) | ok | ok | ok | ok | Brown Sugar Oatmeal Cookies 8/5 |
| [foodcom-bananabread](https://www.food.com/recipe/best-banana-bread-2886) | ok | ok | ok | ok | Best Banana Bread 8/10 |
| [bigoven-chowder](https://www.bigoven.com/recipe/chocolate-chip-cookies/157928) | Cloudflare challenge | Cloudflare challenge | Cloudflare challenge | ok | Easy Corn Chowder 6/1 |
| [guardian-potatosalad](https://www.theguardian.com/food/2025/may/11/how-to-make-potato-salad-recipe-felicity-cloake) | ok | ok | ok | ok | Potato salad 14/19 |
| [joythebaker-pie](https://joythebaker.com/2018/11/sweet-potato-pie-recipe/) | ok | ok | ok | ok | Dad’s Sweet Potato Pie – 2 New Ways! 26/15 |
| [substack-roman-cake](https://alisoneroman.substack.com/p/buttered-oat-cake-with-summer-fruits) | no recipe: no recipe markup (prose only) | no recipe: no recipe markup (prose only) | no recipe: no recipe markup (prose only) | no recipe: no recipe markup (prose only) |  |
| [medium-orangechicken](https://medium.com/@muneebfreeline/orange-chicken-recipe-how-to-make-perfectly-crispy-chicken-at-home-1da59222c4f6) | Cloudflare challenge | Cloudflare challenge | Cloudflare challenge | no recipe: no recipe markup (prose only) |  |
| [101cookbooks-frittata](https://www.101cookbooks.com/sheet-pan-frittata/) | Cloudflare challenge | Cloudflare challenge | ok | ok | Sheet Pan Frittata 9/4 |
| [cbh-allrecipes](https://www.allrecipes.com/recipe/33129/corned-beef-hash/) | People Inc 402 | People Inc 402 | 403 other | ok | Corned Beef Hash 4/3 |
| [cbh-allrecipes-chefjohn](https://www.allrecipes.com/recipe/236602/chef-johns-corned-beef-hash/) | People Inc 402 | People Inc 402 | ok | ok | Chef John's Corned Beef Hash 7/4 |
| [cbh-simplyrecipes](https://www.simplyrecipes.com/recipes/corned_beef_hash/) | People Inc 402 | People Inc 402 | ok | ok | Corned Beef Hash 6/4 |
| [cbh-seriouseats](https://www.seriouseats.com/corned-beef-hash-recipe-5509275) | People Inc 402 | People Inc 402 | ok | ok | Corned Beef Hash 10/6 |
| [cbh-foodnetwork](https://www.foodnetwork.com/recipes/corned-beef-hash-recipe-2103490) | 403 other | ok | 403 other | ok | Corned Beef Hash 9/3 |
| [cbh-foodnetwork-ree](https://www.foodnetwork.com/recipes/ree-drummond/corned-beef-hash-11968643) | 403 other | ok | 403 other | ok | Corned Beef Hash 12/4 |
| [cbh-tasteofhome](https://www.tasteofhome.com/recipes/easy-corned-beef-hash/) | ok | ok | ok | Cloudflare block | Corned Beef Hash 9/4 |
| [cbh-atk](https://www.americastestkitchen.com/recipes/8731-corned-beef-hash) | ok | ok | ok | ok | Corned Beef Hash 8/2 |
| [cbh-tastingtable](https://www.tastingtable.com/687152/corned-beef-hash-recipe-breakast-hash-recipe/) | ok | ok | ok | ok | How to Make Corned Beef Hash for Breakfast / Tas 9/4 |
| [cbh-pbs](https://www.pbs.org/food/recipes/corned-beef-hash) | ok | ok | ok | ok | Corned Beef Hash 6/0 |
| [cbh-budgetbytes](https://www.budgetbytes.com/corned-beef-hash/) | ok | ok | ok | ok | Corned Beef Hash Recipe 9/7 |
| [cbh-spendwithpennies](https://www.spendwithpennies.com/corned-beef-hash/) | ok | ok | ok | ok | Corned Beef Hash 9/7 |
| [cbh-sipandfeast](https://www.sipandfeast.com/corned-beef-hash/) | ok | ok | ok | ok | Corned Beef Hash 7/3 |
| [cbh-countrycook](https://www.thecountrycook.net/corned-beef-hash/) | Cloudflare challenge | Cloudflare challenge | ok | ok | Corned Beef Hash (+Video) 8/6 |
| [cbh-willcookforsmiles](https://www.willcookforsmiles.com/corned-beef-hash/) | ok | ok | ok | ok | Easy Corned Beef Hash Recipe 9/10 |
| [cbh-heinens](https://www.heinens.com/recipes/classic-corned-beef-hash/) | no recipe: microdata itemprop=recipeIngredient | ok | no recipe: microdata itemprop=recipeIngredient | ok | Classic Corned Beef Hash 7/4 |
| [cbh-chilipeppermadness](https://www.chilipeppermadness.com/chili-pepper-recipes/beef/corned-beef-hash-madness-style) | ok | ok | ok | ok | Homemade Corned Beef Hash Recipe 9/4 |
| [cbh-viewfromgreatisland](https://theviewfromgreatisland.com/corned-beef-hash/) | ok | ok | ok | ok | Corned Beef Hash 7/4 |
| [cbh-spruceeats](https://www.thespruceeats.com/homemade-corned-beef-hash-recipe-995316) | People Inc 402 | People Inc 402 | 403 other | ok | Homemade Corned Beef Hash 7/7 |

## Review fixes, re-measured (2026-11-29, evening)

| what | change |
|---|---|
| hidden WebView and OS links | `originWhitelist={['*']}`: react-native-webview 13.16.1 checks the whitelist before `onShouldStartLoadWithRequest` and passes anything that fails it to `Linking.openURL`, so a page could open the App Store, the dialler or another app from the invisible view |
| check pages | recipe markup is tested before challenge markup; `isCheckPage` is the interstitial's title or form ids only; a snapshot with a recipe always settles the read (phone and desktop) |
| device reader | refuses a non-page `Content-Type` or an over-cap `Content-Length` before reading the body; `credentials: 'omit'` |
| server fetch | resolves A **and AAAA**, refuses any private answer (IPv4-mapped, NAT64, `fc00::/7`, `fe80::/10` included), then **pins** curl to exactly those addresses (`CURLOPT_RESOLVE`), so a second lookup cannot rebind; http(s) only at the transport; no environment proxy. Calendar requests unchanged (no Accept, no compression) and now tested |
| survey | the Chrome-impersonating variants (v3, v4) removed; survey fetches use the app's guarded curl options, so the size cap counts decoded bytes |
| phone reader jobs | one read at a time (a second import tap is ignored; a second read cancels the first cleanly), and leaving the screen settles the read at once |
| desktop reader | media muted in every frame; `tauri >= 2.12.7` |
| parser | a microdata recipe is read inside its own element (no related-recipe merge); its name skips nested scopes (author, nutrition); a headed method stops at page furniture or 40 lines |

Re-measured after them: host, shipped code 48; host, this branch 56; this Mac's URLSession (now cookie-free, like
the app) 69, server then device 72; in-app browser 73 (median 0.59 s a link, 90th percentile 1.17 s, slowest
7.7 s), server then device then browser 73. The parser change altered no result over the 300 bodies saved in these
runs (host v0 and v7, URLSession, browser).

## Re-running it

```
cd MealMind/tools/recipe-url-survey
sh run-local.sh /tmp/rs-mac                    # v0, v1, v2, v5, v6, v7 with fetch.php, then ns with urlsession.swift
node analyse.mjs /tmp/rs-mac --md              # tables; --parser <recipe.ts> measures another parser
```

The in-app browser reader, MindSuite Desktop's own code in a hidden Electron (needs `npm ci` in `Desktop/`; run it
under the heavy lock):

```
cd MealMind/tools/recipe-url-survey
node reader-setup.mjs /tmp/pr                  # the page scripts from app/src/pagereader.ts, and the links
node reader-run.cjs /tmp/pr                    # Desktop/pagereader.cjs over every link
node reader-analyse.mjs /tmp/pr [/tmp/rs-host] # recipes read, beside a host run's v7
```

The Internet Archive fallback (sends every corpus link to archive.org; one at a time):

```
php archive.php ../../../CalMind/server/lib/fetchurl.php corpus.json /tmp/ra > /tmp/ra/archive.jsonl
node archive-analyse.mjs /tmp/ra --failed <ids the live readers failed, comma separated>
```

The host run is the same `fetch.php` and `corpus.json` copied to a scratch folder under `/home/tmp` and run with
the deployed `fetchurl.php` (`php fetch.php /home/protected/calmind-prod/lib/fetchurl.php corpus.json out v0`;
`v7` needs this branch's `fetchurl.php` beside it), then the folder copied back for `analyse.mjs` and removed from the
host. It only fetches public pages. `recipe_fetch` keeps no log of the links people import (`usage.log` records
actions, never content, and `recipe_fetch` is not among them), so the corpus could not include past failures.

## Decisions for the owner

- **Ship it** with the next MealMind/CalMind release. The server half (fetchurl.php, parser) goes out with the web
  deploy; the in-app browser needs the native builds: iOS and Android carry a new native module
  (`react-native-webview` 13.16.1), and `tools/build-platforms.sh --ios` now refreshes a generated workspace's pods
  when it lacks it, since a reused workspace would otherwise build without it. The desktop reader ships with
  MindSuite Desktop (`pagereader.cjs`, `mealmind-preload.cjs`): its next release, with a MealMind web export of this
  branch staged into it. The server half adds `recipe_archive`.
- **Measured today from the production host:** shipped fetch and parser 48 of 75; this branch's 56 (+8: compression
  for foodnetwork ×3, five parser fixes; thekitchn served the host again today). With the phone's own fetch and the
  in-app browser after it: 73. Re-run after the review fixes (below), same day: 48 / 56 / 72 / 73, unchanged.
- **CalMind's own recipe editor** is a separate copy (`CalMind/apps/app/src/screens/RecipeEditor.tsx`). It gets the
  server and parser gains; the device reader, the in-app browser and Paste text are MealMind's until copied up
  (MindSuite Desktop's reader answers MealMind's view only; CalMind's would need its own preload).
- **Android** uses OkHttp and Android System WebView; neither was measured here.
- **Share to MealMind** from the browser the recipe is open in: not built. With the in-app browser at 73 of 75 and
  Paste text covering the two posts without markup, no link in the corpus needs it. The work, if wanted: iOS, a
  share-extension target Expo 57 does not generate (a config plugin or a hand-kept target, an App Group to hand the
  URL or page to the app, its own bundle id, signing and buildNumber in the lane), with a JavaScript preprocessing
  file that returns the page's JSON-LD; Android, a `SEND` `text/plain` intent filter plus a small native module to read
  `EXTRA_TEXT` and open the recipe editor on it.
- **Internet Archive as a fallback**: approved 2026-11-29 and built as the last step (above): +16 on the web build,
  +0 on phones and desktop. It sends a link to archive.org only after every other reader failed.
