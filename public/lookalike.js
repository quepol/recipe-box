// Sources that are probably one and the same ("smittenkitchen.com" and "Smitten Kitchen"). Only ever a suggestion.
const squash = (label) => String(label).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim()
  .replace(/^@|^www\./, '').replace(/\.(com|ca|net|org|co\.uk)$/, '').replace(/^the\s+/, '').replace(/[^\p{L}\p{N}]/gu, '');

// One letter added, dropped, changed or swapped with its neighbour.
function oneOff(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i) || a.slice(i) === b.slice(i + 1)
    || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}

function alike(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return (short.length >= 8 && long.startsWith(short)) || (short.length >= 6 && oneOff(a, b));
}

export const pairKey = (a, b) => `pair:${[a.key, b.key].sort().join('|')}`;

// sources: [{key, label, n}]. Returns [bigger, smaller] pairs, leaving out any she has said are different.
export function lookalikes(sources, ignored = new Set()) {
  const list = [...sources].sort((a, b) => b.n - a.n || a.label.localeCompare(b.label)).map((s) => [s, squash(s.label)]);
  const out = [];
  list.forEach(([a, x], i) => {
    for (const [b, y] of list.slice(i + 1)) if (alike(x, y) && !ignored.has(pairKey(a, b))) out.push([a, b]);
  });
  return out;
}
