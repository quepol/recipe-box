import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mainMatches, stemWords, titleEnds, dishName, DISH_TYPES } from '../public/tags.js';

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

test('a title ends with a tag only when the dish itself does', () => {
  assert.equal(dishName('Chicken Salad with Peanut Ginger Dressing'), 'Chicken Salad');
  assert.equal(dishName('Cocktail Sauce Recipe (Seafood Sauce)'), 'Cocktail Sauce');
  assert.ok(titleEnds('Chopped Broccoli Salad', 'Salad'));
  assert.ok(titleEnds('Shrimp Soba Noodle Salad', 'Salad'));
  assert.ok(titleEnds('Smashed Cucumber Salad', 'cucumber salad'));
  assert.ok(titleEnds('Sweet Potato Brownies with Date Caramel', 'Brownies'));
  assert.ok(!titleEnds('Chicken Caesar Salad Pizza', 'Salad'));
  assert.ok(titleEnds('Chicken Caesar Salad Pizza', 'Pizza'));
  assert.ok(!titleEnds('Homemade Date Salad Dressing', 'Salad'));
  assert.ok(!titleEnds('Ground Chicken Kofta with Yogurt Sauce and Salad', 'Salad'));
  assert.ok(!titleEnds('Chicken & Refried Bean Soup', 'Chicken'));
  assert.ok(titleEnds('Chicken & Refried Bean Soup', 'Soup'));
  assert.ok(!titleEnds('Meatballs with Marinara Sauce', 'Sauce'));
  assert.ok(!titleEnds('', 'Salad') && !titleEnds('Salad', ''));
});

test('on 319 real titles the dish types are found by name as well as by main ingredient', () => {
  const R = fs.readFileSync(new URL('./fixtures/titles.txt', import.meta.url), 'utf8').trim().split('\n').map((l) => { const k = l.lastIndexOf('|'); return { title: l.slice(0, k), main: l.slice(k + 1) }; });
  assert.equal(R.length, 319);
  const has = (r, t) => mainMatches(r.main, t) || titleEnds(r.title, t);
  const n = (t) => R.filter((r) => has(r, t)).length;
  assert.equal(n('Salad'), 19);
  assert.ok(n('Bowl') >= 14 && n('Sandwich') === 5 && n('Bake') === 6);
  for (const title of ['Chicken Caesar Salad Pizza', 'Homemade Date Salad Dressing', 'Ground Chicken Kofta with Yogurt Sauce and Salad']) {
    assert.ok(!has(R.find((r) => r.title === title), 'Salad'), title);
  }
  assert.ok(!has(R.find((r) => r.title === 'Chicken & Refried Bean Soup'), 'Chicken'));
  // every type on the list is a real word the tag pages can use
  assert.ok(DISH_TYPES.every((t) => stemWords(t).length === 1 || t === 'Tacos'));
});
