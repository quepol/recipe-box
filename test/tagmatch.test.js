import test from 'node:test';
import assert from 'node:assert/strict';
import { mainMatches, stemWords } from '../public/tags.js';

test('plurals and case are folded', () => {
  for (const [a, b] of [['Cookie', 'Cookies'], ['Brownie', 'brownies'], ['Berry', 'Berries'], ['Tomato', 'tomatoes'], ['Egg', 'Eggs'], ['Peach', 'Peaches'], ['Noodle', 'noodles']]) {
    assert.ok(mainMatches(a, b) && mainMatches(b, a), `${a} / ${b}`);
  }
});

test('words that only look plural are left alone', () => {
  assert.deepEqual(stemWords('Hummus Couscous Bass Asparagus'), ['hummus', 'couscous', 'bass', 'asparagus']);
});

test('a tag also finds longer mains that start with it, not the other way round', () => {
  assert.ok(mainMatches('Chicken thighs', 'Chicken'));
  assert.ok(mainMatches('Cookie bars', 'cookies'));
  assert.ok(!mainMatches('Chicken', 'Chicken thighs'));
  assert.ok(!mainMatches('Rice pudding', 'Pudding')); // must start the phrase, so "Pudding" is not "Rice pudding"
  assert.ok(!mainMatches('Chickpeas', 'Chicken'));
});

test('empty values never match', () => {
  assert.ok(!mainMatches('', 'Chicken'));
  assert.ok(!mainMatches('Chicken', ''));
  assert.ok(!mainMatches(undefined, 'Chicken'));
});
