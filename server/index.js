import express from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStore } from './store.js';
import { createExtractor } from './extract.js';
import { makeStoredImages, sliceForReading } from './images.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(__dirname, '..', 'public');

export function createApp({
  dataDir = process.env.DATA_DIR || './data',
  appKey = process.env.APP_KEY,
  extract = createExtractor(),
} = {}) {
  if (!appKey) throw new Error('Set APP_KEY to a long random secret (it is the password for the app).');
  const store = createStore(dataDir);
  const app = express();
  app.disable('x-powered-by');

  // ---- background reading, one screenshot at a time ----
  const queue = [];
  let working = false;
  async function pump() {
    if (working) return;
    working = true;
    while (queue.length) await process_(queue.shift());
    working = false;
  }
  async function process_(id) {
    const rec = store.get(id);
    if (!rec) return;
    try {
      const original = fs.readFileSync(store.imagePath(`${id}.jpg`));
      const slices = await sliceForReading(original);
      const r = await extract(slices);
      if (!r.is_recipe) {
        store.update(id, { status: 'failed', error: r.problem || "This doesn't look like a recipe." });
        return;
      }
      store.update(id, {
        status: 'ready',
        error: null,
        title: (r.title || 'Untitled recipe').trim(),
        description: r.description || '',
        servings: r.servings || '',
        prepTime: r.prep_time || '',
        cookTime: r.cook_time || '',
        ingredients: (r.ingredients || []).filter((g) => g.items?.length),
        steps: r.steps || [],
        notes: r.notes || '',
        source: r.source || '',
        incomplete: !!r.incomplete,
      });
    } catch (e) {
      console.error('extract failed', id, e?.message || e);
      store.update(id, { status: 'failed', error: "I couldn't read this one. Tap Try again." });
    }
  }
  for (const r of store.all()) if (r.status === 'pending') queue.push(r.id);
  pump();

  // ---- auth: one shared secret, remembered in a long-lived cookie ----
  const keyOk = (k) => {
    if (!k || k.length !== appKey.length) return false;
    return crypto.timingSafeEqual(Buffer.from(k), Buffer.from(appKey));
  };
  const cookieKey = (req) => /(?:^|;\s*)rb=([^;]+)/.exec(req.headers.cookie || '')?.[1];
  const setCookie = (res) =>
    res.append('Set-Cookie', `rb=${appKey}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax${res.req.secure ? '; Secure' : ''}`);

  // Public: PWA bits that browsers fetch without cookies.
  app.get('/manifest.webmanifest', (req, res) => {
    const key = keyOk(req.query.key) ? `?key=${encodeURIComponent(appKey)}` : '';
    res.type('application/manifest+json').send(
      JSON.stringify({
        name: 'Recipe Box',
        short_name: 'Recipes',
        start_url: `/${key}`,
        display: 'standalone',
        background_color: '#fbf7f0',
        theme_color: '#fbf7f0',
        icons: [{ src: '/icon-512.png', sizes: '512x512', type: 'image/png' }],
      }),
    );
  });
  app.get(['/icon-512.png', '/icon-180.png'], (req, res) => res.sendFile(path.join(PUBLIC, req.path)));

  app.use((req, res, next) => {
    const supplied = req.query.key || req.get('x-key') || cookieKey(req);
    if (keyOk(supplied)) {
      setCookie(res);
      if (req.method === 'GET' && req.query.key && !req.path.startsWith('/api')) {
        return res.redirect(req.path === '/' ? '/' : req.path); // drop the key from the address bar
      }
      return next();
    }
    if (req.path.startsWith('/api') || req.path.startsWith('/img')) return res.status(401).json({ error: 'locked' });
    return res
      .status(401)
      .type('html')
      .send('<meta name=viewport content="width=device-width"><body style="font:-apple-system-body;padding:2rem;font-family:sans-serif"><h1>Recipe Box</h1><p>Please open the link you were sent.</p>');
  });

  // ---- API ----
  const summary = (r) => ({
    id: r.id,
    status: r.status,
    error: r.error,
    title: r.title,
    description: r.description,
    servings: r.servings,
    time: [r.prepTime && `Prep ${r.prepTime}`, r.cookTime && `Cook ${r.cookTime}`].filter(Boolean).join(' · '),
    createdAt: r.createdAt,
  });

  app.get('/api/recipes', (req, res) => res.json(store.all().map(summary)));
  app.get('/api/recipes/:id', (req, res) => {
    const r = store.get(req.params.id);
    return r ? res.json(r) : res.status(404).json({ error: 'not found' });
  });

  // The Shortcut and the in-app picker both POST the raw image bytes here.
  // Accepts raw bytes (what we recommend) or a multipart form (what Shortcuts
  // sends if "Form" is picked instead of "File").
  const form = multer({ storage: multer.memoryStorage(), limits: { fileSize: 40 * 1024 * 1024 } }).any();
  const rawOrForm = (req, res, next) =>
    /^multipart\/form-data/i.test(req.headers['content-type'] || '')
      ? form(req, res, (err) => { if (!err) req.body = req.files?.[0]?.buffer; next(err); })
      : express.raw({ type: () => true, limit: '40mb' })(req, res, next);

  app.post('/api/recipes', rawOrForm, async (req, res) => {
    const buf = req.body;
    if (!Buffer.isBuffer(buf) || buf.length < 100) return res.status(400).json({ error: 'No image received.' });
    const hash = crypto.createHash('sha256').update(buf).digest('hex');
    const dupe = store.findByHash(hash);
    if (dupe) return res.json({ id: dupe.id, duplicate: true });
    let images;
    try {
      images = await makeStoredImages(buf);
    } catch {
      return res.status(400).json({ error: "That doesn't look like a picture." });
    }
    const rec = store.create({ hash, title: '' });
    fs.writeFileSync(store.imagePath(`${rec.id}.jpg`), images.full);
    fs.writeFileSync(store.imagePath(`${rec.id}-thumb.jpg`), images.thumb);
    queue.push(rec.id);
    pump();
    res.status(201).json({ id: rec.id });
  });

  app.post('/api/recipes/:id/retry', (req, res) => {
    const r = store.get(req.params.id);
    if (!r) return res.status(404).json({ error: 'not found' });
    store.update(r.id, { status: 'pending', error: null });
    queue.push(r.id);
    pump();
    res.json({ ok: true });
  });

  app.delete('/api/recipes/:id', express.json(), (req, res) => {
    store.remove(req.params.id);
    res.json({ ok: true });
  });

  app.get(['/img/:id.jpg', '/img/:id-thumb.jpg'], (req, res) => {
    const file = store.imagePath(path.basename(req.path));
    if (!fs.existsSync(file)) return res.sendStatus(404);
    res.set('Cache-Control', 'private, max-age=31536000, immutable').sendFile(path.resolve(file));
  });

  app.use(express.static(PUBLIC, { index: 'index.html', extensions: ['html'] }));
  return app;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = process.env.PORT || 3000;
  createApp().listen(port, () => console.log(`Recipe Box listening on :${port}`));
}
