import test from 'node:test';
import assert from 'node:assert/strict';
import { lookalikes, pairKey } from '../public/lookalike.js';

const s = (label, n = 1) => ({ key: `k:${label}`, label, n });
const found = (a, b) => lookalikes([s(a), s(b)]).length === 1;

test('spellings of one source are suggested', () => {
  for (const [a, b] of [['smittenkitchen.com', 'Smitten Kitchen'], ['@bromabakery', 'Broma Bakery'], ['The Modern Proper', 'Modern Proper'],
    ["Sally's Baking", "Sally's Baking Addiction"], ['@madeleinerascan', '@madelainerascan'], ['Bon Appétit', 'Bon Appetit']]) assert.ok(found(a, b), `${a} / ${b}`);
});

test('different sources are not', () => {
  for (const [a, b] of [['Bon Appetit', 'Smitten Kitchen'], ['@deb', '@dev'], ['Food52', 'Food Network']]) assert.ok(!found(a, b), `${a} / ${b}`);
});

test('the one with more recipes is kept, and a dismissed pair stays dismissed', () => {
  const small = s('smittenkitchen.com'), big = s('Smitten Kitchen', 4);
  assert.deepEqual(lookalikes([small, big])[0], [big, small]);
  assert.deepEqual(lookalikes([small, big], new Set([pairKey(big, small)])), []);
});
