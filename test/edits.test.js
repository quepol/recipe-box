import test from 'node:test';
import { noteBlocks } from '../public/edittext.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { cleanEdits, recordEdit, keepEdits, revertEdits } from '../src/edits.js';
import { ingredientsToText, textToIngredients, stepsToText, textToSteps } from '../public/edittext.js';

const read = { ingredients: [{ section: '', items: ['1 egg'] }], steps: ['Boil.'], source: '@a', course: 'Dinner', diet: [], occasions: [], main: 'Eggs', totalMinutes: 10 };
// The same steps the Worker takes: tidy, record, merge (undefined removes a key, as JSON does when stored).
const store = (r) => JSON.parse(JSON.stringify(r));
const edit = (cur, body) => store({ ...cur, ...recordEdit(cur, cleanEdits(cur, body).edit) });
const reread = (cur, fresh) => store({ ...cur, ...keepEdits(cur, fresh) });

test('a changed field is locked against re-reads; the others follow the reader', () => {
  const r = edit(read, { source: ' Sam ' });
  assert.equal(r.source, 'Sam');
  assert.deepEqual(r.original, { source: '@a' });
  const again = reread(r, { ...read, source: '@b', steps: ['Poach.'] });
  assert.equal(again.source, 'Sam');
  assert.deepEqual(again.steps, ['Poach.']);
  assert.equal(again.original.source, '@b');
});

test('revert puts back the reader’s version and unlocks', () => {
  const r = edit(edit(read, { source: 'x' }), { source: 'y', steps: ['Fry.'], diet: ['Vegetarian'] });
  const back = store({ ...r, ...revertEdits(r) });
  assert.equal(back.source, '@a');
  assert.deepEqual(back.steps, ['Boil.']);
  assert.deepEqual(back.diet, []);
  assert.equal(back.tagsEdited, false);
  assert.equal(back.original, undefined);
});

test('sending the same value, or putting it back by hand, leaves nothing locked', () => {
  assert.equal(edit(read, { source: '@a', steps: ['Boil.'] }).original, undefined);
  const r = edit(edit(read, { course: 'Drinks' }), { course: 'Dinner' });
  assert.equal(r.original, undefined);
  assert.equal(r.tagsEdited, false);
});

test('tags fixed before edit mode existed stay locked', () => {
  const old = { ...read, tagsEdited: true };
  const r = edit(old, { course: 'Drinks' });
  assert.equal(r.tagsEdited, true);
  assert.equal(r.original, undefined);
  assert.equal(reread(r, { ...read, course: 'Sweets' }).course, 'Drinks');
});

test('a recipe cannot be emptied', () => {
  assert.ok(cleanEdits(read, { ingredients: [], steps: [] }).error);
  assert.ok(!cleanEdits(read, { steps: [] }).error);
});

test('ingredient and step text round-trips, with and without headings', () => {
  const groups = [{ section: '', items: ['salt'] }, { section: 'Sauce', items: ['1 lime', 'oil'] }, { section: '', items: ['rice'] }];
  assert.deepEqual(textToIngredients(ingredientsToText(groups)), groups);
  assert.deepEqual(textToIngredients('a\n\nb'), [{ section: '', items: ['a', 'b'] }]);
  assert.deepEqual(textToSteps(stepsToText(['One.', 'Two.'])), ['One.', 'Two.']);
});

test('every script the app loads is saved for offline use', () => {
  const file = (p) => fs.readFileSync(new URL(`../public${p}`, import.meta.url), 'utf8');
  const saved = /const FILES = \[(.*?)\]/.exec(file('/sw.js'))[1];
  const seen = new Set(['/app.js', ...[...file('/index.html').matchAll(/<script src="([^"]+)"/g)].map((m) => m[1])]);
  for (const p of seen) for (const m of file(p).matchAll(/from '(\/[\w-]+\.js)'/g)) seen.add(m[1]);
  for (const p of seen) assert.ok(saved.includes(`'${p}'`), `${p} is missing from sw.js`);
});

test('numbered notes are picked out, with their opening label or question', () => {
  assert.deepEqual(noteBlocks('1. Make Ahead: Iced cookies keep.\n2. Can I freeze them? Yes.\n3. Pumpkin:\nUse puree. Not filling.\n4. Blot it well. Really: well.'), [{ items: [
    { n: '1', label: 'Make Ahead', lines: ['Iced cookies keep.'] },
    { n: '2', label: 'Can I freeze them?', lines: ['Yes.'] },
    { n: '3', label: 'Pumpkin', lines: ['Use puree. Not filling.'] },
    { n: '4', label: '', lines: ['Blot it well. Really: well.'] },
  ] }]);
  assert.deepEqual(noteBlocks('Storage:\n3 days.\n1.5 cups is plenty.'), [{ head: 'Storage' }, { label: '', lines: ['3 days.'] }, { label: '', lines: ['1.5 cups is plenty.'] }]);
  assert.deepEqual(noteBlocks('Instant Pot: Set it to saute.\n• Bean: 1 can\n• Pork: 2 lb'), [{ label: 'Instant Pot', lines: ['Set it to saute.'] }, { bullets: true, label: '', lines: ['• Bean: 1 can', '• Pork: 2 lb'] }]);
});
