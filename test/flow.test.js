import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { createApp } from '../server/index.js';
import { sliceForReading } from '../server/images.js';

const KEY = 'test-key-123456';
const png = (w, h) => sharp({ create: { width: w, height: h, channels: 3, background: '#fff' } }).png().toBuffer();

async function boot(extract) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-'));
  const server = createApp({ dataDir: dir, appKey: KEY, extract }).listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const f = (p, o = {}) => fetch(base + p, { ...o, headers: { 'x-key': KEY, ...(o.headers || {}) } });
  return { base, f, close: () => server.close() };
}
const until = async (fn) => { for (let i = 0; i < 50; i++) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 50)); } throw new Error('timeout'); };

const good = async () => ({ is_recipe: true, title: 'Pancakes', ingredients: [{ section: '', items: ['1 cup flour'] }], steps: ['Mix.'] });

test('locked without key', async () => {
  const { base, close } = await boot(good);
  assert.equal((await fetch(base + '/api/recipes')).status, 401);
  assert.equal((await fetch(base + '/api/recipes', { headers: { 'x-key': 'wrong-key-123456' } })).status, 401);
  close();
});

test('upload -> pending -> ready, duplicate ignored, delete', async () => {
  const { f, close } = await boot(good);
  const img = await png(600, 900);
  const up = await f('/api/recipes', { method: 'POST', headers: { 'content-type': 'image/png' }, body: img });
  assert.equal(up.status, 201);
  const { id } = await up.json();
  const rec = await until(async () => { const r = await (await f(`/api/recipes/${id}`)).json(); return r.status === 'ready' && r; });
  assert.equal(rec.title, 'Pancakes');
  const dup = await (await f('/api/recipes', { method: 'POST', body: img })).json();
  assert.equal(dup.duplicate, true);
  assert.equal((await (await f('/api/recipes')).json()).length, 1);
  assert.equal((await f(`/img/${id}-thumb.jpg`)).status, 200);
  await f(`/api/recipes/${id}`, { method: 'DELETE' });
  assert.equal((await (await f('/api/recipes')).json()).length, 0);
  close();
});

test('non-recipe and errors surface as friendly failures; retry works', async () => {
  let n = 0;
  const { f, close } = await boot(async () => {
    n++;
    if (n === 1) return { is_recipe: false, problem: 'This looks like a photo of a dog.' };
    if (n === 2) throw new Error('boom');
    return good();
  });
  const { id } = await (await f('/api/recipes', { method: 'POST', body: await png(300, 300) })).json();
  let r = await until(async () => { const x = await (await f(`/api/recipes/${id}`)).json(); return x.status === 'failed' && x; });
  assert.match(r.error, /dog/);
  await f(`/api/recipes/${id}/retry`, { method: 'POST' });
  r = await until(async () => { const x = await (await f(`/api/recipes/${id}`)).json(); return x.status === 'failed' && /Try again/.test(x.error) && x; });
  await f(`/api/recipes/${id}/retry`, { method: 'POST' });
  await until(async () => (await (await f(`/api/recipes/${id}`)).json()).status === 'ready');
  close();
});

test('garbage upload is rejected', async () => {
  const { f, close } = await boot(good);
  const r = await f('/api/recipes', { method: 'POST', body: Buffer.alloc(500, 1) });
  assert.equal(r.status, 400);
  close();
});

test('tall screenshots are sliced, short ones are not', async () => {
  assert.equal((await sliceForReading(await png(1170, 2532))).length, 2);
  assert.equal((await sliceForReading(await png(1170, 1800))).length, 1);
  const many = await sliceForReading(await png(400, 20000), { maxSlices: 8 });
  assert.equal(many.length, 8);
});

test('multipart form upload works too (Shortcuts "Form" mode)', async () => {
  const { f, close } = await boot(good);
  const fd = new FormData();
  fd.append('file', new Blob([await png(500, 700)], { type: 'image/png' }), 'Screenshot.png');
  const r = await f('/api/recipes', { method: 'POST', body: fd });
  assert.equal(r.status, 201);
  const { id } = await r.json();
  await until(async () => (await (await f(`/api/recipes/${id}`)).json()).status === 'ready');
  close();
});
