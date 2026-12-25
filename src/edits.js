// Fixes made by hand in edit mode. `original` holds what the reader said for each field a person has changed:
// a field listed there is locked against re-reads, and "Revert to original" puts that value back.
import { cleanTags, COURSES, DIETS, OCCASIONS } from '../public/tags.js';

const TAGS = ['course', 'diet', 'occasions']; // these also share the older `tagsEdited` lock
const line = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const lines = (list, max, count) => (Array.isArray(list) ? list : []).map((v) => line(v, max)).filter(Boolean).slice(0, count);

const TEXT = {
  description: (v) => line(v, 500),
  servings: (v) => line(v, 50),
  prepTime: (v) => line(v, 50),
  cookTime: (v) => line(v, 50),
  source: (v) => line(v, 200),
  notes: (v) => String(v ?? '').replace(/\r\n?/g, '\n').trim().slice(0, 10000),
  ingredients: (v) => (Array.isArray(v) ? v : []).slice(0, 30)
    .map((g) => ({ section: line(g?.section, 100), items: lines(g?.items, 300, 200) }))
    .filter((g) => g.items.length),
  steps: (v) => lines(v, 2000, 100),
};

const same = (a, b) => JSON.stringify(a ?? '') === JSON.stringify(b ?? '');

// The editable fields present in a request, tidied. Returns { error } if the change can't be accepted.
export function cleanEdits(cur, body) {
  if ('course' in body && !COURSES.includes(body.course)) return { error: 'unknown course' };
  const edit = {};
  for (const [k, clean] of Object.entries(TEXT)) if (k in body) edit[k] = clean(body[k]);
  const tags = cleanTags({ ...cur, ...body });
  for (const k of [...TAGS, 'main', 'totalMinutes']) if (k in body) edit[k] = tags[k];
  if ('ingredients' in edit || 'steps' in edit) {
    if (!(edit.ingredients ?? cur.ingredients)?.length && !(edit.steps ?? cur.steps)?.length) {
      return { error: 'A recipe needs ingredients or a method.' };
    }
  }
  return { edit };
}

// What to store for a hand edit: the new values, plus the reader's values for anything now different.
export function recordEdit(cur, edit) {
  const original = { ...cur.original };
  let tagged = false;
  for (const [k, v] of Object.entries(edit)) {
    if (k in original) {
      if (same(original[k], v)) delete original[k]; // put back by hand: unlocked again
    } else if (!same(cur[k], v)) {
      // Tags fixed before edit mode existed have no reader's value to keep.
      if (!(TAGS.includes(k) && cur.tagsEdited && !TAGS.some((t) => t in original))) original[k] = cur[k] ?? '';
    }
    if (TAGS.includes(k)) tagged = true;
  }
  const out = { ...edit, original: Object.keys(original).length ? original : undefined };
  if (tagged) {
    const hadOriginal = TAGS.some((t) => t in (cur.original || {}));
    out.tagsEdited = !(hadOriginal && !TAGS.some((t) => t in original));
  }
  return out;
}

// A re-read: locked fields keep the person's value, and "original" moves to what the reader says now.
export function keepEdits(cur, fresh) {
  const out = { ...fresh };
  const original = { ...cur?.original };
  for (const k of Object.keys(original)) if (k in out) { original[k] = out[k]; delete out[k]; }
  if (cur?.tagsEdited) for (const k of TAGS) delete out[k];
  if (cur?.original) out.original = original;
  return out;
}

// Everything changed by hand goes back to the reader's version. The title is not part of this.
export function revertEdits(cur) {
  const original = cur.original || {};
  return { ...original, original: undefined, ...(TAGS.some((t) => t in original) ? { tagsEdited: false } : {}) };
}
