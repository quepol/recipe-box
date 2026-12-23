import test from 'node:test';
import assert from 'node:assert/strict';
import { findOriginal, sourceInfo } from '../public/sources.js';

const find = (r) => findOriginal(r, sourceInfo(r.source, r.url));

test('an NYT Cooking screenshot gets a search for its title', () => {
  const f = find({ title: 'Pasta e Ceci', source: 'NYT Cooking' });
  assert.equal(f.name, 'NYT Cooking');
  assert.equal(f.url, 'https://cooking.nytimes.com/search?q=Pasta%20e%20Ceci');
});

test('the usual NYT spellings count, and odd characters are escaped', () => {
  for (const source of ['Alison Roman, NYT Cooking', 'New York Times Cooking', 'cooking.nytimes.com']) {
    assert.ok(find({ title: 'Mac & Cheese?', source }), source);
  }
  assert.equal(find({ title: "Sam's Mac & Cheese?", source: 'NYT Cooking' }).url, 'https://cooking.nytimes.com/search?q=Sam\'s%20Mac%20%26%20Cheese%3F');
});

test('no search link when the page is already saved, the title is blank, or it is another source', () => {
  assert.equal(find({ title: 'X', source: 'NYT Cooking', url: 'https://cooking.nytimes.com/recipes/1' }), null);
  assert.equal(find({ title: '  ', source: 'NYT Cooking' }), null);
  assert.equal(find({ title: 'X', source: "America's Test Kitchen" }), null);
  assert.equal(find({ title: 'X', source: '@somebody on Instagram' }), null);
  assert.equal(find({ title: 'X', source: '' }), null);
});
