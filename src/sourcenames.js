// Sources renamed or merged by hand (edit mode). The recipes themselves are not rewritten: a table says
// "this source is shown as that one", so later imports with the old spelling follow, and it can be undone.
// The table is { fromKey: { to: {kind, key, label}, was: label } }.
import { sourceInfo, plain, IG_ALL, NONE } from '../public/sources.js';

const FIXED = new Set([IG_ALL, NONE, 'ig:']); // not single sources: "all of Instagram", nothing noted, account unknown

export const natural = (r) => sourceInfo(r.source, r.url);
export const resolve = (map, r) => map[natural(r).key]?.to || null;

// The sources as she sees them: key -> {kind, key, label}
export function shown(map, recipes) {
  const out = new Map();
  for (const r of recipes) {
    const i = resolve(map, r) || natural(r);
    if (!out.has(i.key)) out.set(i.key, i);
  }
  return out;
}

// Rename `from` to `name`, or merge it into the existing source `into`. Returns { map, key } or { error }.
export function renameSource(map, recipes, { from, into, name }) {
  const all = shown(map, recipes);
  const source = all.get(from);
  if (!source || FIXED.has(from)) return { error: 'That source can’t be changed.' };

  let to;
  if (into !== undefined) {
    to = all.get(into);
    if (!to || FIXED.has(into) || into === from) return { error: 'Pick another source to merge into.' };
  } else {
    const label = String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
    if (!plain(label)) return { error: 'The name can’t be empty.' };
    if (label.startsWith('@')) to = sourceInfo(label);
    else to = { kind: source.kind, key: `${source.kind === 'web' ? 'web' : 'ig'}:${plain(label)}`, label };
    // Typing the name of another source is a merge with it, spelled as it already is.
    if (to.key !== from && all.has(to.key)) to = all.get(to.key);
  }

  const next = { ...map, [from]: { to, was: map[from]?.was ?? source.label } };
  // Whatever already pointed here follows along, so there are never chains.
  for (const [k, v] of Object.entries(next)) if (v.to.key === from) next[k] = { ...v, to };
  // Back to its own name: nothing to remember.
  for (const [k, v] of Object.entries(next)) if (k === v.to.key && v.was === v.to.label) delete next[k];
  return { map: next, key: to.key };
}

// Undo one rename or merge.
export function separateSource(map, from) {
  const { [from]: gone, ...next } = map;
  // Undoing a change of spelling: whatever was merged in takes the old spelling back too.
  if (gone?.to.key === from) for (const [k, v] of Object.entries(next)) if (v.to.key === from) next[k] = { ...v, to: { ...v.to, label: gone.was } };
  return next;
}
