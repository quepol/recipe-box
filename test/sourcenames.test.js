import test from 'node:test';
import assert from 'node:assert/strict';
import { renameSource, separateSource, resolve, shown } from '../src/sourcenames.js';

const recipes = [{ source: 'Smitten Kitchen' }, { source: 'smittenkitchen.com' }, { source: 'Deb' }, { source: '@deb on Instagram' }, { source: '' }];
const A = 'web:smitten kitchen', B = 'web:smittenkitchen com', C = 'web:deb';
const ok = (map, change) => { const r = renameSource(map, recipes, change); assert.ok(!r.error, r.error); return r; };
const labels = (map) => [...shown(map, recipes).values()].map((i) => i.label);

test('merging moves one source into another, including later imports of the old spelling', () => {
  const { map, key } = ok({}, { from: B, into: A });
  assert.equal(key, A);
  assert.equal(resolve(map, { source: 'SmittenKitchen.com' }).label, 'Smitten Kitchen');
});

test('renaming, then merging again, never leaves a chain', () => {
  let { map } = ok({}, { from: B, into: A });
  ({ map } = ok(map, { from: A, name: 'SK' }));
  assert.equal(resolve(map, recipes[1]).label, 'SK');
  ({ map } = ok(map, { from: 'web:sk', into: C }));
  for (const r of recipes.slice(0, 2)) assert.equal(resolve(map, r).key, C);
});

test('typing the name of another source merges with it', () => {
  const { map, key } = ok({}, { from: B, name: 'smitten kitchen' });
  assert.equal(key, A);
  assert.equal(map[B].to.label, 'Smitten Kitchen');
});

test('a change of capitals only, and changing back', () => {
  let { map } = ok({}, { from: C, name: 'DEB' });
  assert.ok(labels(map).includes('DEB'));
  ({ map } = ok(map, { from: C, name: 'Deb' }));
  assert.deepEqual(map, {});
});

test('a name starting with @ is an Instagram account', () => {
  const { map, key } = ok({}, { from: C, name: '@deb' });
  assert.equal(key, 'ig:deb');
  assert.equal(map[C].to.kind, 'instagram');
});

test('“No source noted”, empty names and unknown sources are refused', () => {
  for (const change of [{ from: 'none', name: 'x' }, { from: C, into: 'none' }, { from: C, name: '  ' }, { from: 'web:nope', name: 'x' }, { from: C, into: C }]) {
    assert.ok(renameSource({}, recipes, change).error, JSON.stringify(change));
  }
});

test('undoing a change of spelling takes merged sources back to the old one', () => {
  let { map } = ok({}, { from: B, into: A });
  ({ map } = ok(map, { from: A, name: 'SMITTEN KITCHEN' }));
  map = separateSource(map, A);
  assert.equal(map[B].to.label, 'Smitten Kitchen');
});
