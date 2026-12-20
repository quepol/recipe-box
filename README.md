# Recipe Box

Screenshot a recipe → tap **Share → Recipe Box** → it shows up, cleaned up, in the recipe box.

- A Claude vision model reads the screenshot (long scrolling screenshots are sliced so the text stays readable) and turns it into title, ingredients, method, notes and source.
- A home-screen web app. Text follows the iPhone's **Larger Text** setting; ingredients and steps are tap-to-tick; the screen stays awake while cooking.
- The original screenshot is kept on every recipe, so nothing is lost if the reader got something wrong.
- Duplicate screenshots are ignored. Anything that isn't a recipe shows a plain-English message with **Try again / Delete**.

## Why "Share" and not fully automatic

iOS gives a web app no way to watch the photo library, and Shortcuts has no "when I take a screenshot" trigger. Sharing from the screenshot preview is the shortest path without a native app. (A native app could auto-import her Screenshots album, but needs Xcode and an Apple developer account.)

## How it runs (Cloudflare, no servers)

One Worker serves the app and the API. One Durable Object (SQLite) stores recipes and images. Cloudflare Images does the resizing and slicing. Claude is called from a background alarm so a slow read is never cut off. Nothing to create by hand: the first deploy creates it all.

## 1. Deploy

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

`RECIPE_MODEL` (a plain variable) overrides the model (default `claude-sonnet-5-5`).

## Not built yet (good next steps)

- A recipe that spans two separate screenshots is currently two recipes. A "combine" action would fix it.
- Editing a recipe's text in-app (today: Try again, or delete).
- Tags/categories, a shopping list, and a photo of the finished dish.
