// "Is this recipe one she already has?" Plain text comparison, no AI: same title once
// notes and punctuation are ignored, or a near-identical ingredient list.
import { ingredientName, tidyTitle } from '../public/tags.js';

export const normTitle = (t) => tidyTitle(t).toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9 ]/g, ' ')
  .replace(/\b(recipe|easy|the|a|best)\b/g, ' ').replace(/\s+/g, ' ').trim();

export function signature(r) {
  const lines = Array.isArray(r.ingredients) ? r.ingredients.flatMap((g) => g.items || []) : r.ing || [];
  return { id: r.id, t: normTitle(r.title), s: new Set(lines.map(ingredientName).filter(Boolean)) };
}

// null when they are not alike enough to mention.
export function compare(a, b) {
  const sameTitle = a.t !== '' && a.t === b.t && !a.t.startsWith('untitled');
  const matched = [...a.s].filter((x) => b.s.has(x)).length;
  const total = Math.max(a.s.size, b.s.size);
  const small = Math.min(a.s.size, b.s.size);
  const ratio = total ? matched / total : 0;
  const hit = (sameTitle && (ratio >= 0.5 || small < 3)) || (ratio >= 0.8 && small >= 5);
  if (!hit) return null;
  return { sameTitle, matched, total, ratio, strength: sameTitle && (ratio >= 0.8 || small < 3) ? 'same' : 'similar' };
}

// The closest match among `others`, or null. Same title beats a mere ingredient match.
export function findDuplicate(target, others) {
  let best = null;
  for (const o of others) {
    if (o.id === target.id) continue;
    const c = compare(target, o);
    if (c && (!best || (c.sameTitle ? 2 : 0) + c.ratio > (best.sameTitle ? 2 : 0) + best.ratio)) best = { of: o.id, ...c };
  }
  return best && { of: best.of, sameTitle: best.sameTitle, matched: best.matched, total: best.total, strength: best.strength };
}
