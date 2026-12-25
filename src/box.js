import { DurableObject } from 'cloudflare:workers';
import { makeStored, sliceForReading } from './images.js';
import { readRecipe, readRecipeFromText, ReaderError } from './reader.js';
import { cleanUrl, fetchPage, pageToRecipeText, pageAddress, fetchImage, sniffShared, fromLink, LinkError } from './link.js';
import { findDuplicate, signature } from './dupes.js';
import { cleanTags, tidyTitle } from '../public/tags.js';
import { cleanEdits, recordEdit, keepEdits, revertEdits } from './edits.js';
import { natural, resolve, renameSource, separateSource } from './sourcenames.js';
import { NAME, fileName, listBackups, readBackup, writeBackup } from './backups.js';

const SCHEMA = 2; // bump when the reader learns something new; older recipes are re-read once

const MAX_PAGES = 10; // screenshots that can make up one recipe
const CHUNK = 1_000_000; // SQLite rows are limited to 2 MB; keep images in 1 MB pieces.
// Errors also carry `message`, so the Shortcut can show one key for both errors and "already have it".
const json = (data, status = 200) => Response.json(data?.error && !data.message ? { ...data, message: data.error } : data, { status });
const download = (body, name) => new Response(body, { headers: { 'content-type': 'application/json', 'content-disposition': `attachment; filename="${name}"` } });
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
      CREATE INDEX IF NOT EXISTS recipes_hash ON recipes(hash);
      CREATE TABLE IF NOT EXISTS source_names (from_key TEXT PRIMARY KEY, data TEXT);
      CREATE TABLE IF NOT EXISTS ignored (key TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS rereads (id TEXT PRIMARY KEY, data TEXT);`);
    // Recipes read before tags existed get read once more, automatically.
    let stale = false;
    for (const r of this.all()) {
      if (r.status === 'ready' && !r.restored && (r.v || 1) < SCHEMA) { this.patch(r.id, { status: 'pending', error: null }); stale = true; }
    }
    // Tidy notes the reader once added to titles ("(title not shown)"); her own edits are left alone.
    for (const r of this.all()) {
      if (r.status === 'ready' && !r.titleEdited && r.title && tidyTitle(r.title) !== r.title) this.patch(r.id, { title: tidyTitle(r.title) });
    }
    this.retroDupes();
    if (stale) ctx.blockConcurrencyWhile(() => this.kick());
  }

  // ---------- storage helpers ----------
  rec(row) {
    return row && { diet: [], occasions: [], ...JSON.parse(row.data), id: row.id, createdAt: row.created_at, status: row.status, error: row.error };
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

  sourceNames() {
    return Object.fromEntries(this.sql.exec('SELECT * FROM source_names').toArray().map((r) => [r.from_key, JSON.parse(r.data)]));
  }
  saveSourceNames(map) {
    this.sql.exec('DELETE FROM source_names');
    for (const [k, v] of Object.entries(map)) this.sql.exec('INSERT INTO source_names VALUES (?, ?)', k, JSON.stringify(v));
  }
  // Things on the Needs attention list that she has said are fine as they are.
  ignored() {
    return this.sql.exec('SELECT key FROM ignored').toArray().map((r) => r.key);
  }
  ignore(key, on = true) {
    if (typeof key !== 'string' || key.length > 300 || !/^(source:[0-9a-f]+|pair:[^|]+\|[^|]+)$/.test(key)) return false;
    this.sql.exec(on ? 'INSERT OR IGNORE INTO ignored VALUES (?)' : 'DELETE FROM ignored WHERE key = ?', key);
    return true;
  }

  // A whole recipe as the app sees it, with the source's chosen name if it has one.
  one(id) {
    const r = this.get(id);
    const sourceAs = r && resolve(this.sourceNames(), r);
    return sourceAs ? { ...r, sourceAs } : r;
  }

  // Edit mode: rename a source, merge it into another, or take a merged one back out.
  async sources(request, path) {
    const map = this.sourceNames();
    if (path === '/api/sources' && request.method === 'GET') {
      // Only those some recipe really uses are worth offering to separate.
      const used = new Set(this.all().map((r) => natural(r).key));
      return json(Object.entries(map).filter(([from]) => used.has(from)).map(([from, v]) => ({ from, was: v.was, key: v.to.key })));
    }
    if (request.method !== 'POST') return json({ error: 'not found' }, 404);
    const body = await request.json().catch(() => ({}));
    if (path === '/api/sources/separate') {
      this.saveSourceNames(separateSource(map, body.from));
      return json({ ok: true });
    }
    const done = renameSource(map, this.all().filter((r) => r.status === 'ready'), body);
    if (done.error) return json({ error: done.error }, 400);
    this.saveSourceNames(done.map);
    return json({ key: done.key });
  }

  // Possible duplicates among recipes that existed before this check: each is compared
  // with the ones saved before it, so the earliest copy is never flagged. Runs once per recipe.
  retroDupes() {
    const rows = this.all().filter((r) => r.status === 'ready').sort((a, b) => a.createdAt - b.createdAt);
    if (!rows.some((r) => !r.dupChecked)) return;
    const sigs = rows.map(signature);
    rows.forEach((r, i) => {
      if (!r.dupChecked) this.patch(r.id, { dupChecked: true, dup: findDuplicate(sigs[i], sigs.slice(0, i)) });
    });
  }

  // A freshly read recipe is compared with everything else she has.
  checkDup(id) {
    const cur = this.get(id);
    if (!cur || cur.dupChecked) return;
    const others = this.all().filter((r) => r.id !== id && r.status === 'ready').map(signature);
    this.patch(id, { dupChecked: true, dup: findDuplicate(signature(cur), others) });
  }

  // ---------- http ----------
  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname;
    const m = /^\/api\/recipes(?:\/([0-9a-f]+))?(\/retry|\/reread|\/reread\/apply|\/made|\/fav|\/keep|\/revert)?$/.exec(path);

    if (path === '/api/sources' || path === '/api/sources/separate') return this.sources(request, path);
    if (path === '/api/ignored' && request.method === 'GET') return json(this.ignored());
    if (path === '/api/ignored' && request.method === 'POST') {
      const { key, on } = await request.json().catch(() => ({}));
      return this.ignore(key, on !== false) ? json({ ok: true }) : json({ error: 'bad request' }, 400);
    }
    const saved = /^\/api\/backups(?:\/([\w.-]+?)(\/restore)?)?$/.exec(path);
    if (saved) return this.backups(request, saved[1], !!saved[2]);
    if (path === '/api/export' && request.method === 'GET') return this.exportAll();
    if (path === '/api/import' && request.method === 'POST') return this.importAll(request);
    if (path === '/api/recipes/link' && request.method === 'POST') return this.addLink(request);

    if (m && !m[1] && request.method === 'GET') {
      const rows = this.all();
      const byId = new Map(rows.map((r) => [r.id, r]));
      const names = this.sourceNames();
      return json(rows.map((r) => ({ ...summary(r, byId), sourceAs: resolve(names, r) || undefined })));
    }
    if (m && !m[1] && request.method === 'POST') return this.upload(request);
    if (m?.[1] && !m[2] && request.method === 'GET') {
      const r = this.one(m[1]);
      return r ? json(r) : json({ error: 'not found' }, 404);
    }
    if (m?.[1] && m[2] === '/retry' && request.method === 'POST') {
      if (!this.get(m[1])) return json({ error: 'not found' }, 404);
      this.patch(m[1], { status: 'pending', error: null });
      await this.kick();
      return json({ ok: true });
    }
    if (m?.[1] && m[2] === '/reread' && request.method === 'POST') return this.reread(m[1]);
    if (m?.[1] && m[2] === '/reread/apply' && request.method === 'POST') return this.applyReread(m[1]);
    if (m?.[1] && m[2] === '/made' && request.method === 'POST') {
      const r = this.get(m[1]);
      if (!r) return json({ error: 'not found' }, 404);
      const { made } = await request.json().catch(() => ({ made: true }));
      this.patch(m[1], { madeAt: made === false ? null : Date.now() });
      return json({ ok: true, madeAt: this.get(m[1]).madeAt });
    }
    if (m?.[1] && m[2] === '/revert' && request.method === 'POST') {
      const r = this.get(m[1]);
      if (!r) return json({ error: 'not found' }, 404);
      this.patch(m[1], revertEdits(r));
      return json(this.one(m[1]));
    }
    if (m?.[1] && m[2] === '/keep' && request.method === 'POST') {
      if (!this.get(m[1])) return json({ error: 'not found' }, 404);
      this.patch(m[1], { dup: null }); // she looked and wants both
      return json({ ok: true });
    }
    if (m?.[1] && m[2] === '/fav' && request.method === 'POST') {
      if (!this.get(m[1])) return json({ error: 'not found' }, 404);
      const { fav } = await request.json().catch(() => ({ fav: true }));
      this.patch(m[1], { favAt: fav === false ? null : Date.now() });
      return json({ ok: true, favAt: this.get(m[1]).favAt });
    }
    if (m?.[1] && !m[2] && request.method === 'PATCH') {
      const r = this.get(m[1]);
      if (!r) return json({ error: 'not found' }, 404);
      const body = await request.json().catch(() => ({}));
      const { edit: fields, error } = cleanEdits(r, body);
      if (error) return json({ error }, 400);
      if (Object.keys(fields).length && r.status !== 'ready') return json({ error: 'This one is still being read.' }, 409);
      const edit = Object.keys(fields).length ? recordEdit(r, fields) : {};
      if ('title' in body) {
        const title = String(body.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
        if (!title) return json({ error: 'The title can’t be empty.' }, 400);
        Object.assign(edit, { title, titleEdited: true }); // a re-read keeps her wording
      }
      if ('incomplete' in body) Object.assign(edit, body.incomplete ? { incomplete: true, incompleteDismissed: false } : { incomplete: false, incompleteDismissed: true });
      this.patch(m[1], edit);
      return json(this.one(m[1]));
    }
    if (m?.[1] && !m[2] && request.method === 'DELETE') {
      this.sql.exec('DELETE FROM recipes WHERE id = ?', m[1]);
      this.sql.exec('DELETE FROM images WHERE id = ?', m[1]);
      this.sql.exec('DELETE FROM rereads WHERE id = ?', m[1]);
      return json({ ok: true });
    }
    const img = /^\/img\/([0-9a-f]+)(-thumb|-[1-9])?\.jpg$/.exec(path);
    if (img) {
      const kind = !img[2] ? 'full' : img[2] === '-thumb' ? 'thumb' : 'full' + img[2].slice(1); // full, full1, full2 ...
      const bytes = this.getImage(img[1], kind);
      return bytes
        ? new Response(bytes, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=31536000, immutable' } })
        : new Response('not found', { status: 404 });
    }
    return json({ error: 'not found' }, 404);
  }

  // Text-only backup of every finished recipe (no screenshots). Restoring it never overwrites a recipe that is already there.
  exportData() {
    const recipes = this.all().filter((r) => r.status === 'ready').map(({ status, error, ...r }) => r);
    return { app: 'recipe-box', version: 1, exportedAt: Date.now(), recipes, sourceNames: this.sourceNames(), ignored: this.ignored() };
  }

  exportAll() {
    return download(JSON.stringify(this.exportData()), fileName());
  }

  async importAll(request) {
    let body;
    try { body = await request.json(); } catch { return json({ error: 'That is not a backup file.' }, 400); }
    return this.restore(body);
  }

  // Run weekly by the schedule in wrangler.jsonc, and by "Back up now".
  async backup() {
    return writeBackup(this.env.BACKUPS, this.exportData());
  }

  async backups(request, name, restore) {
    const bucket = this.env.BACKUPS;
    if (!bucket) return json({ error: 'Automatic backups are not set up.' }, 503);
    if (!name && request.method === 'GET') return json(await listBackups(bucket));
    if (!name && request.method === 'POST') {
      const made = await this.backup();
      return made ? json({ name: made }) : json({ error: 'There are no recipes to back up yet.' }, 400);
    }
    const file = name && NAME.test(name) ? await readBackup(bucket, name) : null;
    if (!file) return json({ error: 'That backup is not there.' }, 404);
    if (restore && request.method === 'POST') return this.restore(await file.json());
    if (!restore && request.method === 'GET') return download(file.body, name);
    return json({ error: 'not found' }, 404);
  }

  // Adds back what is missing. Nothing already in the box is overwritten.
  restore(body) {
    const list = Array.isArray(body) ? body : body?.recipes;
    if (!Array.isArray(list) || list.length > 20000) return json({ error: 'That is not a backup file.' }, 400);
    const usable = list.filter((r) => r && /^[0-9a-f]{6,32}$/.test(r.id) && typeof r.title === 'string' && r.title.trim() && Array.isArray(r.ingredients) && Number.isFinite(r.createdAt));
    if (!usable.length) return json({ error: 'No recipes in that file could be restored. Use a file from Download backup.' }, 400);
    let added = 0, skipped = 0;
    for (const r of usable) {
      if (this.get(r.id)) { skipped++; continue; }
      const { id, createdAt, status, error, ...data } = r;
      if (data.url && !/^https?:\/\//i.test(data.url)) delete data.url; // only ever a web address
      this.sql.exec('INSERT INTO recipes (id, created_at, status, error, hash, data) VALUES (?, ?, ?, ?, ?, ?)', id, createdAt, 'ready', null, null, JSON.stringify({ dupChecked: true, ...data, v: SCHEMA, restored: true }));
      added++;
    }
    // Renamed sources come back too; names chosen since the backup are left as they are.
    const names = this.sourceNames();
    for (const [k, v] of Object.entries(body?.sourceNames || {})) {
      if (!names[k] && typeof v?.to?.key === 'string' && typeof v.to.label === 'string' && ['web', 'instagram'].includes(v.to.kind)) names[k] = v;
    }
    this.saveSourceNames(names);
    if (Array.isArray(body?.ignored)) for (const k of body.ignored.slice(0, 20000)) this.ignore(k);
    return json({ added, skipped, ignored: list.length - usable.length });
  }

  // A link to a recipe page. Becomes a "Reading…" card like a screenshot does; the page is fetched in the background.
  async addLink(request, text) {
    let url;
    try {
      if (text === undefined) {
        const ct = request.headers.get('content-type') || '';
        text = /json/i.test(ct) ? (await request.json())?.url : await request.text(); // JSON {url}, or the link as plain text
      }
      url = cleanUrl(text);
    } catch (e) {
      return json({ error: e instanceof LinkError ? e.userMessage : "That doesn't look like a link." }, 400);
    }
    const hash = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('url:' + url)));
    const dupe = this.sql.exec('SELECT id FROM recipes WHERE hash = ?', hash).toArray()[0];
    if (dupe) return this.again(dupe.id);
    const id = hex(crypto.getRandomValues(new Uint8Array(6)));
    this.sql.exec('INSERT INTO recipes (id, created_at, status, hash) VALUES (?, ?, ?, ?)', id, Date.now(), 'pending', hash);
    this.patch(id, { url, pages: 0 });
    await this.kick();
    return json({ id }, 201);
  }

  // The Shortcut and the in-app picker both POST an image. Raw bytes are
  // recommended; a multipart form (Shortcuts' "Form" mode) works too. Several
  // files in one multipart form are the pages of ONE recipe (e.g. ingredients
  // in one screenshot, method in the next), up to MAX_PAGES.
  // Safari shared the page itself. Keep the recipe text from it; nothing is fetched.
  async addPage(html) {
    const url = pageAddress(html);
    const page = pageToRecipeText(html, url || 'https://shared.invalid/');
    if (page.text.length < 150) return this.notAPicture('a web page with no recipe text on it');
    const hash = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url ? 'url:' + url : 'page:' + page.text)));
    const dupe = this.sql.exec('SELECT id FROM recipes WHERE hash = ?', hash).toArray()[0];
    if (dupe) return this.again(dupe.id);
    const id = hex(crypto.getRandomValues(new Uint8Array(6)));
    this.sql.exec('INSERT INTO recipes (id, created_at, status, hash) VALUES (?, ?, ?, ?)', id, Date.now(), 'pending', hash);
    this.patch(id, { url: url || undefined, pageText: page.text, pageImage: page.image || '', pageNotes: page.notes || undefined, pages: 0 });
    await this.kick();
    return json({ id }, 201);
  }

  // The same screenshot or page shared again: nothing is added, but she is told, and the recipe comes back to the top of Just added.
  again(id) {
    this.patch(id, { resharedAt: Date.now() });
    return json({ id, duplicate: true, message: 'That one is already in your box.' });
  }

  notAPicture(what) {
    console.error('shared item was neither a picture nor a link:', what);
    return json({ error: `That doesn't look like a picture or a link. (Received ${what}.)` }, 400);
  }

  async upload(request) {
    let files = [];
    try {
      if (/^multipart\/form-data/i.test(request.headers.get('content-type') || '')) {
        const values = [...(await request.formData()).values()];
        const parts = values.filter((v) => typeof v !== 'string');
        files = await Promise.all(parts.slice(0, MAX_PAGES).map(async (p) => new Uint8Array(await p.arrayBuffer())));
        // No picture, but some text: the Shortcut shared a link.
        if (!files.length) { const t = values.find((v) => typeof v === 'string' && /https?:\/\//i.test(v)); if (t) return this.addLink(request, t); }
        // A file that is really a link in disguise (a saved-link file, for example).
        const odd = files.length === 1 ? sniffShared(files[0]) : { image: true };
        if (odd?.page) return this.addPage(odd.page);
        if (odd?.link) return this.addLink(request, odd.link);
        if (odd?.unknown && files[0].length >= 100) return this.notAPicture(odd.unknown);
      } else {
        const bytes = new Uint8Array(await request.arrayBuffer());
        // Anything that is not a picture but carries a web address is a shared link.
        if (bytes.length > 0) {
          const kind = sniffShared(bytes);
          if (kind?.page) return this.addPage(kind.page);
          if (kind?.link) return this.addLink(request, kind.link);
          if (kind?.unknown && bytes.length >= 100) return this.notAPicture(kind.unknown);
        }
        files = [bytes];
      }
    } catch { /* fall through */ }
    files = files.filter((b) => b.length >= 100);
    if (!files.length) return json({ error: 'No image received.' }, 400);

    // One image hashes as itself; a set hashes as its sorted parts, so order does not matter.
    const hashes = await Promise.all(files.map(async (b) => hex(await crypto.subtle.digest('SHA-256', b))));
    const hash = hashes.length === 1 ? hashes[0] : hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode([...hashes].sort().join())));
    const dupe = this.sql.exec('SELECT id FROM recipes WHERE hash = ?', hash).toArray()[0];
    if (dupe) return this.again(dupe.id);

    let stored;
    try {
      stored = await Promise.all(files.map((b) => makeStored(this.env, b)));
    } catch (e) {
      console.error('image rejected', e?.message || e);
      return json({ error: "That doesn't look like a picture." }, 400);
    }
    const id = hex(crypto.getRandomValues(new Uint8Array(6)));
    this.sql.exec('INSERT INTO recipes (id, created_at, status, hash) VALUES (?, ?, ?, ?)', id, Date.now(), 'pending', hash);
    stored.forEach((st, i) => this.putImage(id, i === 0 ? 'full' : `full${i}`, st.full));
    this.putImage(id, 'thumb', stored[0].thumb);
    this.patch(id, { pages: stored.length });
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

  // Common to screenshots and links: store what the reader found.
  async save(id, r, extra = {}) {
    if (!r.is_recipe) return this.fail(id, { error: r.problem || "This doesn't look like a recipe.", ...extra });
    const cur = this.get(id);
    this.patch(id, {
      status: 'ready',
      error: null,
      detail: '',
      v: SCHEMA,
      // Anything a person has changed by hand stays as they left it.
      ...keepEdits(cur, this.fields(cur, r, extra)),
    });
    this.checkDup(id);
  }

  // What a reading says the recipe is.
  fields(cur, r, extra = {}) {
    return {
      title: cur?.titleEdited ? cur.title : tidyTitle(r.title),
      description: r.description || '',
      servings: r.servings || '',
      prepTime: r.prep_time || '',
      cookTime: r.cook_time || '',
      ingredients: (r.ingredients || []).filter((g) => g.items?.length),
      steps: r.steps || [],
      notes: r.notes || '',
      source: r.source || '',
      incomplete: cur?.incompleteDismissed ? false : !!r.incomplete, // once she has dismissed the warning, a re-read keeps it dismissed
      ...extra,
      ...cleanTags(r),
    };
  }

  // "Read again": a fresh reading to look at first. The recipe itself is not touched until it is accepted,
  // so a page that has gone, or a worse reading, costs nothing.
  async reread(id) {
    const cur = this.get(id);
    if (!cur) return json({ error: 'not found' }, 404);
    if (cur.status !== 'ready') return json({ error: 'This one is still being read.' }, 409);
    let fresh;
    try {
      const { r, extra } = cur.url ? await this.readFromLink(cur) : { r: await this.readFromImages(id, cur) };
      if (!r.is_recipe) return json({ error: 'No recipe was found this time. Nothing has changed.' }, 422);
      fresh = this.fields(cur, r, extra);
    } catch (e) {
      console.error('reread failed', id, e?.message || e);
      const why = (e instanceof ReaderError || e instanceof LinkError) && e.userMessage ? e.userMessage : "I couldn't read it this time.";
      return json({ error: `${why.replace(/ Take a screenshot.*| Tap Try again\./, '')} Nothing has changed.` }, 422);
    }
    const now = this.get(id);
    if (!now) return json({ error: 'not found' }, 404);
    this.sql.exec('INSERT OR REPLACE INTO rereads VALUES (?, ?)', id, JSON.stringify(fresh));
    const next = { ...now, ...keepEdits(now, fresh), original: now.original };
    return json({ next, kept: Object.keys(now.original || {}) });
  }

  applyReread(id) {
    const cur = this.get(id);
    const row = this.sql.exec('SELECT data FROM rereads WHERE id = ?', id).toArray()[0];
    if (!cur || cur.status !== 'ready' || !row) return json({ error: 'That reading has gone. Tap Read again.' }, 409);
    this.patch(id, { v: SCHEMA, ...keepEdits(cur, JSON.parse(row.data)) });
    this.sql.exec('DELETE FROM rereads WHERE id = ?', id);
    return json(this.one(id));
  }

  // A read that didn't work. A recipe fixed by hand stays in the box as it was, rather than turning into a failed card.
  fail(id, data) {
    if (this.get(id)?.original) {
      const { error, detail, ...rest } = data;
      return this.patch(id, { ...rest, status: 'ready', error: null });
    }
    this.patch(id, { status: 'failed', ...data });
  }

  // Fetch (or take what Safari gave us) and read a web recipe. Stores nothing.
  async readFromLink(cur) {
    let page;
    if (cur.pageText) page = { text: cur.pageText, image: cur.pageImage, notes: cur.pageNotes }; // Safari already gave us the page
    else { const got = await fetchPage(this.env, cur.url); page = pageToRecipeText(got.html, got.url); }
    if (page.text.length < 150) throw new LinkError("I couldn't find a recipe on that page. Take a screenshot instead.", 'page text too short');
    const r = await readRecipeFromText(this.env, { text: page.text, url: cur.url || 'shared from Safari' });
    const host = cur.url ? new URL(cur.url).hostname.replace(/^(www|m)\./, '') : '';
    return { r, page, extra: { source: r.source || host, ...(page.notes && { notes: page.notes }) } };
  }

  async readFromImages(id, cur) {
    const pages = cur?.pages || 1;
    const slices = [];
    for (let i = 0; i < pages; i++) {
      const img = this.getImage(id, i === 0 ? 'full' : `full${i}`);
      // Keep the whole job to a sensible number of images for the reader.
      slices.push(...(await sliceForReading(this.env, img, { maxSlices: Math.max(2, Math.floor(10 / pages)) })));
    }
    console.log(`reading ${id}: ${slices.length} slice(s), ${slices.map((b) => b.length).join(', ')} bytes`);
    return readRecipe(this.env, slices);
  }

  async readLink(id, cur) {
    const { r, page, extra } = await this.readFromLink(cur);
    if (!r.is_recipe) {
      return this.fail(id, { error: `${r.problem || "That page doesn't have a recipe on it."} If it does, take a screenshot instead.` });
    }
    await this.save(id, r, { ...extra, pageText: undefined, pageImage: undefined, pageNotes: undefined });
    // The page's photo, if it has one and we haven't kept one already. Never fails the recipe.
    if (!this.getImage(id, 'thumb')) {
      const bytes = await fetchImage(this.env, page.image);
      if (bytes) {
        try {
          const st = await makeStored(this.env, bytes);
          this.putImage(id, 'full', st.full); this.putImage(id, 'thumb', st.thumb);
          this.patch(id, { pages: 1 });
        } catch (e) { console.error('page photo skipped', e?.message || e); }
      }
    }
  }

  async read(id) {
    try {
      const cur = this.get(id);
      if (cur?.url || cur?.pageText) return await this.readLink(id, cur);
      await this.save(id, await this.readFromImages(id, cur));
    } catch (e) {
      console.error('read failed', id, e?.message || e);
      this.fail(id, {
        error: (e instanceof ReaderError || e instanceof LinkError) && e.userMessage ? e.userMessage : "I couldn't read this one. Tap Try again.",
        detail: `${this.get(id)?.url ? `Tried ${this.get(id).url} · ` : ''}${String(e?.message || e)}`.slice(0, 400), // technical reason, shown small on the card
      });
    }
  }
}

// What the app needs to explain a possible duplicate (the saved copy may have been deleted since).
const dupInfo = (r, byId) => {
  const o = r.dup && byId.get(r.dup.of);
  if (!o || o.status !== 'ready') return null;
  return { ...r.dup, ofTitle: o.title, ofCreatedAt: o.createdAt, ofPages: o.pages || 1, ofServings: o.servings || '', ofIngredients: (o.ingredients || []).reduce((n, g) => n + g.items.length, 0), ofLink: fromLink(o), ofUrl: o.url || '' };
};

const summary = (r, byId) => ({
  id: r.id, status: r.status, error: r.error, detail: r.detail, createdAt: r.createdAt,
  title: r.title, description: r.description, servings: r.servings, prepTime: r.prepTime, cookTime: r.cookTime,
  course: r.course || null, main: r.main || '', totalMinutes: r.totalMinutes || null,
  diet: r.diet || [], occasions: r.occasions || [], madeAt: r.madeAt || null, favAt: r.favAt || null,
  pages: r.pages || 1, link: fromLink(r), url: r.url || '', source: r.source || '', resharedAt: r.resharedAt || null, dup: dupInfo(r, byId), incomplete: !!r.incomplete,
  ing: (r.ingredients || []).flatMap((g) => g.items), // for ingredient search in the app
});
