import test from 'node:test';
import assert from 'node:assert/strict';
import { tidyTitle } from '../public/tags.js';

test('notes about the screenshot are stripped from titles', () => {
  assert.equal(tidyTitle('Yeast Dough (title not shown)'), 'Yeast Dough');
  assert.equal(tidyTitle('Savory Veggie Oat Recipe (title cut off)'), 'Savory Veggie Oat Recipe');
  assert.equal(tidyTitle('Teriyaki Sauce (partial recipe)'), 'Teriyaki Sauce');
  assert.equal(tidyTitle('Untitled recipe (ingredient list only)'), 'Untitled recipe');
  assert.equal(tidyTitle("Untitled recipe from America's Test Kitchen (title not shown)"), "Untitled recipe from America's Test Kitchen");
});

test('brackets that are part of the name stay', () => {
  for (const t of ['Fonuts (Fake Donuts)', 'French Vanilla Cold Brew (60 Calories)', 'Egg Mayo (Low-Calorie Mayonnaise)', "Spumone (or crema) al caffè", 'Meatballs (with Marinara Sauce)', 'Simple Soup']) assert.equal(tidyTitle(t), t);
});

test('an empty title becomes Untitled recipe', () => {
  assert.equal(tidyTitle(''), 'Untitled recipe');
  assert.equal(tidyTitle(undefined), 'Untitled recipe');
  assert.equal(tidyTitle('(title not shown)'), 'Untitled recipe');
});
