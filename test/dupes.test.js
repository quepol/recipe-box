import test from 'node:test';
import assert from 'node:assert/strict';
import { compare, findDuplicate, signature, normTitle } from '../src/dupes.js';

const rec = (id, title, items) => ({ id, title, ingredients: [{ section: '', items }] });
const cab = ['1 large head of cabbage', '1 lb ground beef', '1 cup cooked rice', '1 onion, diced', '2 cloves garlic', '1 can tomato sauce', '1 egg', 'Salt and pepper'];

test('the same recipe saved twice is flagged as the same', () => {
  const m = findDuplicate(signature(rec('b', 'Cabbage Rolls', cab)), [signature(rec('a', 'Cabbage Rolls', cab))]);
  assert.equal(m.of, 'a'); assert.equal(m.strength, 'same'); assert.equal(m.sameTitle, true); assert.equal(m.matched, m.total);
});

test('notes, punctuation and filler words in the title do not matter', () => {
  assert.equal(normTitle('Meatballs (with Marinara Sauce)'), normTitle('Meatballs with Marinara Sauce'));
  assert.equal(normTitle('Easy Cabbage Rolls Recipe'), 'cabbage rolls');
  assert.equal(normTitle('Yeast Dough (title not shown)'), 'yeast dough');
});

test('a retitled copy with the same ingredients is "similar", not "same"', () => {
  const m = findDuplicate(signature(rec('b', 'Stuffed Cabbage', cab)), [signature(rec('a', 'Cabbage Rolls', cab))]);
  assert.equal(m.strength, 'similar'); assert.equal(m.sameTitle, false);
});

test('two different recipes that share a title are not flagged', () => {
  const other = ['2 cups flour', '1 cup sugar', '2 eggs', '1 tsp vanilla', '1/2 cup butter'];
  const bread = ['3 cups flour', '1 tsp yeast', '1 tsp salt', '1 cup water', '2 tbsp olive oil'];
  assert.equal(compare(signature(rec('a', 'Simple Bread', bread)), signature(rec('b', 'Simple Bread', other))), null);
});

test('different recipes are left alone, and untitled ones never match on title', () => {
  const pasta = ['400 g spaghetti', '4 cloves garlic', '1/2 cup olive oil', '1 tsp chili flakes', 'Parsley'];
  assert.equal(findDuplicate(signature(rec('b', 'Aglio e Olio', pasta)), [signature(rec('a', 'Cabbage Rolls', cab))]), null);
  assert.equal(compare(signature(rec('a', 'Untitled recipe', ['1 egg'])), signature(rec('b', 'Untitled recipe (title not shown)', ['2 cups milk']))), null);
});

test('a copy with a few ingredients missing is still caught by title', () => {
  const m = findDuplicate(signature(rec('b', 'Cabbage Rolls', cab.slice(0, 4))), [signature(rec('a', 'Cabbage Rolls', cab))]);
  assert.ok(m && m.sameTitle);
});
