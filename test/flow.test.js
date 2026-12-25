// Integration tests: boots the real Worker with `wrangler dev` (fake reader, no API key needed).
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { COURSES, DIETS, OCCASIONS } from '../public/tags.js';

const PORT = 8799;
const BASE = `http://127.0.0.1:${PORT}`;
const KEY = 'devkey123456789'; // passed to the Worker with --var below
let proc;

const crc = (buf) => { let c, t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } let x = 0xffffffff; for (const b of buf) x = t[(x ^ b) & 255] ^ (x >>> 8); return (x ^ 0xffffffff) >>> 0; };
function png(w, h, [r, g, b] = [233, 216, 196], seed = 0) {
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => [r, g, b]).flat())]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  raw[1] = seed; // make otherwise-identical images hash differently
  const chunk = (type, data) => { const t = Buffer.from(type), len = Buffer.alloc(4), c = Buffer.alloc(4); len.writeUInt32BE(data.length); c.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const f = (p, o = {}) => fetch(BASE + p, { ...o, headers: { 'x-key': KEY, ...(o.headers || {}) } });
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 150)); } throw new Error('timeout'); };

before(async () => {
  if ((await fetch(BASE + '/api/recipes').catch(() => null))) throw new Error(`Something is already listening on port ${PORT}; stop it first.`);
  proc = spawn('npx', ['wrangler', 'dev', '--port', String(PORT), '--var', 'MOCK_AI:1', '--var', `APP_KEY:${KEY}`, '--persist-to', fs.mkdtempSync(path.join(os.tmpdir(), 'rb-'))], { stdio: 'ignore', detached: true });
  await until(async () => (await fetch(BASE + '/api/recipes').catch(() => null))?.status === 401, 60000);
});
// Kill the whole process group: wrangler and workerd are children of npx and would otherwise leak.
after(() => { try { process.kill(-proc.pid, 'SIGTERM'); } catch {} });

test('locked without the right key', async () => {
  assert.equal((await fetch(BASE + '/api/recipes')).status, 401);
  assert.equal((await fetch(BASE + '/api/recipes', { headers: { 'x-key': 'wrong-key-1234567' } })).status, 401);
  assert.equal((await fetch(BASE + '/')).status, 401);
});

test('opening the link with the key sets a cookie and hides the key', async () => {
  const r = await fetch(`${BASE}/?key=${KEY}`, { redirect: 'manual' });
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), '/');
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const page = await fetch(BASE + '/', { headers: { cookie } });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Recipe Box/);
});

test('manifest carries the key only when asked with it', async () => {
  assert.equal((await (await fetch(`${BASE}/manifest.webmanifest?key=${KEY}`)).json()).start_url, `/?key=${KEY}`);
  assert.equal((await (await fetch(`${BASE}/manifest.webmanifest`)).json()).start_url, '/');
});

test('upload -> pending -> ready, images served, duplicate ignored, delete', async () => {
  const img = png(600, 900);
  const up = await f('/api/recipes', { method: 'POST', headers: { 'content-type': 'image/png' }, body: img });
  assert.equal(up.status, 201);
  const { id } = await up.json();
  assert.equal((await (await f(`/api/recipes/${id}`)).json()).status, 'pending');
  const rec = await until(async () => { const r = await (await f(`/api/recipes/${id}`)).json(); return r.status === 'ready' && r; });
  assert.ok(rec.title);
  assert.ok(rec.ingredients.length && rec.steps.length);
  // tags come back from the reader, on-vocabulary
  assert.ok(COURSES.includes(rec.course), `course ${rec.course}`);
  assert.ok(rec.main);
  assert.ok(rec.totalMinutes > 0);
  assert.ok(rec.diet.every((d) => DIETS.includes(d)));
  assert.ok(rec.occasions.every((o) => OCCASIONS.includes(o)));
  // the list carries what the app needs to filter and search without more requests
  const item = (await (await f('/api/recipes')).json()).find((r) => r.id === id);
  assert.ok(item.course && Array.isArray(item.ing) && item.ing.length);
  for (const p of [`/img/${id}.jpg`, `/img/${id}-thumb.jpg`]) {
    const r = await f(p);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'image/jpeg');
  }
  const dup = await (await f('/api/recipes', { method: 'POST', body: img })).json();
  assert.equal(dup.duplicate, true);
  await f(`/api/recipes/${id}`, { method: 'DELETE' });
  assert.equal((await f(`/api/recipes/${id}`)).status, 404);
  assert.equal((await f(`/img/${id}.jpg`)).status, 404);
});

test('multipart form upload works too (Shortcuts "Form" mode)', async () => {
  const fd = new FormData();
  fd.append('file', new Blob([png(500, 700, [10, 20, 30], 7)], { type: 'image/png' }), 'Screenshot.png');
  const r = await f('/api/recipes', { method: 'POST', body: fd });
  assert.equal(r.status, 201);
  const { id } = await r.json();
  await until(async () => (await (await f(`/api/recipes/${id}`)).json()).status === 'ready');
});

test('retry puts a recipe back through the reader', async () => {
  const { id } = await (await f('/api/recipes', { method: 'POST', body: png(400, 400, [1, 2, 3], 9) })).json();
  await until(async () => (await (await f(`/api/recipes/${id}`)).json()).status === 'ready');
  assert.equal((await f(`/api/recipes/${id}/retry`, { method: 'POST' })).status, 200);
  await until(async () => (await (await f(`/api/recipes/${id}`)).json()).status === 'ready');
});

test('garbage and empty uploads are rejected', async () => {
  assert.equal((await f('/api/recipes', { method: 'POST', body: Buffer.alloc(500, 1) })).status, 400);
  assert.equal((await f('/api/recipes', { method: 'POST', body: Buffer.alloc(0) })).status, 400);
});

test('a long screenshot is accepted and read', async () => {
  const { id } = await (await f('/api/recipes', { method: 'POST', body: png(1170, 5200, [5, 5, 5], 3) })).json();
  await until(async () => (await (await f(`/api/recipes/${id}`)).json()).status === 'ready');
});

test('up to 10 screenshots in one request become one recipe with every page kept', async () => {
  const form = () => { const fd = new FormData(); [31, 32].forEach((n) => fd.append('image', new Blob([png(420, 640, [n, 90, 40], n)], { type: 'image/png' }), `s${n}.png`)); return fd; };
  const res = await f('/api/recipes', { method: 'POST', body: form() });
  assert.equal(res.status, 201);
  const { id } = await res.json();
  const r = await until(async () => { const x = await (await f(`/api/recipes/${id}`)).json(); return x.status === 'ready' && x; });
  assert.equal(r.pages, 2);
  assert.equal((await f(`/img/${id}.jpg`)).status, 200);
  assert.equal((await f(`/img/${id}-1.jpg`)).status, 200);
  assert.equal((await f(`/img/${id}-2.jpg`)).status, 404);
  const list = await (await f('/api/recipes')).json();
  assert.equal(list.filter((x) => x.id === id).length, 1);
  assert.equal(list.find((x) => x.id === id).pages, 2);
  // same pair again (even in another order) is a duplicate, not a second recipe
  const fd = new FormData(); [32, 31].forEach((n) => fd.append('image', new Blob([png(420, 640, [n, 90, 40], n)], { type: 'image/png' }), `s${n}.png`));
  const again = await (await f('/api/recipes', { method: 'POST', body: fd })).json();
  assert.equal(again.id, id); assert.equal(again.duplicate, true); assert.match(again.message, /already in your box/);
});

test('pages beyond the 10th are ignored', async () => {
  const fd = new FormData(); for (let n = 41; n < 52; n++) fd.append('image', new Blob([png(420, 640, [n, 90, 40], n)], { type: 'image/png' }), `s${n}.png`);
  const { id } = await (await f('/api/recipes', { method: 'POST', body: fd })).json();
  const r = await until(async () => { const x = await (await f(`/api/recipes/${id}`)).json(); return x.status === 'ready' && x; });
  assert.equal(r.pages, 10);
  assert.equal((await f(`/img/${id}-9.jpg`)).status, 200);
  assert.equal((await f(`/img/${id}-10.jpg`)).status, 404);
});

async function addReady(seed) {
  const { id } = await (await f('/api/recipes', { method: 'POST', body: png(420, 640, [seed, 40, 90], seed) })).json();
  await until(async () => (await (await f(`/api/recipes/${id}`)).json()).status === 'ready');
  return id;
}

test('the cut-off warning can be dismissed, and a later re-read keeps it dismissed', async () => {
  const id = await addReady(23);
  const patch = (body) => f(`/api/recipes/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  let r = await (await patch({ incomplete: true })).json();
  assert.equal(r.incomplete, true);
  r = await (await patch({ incomplete: false })).json();
  assert.equal(r.incomplete, false);
  assert.equal(r.incompleteDismissed, true);
  assert.equal((await (await f(`/api/recipes/${id}`)).json()).incomplete, false);
});

test('"I made this" is recorded, and can be undone', async () => {
  const id = await addReady(21);
  assert.equal((await (await f(`/api/recipes/${id}`)).json()).madeAt ?? null, null);
  const on = await (await f(`/api/recipes/${id}/made`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ made: true }) })).json();
  assert.ok(on.madeAt > 0);
  assert.equal((await (await f('/api/recipes')).json()).find((r) => r.id === id).madeAt, on.madeAt);
  const off = await (await f(`/api/recipes/${id}/made`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ made: false }) })).json();
  assert.equal(off.madeAt, null);
  assert.equal((await f('/api/recipes/ffffffffffff/made', { method: 'POST' })).status, 404);
});

test('favourites can be set and undone', async () => {
  const id = await addReady(61);
  const post = (fav) => f(`/api/recipes/${id}/fav`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fav }) }).then((r) => r.json());
  assert.ok((await post(true)).favAt > 0);
  assert.ok((await (await f('/api/recipes')).json()).find((r) => r.id === id).favAt > 0);
  assert.equal((await post(false)).favAt, null);
  assert.equal((await f('/api/recipes/ffffffffffff/fav', { method: 'POST', body: '{}' })).status, 404);
});

test('the title can be changed, is trimmed, cannot be empty, and survives a re-read', async () => {
  const id = await addReady(71);
  const patch = (body) => f(`/api/recipes/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const r = await (await patch({ title: '   Mum’s   lemon   chicken ' })).json();
  assert.equal(r.title, 'Mum’s lemon chicken');
  assert.equal((await patch({ title: '   ' })).status, 400);
  assert.equal((await (await f(`/api/recipes/${id}`)).json()).title, 'Mum’s lemon chicken');
  await f(`/api/recipes/${id}/retry`, { method: 'POST' });
  const after = await until(async () => { const x = await (await f(`/api/recipes/${id}`)).json(); return x.status === 'ready' && x; });
  assert.equal(after.title, 'Mum’s lemon chicken');
  assert.ok(after.ingredients.length > 0);
});

test('a recipe that looks like one she has is flagged; Keep both clears it; deleting the original hides it', async () => {
  // The fake reader has only six sample recipes, so a handful of different screenshots must repeat some.
  const ids = [];
  for (let i = 0; i < 9; i++) ids.push(await addReady(90 + i * 7));
  const list = await (await f('/api/recipes')).json();
  const flagged = list.filter((r) => ids.includes(r.id) && r.dup);
  assert.ok(flagged.length >= 3, 'repeats should be flagged');
  const r = flagged[0];
  const original = list.find((x) => x.id === r.dup.of);
  assert.ok(original && original.title === r.title);
  assert.equal(r.dup.sameTitle, true);
  assert.equal(r.dup.strength, 'same');
  assert.equal(r.dup.ofTitle, original.title);
  assert.ok(r.dup.ofCreatedAt <= r.createdAt);
  assert.equal(flagged.some((x) => x.dup.of === x.id), false);

  assert.equal((await f(`/api/recipes/${r.id}/keep`, { method: 'POST' })).status, 200);
  assert.equal((await (await f('/api/recipes')).json()).find((x) => x.id === r.id).dup, null);
  assert.equal((await f('/api/recipes/ffffffffffff/keep', { method: 'POST' })).status, 404);

  const r2 = flagged.find((x) => x.id !== r.id && x.dup.of !== r.dup.of) || flagged[1];
  await f(`/api/recipes/${r2.dup.of}`, { method: 'DELETE' });
  assert.equal((await (await f('/api/recipes')).json()).find((x) => x.id === r2.id)?.dup ?? null, null);
});

test('a text backup restores a deleted recipe, never overwrites, and refuses files that are not backups', async () => {
  const id = await addReady(200);
  const res = await f('/api/export');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-disposition'), /recipe-box-backup-\d{4}-\d{2}-\d{2}\.json/);
  const backup = await res.json();
  const mine = backup.recipes.find((r) => r.id === id);
  assert.ok(mine && mine.title && Array.isArray(mine.ingredients) && !('status' in mine));
  const post = (body) => f('/api/import', { method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) });

  const again = await (await post(backup)).json();       // everything is already there
  assert.equal(again.added, 0); assert.ok(again.skipped >= 1);

  await f(`/api/recipes/${id}`, { method: 'DELETE' });
  assert.equal((await f(`/api/recipes/${id}`)).status, 404);
  const back = await (await post(backup)).json();
  assert.ok(back.added >= 1);
  const r = await (await f(`/api/recipes/${id}`)).json();
  assert.equal(r.title, mine.title); assert.equal(r.status, 'ready');
  assert.equal((await f(`/img/${id}-thumb.jpg`)).status, 404);   // text only: no screenshots come back
  assert.ok((await (await f('/api/recipes')).json()).some((x) => x.id === id));

  assert.equal((await post('not json')).status, 400);
  assert.equal((await post({ recipes: [{ id: 'abc123', title: 'No ingredients' }] })).status, 400);
  assert.equal((await post((await (await f('/api/recipes')).json()).map(({ ing, ...x }) => x))).status, 400); // list summaries are not backups
  assert.equal((await f('/backup.html')).status, 200);
});

test('a recipe link becomes a recipe; tracking junk is ignored; the same page is not added twice', async () => {
  const post = (url) => f('/api/recipes/link', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url }) });
  const res = await post('recipes.test/pancakes?utm_source=newsletter');
  assert.equal(res.status, 201);
  const { id } = await res.json();
  const r = await until(async () => { const x = await (await f(`/api/recipes/${id}`)).json(); return x.status === 'ready' && x; });
  assert.equal(r.title, 'Lemon Ricotta Pancakes');
  assert.equal(r.url, 'https://recipes.test/pancakes');
  assert.equal(r.source, 'recipes.test');
  assert.deepEqual(r.ingredients[0].items.length, 5);
  assert.deepEqual(r.steps, ['Whisk everything.', 'Fry in butter until golden.']);
  assert.equal(r.course, 'Breakfast');
  const again = await (await post('https://recipes.test/pancakes?fbclid=abc#x')).json();
  assert.equal(again.id, id); assert.equal(again.duplicate, true); assert.match(again.message, /already in your box/);
});

test('the Shortcut can share a link the same way it shares a screenshot', async () => {
  // 1. the link as a small plain-text body to the screenshot address
  const a = await f('/api/recipes', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'Lemon pancakes https://recipes.test/shared-one?utm_source=share' });
  assert.equal(a.status, 201);
  const { id } = await a.json();
  const r = await until(async () => { const x = await (await f(`/api/recipes/${id}`)).json(); return x.status === 'ready' && x; });
  assert.equal(r.url, 'https://recipes.test/shared-one');
  // 2. the link in a form field, with no picture
  const fd = new FormData(); fd.append('text', 'https://recipes.test/shared-two');
  assert.equal((await f('/api/recipes', { method: 'POST', body: fd })).status, 201);
  // 3. an app link is refused with a message the Shortcut can show
  const bad = await f('/api/recipes', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'https://www.tiktok.com/@x/video/1' });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /screenshot/);
  // 4. and a picture still goes the picture way
  const pic = await f('/api/recipes', { method: 'POST', body: png(420, 640, [7, 7, 7], 77) });
  assert.equal(pic.status, 201);
});

test('a link wrapped in a file by the Shortcut is still read as a link; unknown files say what arrived', async () => {
  const webloc = `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>URL</key><string>https://recipes.test/wrapped</string></dict></plist>`;
  const a = await f('/api/recipes', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: Buffer.from(webloc) });
  assert.equal(a.status, 201);
  const { id } = await a.json();
  assert.equal((await until(async () => { const x = await (await f(`/api/recipes/${id}`)).json(); return x.status === 'ready' && x; })).url, 'https://recipes.test/wrapped');
  const fd = new FormData(); fd.append('file', new Blob([webloc]), 'Recipe.webloc');
  const viaForm = await f('/api/recipes', { method: 'POST', body: fd });
  assert.deepEqual({ ...(await viaForm.json()), message: 0 }, { id, duplicate: true, message: 0 });   // same page, same recipe
  const odd = await f('/api/recipes', { method: 'POST', body: Buffer.from('%PDF-1.4 ' + 'x'.repeat(300)) });
  assert.equal(odd.status, 400);
  assert.match((await odd.json()).error, /picture or a link.*Received.*PDF/);
});

test('Safari sharing the page itself (not the address) still makes a recipe, from the page content', async () => {
  const page = `<!doctype html><html><head><link rel="canonical" href="https://www.recipes.test/teriyaki-tofu/?utm_source=x"><script src="https://api.recipeyield.io/w.js"></script>
    <script type="application/ld+json">{"@type":"Recipe","name":"Teriyaki Tofu","recipeIngredient":["1 block tofu","1/4 cup teriyaki sauce","1 tbsp cornstarch"],"recipeInstructions":"Press the tofu for 15 minutes.\\nBake with the sauce until golden and sticky."}</script></head><body></body></html>`;
  const archive = Buffer.concat([Buffer.from('bplist00\xd1\x01\x02WebMainResource', 'latin1'), Buffer.from(page), Buffer.from('\x08\x0bhttps://api.recipeyield.io/', 'latin1')]);
  const a = await f('/api/recipes', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: archive });
  assert.equal(a.status, 201);
  const { id } = await a.json();
  const r = await until(async () => { const x = await (await f(`/api/recipes/${id}`)).json(); return x.status === 'ready' && x; });
  assert.equal(r.title, 'Teriyaki Tofu');
  assert.equal(r.url, 'https://www.recipes.test/teriyaki-tofu/');
  assert.equal(r.source, 'recipes.test');
  assert.ok(!('pageText' in r), 'the stored page text is dropped once read');
  assert.deepEqual(r.steps, ['Press the tofu for 15 minutes.', 'Bake with the sauce until golden and sticky.']);
  const twice = await (await f('/api/recipes', { method: 'POST', body: archive })).json();
  assert.equal(twice.id, id); assert.equal(twice.duplicate, true);
  const listed = (await (await f('/api/recipes')).json()).find((x) => x.id === id);
  assert.ok(listed.resharedAt >= listed.createdAt, 'sharing it again marks it so the app can show it at the top');
});

test('errors and "already have it" both carry a message the Shortcut can show', async () => {
  const bad = await f('/api/recipes/link', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: 'https://www.tiktok.com/@a/video/1' }) });
  const b = await bad.json();
  assert.equal(b.message, b.error);
  const ok = await (await f('/api/recipes/link', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: 'https://recipes.test/pancakes' }) })).json();
  assert.equal(ok.duplicate, true);
  assert.equal(ok.message, 'That one is already in your box.');
});

test('links she cannot use are refused or fail with a plain message', async () => {
  const post = (url) => f('/api/recipes/link', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url }) });
  const social = await post('https://www.instagram.com/reel/xyz');
  assert.equal(social.status, 400);
  assert.match((await social.json()).error, /screenshot/);
  assert.equal((await post('not a link')).status, 400);
  assert.equal((await f('/api/recipes/link', { method: 'POST', body: 'nope' })).status, 400);
  const { id } = await (await post('https://blocked.test/secret-recipe')).json();
  const failed = await until(async () => { const x = await (await f(`/api/recipes/${id}`)).json(); return x.status === 'failed' && x; });
  assert.match(failed.error, /won't let the app read it/);
});

test('tags can be fixed by hand; bad values are refused or dropped; a re-read keeps the fixes', async () => {
  const id = await addReady(33);
  const json = { 'content-type': 'application/json' };
  const patch = (body) => f(`/api/recipes/${id}`, { method: 'PATCH', headers: json, body: JSON.stringify(body) });

  assert.equal((await patch({ course: 'Lunch' })).status, 400);
  const r = await (await patch({ course: 'Sweets', diet: ['Gluten-free', 'Keto'], occasions: ['Holiday'] })).json();
  assert.equal(r.course, 'Sweets');
  assert.deepEqual(r.diet, ['Gluten-free']); // "Keto" is not in the vocabulary
  assert.deepEqual(r.occasions, ['Holiday']);

  await f(`/api/recipes/${id}/retry`, { method: 'POST' });
  const again = await until(async () => { const x = await (await f(`/api/recipes/${id}`)).json(); return x.status === 'ready' && x; });
  assert.equal(again.course, 'Sweets');
  assert.deepEqual(again.diet, ['Gluten-free']);
  assert.ok(again.title); // everything else was re-read
});

test('a recipe can be fixed by hand, keeps the fix through a re-read, and can be reverted', async () => {
  const { id } = await (await f('/api/recipes', { method: 'POST', body: png(410, 410, [9, 8, 7], 41) })).json();
  const get = async () => (await f(`/api/recipes/${id}`)).json();
  const ready = () => until(async () => { const r = await get(); return r.status === 'ready' && r; });
  const first = await ready();
  const patch = (body) => f(`/api/recipes/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await patch({ ingredients: [{ section: '', items: ['2 pears'] }], source: 'Gran' })).status, 200);
  await f(`/api/recipes/${id}/retry`, { method: 'POST' });
  const again = await ready();
  assert.deepEqual(again.ingredients[0].items, ['2 pears']);
  assert.equal(again.source, 'Gran');
  assert.equal((await (await f('/api/recipes')).json()).find((r) => r.id === id).source, 'Gran');
  assert.equal((await patch({ ingredients: [], steps: [] })).status, 400);
  const back = await (await f(`/api/recipes/${id}/revert`, { method: 'POST' })).json();
  assert.deepEqual(back.ingredients, first.ingredients);
  assert.equal(back.source, first.source);
});

test('read again shows a fresh reading and changes nothing until it is accepted', async () => {
  const { id } = await (await f('/api/recipes', { method: 'POST', body: png(411, 411, [9, 8, 70], 42) })).json();
  const get = async () => (await f(`/api/recipes/${id}`)).json();
  const first = await until(async () => { const r = await get(); return r.status === 'ready' && r; });
  assert.equal((await f(`/api/recipes/${id}/reread/apply`, { method: 'POST' })).status, 409);
  await f(`/api/recipes/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ source: 'Gran' }) });
  await f(`/api/recipes/${id}/fav`, { method: 'POST', body: '{"fav":true}' });
  const before = await get();
  const { next, kept } = await (await f(`/api/recipes/${id}/reread`, { method: 'POST' })).json();
  assert.deepEqual(kept, ['source']);
  assert.equal(next.source, 'Gran');
  assert.deepEqual(next.ingredients, first.ingredients);
  assert.deepEqual(await get(), before);
  const saved = await (await f(`/api/recipes/${id}/reread/apply`, { method: 'POST' })).json();
  assert.equal(saved.source, 'Gran');
  assert.ok(saved.favAt);
});

test('a source can be renamed, travels with a backup, and can be separated again', async () => {
  const { id } = await (await f('/api/recipes', { method: 'POST', body: png(420, 420, [8, 6, 4], 52) })).json();
  const get = async () => (await f(`/api/recipes/${id}`)).json();
  await until(async () => (await get()).status === 'ready');
  const post = (p, body) => f(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  await f(`/api/recipes/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ source: 'Aunt Jo' }) });
  assert.equal((await (await post('/api/sources', { from: 'web:aunt jo', name: 'Joanna' })).json()).key, 'web:joanna');
  assert.equal((await get()).sourceAs.label, 'Joanna');
  assert.equal((await get()).source, 'Aunt Jo'); // the recipe itself is not rewritten
  assert.equal((await (await f('/api/recipes')).json()).find((r) => r.id === id).sourceAs.key, 'web:joanna');
  assert.deepEqual(await (await f('/api/sources')).json(), [{ from: 'web:aunt jo', was: 'Aunt Jo', key: 'web:joanna' }]);
  const backup = await (await f('/api/export')).json();
  await post('/api/sources/separate', { from: 'web:aunt jo' });
  assert.equal((await get()).sourceAs, undefined);
  await post('/api/import', backup);
  assert.equal((await get()).sourceAs.label, 'Joanna');
});

test('dismissals on Needs attention are kept and travel with a backup', async () => {
  const post = (p, body) => f(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const key = 'pair:web:a|web:b';
  assert.equal((await post('/api/ignored', { key })).status, 200);
  assert.equal((await post('/api/ignored', { key: 'nonsense' })).status, 400);
  const backup = await (await f('/api/export')).json();
  await post('/api/ignored', { key, on: false });
  assert.deepEqual(await (await f('/api/ignored')).json(), []);
  await post('/api/import', backup);
  assert.deepEqual(await (await f('/api/ignored')).json(), [key]);
});

test('the weekly schedule saves a backup that restores a deleted recipe', async () => {
  const { id } = await (await f('/api/recipes', { method: 'POST', body: png(430, 430, [7, 5, 3], 63) })).json();
  await until(async () => (await (await f(`/api/recipes/${id}`)).json()).status === 'ready');
  assert.equal((await f('/cdn-cgi/handler/scheduled')).status, 200);
  const [latest] = await (await f('/api/backups')).json();
  assert.match(latest.name, /^recipe-box-backup-\d{4}-\d{2}-\d{2}\.json$/);
  assert.ok(latest.recipes >= 1);
  assert.ok((await (await f(`/api/backups/${latest.name}`)).json()).recipes.some((r) => r.id === id));
  await f(`/api/recipes/${id}`, { method: 'DELETE' });
  assert.equal((await (await f(`/api/backups/${latest.name}/restore`, { method: 'POST' })).json()).added, 1);
  assert.equal((await f(`/api/recipes/${id}`)).status, 200);
  assert.equal((await f('/api/backups', { method: 'POST' })).status, 200);
  assert.equal((await f('/api/backups/recipe-box-backup-1999-01-01.json')).status, 404);
  assert.equal((await fetch(`${BASE}/api/backups`)).status, 401);
});
