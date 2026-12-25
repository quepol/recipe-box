import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanUrl, duration, pageToRecipeText, pageAddress, cardNotes, decode, sniffShared, fromLink, LinkError, SOCIAL_MESSAGE } from '../src/link.js';

const throwsMsg = (fn, re) => assert.throws(fn, (e) => e instanceof LinkError && re.test(e.userMessage));

test('links are tidied: scheme added, tracking removed, fragment dropped', () => {
  assert.equal(cleanUrl('  bbc.co.uk/food/recipes/cake?utm_source=x&id=7#top  '), 'https://bbc.co.uk/food/recipes/cake?id=7');
  assert.equal(cleanUrl('https://www.example.com/a b'), 'https://www.example.com/a');
  assert.equal(cleanUrl('http://example.com/r'), 'http://example.com/r');
});

test('a link is found inside shared text', () => {
  assert.equal(cleanUrl('Great pasta! https://example.com/pasta?utm_medium=share, so good'), 'https://example.com/pasta');
  assert.equal(cleanUrl('Pasta\nhttps://example.com/pasta).'), 'https://example.com/pasta');
  throwsMsg(() => cleanUrl('look at this https://www.instagram.com/reel/abc'), /screenshot/);
});

test('social apps and nonsense are refused with something she can act on', () => {
  for (const u of ['https://www.instagram.com/reel/abc', 'https://vm.tiktok.com/xyz', 'https://m.facebook.com/x', 'https://youtu.be/1', 'https://pin.it/abc']) throwsMsg(() => cleanUrl(u), /screenshot/);
  assert.equal(SOCIAL_MESSAGE.includes('Instagram'), true);
  for (const u of ['', '   ', 'hello', 'http://localhost/x', 'http://192.168.1.5/x', 'ftp://example.com/x', 'https://example.com:8080/x', 'https://printer.local/x']) throwsMsg(() => cleanUrl(u), /link|Paste/);
});

test('ISO durations become plain words', () => {
  assert.equal(duration('PT1H30M'), '1 hr 30 min');
  assert.equal(duration('PT45M'), '45 min');
  assert.equal(duration('P0DT2H'), '2 hr');
  assert.equal(duration('PT0M'), '');
  assert.equal(duration(undefined), '');
});

const ld = (obj) => `<html><head><title>x</title><script type="application/ld+json">${JSON.stringify(obj)}</script></head><body></body></html>`;

test('structured recipe data is found in a graph and turned into plain text', () => {
  const html = ld({ '@context': 'https://schema.org', '@graph': [{ '@type': 'Organization', name: 'Site' }, {
    '@type': ['Recipe'], name: 'Coffee &amp; Praline Cake', recipeYield: ['12', '12 slices'], prepTime: 'PT30M', cookTime: 'PT1H', image: { '@type': 'ImageObject', url: '/img/cake.jpg' },
    recipeIngredient: ['200g butter', '4 eggs'], keywords: 'cake, coffee',
    recipeInstructions: [{ '@type': 'HowToStep', text: 'Beat the butter.' }, { '@type': 'HowToSection', name: 'Bake', itemListElement: [{ '@type': 'HowToStep', text: 'Bake 1 hr.' }] }],
  }] });
  const p = pageToRecipeText(html, 'https://example.com/cake');
  assert.equal(p.structured, true);
  assert.equal(p.image, 'https://example.com/img/cake.jpg');
  assert.match(p.text, /Title: Coffee & Praline Cake/);
  assert.match(p.text, /Yield: 12\n/);
  assert.match(p.text, /Prep time: 30 min/);
  assert.match(p.text, /Cook time: 1 hr/);
  assert.match(p.text, /- 200g butter\n- 4 eggs/);
  assert.match(p.text, /1\. Beat the butter\.\nBake:\n2\. Bake 1 hr\./);
});

test('ingredient sub-headings on the page are passed to the reader with the structured data', () => {
  const ings = ['2 pounds pork shoulder', '1 white onion, quartered', '6 dried ancho chiles', '2 cups masa harina'];
  const li = (i) => `<li>\n  <span>${i.split(' ')[0]}</span>\n  <span>${i.split(' ').slice(1).join(' ')}</span>\n</li>`;
  const html = ld({ '@type': 'Recipe', name: 'Tamales', recipeIngredient: ings, recipeInstructions: 'Cook.' })
    + `<p>A long story about pork.</p>${'<p>filler</p>'.repeat(20)}<h3>Ingredients</h3><h4>Pork filling:</h4><ul>${ings.slice(0, 2).map(li).join('')}</ul>`
    + `<h4>Chile sauce:</h4><ul>${li(ings[2])}</ul><h4>Masa:</h4><ul>${li(ings[3])}</ul><p>Comments</p>`;
  const [, layout] = pageToRecipeText(html, 'https://example.com/').text.split('laid out on the page (for sub-headings only):\n');
  assert.match(layout, /Pork filling:\n2 pounds pork shoulder\n1 white onion, quartered\nChile sauce:\n6 dried ancho chiles\nMasa:\n2 cups masa harina$/);
  assert.doesNotMatch(layout, /long story|Comments/);
});

test('method sub-headings that are only on the page are passed to the reader', () => {
  const how = ['Simmer the pork until tender.', 'Blend the chiles with the broth.'];
  const html = ld({ '@type': 'Recipe', name: 'Tamales', recipeIngredient: ['pork', 'chiles'], recipeInstructions: how.map((text) => ({ '@type': 'HowToStep', text })) })
    + `<h4>Filling:</h4><ol><li>${how[0]}</li></ol><h4>Sauce:</h4><ol><li>${how[1]}</li></ol>`;
  assert.match(pageToRecipeText(html, 'https://example.com/').text, /Method as laid out[\s\S]*\nFilling:\nSimmer the pork until tender\.\nSauce:\nBlend/);
});

test("the recipe card's notes are copied word for word, with their lines", () => {
  const wprm = `<div class="wprm-recipe-notes-container"><h3>Notes</h3><div class="wprm-recipe-notes"><span><strong>Filling:</strong> about 4 cups.</span>
    <ul><li><strong>Bean:</strong> 1 can</li><li><a href="/p">red chili pork</a>.</li></ul><div class="wprm-spacer"></div><span>Freeze up to 3 months.</span></div></div><div>Nutrition</div>`;
  assert.equal(cardNotes(wprm), 'Filling: about 4 cups.\n• Bean: 1 can\n• red chili pork.\nFreeze up to 3 months.');
  const tasty = `<div class="tasty-recipes-notes"><h3>Notes</h3><div class="tasty-recipes-notes-body"><ol><li><p>Make ahead.</p></li><li>Pumpkin.</li></ol></div></div><div>Did you make this?</div>`;
  assert.equal(cardNotes(tasty), '1. Make ahead.\n2. Pumpkin.');
  const plain = `<section><div><h2>RECIPE NOTES</h2></div><div><p><b>Make ahead:</b> 1 day.</p><p><b>Storage:</b> 3 days.</p></div></section><section><h2>Comments</h2><p>Loved it</p></section>`;
  assert.equal(cardNotes(plain), 'Make ahead: 1 day.\nStorage: 3 days.');
  const headed = `<div class="wprm-recipe-notes"><h4>Water Amount</h4><p>Use 375 g.</p><p><strong>Butter:</strong></p><p>Salted.</p><p><strong>Tip:</strong> be gentle.</p></div>`;
  assert.equal(cardNotes(headed), 'Water Amount:\nUse 375 g.\nButter:\nSalted.\nTip: be gentle.');
  assert.equal(cardNotes('<h2>Method</h2><p>Stir.</p>'), '');
});

test('raised footnote numbers become plain ones', () => {
  const box = `<div class="wprm-recipe-notes"><p>&sup1;Do not omit the bacon.</p><p><sup>2</sup>Either chili powder.</p><p>³Mild. Use a 20 cm² pan.</p></div>`;
  assert.equal(cardNotes(box), '1. Do not omit the bacon.\n2. Either chili powder.\n3. Mild. Use a 20 cm² pan.');
  const p = pageToRecipeText(ld({ '@type': 'Recipe', name: 'Chili', recipeIngredient: ['1 lb bacon&sup1;', '1 tsp cayenne<sup>3</sup>'], recipeInstructions: 'Cook.' }), 'https://example.com/');
  assert.match(p.text, /- 1 lb bacon \(1\)\n- 1 tsp cayenne \(3\)/);
});

test('instructions as one string are split into steps; a bad block is skipped', () => {
  const html = `<script type="application/ld+json">{not json</script>` + ld({ '@type': 'Recipe', name: 'Toast', recipeIngredient: ['bread'], recipeInstructions: 'Slice the bread.\nToast it.' });
  const p = pageToRecipeText(html, 'https://example.com/');
  assert.equal(p.structured, true);
  assert.match(p.text, /1\. Slice the bread\.\n2\. Toast it\./);
});

test('a page with no structured recipe falls back to its visible text, without scripts or markup', () => {
  const html = `<html><head><title>Best Soup | Blog</title><meta property="og:image" content="https://example.com/soup.jpg"><style>.a{}</style></head>
    <body><nav>Menu Home</nav><h1>Best Soup</h1><p>Ingredients</p><ul><li>2 carrots</li><li>1 onion</li></ul><script>var secret = 1;</script><p>Fish &amp; chips are not soup.</p></body></html>`;
  const p = pageToRecipeText(html, 'https://example.com/soup');
  assert.equal(p.structured, false);
  assert.equal(p.image, 'https://example.com/soup.jpg');
  assert.equal(p.title, 'Best Soup | Blog');
  assert.match(p.text, /2 carrots/);
  assert.match(p.text, /Fish & chips/);
  assert.doesNotMatch(p.text, /secret|Menu Home|<|\.a\{/);
});

test('a recipe block with no ingredients or method is not trusted; the page text is used instead', () => {
  const p = pageToRecipeText(ld({ '@type': 'Recipe', name: 'Empty' }) + '<p>Some page text about empty things.</p>', 'https://example.com/');
  assert.equal(p.structured, false);
});

test('entities decode, and nonsense ones are left alone', () => {
  assert.equal(decode('&frac12; cup &amp; &#176;F &#x2013; &nope;'), '½ cup & °F – &nope;');
});

test('shared items are told apart: pictures, links in disguise, and the rest', () => {
  const b = (...parts) => Uint8Array.from(Buffer.concat(parts.map((x) => Buffer.from(x, 'latin1'))));
  assert.deepEqual(sniffShared(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0])), { image: true });
  assert.deepEqual(sniffShared(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0])), { image: true });
  assert.deepEqual(sniffShared(Uint8Array.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63])), { image: true });
  assert.deepEqual(sniffShared(b('https://example.com/pasta')), { link: 'https://example.com/pasta' });
  assert.deepEqual(sniffShared(b('bplist00\xd1\x01\x02SURL\x5f\x10\x19', 'https://example.com/pasta', '\x08\x0b\x0f')), { link: 'https://example.com/pasta' });
  assert.deepEqual(sniffShared(b('<?xml version="1.0"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist><dict><key>URL</key><string>https://example.com/soup</string></dict></plist>')), { link: 'https://example.com/soup' });
  assert.ok(sniffShared(b('%PDF-1.4 https://example.com/inside-a-pdf')).unknown.includes('PDF'));
  assert.match(sniffShared(b('\x00\x01 some binary with no address')).unknown, /KB starting/);
});

test('a link inside a binary plist is cut at its stored length, not at the next printable byte', () => {
  const url = 'https://example.com/recipes/pasta-with-garlic';
  const plist = Buffer.concat([Buffer.from('bplist00', 'latin1'), Buffer.from([0xd1, 0x01, 0x02, 0x53]), Buffer.from('URL', 'latin1'),
    Buffer.from([0x5f, 0x10, url.length]), Buffer.from(url, 'latin1'), Buffer.from('AB\x08\x0b', 'latin1'), Buffer.alloc(6)]);
  assert.deepEqual(sniffShared(Uint8Array.from(plist)), { link: url });
  const short = Buffer.concat([Buffer.from('bplist00', 'latin1'), Buffer.from([0x5e]), Buffer.from('http://a.co/x1', 'latin1'), Buffer.from('QRS', 'latin1')]);
  assert.deepEqual(sniffShared(Uint8Array.from(short)), { link: 'http://a.co/x1' });
});

const PAGE = `<!doctype html><html><head><link rel="canonical" href="https://www.connoisseurusveg.com/teriyaki-tofu/"><script src="https://api.recipeyield.io/widget.js"></script>
<script type="application/ld+json">{"@type":"Recipe","name":"Teriyaki Tofu","recipeIngredient":["1 block tofu","1/4 cup teriyaki sauce"],"recipeInstructions":"Press the tofu.\\nBake it with the sauce until golden and sticky."}</script></head><body><p>Hello</p></body></html>`;

test('a shared web page (saved-page file or plain HTML) is used as the page, not mistaken for a link', () => {
  const wrapped = Uint8Array.from(Buffer.concat([Buffer.from('bplist00\xd1\x01\x02WebMainResource', 'latin1'), Buffer.from(PAGE), Buffer.from('\x08\x0bhttps://api.recipeyield.io/', 'latin1')]));
  const a = sniffShared(wrapped);
  assert.ok(a.page && a.page.includes('Teriyaki Tofu'));
  assert.ok(sniffShared(Uint8Array.from(Buffer.from(PAGE))).page);
  assert.equal(pageAddress(PAGE), 'https://www.connoisseurusveg.com/teriyaki-tofu/');
  assert.equal(pageAddress('<html></html>'), '');
  assert.equal(pageToRecipeText(a.page, 'https://www.connoisseurusveg.com/teriyaki-tofu/').structured, true);
});

test('a recipe from a link is recognised whether or not its page photo was saved', () => {
  assert.equal(fromLink({ url: 'https://example.com/a', pages: 0 }), true); // no photo found
  assert.equal(fromLink({ url: 'https://example.com/a', pages: 1 }), true); // photo saved: the case that used to be missed
  assert.equal(fromLink({ pages: 0 }), true); // a page shared from Safari, no address
  assert.equal(fromLink({ pages: 1 }), false); // one screenshot
  assert.equal(fromLink({ pages: 3 }), false);
  assert.equal(fromLink({}), false);
});
