// Search that matches whole words (a word may be a prefix: "chick" finds chicken), so "ice" no longer
// finds "juice", "rice" or "diced". "Quoted words" must appear together, as written. Results are ranked:
// title first, then tags (main ingredient, meal, dietary, occasion), then ingredient lines.

const NOT_WORD = '(?<![\\p{L}\\p{N}])';
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// iPhone keyboards type curly quotes; treat them like straight ones.
const straight = (q) => String(q ?? '').replace(/[“”„‟«»]/g, '"').replace(/[‘’]/g, "'");

// "ice cream" brownies -> [{phrase 'ice cream'}, {word 'brownies'}]
export function parseQuery(q) {
  const units = [];
  for (const m of straight(q).toLowerCase().matchAll(/"([^"]*)(?:"|$)|(\S+)/g)) {
    const text = (m[1] ?? m[2]).replace(/"/g, ' ').trim().replace(/\s+/g, ' ');
    if (!text) continue;
    const phrase = m[1] !== undefined && text.includes(' ');
    // A word is a prefix of a word; a quoted phrase must end on a word end too (plural s allowed).
    const re = new RegExp(NOT_WORD + escRe(text).replace(/ /g, '\\s+') + (m[1] !== undefined ? '(?:e?s)?(?![\\p{L}\\p{N}])' : ''), 'u');
    units.push({ text, phrase, test: (s) => re.test(s) });
  }
  return units;
}

const lower = (a) => a.filter(Boolean).map((s) => s.toLowerCase());

// 0 = no match. Higher is better.
export function score(r, units) {
  if (!units.length) return 1;
  const title = (r.title || '').toLowerCase();
  const tags = lower([r.main, r.course, ...(r.diet || []), ...(r.occasions || [])]);
  const ing = lower(r.ing || []);
  let total = 0;
  for (const u of units) {
    const w = u.test(title) ? 4 : tags.some(u.test) ? 3 : ing.some(u.test) ? 1 : 0;
    if (!w) return 0;
    total += w;
  }
  // The words together, as a phrase: strongest in the title or tags, weaker in an ingredient.
  if (units.length > 1) {
    const all = parseQuery('"' + units.map((u) => u.text).join(' ') + '"')[0];
    if (all) total += all.test(title) ? 6 : tags.some(all.test) ? 4 : ing.some(all.test) ? 1 : 0;
  }
  return total;
}
