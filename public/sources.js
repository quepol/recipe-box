// Turns the free-text "source" the reader wrote (or the site's address) into one tidy source per recipe.
// Two kinds: an Instagram account (@name), or a website / publication. Rules cover the common patterns;
// ALIASES (below) is the short hand-edited list for the rest. Nothing is stored or re-read.

export const IG_ALL = 'ig:*';   // every Instagram recipe
export const NONE = 'none';     // no source at all

// Spellings that are really one thing. Keys are lowercase with punctuation removed (see plain()).
const WEB_ALIASES = {
  'nyt cooking': 'NYT Cooking', 'new york times cooking': 'NYT Cooking', 'cooking nytimes com': 'NYT Cooking', 'nytimes com': 'NYT Cooking',
  'sallys baking recipes': "Sally's Baking Addiction", 'sallysbakingaddiction com': "Sally's Baking Addiction",
  'broma bakery': 'Broma Bakery', 'bromabakery': 'Broma Bakery', 'bromabakery com': 'Broma Bakery',
  'therealfooddietitians com': 'The Real Food Dietitians',
  'americas test kitchen': "America's Test Kitchen", 'atk': "America's Test Kitchen", 'americastestkitchen com': "America's Test Kitchen",
  'justonecookbook com': 'Just One Cookbook', 'mattsfitchef www mattsfitchef com': 'mattsfitchef',
  'madeleinerascan': '@madelainerascan', // the reader spelled this account two ways
  'shreddappens': '@shredhappens',
};
// Instagram accounts that are the same as a website above, or misspelled by the reader
const HANDLE_ALIASES = { bromabakery: 'Broma Bakery', shreddappens: 'shredhappens', madeleinerascan: 'madelainerascan', nicabm_: 'nicabm' };

export const plain = (s) => String(s ?? '').toLowerCase().replace(/['’]/g, '').replace(/[^\p{L}\p{N}_@]+/gu, ' ').trim();
const trimHandle = (h) => h.replace(/[._]+$/, '');
const host = (u) => { try { return new URL(u).hostname.replace(/^(www|m)\./, ''); } catch { return ''; } };

// Where the account ends and "recipe from someone else" begins.
const CREDIT = /\b(?:recipe\s+(?:from|by|credit)|based on|inspired by|posted by|shared by|og creator|citing|via)\b/i;

function instagram(handle, label) {
  const h = trimHandle(handle.toLowerCase());
  const alias = HANDLE_ALIASES[h] || HANDLE_ALIASES[handle.toLowerCase()];
  if (alias && alias[0] === alias[0].toUpperCase()) return { kind: 'web', key: 'web:' + plain(alias), label: alias }; // a publisher's own Instagram
  const final = alias || h;
  return { kind: 'instagram', key: 'ig:' + final, label: '@' + final };
}

// A screenshot from social media, or from nowhere we know of: if it's cut off, there is no page to go back and check.
// A link has its page, and a screenshot from a named website can be looked up.
const SOCIAL = /\b(?:instagram|tiktok|facebook|pinterest|youtube|reddit)\b/i;
// A screenshot has no web address, so for a publisher with a search page we can link to a search for the title.
// Add a publisher by adding a line here: key (from sourceInfo) -> name and search address.
const SEARCH = { 'web:nyt cooking': ['NYT Cooking', 'https://cooking.nytimes.com/search?q='] };
export function findOriginal(r, info) {
  const site = SEARCH[info.key];
  const title = String(r.title ?? '').trim();
  return site && !r.url && title ? { name: site[0], url: site[1] + encodeURIComponent(title) } : null;
}

export const noWayBack = (r, info) => !r.url && (info.kind !== 'web' || SOCIAL.test(r.source || ''));

export function sourceInfo(raw, url = '') {
  let s = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!s) {
    const h = host(url);
    if (!h) return { kind: 'none', key: NONE, label: 'No source noted' };
    s = h;
  }
  const cut = s.split(CREDIT)[0];
  const platform = /\bon (?:instagram|ig)\b|\(\s*instagram\s*\)|^instagram\b/i;
  const onIg = platform.test(s) || /^@/.test(s);

  // An Instagram account
  const at = /@([A-Za-z0-9_.]+)/.exec(cut);
  if (at && (onIg || /^@/.test(s))) return instagram(at[1]);
  if (onIg) {
    const bare = /^([A-Za-z0-9_.]+)\s+(?:on (?:instagram|ig)\b|\(\s*instagram\s*\))/i.exec(cut);
    if (bare) return instagram(bare[1]);
    const name = cut.replace(/\([^)]*\)?/g, ' ').replace(/\bon (?:instagram|ig)\b|\binstagram(?: post)?\b/gi, '').replace(/[,\s]+$/g, '').replace(/^[\s,]+/, '').replace(/\s+/g, ' ').trim();
    if (name) return { kind: 'instagram', key: 'ig:' + plain(name), label: name }; // a creator named without a handle
    const any = /@([A-Za-z0-9_.]+)/.exec(s);
    if (any) return instagram(any[1]);
    return { kind: 'instagram', key: 'ig:', label: 'Instagram, no account noted' };
  }
  if (/^@/.test(s) === false && /@([A-Za-z0-9_.]+)/.test(s) && !cut.replace(/\(.*?\)/g, '').trim().length) return instagram(/@([A-Za-z0-9_.]+)/.exec(s)[1]);

  // "Protein Pancakes recipe by @someone": no platform named, but a person is credited
  const by = /\brecipe\s+(?:by|from)\s+@([A-Za-z0-9_.]+)/i.exec(s);
  if (by) return instagram(by[1]);

  // A website or publication: drop credits and parentheses, then look for a known name.
  let name = cut.replace(/\([^)]*\)?/g, ' ').replace(/\s+[—–-]\s+.*$/, '').replace(/,\s*(?:recipe|adapted).*$/i, '').replace(/\s+/g, ' ').trim().replace(/[,\s]+$/, '');
  const recipeBy = /^(.*?)\s+recipe$/i.exec(name); // "Protein Pancakes recipe by @x" is handled above; this is a stray "recipe" tail
  if (recipeBy) name = recipeBy[1];
  const at2 = /@([A-Za-z0-9_.]+)/.exec(s);
  if (!name && at2) return instagram(at2[1]);
  if (/,\s*nyt cooking$/i.test(name)) name = 'NYT Cooking'; // "Alison Roman, NYT Cooking"
  const k = plain(name);
  const label = WEB_ALIASES[k] || name || s;
  if (label[0] === '@') return instagram(label.slice(1));
  return { kind: 'web', key: 'web:' + plain(label), label };
}
