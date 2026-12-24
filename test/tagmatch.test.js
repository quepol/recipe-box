import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mainMatches, stemWords } from '../public/tags.js';

test('plurals and case are folded', () => {
  for (const [a, b] of [['Cookie', 'Cookies'], ['Brownie', 'brownies'], ['Berry', 'Berries'], ['Tomato', 'tomatoes'], ['Egg', 'Eggs'], ['Peach', 'Peaches'], ['Noodle', 'noodles']]) {
    assert.ok(mainMatches(a, b) && mainMatches(b, a), `${a} / ${b}`);
  }
});

test('words that only look plural are left alone', () => {
  assert.deepEqual(stemWords('Hummus Couscous Bass Asparagus'), ['hummus', 'couscous', 'bass', 'asparagus']);
});

test('a tag finds longer mains that start or end with it, not the other way round', () => {
  assert.ok(mainMatches('Chicken thighs', 'Chicken'));
  assert.ok(mainMatches('Chicken soup', 'Chicken'));
  assert.ok(mainMatches('Chicken soup', 'Soup'));
  assert.ok(mainMatches('Rice pudding', 'Pudding'));
  assert.ok(mainMatches('Ground turkey', 'Turkey'));
  assert.ok(!mainMatches('Chicken', 'Chicken thighs'));
  assert.ok(!mainMatches('Chicken', 'Chicken soup'));
  assert.ok(!mainMatches('Chickpeas', 'Chicken'));
  assert.ok(!mainMatches('Ginger beer', 'Gin'));
});

test('dish-type tags match only the end of a name', () => {
  assert.ok(mainMatches('Gin cocktail', 'Cocktail'));
  assert.ok(!mainMatches('Cocktail sauce', 'Cocktail'));
  assert.ok(!mainMatches('Salad dressing', 'Salad'));
  assert.ok(mainMatches('Salad dressing', 'Dressing'));
});

test('aliases and exceptions', () => {
  assert.ok(mainMatches('Margarita', 'Cocktail'));
  assert.ok(mainMatches('Oatmeal', 'Oats'));
  assert.ok(mainMatches('Vinaigrette', 'Dressing'));
  assert.ok(!mainMatches('Rice cakes', 'Cake'));
  assert.ok(!mainMatches('Rice cake bars', 'Cake'));
  assert.ok(mainMatches('Rice cake bars', 'Bars'));
  assert.ok(mainMatches('Rice cakes', 'Rice'));
});

test('on a real list of 177 main ingredients the families come out right', () => {
  const rows = fs.readFileSync(new URL('./fixtures/mains.txt', import.meta.url), 'utf8').trim().split('\n').map((l) => l.slice(0, l.lastIndexOf('|')));
  assert.equal(rows.length, 177);
  const under = (tag) => rows.filter((m) => m.toLowerCase() !== tag.toLowerCase() && mainMatches(m, tag)).sort();
  assert.deepEqual(under('Cocktail'), ['Cachaça', 'Gin cocktail', 'Margarita']);
  assert.deepEqual(under('Gin'), ['Gin cocktail']);
  assert.deepEqual(under('Soup'), ['Chicken noodle soup', 'Chicken soup', 'Noodle soup']);
  assert.deepEqual(under('Salad'), ['Chicken salad', 'Egg salad', 'Rice salad', 'Salmon salad', 'Vegetable salad']);
  assert.equal(under('Bars').length, 8);
  assert.ok(under('Sauce').includes('Cocktail sauce') && under('Sauce').includes('Gravy'));
  assert.ok(!under('Cake').includes('Rice cakes'));
  assert.deepEqual(under('Oats'), ['Baked oats', 'Blended oats', 'Oatmeal', 'Overnight oats']);
  assert.ok(under('Chicken').includes('Chicken soup'));
  assert.ok(under('Rice').includes('Rice paper chips')); // an ingredient tag still matches the start of a name
});

test('empty values never match', () => {
  assert.ok(!mainMatches('', 'Chicken'));
  assert.ok(!mainMatches('Chicken', ''));
  assert.ok(!mainMatches(undefined, 'Chicken'));
});
