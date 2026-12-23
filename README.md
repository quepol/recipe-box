# Recipe Box

Screenshot a recipe → tap **Share → Recipe Box** → it shows up, cleaned up, in the recipe box.

- A Claude vision model reads the screenshot (long scrolling screenshots are sliced so the text stays readable) and turns it into title, ingredients, method, notes and source.
- **Tags are automatic.** Each recipe is filed under a meal (Dinner, Breakfast, Sweets, Sides & snacks, Drinks), a main ingredient, a time, and occasions (Holiday, Cold-weather, Summer). Dietary tags (Gluten-free, Lactose-free, Dairy-free, Vegetarian, Vegan, Nut-free, Egg-free) are added **only when the screenshot itself says so**, never guessed from the ingredients. In edit mode, any tag can be changed on the recipe page (**Tags → Change**), and a hand-fixed tag survives a re-read.
- **Edit mode** (**Settings**, at the bottom of the home screen; off by default, remembered per phone). It adds **Edit recipe** (ingredients, method, notes, source, servings, times, main ingredient), **Tags → Change**, and on a source's page **Rename or merge** (future imports of the old spelling follow, and it can be undone; recipes are not rewritten). A field changed by hand is kept through re-reads, and **Revert to original** puts back what was read. **Needs attention** (on the home screen and in Settings) lists failed reads, possible duplicates, possibly incomplete recipes, and sources that look alike. Two things with nothing to go on are left out of the count and folded away at the bottom: cut-off screenshots from social media (or with no source), and recipes with no source. It hides tools to keep things simple; it is not a lock.
- **Light, Dark or Match iPhone** (**Settings → Appearance**, per phone; Light until changed). The sun/moon beside Settings at the foot of the home screen flips between Light and Dark. The dark colours are at the end of `public/style.css`; a new hard-coded colour there needs a dark partner.
- **The Recipe Box is the home screen**: category tiles with counts: Favourites, High-protein, then Dinner (Chicken & turkey, Beef pork & fish, Tofu & plant-based, Soups & stews, Pasta & rice, More dinners), Sweets, and everything else. The groups are worked out in the browser from what the reader stored (see `public/groups.js`, easy to tune; no re-reading needed). Groups with fewer than 3 recipes hide their tile, Tonight? above, and search that looks inside ingredients, not just titles. Search matches whole words ("ice" no longer finds "juice"), puts title matches first, then tags, then ingredients, and "quotes" ask for exact words together (`public/search.js`). A filter button opens a sheet (How long, Cooking, Dietary, Season; only what she actually has appears) and the list shows what is switched on as removable chips. A heart saves a recipe to **Favourites**, which also holds everything marked **I made this** (hearts first). Cards show one mark: a heart, else a ✓ for made, else an empty heart to tap. The filter sheet offers **Made it** on any list or search that includes something made. **Recent** holds the last 10 recipes opened on that phone. On a recipe, **Edit title** renames it (the new title survives re-reads) and **Copy list** puts the ingredients on the clipboard, ready to paste into Notes. **+ Add** (top right) imports screenshots from her camera roll. Pick two to ten at once and it asks *"Are they parts of one recipe?"*; Yes makes one recipe from all of them (any order), and the recipe page keeps every original. More than ten are treated as a batch of separate recipes. The API does the same: a multipart `POST /api/recipes` with several files is one recipe (max 10).
- **Tonight?** suggests three dinners for how much time she has. It favours recipes she has never made, then the ones she hasn't made in longest, and changes daily. **I made this**, at the end of a recipe, feeds it (tap again to take it back); ticking things off a recipe already made quietly records that it was cooked that day.
- A home-screen web app. Text follows the iPhone's **Larger Text** setting; ingredients and steps are tap-to-tick, and the ticks are remembered on the phone for 12 hours, or until **I made this**; every page but the home screen has **Back** and **Home** at the top; the screen stays awake while cooking.
- **Opens from the phone.** The app, the recipe list, thumbnails and any recipe she has opened are saved on the device (`public/sw.js`, `public/store.js`), shown straight away and updated in the background. A newly deployed version is used from the next launch, or at once with **Refresh**. Changes still need a connection. If you add a file the app loads, list it in `FILES` in `sw.js`.
- The original screenshot is kept on every recipe, so nothing is lost if the reader got something wrong.
- Duplicate screenshots are ignored. Anything that isn't a recipe shows a plain-English message with **Try again / Delete**.

## Why "Share" and not fully automatic

iOS gives a web app no way to watch the photo library, and Shortcuts has no "when I take a screenshot" trigger. Sharing from the screenshot preview is the shortest path without a native app. (A native app could auto-import her Screenshots album, but needs Xcode and an Apple developer account.)

## How it runs (Cloudflare, no servers)

One Worker serves the app and the API. One Durable Object (SQLite) stores recipes and images. Cloudflare Images does the resizing and slicing. Claude is called from a background alarm so a slow read is never cut off. Nothing to create by hand: the first deploy creates it all.

## 1. Deploy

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

## 2. Put it on her phone (2 minutes)

1. On her iPhone, open Safari and go to `https://YOUR-WORKER-URL/?key=YOUR_APP_KEY`.
2. Share → **Add to Home Screen**. The key is baked into the icon, so she never types a password.

To lock out a leaked link: change `APP_KEY`, re-add the icon, and update the Shortcut header.

## 3. Build the Shortcut (3 minutes, on her phone)

Shortcuts app → **+** → name it **Recipe Box**.

1. Tap ⓘ → turn on **Show in Share Sheet** → accepted types: **Images** only.
2. Add **Get Contents of URL**:
   - URL: `https://YOUR-WORKER-URL/api/recipes`
   - **Show More** → Method: **POST**
   - Headers: `x-key` = `YOUR_APP_KEY`
   - Request Body: **File** → File: **Shortcut Input**
3. Add **Show Notification** → "Added to Recipe Box ✓"

To use: take a screenshot → tap the thumbnail in the corner → tap **Share** → tap **Recipe Box**. A few seconds later the card turns from "Reading…" into the recipe.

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

## Develop

```
npm install
cp .dev.vars.example .dev.vars   # fake reader, no API key needed
npm run dev                      # http://localhost:8787/?key=devkey123456789
npm test                         # boots the Worker, runs upload/read/retry/dedupe/auth tests
```

`RECIPE_MODEL` (a plain variable) overrides the model (default `claude-sonnet-5-5`). With the fake reader (`MOCK_AI=1`) each upload becomes one of six sample recipes, so a dev box has variety to filter and search.

## Duplicate warning
When a recipe finishes reading, `src/dupes.js` compares it with the others (plain text, no AI): same title plus mostly the same ingredients, or nearly identical ingredients under a different title. A match shows a "Possible duplicate" pill and a sheet to delete the new one, keep both, or decide later. Existing recipes are checked once at startup (pill only, no pop-up). Deleting has a 6-second Undo.

## Adding from a link
In the app: **+ Add**, then **From a link**. The server fetches the page, uses the recipe data the site embeds (schema.org JSON-LD) or else the page text, and has Claude tidy and tag it, so it costs a small text call, not an image call. It shows up as a "Reading…" card like a screenshot, with the page's photo as the thumbnail when it has one. Instagram, TikTok, Facebook, YouTube and Pinterest links are refused up front (they can't be fetched); sites that block bots or sit behind a paywall fail with "take a screenshot instead". The same link is never added twice. Code: `src/link.js`.

## Backup and restore
**Automatic:** every Monday (09:17 UTC) the recipe text is saved to the R2 bucket `recipe-box-backups`, and the last 12 are kept. Screenshots are not included. **Settings → Backup and restore** (`/backup.html`) lists them, with **Download**, **Restore** and **Back up now**, and warns if a week has been missed.

**By hand:** on the same page. **Download backup** saves every recipe as a text file (no screenshots). **Choose backup file** restores one: recipes already in the box are left alone, missing ones are added back without their screenshots, and they are never re-read by the AI.

## Adding tags to an existing box

Recipes read before tags existed are re-read once, automatically, the first time the Worker starts after an upgrade (about a cent or two each). Nothing to do. If you add something new to the reader later, bump `SCHEMA` in `src/box.js` and old recipes will pick it up the same way.

## Not built yet (good next steps)

- Backing up screenshots (the weekly copy is recipe text only).
- A shopping list, and a photo of the finished dish.
- Links from Instagram, TikTok and Facebook can't be read (the apps don't allow it); a screenshot is the way in.

Titles: the reader is told to give only the dish's name (no "(title not shown)" notes). Any such notes already stored are stripped automatically when the app starts; titles a person edited are never touched (`tidyTitle` in `public/tags.js`).
