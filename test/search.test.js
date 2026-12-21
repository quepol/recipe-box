import test from 'node:test';
import assert from 'node:assert/strict';
import { parseQuery, score } from '../public/search.js';

const rec = (title, ing = [], extra = {}) => ({ title, main: '', course: null, diet: [], occasions: [], ing, ...extra });
const find = (q, list) => list.map((r) => [r, score(r, parseQuery(q))]).filter((x) => x[1] > 0).sort((a, b) => b[1] - a[1]).map((x) => x[0].title);

test('a word matches the start of a word, not the middle', () => {
  const u = parseQuery('ice');
  assert.equal(score(rec('Lemon juice tart', ['1 cup rice', 'diced onion']), u), 0);
  assert.ok(score(rec('X', ['ice water']), u) > 0);
  assert.ok(score(rec('Chicken', []), parseQuery('chick')) > 0);
});

test('ice cream finds ice cream first, not ice water + sour cream', () => {
  const list = [
    rec('The Best Chili', ['diced tomatoes', 'sour cream']),
    rec('Meringue Pie', ['ice water', 'cream of tartar']),
    rec('Strawberry Cheesecake Ice Cream', ['cream cheese'], { main: 'Ice cream' }),
    rec('Single-Serve Cookie', ['non-dairy ice cream of choice']),
  ];
  const got = find('Ice cream', list);
  assert.equal(got[0], 'Strawberry Cheesecake Ice Cream');
  assert.ok(!got.includes('The Best Chili'));
  assert.deepEqual(got.slice(-2), ['Single-Serve Cookie', 'Meringue Pie'].sort((a, b) => got.indexOf(a) - got.indexOf(b)));
  assert.ok(got.indexOf('Single-Serve Cookie') < got.indexOf('Meringue Pie')); // phrase in an ingredient beats scattered words
});

test('quotes ask for the exact words together', () => {
  const list = [rec('Ice Cream Cake'), rec('Cream of Ice Soup'), rec('Egg tart', ['2 eggs'])];
  assert.deepEqual(find('"ice cream"', list), ['Ice Cream Cake']);
  assert.deepEqual(find('“ice cream”', list), ['Ice Cream Cake']); // curly quotes from the phone keyboard
  assert.deepEqual(find('"egg"', list), ['Egg tart']);
  assert.deepEqual(find('"ice cream', list), ['Ice Cream Cake']); // unclosed quote still works
  assert.equal(find('"ice cream" cake', list).length, 1);
});

test('an empty or quotes-only query matches everything', () => {
  assert.equal(parseQuery('  ').length, 0);
  assert.equal(parseQuery('""').length, 0);
  assert.equal(score(rec('A'), []), 1);
});

test('accents and punctuation behave', () => {
  assert.ok(score(rec('Margarita', ['jalapeño slices']), parseQuery('jalapeño')) > 0);
  assert.ok(score(rec('4-Ingredient Bites'), parseQuery('ingredient')) > 0);
});
