// Reading a recipe from a web link: fetch the page, pull out the recipe text.
// Sites usually embed the recipe as structured data (schema.org JSON-LD); when
// they do we hand just that to the reader, otherwise the visible page text.

import { isStepHeading } from '../public/edittext.js';

export class LinkError extends Error {
  constructor(userMessage, detail) { super(detail || userMessage); this.userMessage = userMessage; }
}

const SOCIAL = /(^|\.)(instagram\.com|tiktok\.com|facebook\.com|fb\.com|fb\.watch|fb\.me|youtube\.com|youtu\.be|pinterest\.[a-z.]+|pin\.it|x\.com|twitter\.com|threads\.net)$/i;
export const SOCIAL_MESSAGE = "Links from Instagram, TikTok, Facebook and similar apps can't be read. Take a screenshot instead.";
const TRACKING = /^(utm_|fbclid|gclid|igshid|mc_|ref$|ref_|share)/i;

// Returns a clean https URL, or throws LinkError with something she can act on.
export function cleanUrl(input) {
  // Shared text often has words around the link ("Great pasta https://…"): take the link itself.
  const text = String(input || '');
  let s = /https?:\/\/[^\s<>"']+/i.exec(text)?.[0] || text.trim().split(/\s+/)[0] || '';
  s = s.replace(/[.,;:!?)\]]+$/, '');
  if (!s) throw new LinkError('Paste a link to a recipe page.');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'https://' + s;
  let u;
  try { u = new URL(s); } catch { throw new LinkError("That doesn't look like a link."); }
  const host = u.hostname.toLowerCase();
  if (!/^https?:$/.test(u.protocol) || !host.includes('.') || /^[\d.]+$/.test(host) || host.includes(':') || /\.(local|internal|localhost)$/.test(host) || (u.port && !['80', '443'].includes(u.port))) {
    throw new LinkError("That doesn't look like a link to a recipe page.");
  }
  if (SOCIAL.test(host)) throw new LinkError(SOCIAL_MESSAGE);
  u.hash = '';
  for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
  return u.toString();
}

// ---------- fetching ----------
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const MAX_BYTES = 3_000_000;

async function readCapped(res, max) {
  const reader = res.body.getReader();
  const chunks = []; let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > max) { await reader.cancel().catch(() => {}); break; } // enough; the recipe is near the top
    chunks.push(value);
  }
  const out = new Uint8Array(Math.min(n, max));
  let off = 0;
  for (const c of chunks) { out.set(c.subarray(0, Math.max(0, out.length - off)), off); off += c.length; }
  return out;
}

// In tests (MOCK_AI) two made-up hosts stand in for the internet.
const MOCK_PAGE = `<html><head><title>Lemon Ricotta Pancakes</title><meta property="og:image" content="https://recipes.test/pancakes.jpg">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebSite","name":"Test Kitchen"},{"@type":"Recipe","name":"Lemon Ricotta Pancakes","description":"Light and tangy.","recipeYield":["4","4 servings"],"prepTime":"PT10M","cookTime":"PT15M","recipeIngredient":["1 cup ricotta","3/4 cup flour","2 eggs","1 lemon, zested","2 tbsp sugar"],"recipeInstructions":[{"@type":"HowToStep","text":"Whisk everything."},{"@type":"HowToSection","name":"Cook","itemListElement":[{"@type":"HowToStep","text":"Fry in butter until golden."}]}],"keywords":"breakfast, pancakes"}]}</script></head><body><p>x</p></body></html>`;

export async function fetchPage(env, url) {
  if (env.MOCK_AI) {
    const host = new URL(url).hostname;
    if (host === 'recipes.test') return { html: MOCK_PAGE, url };
    if (host === 'blocked.test') throw new LinkError("That site won't let the app read it. Take a screenshot instead.");
    throw new LinkError("That link didn't open.");
  }
  let res;
  try {
    res = await fetch(url, {
      headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml', 'accept-language': 'en-CA,en;q=0.9' },
      redirect: 'follow', signal: AbortSignal.timeout(15000),
    });
  } catch (e) {
    throw new LinkError("That link didn't open. Check it and try again.", `fetch failed: ${e?.message || e}`);
  }
  if (res.status === 404 || res.status === 410) throw new LinkError("That page wasn't found. Check the link.");
  if (res.status === 401 || res.status === 402 || res.status === 403 || res.status === 429 || res.status === 451) {
    throw new LinkError("That site won't let the app read it. Take a screenshot instead.", `HTTP ${res.status}`);
  }
  if (!res.ok) throw new LinkError("That link didn't open. Try again in a bit.", `HTTP ${res.status}`);
  const type = res.headers.get('content-type') || '';
  if (!/html|xml|text/i.test(type)) throw new LinkError("That link isn't a web page with a recipe on it.", `content-type ${type}`);
  const bytes = await readCapped(res, MAX_BYTES);
  return { html: new TextDecoder('utf-8').decode(bytes), url: res.url || url };
}

// ---------- understanding the page ----------
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', frac12: '½', frac14: '¼', frac34: '¾', deg: '°', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', hellip: '…', sup1: '¹', sup2: '²', sup3: '³', frac13: '⅓', frac23: '⅔', frac18: '⅛', times: '×', eacute: 'é', egrave: 'è', ntilde: 'ñ', trade: '™', reg: '®', middot: '·', bull: '•' };

// Footnote marks become ordinary numbers: "¹For best flavour" -> "1. For best flavour", "bacon¹" -> "bacon (1)".
// Squared and cubed units ("cm²") are left alone.
const RAISED = '¹²³⁴⁵⁶⁷⁸⁹';
const raise = (html) => String(html).replace(/<sup\b[^>]*>\s*(?:<a\b[^>]*>)?\s*\[?([1-9])\]?\s*(?:<\/a>)?\s*<\/sup>/gi, (m, n) => RAISED[n - 1]);
export const footnotes = (s) => s
  .replace(new RegExp(`^([ \\t]*)([${RAISED}])[ \\t]*`, 'gm'), (m, pad, c) => `${pad}${RAISED.indexOf(c) + 1}. `)
  .replace(new RegExp(`(?<!\\b(?:cm|mm|m|in|ft))[ \\t]*([${RAISED}])`, 'g'), (m, c) => ` (${RAISED.indexOf(c) + 1})`);
export const decode = (s) => String(s).replace(/&(#x?[0-9a-f]+|[a-z0-9]+);/gi, (m, e) => {
  if (e[0] === '#') {
    const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
  }
  return ENTITIES[e.toLowerCase()] ?? m;
});
const clean = (s) => footnotes(decode(raise(s ?? '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim());

// "PT1H30M" -> "1 hr 30 min"
export function duration(iso) {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?/i.exec(String(iso || ''));
  if (!m) return '';
  const mins = (+m[1] || 0) * 1440 + (+m[2] || 0) * 60 + (+m[3] || 0);
  if (!mins) return '';
  const h = Math.floor(mins / 60), r = mins % 60;
  return [h && `${h} hr`, r && `${r} min`].filter(Boolean).join(' ');
}

const typeOf = (n) => [].concat(n?.['@type'] ?? []).map(String);
function findRecipe(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 6) return null;
  if (Array.isArray(node)) { for (const x of node) { const r = findRecipe(x, depth + 1); if (r) return r; } return null; }
  if (typeOf(node).includes('Recipe')) return node;
  for (const k of ['@graph', 'mainEntity', 'mainEntityOfPage', 'itemListElement', 'item']) { const r = findRecipe(node[k], depth + 1); if (r) return r; }
  return null;
}

function steps(v) {
  if (!v) return [];
  if (typeof v === 'string') return v.split(/\n+/).map(clean).filter(Boolean);
  if (Array.isArray(v)) return v.flatMap(steps);
  if (v.itemListElement) {
    // A named section becomes a heading line, unless the name says nothing ("Instructions").
    const name = clean(v.name).replace(/[:.]+$/, '');
    const inner = steps(v.itemListElement);
    return name && inner.length && !/^(instructions?|method|directions?|steps?|preparation)$/i.test(name) ? [`${name}:`, ...inner] : inner;
  }
  return steps(v.text || v.name);
}
const first = (v) => (Array.isArray(v) ? first(v[0]) : v && typeof v === 'object' ? v.url || v.contentUrl || '' : v || '');
const list = (v) => [].concat(v ?? []).flatMap((x) => (typeof x === 'string' ? x.split(',') : [x?.name])).map((x) => clean(x)).filter(Boolean);

export function jsonLdRecipe(html) {
  const blocks = [...html.matchAll(/<script[^>]+type=["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)];
  for (const b of blocks) {
    let data;
    try { data = JSON.parse(decode(b[1]).trim()); } catch { try { data = JSON.parse(b[1].trim()); } catch { continue; } }
    const r = findRecipe(data);
    if (r) return r;
  }
  return null;
}

function visibleText(html) {
  const body = html
    .replace(/<(script|style|noscript|svg|template|iframe|nav|footer|form)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/<\/(p|div|li|ul|ol|h[1-6]|tr|td|dt|dd|section|article|header|title|figcaption|blockquote)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decode(body).replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n\s*/g, '\n').trim();
}

// The structured data often lists ingredients and steps flat: sub-headings ("For the sauce") are only on the page itself.
// This finds the stretch of page text holding those lines, so the reader can see how they are grouped.
const words = (s) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
function pageLayout(html, items) {
  const lines = visibleText(html).split('\n');
  const wanted = items.map((i) => words(i));
  // [line number, which ingredient] for every line that reads like one of them.
  const hits = [];
  lines.forEach((line, n) => {
    const have = new Set(words(line));
    const i = wanted.findIndex((w) => w.length && have.size <= w.length * 2 + 3 && w.filter((x) => have.has(x)).length >= w.length * 0.7);
    if (i >= 0) hits.push([n, i]);
  });
  // The list we want is the run of nearby lines covering the most different ingredients.
  const runs = [];
  for (const h of hits) {
    const run = runs.at(-1);
    if (run && h[0] - run.at(-1)[0] <= 10) run.push(h); else runs.push([h]);
  }
  const found = (run) => new Set(run.map((h) => h[1])).size;
  const best = runs.sort((a, b) => found(b) - found(a))[0];
  if (!best || found(best) < Math.max(2, items.length / 2)) return '';
  return lines.slice(Math.max(0, best[0][0] - 4), best.at(-1)[0] + 1).join('\n').slice(0, 12000);
}

// The recipe card's own Notes box, copied word for word (the structured data rarely carries it, and nothing is
// gained by having the reader retype it). Known recipe-card plugins first, then a heading that says "Notes".
const NOTE_BOXES = ['wprm-recipe-notes', 'tasty-recipes-notes', 'mv-create-notes'];
const NOTE_HEADING = /^(recipe |cook[’']?s |chef[’']?s )?notes:?$/i;

// The HTML from `from` up to where the element around it closes (or `stop` says so).
function restOfElement(html, from, stop = () => false) {
  const tags = /<(\/?)(div|section|aside|article|footer|main|body|h[1-6])\b[^>]*>/gi;
  tags.lastIndex = from;
  let depth = 0, m;
  while ((m = tags.exec(html))) {
    const [, closing, name] = m;
    if (/^h/i.test(name)) { if (!closing && stop(+name[1])) break; continue; }
    depth += closing ? -1 : 1;
    // A heading is sometimes boxed on its own, so only leave once something has been collected.
    if (depth < 0 && (visibleText(html.slice(from, m.index)) || depth < -2)) break;
  }
  return html.slice(from, m ? m.index : from + 20000);
}

// Paragraphs, bullets and numbers kept as lines. A sub-heading (a real one, or a line that is only bold) ends
// with ":", the same mark headings carry in the method.
function noteLines(html) {
  const heading = (inner) => { const t = inner.replace(/<[^>]+>/g, '').trim().replace(/\s*:+$/, ''); return t ? `<br>${t}:<br>` : '<br>'; };
  const listed = raise(html)
    .replace(/<(script|style|noscript|svg|template|iframe|form|button|figure)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/<h[1-6]\b[^>]*>(.*?)<\/h[1-6]>/gi, (m, inner) => heading(inner))
    .replace(/<(p|div|span)\b[^>]*>\s*<(strong|b)\b[^>]*>([^<]{1,60})<\/\2>\s*(?:<br\s*\/?>|<\/\1>)/gi, (m, _t, _b, inner) => heading(inner))
    .replace(/<ol\b[^>]*>([\s\S]*?)<\/ol>/gi, (m, inner) => { let n = 0; return `<br>${inner.replace(/<li\b[^>]*>/gi, () => `<br>${++n}. `)}<br>`; })
    .replace(/<li\b[^>]*>/gi, '<br>• ')
    .replace(/<(ul|p)\b[^>]*>/gi, '<br>')
    .replace(/<\/?(a|abbr|b|em|i|mark|small|span|strong|sub|sup|u)\b[^>]*>/gi, '');
  return footnotes(visibleText(listed))
    .replace(/^(•|\d+\.)\n/gm, '$1 ') // a bullet whose text sat in its own paragraph
    .split('\n').filter((l) => !/^(•|\d+\.)?$/.test(l)).join('\n');
}

export function cardNotes(html) {
  const page = html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ');
  let found = '';
  for (const cls of NOTE_BOXES) {
    const open = new RegExp(`<div\\b[^>]*class=["'](?:[^"']*\\s)?${cls}(?:\\s[^"']*)?["'][^>]*>`, 'i').exec(page);
    if (open) { found = noteLines(restOfElement(page, open.index + open[0].length)); break; }
  }
  if (!found) {
    for (const h of page.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi)) {
      if (!NOTE_HEADING.test(clean(h[2]))) continue;
      found = noteLines(restOfElement(page, h.index + h[0].length, (level) => level <= +h[1]));
      if (found) break;
    }
  }
  const lines = found.split('\n');
  if (NOTE_HEADING.test(lines[0] || '')) lines.shift();
  return lines.join('\n').slice(0, 10000);
}

// What the reader gets: { text, image, title, notes }
export function pageToRecipeText(html, baseUrl) {
  const meta = (p) => new RegExp(`<meta[^>]+(?:property|name)=["']${p}["'][^>]*content=["']([^"']*)["']`, 'i').exec(html)?.[1]
    || new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${p}["']`, 'i').exec(html)?.[1] || '';
  const abs = (u) => { try { return u ? new URL(decode(u), baseUrl).toString() : ''; } catch { return ''; } };
  const r = jsonLdRecipe(html);
  if (r) {
    const ings = [].concat(r.recipeIngredient ?? r.ingredients ?? []).map(clean).filter(Boolean);
    const how = steps(r.recipeInstructions);
    if (ings.length && how.length) {
      const yieldText = [].concat(r.recipeYield ?? []).map(String)[0] || '';
      const layout = pageLayout(html, ings);
      // Method headings: the data's own if it has them, else the page's.
      const headed = how.filter(isStepHeading).length;
      const methodLayout = headed ? '' : pageLayout(html, how);
      let n = 0;
      const lines = [
        `Title: ${clean(r.name)}`,
        r.description && `Description: ${clean(r.description)}`,
        yieldText && `Yield: ${clean(yieldText)}`,
        duration(r.prepTime) && `Prep time: ${duration(r.prepTime)}`,
        duration(r.cookTime) && `Cook time: ${duration(r.cookTime)}`,
        duration(r.totalTime) && `Total time: ${duration(r.totalTime)}`,
        list(r.recipeCategory).length && `Category: ${list(r.recipeCategory).join(', ')}`,
        list(r.keywords).length && `Keywords: ${list(r.keywords).join(', ')}`,
        (r.suitableForDiet && list(r.suitableForDiet).length) && `Suitable for diet: ${list(r.suitableForDiet).map((d) => d.replace(/^.*\//, '')).join(', ')}`,
        '\nIngredients:', ...ings.map((i) => `- ${i}`),
        '\nInstructions:', ...how.map((s) => (isStepHeading(s) ? s : `${++n}. ${s}`)),
        r.recipeNotes && `\nNotes: ${clean(r.recipeNotes)}`,
        layout && `\nIngredients as laid out on the page (for sub-headings only):\n${layout}`,
        methodLayout && `\nMethod as laid out on the page (for sub-headings only):\n${methodLayout}`,
      ].filter(Boolean);
      return { structured: true, notes: cardNotes(html), text: lines.join('\n'), image: abs(first(r.image)) || abs(meta('og:image')), title: clean(r.name) };
    }
  }
  const text = footnotes(visibleText(raise(html))).slice(0, 24000);
  return { structured: false, notes: cardNotes(html), text, image: abs(meta('og:image')), title: clean(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] || '') };
}

export async function fetchImage(env, url) {
  if (!url || env.MOCK_AI) return null;
  try {
    const res = await fetch(url, { headers: { 'user-agent': UA, accept: 'image/*' }, redirect: 'follow', signal: AbortSignal.timeout(10000) });
    if (!res.ok || !/^image\//i.test(res.headers.get('content-type') || '')) return null;
    const bytes = await readCapped(res, 8_000_000);
    return bytes.length >= 100 ? bytes : null;
  } catch { return null; }
}

// ---------- what did the Shortcut send? ----------
// Shortcuts may wrap a shared link in a small file (a plain-text file, a saved-link .webloc, an XML or binary plist).
const isImage = (b) =>
  (b[0] === 0xff && b[1] === 0xd8) ||                                  // JPEG
  (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) || // PNG
  (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) ||                 // GIF
  (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57) || // WebP
  (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) || // HEIC/AVIF
  (b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a && b[3] === 0) || (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0 && b[3] === 0x2a) || // TIFF
  (b[0] === 0x42 && b[1] === 0x4d);                                    // BMP
const NOT_A_PAGE = /apple\.com\/DTDs|w3\.org|schemas\.|ns\.adobe\.com/i;

// { image: true }, { page: html }, or { link: 'https://…' } when the bytes carry a web address, or { unknown: 'short description' }.
export function sniffShared(bytes) {
  if (isImage(bytes)) return { image: true };
  const head = bytes.subarray(0, 65536);
  if (head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46) return { unknown: `a PDF, ${Math.ceil(bytes.length / 1024)} KB` };
  // Safari shares the whole page (a saved-page file, or HTML): the recipe is in there, no need to fetch it again.
  const asText = new TextDecoder('utf-8').decode(bytes.length > 12_000_000 ? bytes.subarray(0, 12_000_000) : bytes);
  if (/<html[\s>]|<!doctype html|application\/ld\+json|WebMainResource/i.test(asText)) return { page: asText };
  let text = '';
  for (const c of head) text += String.fromCharCode(c);
  const binaryPlist = text.startsWith('bplist00');
  for (const m of text.matchAll(/https?:\/\/[^\s"'<>\x00-\x1f\x7f-\xff]+/gi)) {
    if (NOT_A_PAGE.test(m[0])) continue;
    let url = m[0];
    // In a binary plist the string's length is stored just before it; without it the bytes after the address (the table of offsets) can look like part of it.
    if (binaryPlist) {
      const i = m.index, at = (k) => head[i - k];
      const len = (at(1) & 0xf0) === 0x50 && (at(1) & 0x0f) !== 0x0f ? at(1) & 0x0f          // 0x5N: N characters
        : at(3) === 0x5f && at(2) === 0x10 ? at(1)                                            // 0x5F 0x10 LL
        : at(4) === 0x5f && at(3) === 0x11 ? (at(2) << 8) | at(1) : 0;                        // 0x5F 0x11 LL LL
      if (len >= 8 && len <= url.length) url = url.slice(0, len);
    }
    return { link: url };
  }
  const start = [...head.subarray(0, 6)].map((c) => (c >= 32 && c < 127 ? String.fromCharCode(c) : '.')).join('');
  return { unknown: `${Math.ceil(bytes.length / 1024)} KB starting "${start}"` };
}

// The address a shared page says it has (canonical link or og:url), if any.
export function pageAddress(html) {
  const pick = (re) => re.exec(html)?.[1];
  const raw = pick(/<link[^>]+rel=["']canonical["'][^>]*href=["']([^"']+)["']/i) || pick(/<link[^>]+href=["']([^"']+)["'][^>]*rel=["']canonical["']/i)
    || pick(/<meta[^>]+property=["']og:url["'][^>]*content=["']([^"']+)["']/i) || pick(/<meta[^>]+content=["']([^"']+)["'][^>]*property=["']og:url["']/i);
  if (!raw) return '';
  try { return cleanUrl(decode(raw)); } catch { return ''; }
}

// Was this recipe made from a web page rather than screenshots? A link recipe keeps its address, and
// after the page's photo is saved it has pages: 1 like a screenshot does, so "pages === 0" alone is not enough.
export const fromLink = (r) => !!r?.url || r?.pages === 0;
