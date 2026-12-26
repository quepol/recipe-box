# Recipe Box

Screenshot a recipe → tap **Share → Recipe Box** → it shows up, cleaned up, in the recipe box. Links to recipe pages work too.

It is a private recipe box for one household: a home-screen web app on an iPhone, running on Cloudflare (one Worker, no servers to look after). A Claude model reads the recipes; everything else (grouping, tags, search, sources) is worked out in the browser from what it stored.

**This README has three parts:**

1. [Using the app](#1-using-the-app): what it does, from her side.
2. [Setting it up](#2-setting-it-up): deploy to Cloudflare, put it on the phone, build the Shortcut.
3. [Developing it](#3-developing-it): running it locally, how the code is laid out, and what to know before changing things.

---

# 1. Using the app

## Getting recipes in

- **Screenshots.** Take a screenshot, tap the thumbnail, **Share → Recipe Box**. A Claude vision model reads it (long scrolling screenshots are sliced so the text stays readable) and turns it into title, ingredients, method, notes and source. A few seconds later the card changes from "Reading…" to the recipe. The original screenshot is kept on every recipe, so nothing is lost if the reader got something wrong.
- **Several screenshots, one recipe.** **+ Add** (top right) imports from her camera roll. Pick two to ten at once and it asks *"Are they parts of one recipe?"*; Yes makes one recipe from all of them (any order), and the recipe page keeps every original. More than ten are treated as a batch of separate recipes. The API does the same: a multipart `POST /api/recipes` with several files is one recipe (max 10).
- **Links.** **+ Add → From a link**, or share a web page from Safari. The server fetches the page, uses the recipe data the site embeds (schema.org JSON-LD) or else the page text, and has Claude tidy and tag it, so it costs a small text call, not an image call. It appears as a "Reading…" card with the page's photo as the thumbnail when it has one. Instagram, TikTok, Facebook, YouTube and Pinterest links are refused up front (they can't be fetched); sites that block bots or sit behind a paywall fail with "take a screenshot instead". The same link is never added twice. Code: `src/link.js`. A recipe card's own Notes box is copied word for word.
- **Duplicates.** Duplicate screenshots are ignored. When a recipe finishes reading, `src/dupes.js` compares it with the others (plain text, no AI): same title plus mostly the same ingredients, or nearly identical ingredients under a different title. A match shows a **Possible duplicate** pill and an **Already in your box?** sheet: *Keep this one* on either card, or *Keep both*. **Look closer** compares the two, flipping with the buttons or a sideways swipe (the recipe text for link recipes, the screenshots for screenshots). Existing recipes are checked once at startup (pill only, no pop-up). Deleting has a 6-second Undo.
- **Things that aren't recipes** show a plain-English message with **Try again / Delete**.
- **Cut-off recipes.** If the reader thinks part of a recipe is missing, a banner says so (for link recipes: "Part of this recipe may be missing. Open the original page to check."). A small ✕ dismisses it and the dismissal survives re-reads.

## Finding recipes

- **The home screen is the recipe box:** category tiles with counts: Favourites, High-protein, then Dinner (Chicken & turkey, Beef pork & fish, Tofu & plant-based, Soups & stews, Pasta & rice, More dinners), Sweets, and everything else. The groups are worked out in the browser from what the reader stored (see `public/groups.js`, easy to tune; no re-reading needed). Groups with fewer than 3 recipes hide their tile.
- **Tonight?** (above the tiles) suggests three dinners for how much time she has. It favours recipes she has never made, then the ones she hasn't made in longest, and changes daily.
- **Search** looks inside ingredients, not just titles. It matches whole words ("ice" no longer finds "juice"), puts title matches first, then tags, then ingredients, and "quotes" ask for exact words together (`public/search.js`).
- **Filter.** The filter button opens a sheet (How long, Cooking, Dietary, Season; only what she actually has appears), and the list shows what is switched on as removable chips. **Made it** appears on any list or search that includes something made.
- **Browse by: Tags | Sources**, under the tiles. Both are lists with counts; tap one to see its recipes.
- **Favourites.** A heart saves a recipe to **Favourites**, which also holds everything marked **I made this** (hearts first). Cards show one mark: a ✓ if it has been made (even when it is also a favourite), else a heart, else an empty heart to tap.
- **Recent** holds the last 10 recipes opened on that phone.

## Tags

- **Tags are automatic.** Each recipe is filed under a meal (Dinner, Breakfast, Sweets, Sides & snacks, Drinks), a main ingredient, a time, and occasions (Holiday, Cold-weather, Summer). Dietary tags (Gluten-free, Lactose-free, Dairy-free, Vegetarian, Vegan, Nut-free, Egg-free) are added **only when the screenshot itself says so**, never guessed from the ingredients.
- **Tags on a recipe are links.** Tapping one lists everything with that tag. The recipe page lists every tag it falls under, not just its own (a gin cocktail also shows Gin and Cocktail).
- **How a tag finds recipes** (`public/tags.js`): the reader writes the main ingredient freely, so a tag matches at either end of it ("Chicken" and "Soup" both find "Chicken soup"; plurals and capitals are folded), through a short alias list and an exceptions list, and also when the dish's name in the title ends with it (a "Cucumber Tuna Salad" is a Salad even though its main ingredient is Tuna). The dish's name is the title up to "with", "in", a comma, a dash or a bracket.
- **Dish type** (Tags page): Salad, Bowl, Soup, Pancakes, Bars and so on. The words are `DISH_TYPES` in `public/tags.js`; a type appears once two recipes fit it, whatever the main ingredient says. Add a word to the list and it is picked up everywhere.
- **Browse by tag** (`#/tags`) lists every tag with its count, which matches what the tag's own page shows.
- In edit mode any tag can be changed on the recipe page (**Tags → Change**), and a hand-fixed tag survives a re-read.

## Sources

- **Where it came from.** The reader notes a source for each recipe (website, account or author, if visible); for links it falls back to the site's name. `public/sources.js` tidies these into one source per recipe, either an Instagram account (`@name`) or a website/publication. Spelling variants merge ("NYT Cooking" and "Alison Roman, NYT Cooking"), and credits such as "recipe from @someone" are ignored in favour of the account that appears. Nothing is stored or re-read; the short alias lists at the top of that file take any pairs the rules miss.
- **Browse by source** (`#/sources`): *Websites & publications*, then *Instagram* (**All of Instagram**, **Instagram, no account noted**, and accounts), then **No source noted**. Sources with one recipe fold away. Tap one to see its recipes.
- **On a recipe**, a quiet **From …** line under the description opens a small sheet: where it came from, **Open the original page** for link recipes, the reader's original wording when it differs from the tidied name, and **See all N recipes from …** when there are two or more.
- **NYT Cooking screenshots** get **Find on NYT Cooking ↗** in that sheet, which opens a search for the recipe's title (a screenshot has no web address). The one-line `SEARCH` table in `public/sources.js` is where more publishers could go.

## On a recipe

- Ingredients and steps are tap-to-tick, and the ticks are remembered on the phone for 12 hours, or until **I made this**. The screen stays awake while cooking.
- **I made this**, at the end of a recipe, feeds Tonight? and Favourites (tap again to take it back). Ticking things off a recipe already made quietly records that it was cooked that day.
- **Edit title** renames a recipe (the new title survives re-reads). **Copy list** puts the ingredients on the clipboard, ready to paste into Notes.
- Every page but the home screen has **Back** and **Home** at the top.

## Edit mode

**Settings** (at the bottom of the home screen) turns edit mode on; it is off by default and remembered per phone. It hides tools to keep things simple; it is not a lock.

- **Edit recipe**: ingredients, method, notes, source, servings, times, main ingredient.
- **Read again** (bottom of a recipe) reads the original page or screenshot again and shows the result next to what is saved. Flip between them with the buttons or a sideways swipe. Nothing changes until **Use new reading**; hand edits stay.
- **Tags → Change** on a recipe.
- **Rename or merge** on a source's page. Future imports of the old spelling follow, it can be undone, and recipes are not rewritten.
- A field changed by hand is kept through re-reads, and **Revert to original** puts back what was read.
- **Needs attention** (home screen and Settings) lists failed reads, possible duplicates, possibly incomplete recipes, and sources that look alike. Two things with nothing to go on are left out of the count and folded away at the bottom: cut-off screenshots from social media (or with no source), and recipes with no source.

## On the phone

- **A home-screen web app.** Text follows the iPhone's **Larger Text** setting.
- **Opens from the phone.** The app, the recipe list, thumbnails and any recipe she has opened are saved on the device, shown straight away and updated in the background. A newly deployed version is used from the next launch, or at once with **Refresh** (at the foot of the home screen). Changes still need a connection.
- **Light, Dark or Match iPhone** (**Settings → Appearance**, per phone; Light until changed). The sun/moon beside Settings at the foot of the home screen flips between Light and Dark.

## Backup and restore

**Automatic:** every Monday (09:17 UTC) the recipe text is saved to the R2 bucket `recipe-box-backups`, and the last 12 are kept. Screenshots are not included. **Settings → Backup and restore** (`/backup.html`) lists them, with **Download**, **Restore** and **Back up now**, and warns if a week has been missed.

**By hand:** on the same page. **Download backup** saves every recipe as a text file (no screenshots). **Choose backup file** restores one: recipes already in the box are left alone, missing ones are added back without their screenshots, and they are never re-read by the AI.

## Not built yet

- Backing up screenshots (the weekly copy is recipe text only).
- A shopping list, and a photo of the finished dish.
- Finding the exact NYT Cooking page when a screenshot is first read (idea parked in issue #41; today it is a search link).
- Links from Instagram, TikTok and Facebook can't be read (the apps don't allow it); a screenshot is the way in.

---

# 2. Setting it up

## How it runs (Cloudflare, no servers)

One Worker serves the app and the API. One Durable Object (SQLite) stores recipes and images. Cloudflare Images does the resizing and slicing. Claude is called from a background alarm so a slow read is never cut off. Nothing to create by hand: the first deploy creates it all.

## Why "Share" and not fully automatic

iOS gives a web app no way to watch the photo library, and Shortcuts has no "when I take a screenshot" trigger. Sharing from the screenshot preview is the shortest path without a native app. (A native app could auto-import her Screenshots album, but needs Xcode and an Apple developer account.)

## Step 1: Deploy

**First, once:** in the Cloudflare dashboard open **R2 object storage** and switch it on (it asks for a payment card; the free allowance is far more than this uses). Backups are stored there, and the deploy fails without it.

**Easiest (no command line):** Cloudflare dashboard → **Workers & Pages → Create → Import a repository** → pick this repo → keep the default deploy command (`npx wrangler deploy`). Later pushes to the branch you chose redeploy automatically.

**Or from a terminal:** `npm install && npx wrangler login && npx wrangler deploy`

Then add two **secrets** (dashboard: your Worker → **Settings → Variables and Secrets → Add → type: Secret**; or `npx wrangler secret put NAME`):

| Secret | Value |
|---|---|
| `ANTHROPIC_API_KEY` | your Anthropic API key. It lives only on Cloudflare and never reaches the phone. |
| `APP_KEY` | a long random password, e.g. `openssl rand -hex 24`. This locks the app. |

Set a monthly spend limit on the Anthropic key in the Anthropic console. Reading costs roughly a cent or two per recipe.

Your address is `https://recipe-box.<your-account>.workers.dev` (shown after deploy).

## Step 2: Put it on her phone (2 minutes)

1. On her iPhone, open Safari and go to `https://YOUR-WORKER-URL/?key=YOUR_APP_KEY`.
2. Share → **Add to Home Screen**. The key is baked into the icon, so she never types a password.

To lock out a leaked link: change `APP_KEY`, re-add the icon, and update the Shortcut header.

## Step 3: Build the Shortcut (3 minutes, on her phone)

Shortcuts app → **+** → name it **Recipe Box**.

1. Tap ⓘ → turn on **Show in Share Sheet** → accepted types: **Images** only.
2. Add **Get Contents of URL**:
   - URL: `https://YOUR-WORKER-URL/api/recipes`
   - **Show More** → Method: **POST**
   - Headers: `x-key` = `YOUR_APP_KEY`
   - Request Body: **File** → File: **Shortcut Input**
3. Add **Show Notification** → "Added to Recipe Box ✓"

To use: take a screenshot → tap the thumbnail in the corner → tap **Share** → tap **Recipe Box**.

Tip: in the share sheet, **Edit Actions…** lets her pin Recipe Box to the top.

### Sharing links from the same Shortcut

The server treats a short piece of text containing a web address, sent to the same `/api/recipes` address, as a link to a recipe page (pictures work as before). To let the existing Shortcut share links:

1. Tap ⓘ → accepted types: add **URLs** (keep **Images**). Safari's Share sheet then offers Recipe Box on recipe pages.
2. Nothing else has to change: the **Get Contents of URL** step already sends **Shortcut Input** as the body.
3. Optional, so it doesn't say "Added ✓" when a link was refused (Instagram, TikTok and Facebook can't be read): after Get Contents of URL add **Get Dictionary Value** (key `message`, from the previous result; it carries both errors and "That one is already in your box."), then **If** it has any value → **Show Notification** with that value; **Otherwise** → **Show Notification** "Added to Recipe Box ✓".

Safari may send the page itself instead of its address (a saved-page file). That is fine: the server reads the recipe straight from the page content, with no fetch, so it also works for sites that block the server. Recipes added this way keep the page's canonical address when it has one.

If a shared link does not arrive, replace the body with a **Form**: one **Text** field named `text` whose value is **Shortcut Input**. The server reads a link from any text field.

## Free-plan notes (read if something fails)

Built to fit Cloudflare's free tier, but not yet proven there. Things to watch in the first week:

- **CPU limit:** the free plan allows about 10 ms of CPU per request. Waiting on Claude doesn't count, but if `npx wrangler tail` shows `Exceeded CPU`, **Workers Paid ($5/month)** fixes it.
- **Image slicing:** long screenshots are cut up with the Images `trim` transform. Local `wrangler dev` ignores `trim`, so this is unverified until it runs on Cloudflare. `wrangler tail` prints `reading <id>: N slice(s), sizes…` for each recipe. For a tall screenshot you should see several slices of *different* sizes.
- **Images quota:** the free allowance for transformations is limited per month (a few thousand). A recipe uses roughly 2 to 10 depending on length.

---

# 3. Developing it

## Run it locally

```
npm install
cp .dev.vars.example .dev.vars   # fake reader, no API key needed
npm run dev                      # http://localhost:8787/?key=devkey123456789
npm test                         # boots the Worker, runs upload/read/retry/dedupe/auth tests, plus the browser-side rules
```

`RECIPE_MODEL` (a plain variable) overrides the model (default `claude-sonnet-5-5`). With the fake reader (`MOCK_AI=1`) each upload becomes one of six sample recipes, so a dev box has variety to filter and search.

Cloudflare deploys `main` automatically, so a merge is a release.

## How the code is laid out

There is no build step: the front end is plain ES modules served from `public/`.

**Server (`src/`)**

| File | What it does |
|---|---|
| `worker.js` | Front door: checks the password, sends API and image requests to the Box and everything else to the static app. |
| `box.js` | The Durable Object: storage, the read queue, edits, duplicates, backups. |
| `reader.js` | Calls Claude to turn screenshot slices or page text into a recipe. |
| `images.js` | Resizing and slicing through the Images binding. |
| `link.js` | Reading a recipe from a web link. |
| `dupes.js` | Duplicate detection (plain text, no AI). |
| `edits.js` | Hand edits, locked against re-reads, with **Revert to original**. |
| `sourcenames.js` | Sources renamed or merged by hand. |
| `backups.js` | Weekly backups to R2. |

**App (`public/`)**

| File | What it does |
|---|---|
| `app.js`, `style.css`, `index.html` | The app itself. Hash routes: `#/in/…` (a category), `#/tag/…`, `#/source/…`, `#/tags`, `#/sources`, `#/tonight`, `#/<12 hex>` (a recipe). |
| `groups.js` | Home-screen tiles and their keyword rules. |
| `tags.js` | Tag vocabularies, main-ingredient matching, title tidying. |
| `search.js` | Search parsing and ranking. |
| `sources.js` | Turning free-text sources into one tidy source; the alias lists; the publisher search table. |
| `lookalike.js` | Suggests sources that are probably the same. |
| `editor.js`, `edittext.js` | The recipe editor (edit mode). |
| `store.js`, `sw.js` | Saving the app and recipes on the phone. If you add a file the app loads, list it in `FILES` in `sw.js`. |
| `theme.js` | Light/Dark. The dark colours are at the end of `style.css`; a new hard-coded colour there needs a dark partner. |
| `backup.html` | The backup and restore page. |

## Things to know before changing something

- **The browser does the grouping.** Tiles, tags, search and sources are computed from what the reader stored, so tuning a rule never needs a re-read.
- **Re-reading old recipes.** Recipes read before the reader learned something new are re-read once, automatically, the first time the Worker starts after an upgrade (about a cent or two each). If you add something to the reader, bump `SCHEMA` in `src/box.js` and old recipes pick it up the same way.
- **A recipe with a `url` counts as link-added** (`fromLink` in `src/link.js`): it affects the duplicate compare, the banner wording and the text view. Don't store a guessed address in `url`; use a separate field.
- **Titles.** The reader is told to give only the dish's name (no "(title not shown)" notes). Any such notes already stored are stripped when the app starts; titles a person edited are never touched (`tidyTitle` in `public/tags.js`).
- **Tests** use `node --test`; the list of files is in the `test` script in `package.json`, so add a new test file there. Some tests use real data: `test/fixtures/sources.txt` is the list of source names the box produced.
