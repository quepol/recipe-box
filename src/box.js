import { DurableObject } from 'cloudflare:workers';
import { makeStored, sliceForReading } from './images.js';
import { readRecipe, ReaderError } from './reader.js';

const CHUNK = 1_000_000; // SQLite rows are limited to 2 MB; keep images in 1 MB pieces.
const json = (data, status = 200) => Response.json(data, { status });
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

// One instance holds the whole recipe box. Single household, so one is plenty,
// and it gives us strongly consistent reads (no waiting for KV to catch up).
export class Box extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS recipes (id TEXT PRIMARY KEY, created_at INTEGER, status TEXT, error TEXT, hash TEXT, data TEXT DEFAULT '{}');
      CREATE TABLE IF NOT EXISTS images (id TEXT, kind TEXT, part INTEGER, bytes BLOB, PRIMARY KEY (id, kind, part));
      CREATE INDEX IF NOT EXISTS recipes_hash ON recipes(hash);`);
  }

  // ---------- storage helpers ----------
  rec(row) {
    return row && { ...JSON.parse(row.data), id: row.id, createdAt: row.created_at, status: row.status, error: row.error };
  }
  get(id) {
    return this.rec(this.sql.exec('SELECT * FROM recipes WHERE id = ?', id).toArray()[0]);
  }
  all() {
    return this.sql.exec('SELECT * FROM recipes ORDER BY created_at DESC').toArray().map((r) => this.rec(r));
  }
  patch(id, { status, error, ...data }) {
    const cur = this.get(id);
    if (!cur) return;
    const { id: _i, createdAt: _c, status: _s, error: _e, ...rest } = cur;
    this.sql.exec('UPDATE recipes SET status = ?, error = ?, data = ? WHERE id = ?',
      status ?? cur.status, error === undefined ? cur.error : error, JSON.stringify({ ...rest, ...data }), id);
  }
  putImage(id, kind, bytes) {
    for (let part = 0, off = 0; off < bytes.length || part === 0; part++, off += CHUNK) {
      this.sql.exec('INSERT OR REPLACE INTO images VALUES (?, ?, ?, ?)', id, kind, part, bytes.slice(off, off + CHUNK));
    }
  }
  getImage(id, kind) {
    const parts = this.sql.exec('SELECT bytes FROM images WHERE id = ? AND kind = ? ORDER BY part', id, kind).toArray();
    if (!parts.length) return null;
    const out = new Uint8Array(parts.reduce((n, p) => n + p.bytes.byteLength, 0));
    let off = 0;
    for (const p of parts) { out.set(new Uint8Array(p.bytes), off); off += p.bytes.byteLength; }
    return out;
  }

  // ---------- http ----------
  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname;
    const m = /^\/api\/recipes(?:\/([0-9a-f]+))?(\/retry)?$/.exec(path);

    if (m && !m[1] && request.method === 'GET') return json(this.all().map(summary));
    if (m && !m[1] && request.method === 'POST') return this.upload(request);
    if (m?.[1] && !m[2] && request.method === 'GET') {
      const r = this.get(m[1]);
      return r ? json(r) : json({ error: 'not found' }, 404);
    }
    if (m?.[1] && m[2] && request.method === 'POST') {
      if (!this.get(m[1])) return json({ error: 'not found' }, 404);
      this.patch(m[1], { status: 'pending', error: null });
      await this.kick();
      return json({ ok: true });
    }
    if (m?.[1] && !m[2] && request.method === 'DELETE') {
      this.sql.exec('DELETE FROM recipes WHERE id = ?', m[1]);
      this.sql.exec('DELETE FROM images WHERE id = ?', m[1]);
      return json({ ok: true });
    }
    const img = /^\/img\/([0-9a-f]+)(-thumb)?\.jpg$/.exec(path);
    if (img) {
      const bytes = this.getImage(img[1], img[2] ? 'thumb' : 'full');
      return bytes
        ? new Response(bytes, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=31536000, immutable' } })
        : new Response('not found', { status: 404 });
    }
    return json({ error: 'not found' }, 404);
  }

  // The Shortcut and the in-app picker both POST an image. Raw bytes are
  // recommended; a multipart form (Shortcuts' "Form" mode) works too.
  async upload(request) {
    let bytes;
    try {
      if (/^multipart\/form-data/i.test(request.headers.get('content-type') || '')) {
        const file = [...(await request.formData()).values()].find((v) => typeof v !== 'string');
        bytes = file && new Uint8Array(await file.arrayBuffer());
      } else {
        bytes = new Uint8Array(await request.arrayBuffer());
      }
    } catch { /* fall through */ }
    if (!bytes || bytes.length < 100) return json({ error: 'No image received.' }, 400);

    const hash = hex(await crypto.subtle.digest('SHA-256', bytes));
    const dupe = this.sql.exec('SELECT id FROM recipes WHERE hash = ?', hash).toArray()[0];
    if (dupe) return json({ id: dupe.id, duplicate: true });

    let stored;
    try {
      stored = await makeStored(this.env, bytes);
    } catch (e) {
      console.error('image rejected', e?.message || e);
      return json({ error: "That doesn't look like a picture." }, 400);
    }
    const id = hex(crypto.getRandomValues(new Uint8Array(6)));
    this.sql.exec('INSERT INTO recipes (id, created_at, status, hash) VALUES (?, ?, ?, ?)', id, Date.now(), 'pending', hash);
    this.putImage(id, 'full', stored.full);
    this.putImage(id, 'thumb', stored.thumb);
    await this.kick();
    return json({ id }, 201);
  }

  // ---------- background reading ----------
  // An alarm (not a detached promise) so the Claude call is never cut off
  // when the upload response has been sent.
  async kick() {
    if ((await this.ctx.storage.getAlarm()) == null) await this.ctx.storage.setAlarm(Date.now());
  }

  async alarm() {
    for (;;) {
      const next = this.sql.exec("SELECT id FROM recipes WHERE status = 'pending' ORDER BY created_at LIMIT 1").toArray()[0];
      if (!next) return;
      await this.read(next.id);
    }
  }

  async read(id) {
    try {
      const full = this.getImage(id, 'full');
      const slices = await sliceForReading(this.env, full);
      console.log(`reading ${id}: ${slices.length} slice(s), ${slices.map((b) => b.length).join(', ')} bytes`);
      const r = await readRecipe(this.env, slices);
      if (!r.is_recipe) {
        return this.patch(id, { status: 'failed', error: r.problem || "This doesn't look like a recipe." });
      }
      this.patch(id, {
        status: 'ready',
        error: null,
        detail: '',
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
      console.error('read failed', id, e?.message || e);
      this.patch(id, {
        status: 'failed',
        error: e instanceof ReaderError && e.userMessage ? e.userMessage : "I couldn't read this one. Tap Try again.",
        detail: String(e?.message || e).slice(0, 300), // technical reason, shown small on the card
      });
    }
  }
}

const summary = (r) => ({
  id: r.id, status: r.status, error: r.error, detail: r.detail, title: r.title, description: r.description, servings: r.servings,
  time: [r.prepTime && `Prep ${r.prepTime}`, r.cookTime && `Cook ${r.cookTime}`].filter(Boolean).join(' · '),
  createdAt: r.createdAt,
});
