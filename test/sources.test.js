import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sourceInfo, noWayBack, NONE } from '../public/sources.js';

const key = (s, url) => sourceInfo(s, url).key;
const same = (...xs) => assert.equal(new Set(xs.map((x) => key(x))).size, 1, xs.join(' | '));

test('Instagram accounts are found however the reader wrote them', () => {
  same('@madelainerascan on Instagram', 'madelainerascan on Instagram', 'madeleinerascan');
  same('@doctorbowl on Instagram', 'DOCTORBOWL on Instagram');
  same('@nicabm_ on Instagram', 'nicabm on Instagram');
  same('@shredhappens on Instagram', '@shreddappens on Instagram');
  assert.equal(sourceInfo('@bethferacofitness on Instagram (recipe from @amyrudolph832fitness)').label, '@bethferacofitness');
  assert.equal(sourceInfo('@healthygirlkitchen (shared by @charlottecohencooks on Instagram)').label, '@healthygirlkitchen');
  assert.equal(sourceInfo('@cookingwithbello (posted by @joey_wellness on Instagram)').label, '@cookingwithbello');
  assert.equal(sourceInfo('evry_studio on Instagram (inspired by @joexfitness)').label, '@evry_studio');
  assert.equal(sourceInfo('@chef_alleyezonje on IG').kind, 'instagram');
  assert.equal(sourceInfo('@frasercooks').kind, 'instagram');
  assert.equal(sourceInfo('Protein Pancakes recipe by @fedandfreewithsarahb').label, '@fedandfreewithsarahb');
  assert.equal(sourceInfo('Instagram').label, 'Instagram, no account noted');
  assert.equal(sourceInfo('Instagram (signed "D")').key, sourceInfo('Instagram').key);
});

test('publishers that appear under several names become one', () => {
  same('NYT Cooking', 'Alison Roman, NYT Cooking', 'Gabrielle Hamilton, NYT Cooking', 'NYT Cooking — Recipe from Kanta and Hrishikesh Hirway, adapted by Samin Nosrat');
  same("Sally's Baking Addiction", "Sally's Baking Recipes");
  same('Broma Bakery', 'bromabakery (Instagram)', '@bromabakery on Instagram');
  same('The Real Food Dietitians', 'therealfooddietitians.com');
  same("America's Test Kitchen", 'Americas Test Kitchen');
  assert.equal(sourceInfo('Delish (via Punchfork)').label, 'Delish');
  assert.equal(sourceInfo('Allrecipes (inspired by @torminell on TikTok)').label, 'Allrecipes');
  assert.equal(sourceInfo('Oral Traditions (Happy Family Night Market), recipe by Sandy Ho').label, 'Oral Traditions');
});

test('names without a handle, and no source at all', () => {
  assert.deepEqual([sourceInfo('Katherine Wants (Instagram)').kind, sourceInfo('Katherine Wants (Instagram)').label], ['instagram', 'Katherine Wants']);
  assert.equal(sourceInfo('Google search result (citing Instagram)').kind, 'web');
  assert.equal(sourceInfo('Serious Eats').kind, 'web');
  assert.equal(sourceInfo('', 'https://www.bonappetit.com/recipe/x').label, 'bonappetit.com');
  assert.equal(sourceInfo('', '').key, NONE);
  assert.equal(sourceInfo(undefined, undefined).key, NONE);
});

test('on a real list of 169 source names, nothing is lost and the known repeats merge', () => {
  const rows = readFileSync(new URL('./fixtures/sources.txt', import.meta.url), 'utf8').trim().split('\n').map((l) => [l.slice(0, l.lastIndexOf('|')), Number(l.slice(l.lastIndexOf('|') + 1))]);
  const by = new Map();
  for (const [s, n] of rows) { const i = sourceInfo(s); const e = by.get(i.key) || { n: 0, kind: i.kind, label: i.label }; e.n += n; by.set(i.key, e); }
  assert.equal(rows.length, 169);
  assert.equal([...by.values()].reduce((a, e) => a + e.n, 0), 239); // nothing lost or double-counted
  assert.ok(by.size < 169 && by.size > 140, `rows: ${by.size}`); // most names really are different sources; only repeats merge
  const n = (k) => by.get(k)?.n;
  assert.equal(n('ig:madelainerascan'), 10);
  assert.equal(n('web:nyt cooking'), 3);
  assert.equal(n("web:sallys baking addiction"), 5);
  assert.equal(n('web:broma bakery'), 3);
  assert.equal(n('web:the real food dietitians'), 3);
  assert.equal(n('web:americas test kitchen'), 4);
  assert.equal(n('ig:'), 38); // "Instagram" alone, plus the two with only a recipe credit and no account
  const kinds = { instagram: 0, web: 0 };
  for (const e of by.values()) kinds[e.kind] += e.n;
  assert.ok(kinds.instagram >= 130 && kinds.instagram <= 145, JSON.stringify(kinds));
});

test('which cut-off recipes have nothing to check against', () => {
  const stuck = (source, url = '') => noWayBack({ source, url }, sourceInfo(source, url));
  for (const s of ['@frasercooks', 'evry_studio on Instagram', 'TikTok', 'Sam on TikTok', 'Pinterest', '']) assert.ok(stuck(s), s);
  assert.ok(!stuck('Smitten Kitchen'));
  assert.ok(!stuck('', 'https://example.com/pie'));
});
