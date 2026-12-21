import test from 'node:test';
import assert from 'node:assert/strict';
import { GROUPS, groupOf, isHighProtein, inGroup } from '../public/groups.js';
import { COURSES } from '../public/tags.js';

const r = (course, title, main = '', ing = []) => ({ course, title, main, ing });

test('every recipe lands in exactly one real group', () => {
  const names = new Set(GROUPS.map((g) => g.name));
  for (const c of [...COURSES, null, undefined]) assert.ok(names.has(groupOf(r(c, 'Anything'))), String(c));
});

test('dinners are sorted by what is in them', () => {
  assert.equal(groupOf(r('Dinner', 'Lemon Chicken Thighs', 'chicken')), 'Chicken & turkey');
  assert.equal(groupOf(r('Dinner', 'Chicken Noodle Soup', 'chicken soup')), 'Soups & stews');
  assert.equal(groupOf(r('Dinner', 'Slow-Roasted Chuck Roast', 'beef')), 'Beef, pork & fish');
  assert.equal(groupOf(r('Dinner', 'Easy Spicy Tuna Salad', 'tuna')), 'Beef, pork & fish');
  assert.equal(groupOf(r('Dinner', 'Crispy Tofu Rice Bowl', 'tofu')), 'Tofu & plant-based');
  assert.equal(groupOf(r('Dinner', "Southwest TVP 'Beef' Crunchwrap", 'beef')), 'Tofu & plant-based');
  assert.equal(groupOf(r('Dinner', 'Baked Mac and Cheese', 'mac and cheese')), 'Pasta & rice');
  assert.equal(groupOf(r('Dinner', 'Tamales', 'tamales')), 'More dinners');
});

test('sweets, sides and the rest', () => {
  assert.equal(groupOf(r('Sweets', 'Fudgy Protein Brownie Bars')), 'Brownies & bars');
  assert.equal(groupOf(r('Sweets', 'Raspberry Cheesecake Bowl')), 'Cakes & cheesecake');
  assert.equal(groupOf(r('Sweets', 'Tahini Chocolate Bark')), 'More sweets');
  assert.equal(groupOf(r('Sides & snacks', 'Tarragon Vinaigrette')), 'Sauces, dips & dressings');
  assert.equal(groupOf(r('Sides & snacks', 'Crispy Corn')), 'Sides & snacks');
  assert.equal(groupOf(r('Breakfast', 'Pancakes')), 'Breakfast');
  assert.equal(groupOf(r('Drinks', 'Iced Coffee')), 'Drinks');
});

test('high-protein cuts across the other groups', () => {
  const x = r('Sweets', 'Cottage Cheese Chocolate Cake');
  assert.ok(isHighProtein(x));
  assert.ok(inGroup(x, 'High-protein') && inGroup(x, 'Cakes & cheesecake'));
  assert.ok(isHighProtein(r('Breakfast', 'Oat Bake', 'oats', ['2 scoops protein powder'])));
  assert.ok(!isHighProtein(r('Dinner', 'Roast Chicken', 'chicken', ['1 chicken'])));
});
