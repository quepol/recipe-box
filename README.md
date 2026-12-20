# Recipe Box

Screenshot a recipe → tap **Share → Recipe Box** → it shows up, cleaned up, in the recipe box.

- A Claude vision model reads the screenshot (long scrolling screenshots are sliced so the text stays readable) and turns it into title, ingredients, method, notes and source.
- The app is a home-screen web app. Text follows the iPhone's **Larger Text** setting; ingredients and steps are tap-to-tick; the screen stays awake while cooking.
- The original screenshot is kept on every recipe so nothing is lost if the reader got something wrong.
- Duplicate screenshots are ignored. Anything that isn't a recipe shows a plain-English message with **Try again / Delete**.

## Why "Share" and not fully automatic

iOS gives a web app no way to watch the photo library, and Shortcuts has no "when I take a screenshot" trigger. Sharing from the screenshot preview is the shortest path that works without a native app. (A native app could auto-import her Screenshots album, but needs Xcode and an Apple developer account.)

## 1. Deploy

You need a host that runs a container (or Node) with **HTTPS** and a small persistent disk. Fly.io, Render and Railway all work. Set:

| Variable | Value |
|---|---|
| `ANTHROPIC_API_KEY` | your Anthropic API key |
| `APP_KEY` | a long random password, e.g. `openssl rand -hex 24`; this is what locks the app |
| `DATA_DIR` | `/data` (mount a persistent volume here) |

Cost is roughly a cent or two per recipe.

Locally: `npm install && APP_KEY=anything ANTHROPIC_API_KEY=sk-... npm start`, or `npm run dev` (uses a fake reader, no API key needed).

## 2. Put it on her phone (2 minutes)

1. On her iPhone, open Safari and go to `https://YOUR-HOST/?key=YOUR_APP_KEY`.
2. Share → **Add to Home Screen**. The key is baked into the icon, so she never types a password.

## 3. Build the Shortcut (3 minutes, on her phone)

Shortcuts app → **+** → name it **Recipe Box**.

1. Tap the ⓘ (details) → turn on **Show in Share Sheet** → set accepted types to **Images** only.
2. Add action **Get Contents of URL**:
   - URL: `https://YOUR-HOST/api/recipes`
   - Tap **Show More** → Method: **POST**
   - Headers: add `x-key` = `YOUR_APP_KEY`
   - Request Body: **File** → File: **Shortcut Input**
3. Add action **Show Notification** → "Added to Recipe Box ✓"

To use: take a screenshot → tap the thumbnail that appears in the corner → tap the **Share** icon → tap **Recipe Box**. Open the app a few seconds later; the card says "Reading…" and then turns into the recipe.

Tip: in the share sheet, **Edit Actions…** lets her pin Recipe Box to the top so it's always the first thing she sees.

## Develop

```
npm test        # upload / read / retry / dedupe / auth / slicing tests
npm run dev     # http://localhost:3000/?key=dev with a fake reader
```

`RECIPE_MODEL` overrides the model (default `claude-sonnet-5-5`).

## Not built yet (good next steps)

- A recipe that spans two separate screenshots is currently two recipes. A "combine" action would fix it.
- Editing a recipe's text in-app (today: Try again, or delete).
- Tags/categories, a shopping list, and a photo of the finished dish.
