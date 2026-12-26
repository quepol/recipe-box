import { GROUPS, SECTIONS, inGroup, isGroup } from '/groups.js';
import { parseQuery, score } from '/search.js';
import { sourceInfo, noWayBack, findOriginal, plain, IG_ALL, NONE } from '/sources.js';
import { COURSES, DIETS, OCCASIONS, DISH_TYPES, fmtMins, effortOf, ingredientName, ago, mainMatches, titleEnds, stemWords } from '/tags.js';
import { load, save, drop, wipe } from '/store.js';
import { openEditor } from '/editor.js';
import { isStepHeading, noteBlocks } from '/edittext.js';
import { lookalikes, pairKey } from '/lookalike.js';

const app = document.getElementById('app');
const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const el = (html) => Object.assign(document.createElement('div'), { innerHTML: html.trim() }).firstElementChild;
const DAY = 86400000;
const MAX_PAGES = 10; // screenshots that can make up one recipe (same limit as the server)

// Keep the key when "Add to Home Screen" is used from a page that still has it.
const k = new URLSearchParams(location.search).get('key');
if (k) {
  document.getElementById('manifest').href = '/manifest.webmanifest?key=' + encodeURIComponent(k);
  history.replaceState(history.state, '', location.pathname + location.hash); // a saved copy of the app skips the server's redirect
}

let writes = 0; // changes sent from here, so an older answer never overwrites a newer one
async function api(path, opts = {}) {
  const changing = opts.method && opts.method !== 'GET';
  let r;
  try {
    r = await fetch(path, { ...opts, headers: { ...opts.headers, ...(k ? { 'x-key': k } : {}) } });
    if (r.status === 401) {
      await wipe();
      app.innerHTML = '<h1>Recipe Box</h1><p>Please open the link you were sent.</p>';
      throw new Error('locked');
    }
    return await r.json();
  } catch (e) {
    if (changing && !opts.quiet && e.message !== 'locked') toast('Couldn’t save. Check your connection.');
    throw e;
  } finally {
    if (changing) writes++;
  }
}
const send = (path, method, body) => api(path, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });

// Edit mode shows the tools for fixing recipes. It is a setting on this phone only: tidiness, not a lock.
const editMode = () => load('editMode') === true;
const editBadge = () => (editMode() ? '<a class="editbadge" href="#/settings">Editing</a>' : '');

// Light and dark (see theme.js). The footer switch flips what is showing; Settings also offers Match iPhone.
const isDark = () => document.documentElement.dataset.theme === 'dark';
function setTheme(choice) {
  save('theme', choice);
  dispatchEvent(new Event('rb:theme'));
}
const themeSwitch = () => `<button id="theme" aria-label="Switch to ${isDark() ? 'light' : 'dark'}"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${isDark()
  ? '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M19 5l-1.5 1.5M6.5 17.5L5 19"/>'
  : '<path d="M20 14.5A8.5 8.5 0 0 1 9.500 4a8.5 8.5 0 1 0 10.500 10.500z"/>'}</svg></button>`;

// The bar at the top of every page but the home screen.
const nav = () => `<nav class="navbar"><button class="navlink" data-nav="back">‹ Back</button>${editBadge()}<button class="navlink" data-nav="home"><span><svg viewBox="2 2 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l9-8 9 8M5 9.5V21h5v-6h4v6h5V9.5"/></svg>Home</span></button></nav>`;

// Method headings sit in the list without a number or a tick.
const stepItem = (s) => (isStepHeading(s) ? `<li class="sub">${esc(s.slice(0, -1))}</li>` : `<li>${esc(s)}</li>`);

// Notes keep their lines; headings look like the ones above, and numbered notes get quiet number circles.
const notesBody = (notes) => noteBlocks(notes).map((b) => {
  if (b.head) return `<p class="sub">${esc(b.head)}</p>`;
  if (b.lines) return `<div class="nitem">${b.label ? `<b>${esc(b.label)}</b>` : ''}${b.lines.length ? `<p class="notes">${esc(b.lines.join('\n'))}</p>` : ''}</div>`;
  return `<ol class="nlist">${b.items.map((i) => `<li><span class="num">${i.n}</span><div>${i.label ? `<b>${esc(i.label)}</b>` : ''}<p class="notes">${esc(i.lines.join('\n'))}</p></div></li>`).join('')}</ol>`;
}).join('');

// Ticked ingredients and steps are remembered on this phone for 12 hours after the last tap, so leaving a recipe mid-bake loses nothing.
const TICK_MS = 12 * 3600000;
function loadTicks(id) {
  const d = load(`ticks:${id}`);
  if (d && Date.now() - d.at < TICK_MS) return d.on;
  drop(`ticks:${id}`);
  return [];
}
const saveTicks = (id, on) => (on.size ? save(`ticks:${id}`, { at: Date.now(), on: [...on] }) : drop(`ticks:${id}`));

// The last recipes opened on this phone, newest first.
const RECENT_MAX = 10;
const recentIds = () => load('recent') || [];
function noteOpened(id) {
  const kept = recentIds().filter((x) => x !== id && recipes.some((r) => r.id === x)); // deleted ones give up their place
  save('recent', [id, ...kept].slice(0, RECENT_MAX));
}

// What she was looking at, so coming back from a recipe lands her where she was.
const ui = { q: '', cat: null, tag: null, source: null, time: 'any', flags: new Set(), tonight: { time: 'any', page: 0 } };
// Scroll memory: every page starts at the top, except when she goes Back, which returns her to where she was.
const savedScroll = {}; // hash -> scroll position when she left it
const visited = [];     // hashes in the order she opened them
let wantScroll = 0;     // where the next page draw should land (consumed once)
const takeScroll = () => { const y = wantScroll; wantScroll = 0; return y; };
let recipes = load('list') || [];
let view = 0; // which page is showing; a slow answer for an earlier one is ignored

// Fetches the list and saves it. Returns false if the server could not be reached.
async function fetchList() {
  for (;;) {
    const before = writes;
    const list = await api('/api/recipes').catch(() => null);
    if (!Array.isArray(list)) return false;
    if (before !== writes) continue;
    recipes = list; save('list', list);
    // Forget recipes that have been deleted.
    try { for (const key of Object.keys(localStorage)) if (key.startsWith('rb:r:') && !list.some((r) => key === `rb:r:${r.id}`)) localStorage.removeItem(key); } catch {}
    return true;
  }
}
const offline = () => toast('Couldn’t reach the server. Showing what’s saved.');
let timer, wakeLock;
const stopPolling = () => clearTimeout(timer);
const releaseWake = () => { wakeLock?.release?.().catch(() => {}); wakeLock = null; };
const ready = () => recipes.filter((r) => r.status === 'ready');

// ---------- searching and filtering ----------
let parsed = { q: null, units: [] };
const terms = () => (parsed.q === ui.q ? parsed : (parsed = { q: ui.q, units: parseQuery(ui.q) })).units;

const TIMES = [['any', 'Any'], ['quick', 'Under 30 min'], ['hour', 'Up to an hour']];
const timeLabel = (k) => TIMES.find((t) => t[0] === k)[1];
// cat: null = the home tiles; otherwise Favourites, Everything, or a meal type
const inCat = (r) => ui.cat === null || ui.cat === 'Everything' || (ui.cat === 'Favourites' ? !!(r.favAt || r.madeAt) : ui.cat === 'Recent' ? recentIds().includes(r.id) : isGroup(ui.cat) ? inGroup(r, ui.cat) : r.course === ui.cat);
// A tapped tag on a recipe: exactly that tag, not a text match (so "Dinner" skips titles that merely say dinner).
// Where a recipe came from (see sources.js): an Instagram account, a website or publication, or nothing noted.
const srcOf = (r) => r.sourceAs || (r._src ||= sourceInfo(r.source, r.url)); // sourceAs: renamed or merged by hand
const inSource = (r, key) => (key === IG_ALL ? srcOf(r).kind === 'instagram' : srcOf(r).key === key);
const LISTED = new Set([...COURSES, ...DIETS, ...OCCASIONS, 'Quick', 'Involved'].map((x) => x.toLowerCase()));
const hasTag = (r, t) => [r.course, r.main, effortOf(r.totalMinutes), ...r.diet, ...r.occasions].some((x) => x && x.toLowerCase() === t.toLowerCase())
  || (!LISTED.has(t.toLowerCase()) && (mainMatches(r.main, t) || titleEnds(r.title, t))); // a main-ingredient tag also matches its plural, "chicken thighs"-style variants, and a title that ends with it ("Cucumber Tuna Salad")
const catPool = () => {
  const list = ready().filter(inCat).filter((r) => !ui.tag || hasTag(r, ui.tag)).filter((r) => !ui.source || inSource(r, ui.source));
  if (ui.cat === 'Favourites') return list.sort((a, b) => (a.favAt ? 0 : 1) - (b.favAt ? 0 : 1)); // hearts first, then the rest she has made
  if (ui.cat !== 'Recent') return list;
  const order = recentIds();
  return list.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
};
const timeOk = (r) => ui.time === 'any' || (r.totalMinutes && r.totalMinutes <= (ui.time === 'quick' ? 30 : 75));

// Only tags she actually has (within where she is) are offered.
function flagDefs() {
  const list = catPool();
  const defs = [];
  const t = terms(); // "Made it" is offered only when this view, and any search in it, includes something she has made
  if (list.some((r) => r.madeAt && (!t.length || score(r, t) > 0))) defs.push({ key: 'Made it', label: 'Made it', group: 'Cooking', test: (r) => !!r.madeAt });
  for (const o of OCCASIONS) if (list.some((r) => r.occasions.includes(o))) defs.push({ key: o, label: o, group: 'Season', test: (r) => r.occasions.includes(o) });
  for (const d of DIETS) if (list.some((r) => r.diet.includes(d))) defs.push({ key: d, label: d, group: 'Dietary', test: (r) => r.diet.includes(d) });
  return defs;
}

function matches() {
  const t = terms();
  const defs = flagDefs().filter((d) => ui.flags.has(d.key));
  const ok = catPool().filter((r) => timeOk(r) && defs.every((d) => d.test(r)));
  if (!t.length) return ok;
  // best matches first; ties keep the list's own order (Array.sort is stable)
  return ok.map((r) => [r, score(r, t)]).filter((x) => x[1] > 0).sort((a, b) => b[1] - a[1]).map((x) => x[0]);
}

function setCat(cat, tag = null, source = null) {
  if (ui.cat !== cat || ui.tag !== tag || ui.source !== source) { ui.q = ''; ui.time = 'any'; ui.flags.clear(); }
  ui.cat = cat; ui.tag = tag; ui.source = source;
}

const heartSvg = (on) => `<svg class="hrt" viewBox="0 0 32 32" aria-hidden="true" fill="${on ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"><path d="M16 27C6 20 4 14 4 10.5A6 6 0 0 1 16 8a6 6 0 0 1 12 2.5C28 14 26 20 16 27Z"/></svg>`;
const ICONS = {
  Favourites: '<path d="M16 27C6 20 4 14 4 10.5A6 6 0 0 1 16 8a6 6 0 0 1 12 2.5C28 14 26 20 16 27Z" fill="currentColor"/>',
  Dinner: '<circle cx="16" cy="16" r="10"/><circle cx="16" cy="16" r="5"/>',
  Breakfast: '<path d="M5 24h22M9 24a7 7 0 0 1 14 0M16 8v4M6.5 13.5l2.5 2.5M25.5 13.5L23 16"/>',
  Sweets: '<path d="M8 16h16l-2 11H10zM8 16a8 6 0 0 1 16 0M16 6v4"/>',
  'Sides & snacks': '<path d="M4 15h24a12 12 0 0 1-24 0zM11 10c0-3 3-3 3-6M19 10c0-3 3-3 3-6"/>',
  Drinks: '<path d="M9 5h14l-2 22H11zM10 13h12"/>',
  clock: '<circle cx="16" cy="16" r="11"/><path d="M16 9v7l5 3"/>',
  bolt: '<path d="M18 4L8 18h7l-2 10 11-15h-7z"/>',
  chicken: '<circle cx="20" cy="12" r="7"/><path d="M15 17L7 25M5 23l4 4"/>',
  fish: '<path d="M4 16c4-7 12-8 18-4l6-4v16l-6-4c-6 4-14 3-18-4z"/><circle cx="10" cy="15" r="1"/>',
  leaf: '<path d="M6 26C6 12 14 6 26 6c0 12-6 20-20 20zM6 26l12-12"/>',
  pot: '<path d="M5 14h22v6a8 8 0 0 1-8 8h-6a8 8 0 0 1-8-8zM3 14h26M12 9c0-2 2-2 2-4M19 9c0-2 2-2 2-4"/>',
  plate: '<circle cx="16" cy="16" r="10"/><circle cx="16" cy="16" r="5"/>',
  noodles: '<path d="M4 17h24a12 12 0 0 1-24 0zM8 12c2-3 3 3 5 0s3 3 5 0 3 3 5 0M24 12l3-6"/>',
  bars: '<rect x="5" y="9" width="22" height="14" rx="2"/><path d="M13 9v14M20 9v14M5 16h22"/>',
  cake: '<path d="M4 25h24M6 25v-8h20v8M6 17c0-4 4-6 10-6s10 2 10 6M16 11V5"/>',
  cupcake: '<path d="M8 16h16l-2 11H10zM8 16a8 6 0 0 1 16 0M16 6v4"/>',
  sun: '<path d="M5 24h22M9 24a7 7 0 0 1 14 0M16 8v4M6.5 13.5l2.5 2.5M25.5 13.5L23 16"/>',
  glass: '<path d="M9 5h14l-2 22H11zM10 13h12"/>',
  jar: '<path d="M12 5h8v4l3 4v13a2 2 0 0 1-2 2H11a2 2 0 0 1-2-2V13l3-4zM9 17h14"/>',
  bowl: '<path d="M4 15h24a12 12 0 0 1-24 0zM11 10c0-3 3-3 3-6M19 10c0-3 3-3 3-6"/>',
  Everything: '<rect x="5" y="5" width="9" height="9" rx="2"/><rect x="18" y="5" width="9" height="9" rx="2"/><rect x="5" y="18" width="9" height="9" rx="2"/><rect x="18" y="18" width="9" height="9" rx="2"/>',
};
const tileIcon = (key) => `<svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[key] || ICONS.plate}</svg>`;

// The filter sheet: how long, dietary, season. Changes apply to the list behind it as she taps.
function openFilters(onChange) {
  const sc = el('<div class="scrim"><div class="sheet" role="dialog" aria-modal="true" aria-label="Filter"></div></div>');
  const sheet = sc.firstElementChild;
  const close = () => { sc.remove(); document.body.classList.remove('noscroll'); };
  function paint() {
    const defs = flagDefs();
    const hasTime = catPool().some((r) => r.totalMinutes);
    const group = (name) => {
      const d = defs.filter((x) => x.group === name);
      return d.length ? `<div class="fgroup"><h3>${name}</h3><div class="chips">${d.map((x) => `<button class="chip ${ui.flags.has(x.key) ? 'on' : ''}" aria-pressed="${ui.flags.has(x.key)}" data-flag="${esc(x.key)}">${ui.flags.has(x.key) ? '✓ ' : ''}${esc(x.label)}</button>`).join('')}</div></div>` : '';
    };
    const n = matches().length;
    const active = ui.time !== 'any' || ui.flags.size > 0;
    sheet.innerHTML = `<div class="sheethead"><h2>Filter</h2><button class="xbtn" id="fx" aria-label="Close">✕</button></div>
      ${hasTime ? `<div class="fgroup"><h3>How long</h3><div class="chips">${TIMES.map(([k, l]) => `<button class="chip ${ui.time === k ? 'on' : ''}" aria-pressed="${ui.time === k}" data-time="${k}">${l}</button>`).join('')}</div></div>` : ''}
      ${group('Cooking')}${group('Dietary')}${group('Season')}
      ${!hasTime && !defs.length ? '<p class="meta">Nothing to filter by yet. Tags show up as recipes are added.</p>' : ''}
      <button class="btn solid" id="fshow">Show ${n} ${n === 1 ? 'recipe' : 'recipes'}</button>
      ${active ? '<button class="link fclear" id="fclear">Clear all filters</button>' : ''}`;
    sheet.querySelectorAll('[data-time]').forEach((b) => (b.onclick = () => { ui.time = b.dataset.time; onChange(); paint(); }));
    sheet.querySelectorAll('[data-flag]').forEach((b) => (b.onclick = () => { ui.flags.has(b.dataset.flag) ? ui.flags.delete(b.dataset.flag) : ui.flags.add(b.dataset.flag); onChange(); paint(); }));
    const fc = sheet.querySelector('#fclear');
    if (fc) fc.onclick = () => { ui.time = 'any'; ui.flags.clear(); onChange(); paint(); sheet.querySelector('#fshow').focus(); };
    sheet.querySelector('#fx').onclick = close;
    sheet.querySelector('#fshow').onclick = close;
  }
  sc.onclick = (e) => { if (e.target === sc) close(); };
  sc.onkeydown = (e) => { if (e.key === 'Escape') close(); };
  paint();
  document.body.append(sc);
  document.body.classList.add('noscroll');
  sheet.querySelector('#fshow').focus();
}

// "+ Add": photos or a link. Photos go straight to the picker; a link gets its own small form.
function openAdd(pickPhotos, onAdded) {
  const sc = el('<div class="scrim"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="addq"></div></div>');
  const sheet = sc.firstElementChild;
  const close = () => { sc.remove(); document.body.classList.remove('noscroll'); };
  const head = (title) => `<div class="sheethead"><h2 id="addq">${title}</h2><button class="xbtn" id="ax" aria-label="Close">✕</button></div>`;
  function choose() {
    sheet.innerHTML = `${head('Add a recipe')}
      <button class="btn solid" id="aphotos">Photos or screenshots</button>
      <button class="btn" id="alink">From a link</button>`;
    sheet.querySelector('#ax').onclick = close;
    sheet.querySelector('#aphotos').onclick = () => { close(); pickPhotos(); };
    sheet.querySelector('#alink').onclick = linkForm;
  }
  function linkForm() {
    sheet.innerHTML = `${head('Add from a link')}
      <label class="lbl" for="aurl">Recipe link</label>
      <textarea id="aurl" rows="3" inputmode="url" enterkeyhint="go" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Paste the link to a recipe page"></textarea>
      <p class="errtext" id="aerr" role="alert" hidden></p>
      <button class="btn solid" id="aget">Get recipe</button>
      <p class="note">Links from Instagram, TikTok and Facebook can't be read. For those, take a screenshot and use Photos or screenshots instead.</p>
      <button class="link dlater" id="aback">Back</button>`;
    const url = sheet.querySelector('#aurl'), err = sheet.querySelector('#aerr'), go = sheet.querySelector('#aget');
    sheet.querySelector('#ax').onclick = close;
    sheet.querySelector('#aback').onclick = choose;
    const submit = async () => {
      if (!url.value.trim()) { err.textContent = 'Paste a link to a recipe page.'; err.hidden = false; url.focus(); return; }
      go.disabled = true; go.textContent = 'Getting…'; err.hidden = true;
      try {
        const res = await fetch('/api/recipes/link', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: url.value }) });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(d.error || "That didn't work. Check the link and try again.");
        close();
        if (d.duplicate) notice('That recipe is already in your box.'); else toast('Adding recipe…');
        onAdded();
      } catch (e) {
        err.textContent = e.message || "That didn't work. Check the link and try again."; err.hidden = false;
        go.disabled = false; go.textContent = 'Get recipe';
      }
    };
    go.onclick = submit;
    url.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } };
    url.focus();
  }
  sc.onclick = (e) => { if (e.target === sc) close(); };
  sc.onkeydown = (e) => { if (e.key === 'Escape') close(); };
  choose();
  document.body.append(sc);
  document.body.classList.add('noscroll');
}

async function toggleFav(r, redraw) {
  r.favAt = r.favAt ? null : Date.now();
  redraw();
  await send(`/api/recipes/${r.id}/fav`, 'POST', { fav: !!r.favAt });
}

// Restored recipes have no screenshots: a missing picture just disappears quietly.
document.addEventListener('error', (e) => { if (e.target.tagName === 'IMG') { e.target.classList.add('noimg'); e.target.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'; } }, true); // a clear pixel instead of the broken-picture icon

// ---------- app updates ----------
// The app opens from the copy on the phone. A newer deployed version is downloaded in the
// background and used the next time it opens, or right away with Refresh.
const worker = navigator.serviceWorker;
worker?.register('/sw.js').catch(() => {});
let updated = false;
function checkForUpdate() {
  if (!worker) return Promise.resolve(false);
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const done = (changed) => { updated ||= changed; resolve(updated); };
    channel.port1.onmessage = (e) => done(e.data);
    setTimeout(() => done(false), 10000);
    worker.ready.then((reg) => reg.active.postMessage('update', [channel.port2]));
  });
}
addEventListener('load', () => worker?.controller && checkForUpdate());

// Refresh for the Home Screen app (no pull-to-refresh there). A full page reload can leave part of the screen blank on iOS until you
// scroll, so reload only when a new version of the app has arrived; otherwise just fetch the recipes again.
async function refreshApp() {
  const btn = app.querySelector('#refresh');
  if (btn) btn.textContent = 'Refreshing…';
  if (await checkForUpdate()) { location.reload(); return; }
  if (await showHome()) toast('Up to date ✓');
}

// ---------- home ----------
async function showHome() {
  stopPolling(); releaseWake();
  const me = ++view;
  // Draw what is saved straight away; with nothing saved, wait for the server.
  const saved = load('list') !== null;
  if (!saved) {
    app.innerHTML = '<h1>Recipe Box</h1><p class="meta">Loading…</p>';
    const ok = await fetchList();
    if (me !== view) return false;
    if (!ok) { app.innerHTML = '<h1>Recipe Box</h1><p>Couldn’t reach the server. Close the app and try again.</p>'; return false; }
  }
  const inCatView = ui.cat !== null;
  const title = ui.source ? sourceTitle(ui.source) : ui.tag ? ui.tag : ui.cat === null ? 'Recipe Box' : ui.cat === 'Everything' ? 'All recipes' : ui.cat;
  app.innerHTML = `
    ${inCatView ? nav() : ''}
    <div class="top"><h1>${esc(title)}</h1>${inCatView ? '' : `${editBadge()}<button class="add" id="add">+ Add</button>`}</div>
    ${ui.source && editMode() && ![IG_ALL, NONE, 'ig:'].includes(ui.source) ? '<div><button class="favbtn" id="rename">Rename or merge</button></div><div id="merged" hidden></div>' : ''}
    <input id="file" type="file" accept="image/*" multiple hidden>
    ${inCatView ? '' : '<a class="tonight" href="#/tonight"><div><b>Tonight?</b><span>Dinner ideas for right now</span></div><i>›</i></a>'}
    ${!inCatView && editMode() ? '<a class="setting" id="attn" href="#/attention" hidden></a>' : ''}
    <div class="searchrow">
      <div class="searchbox"><input id="q" type="search" enterkeyhint="search" placeholder="${inCatView && (ui.tag || ui.source || ui.cat !== 'Everything') ? 'Search in ' + esc(title) : 'Search recipes or ingredients'}" aria-label="Search recipes and ingredients" value="${esc(ui.q)}"><button class="qclear" id="qclear" aria-label="Clear search" hidden>✕</button></div>
      <button class="filterbtn" id="filt" aria-label="Filter"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/></svg><span class="badge" id="badge" hidden></span></button>
    </div>
    <div class="chips" id="active"></div>
    <div class="count" id="count"></div>
    <div id="status" style="display:flex;flex-direction:column;gap:.7rem"></div>
    <div class="fresh" id="fresh" hidden></div>
    <div class="tiles" id="tiles"></div>
    <div id="list" style="display:flex;flex-direction:column;gap:.7rem"></div>
    ${inCatView ? '' : '<div class="browse" id="tagslink" hidden><span>Browse by:</span><a class="link" href="#/tags">Tags</a><span class="sep" aria-hidden="true">|</span><a class="link" href="#/sources">Sources</a></div>'}
    ${inCatView ? '' : `<footer class="foot"><p>Made for ABGH with love ❤️</p><div class="links"><button id="refresh">Refresh</button><span aria-hidden="true">·</span><a href="#/settings">Settings</a><span aria-hidden="true">·</span>${themeSwitch()}</div></footer>`}`;

  const $ = (id) => app.querySelector('#' + id);
  const afterAdd = () => { ui.q = ''; ui.time = 'any'; ui.flags.clear(); showHome(); };
  if ($('add')) $('add').onclick = () => openAdd(() => $('file').click(), afterAdd);
  if ($('refresh')) $('refresh').onclick = refreshApp;
  if ($('theme')) $('theme').onclick = () => {
    setTheme(isDark() ? 'light' : 'dark');
    wantScroll = window.scrollY;
    showHome().then(() => app.querySelector('#theme')?.focus({ preventScroll: true }));
  };
  if ($('rename')) sourceTools(ui.source, $('rename'), $('merged'), () => me === view);
  $('file').onchange = async (e) => {
    const files = [...e.target.files];
    if (!files.length) return;
    e.target.value = ''; // so picking the same photos again still fires
    // Two to ten photos could be the pages of one recipe; ask. More than ten is a batch of separate recipes.
    const together = files.length >= 2 && files.length <= MAX_PAGES ? await askOneRecipe(files.length) : false;
    toast(together ? 'Adding 1 recipe…' : `Adding ${files.length} ${files.length > 1 ? 'recipes' : 'recipe'}…`);
    if (together) {
      const form = new FormData();
      for (const f of files) form.append('image', f, f.name || 'screenshot.jpg');
      const d = await api('/api/recipes', { method: 'POST', body: form }).catch(() => ({}));
      if (d.duplicate) notice('That one is already in your box.');
    } else {
      let already = 0;
      for (const f of files) { const d = await api('/api/recipes', { method: 'POST', headers: { 'Content-Type': f.type || 'image/jpeg' }, body: f }).catch(() => ({})); if (d.duplicate) already++; }
      if (already) notice(already === files.length ? (already === 1 ? 'That one is already in your box.' : 'Those are already in your box.') : `${already} of those ${already === 1 ? 'was' : 'were'} already in your box.`);
    }
    ui.q = ''; ui.time = 'any'; ui.flags.clear();
    showHome();
  };
  $('q').oninput = (e) => { ui.q = e.target.value; draw(); };
  // Return puts the keyboard away; the results are already showing.
  $('q').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } };
  $('qclear').onclick = () => { ui.q = ''; $('q').value = ''; draw(); $('q').focus(); };
  $('filt').onclick = () => openFilters(draw);

  function draw() {
    const all = ready();
    const pool = catPool();
    if (ui.source) app.querySelector('h1').textContent = sourceTitle(ui.source); // the saved list may have had an older name
    const defs = flagDefs();
    for (const key of [...ui.flags]) if (!defs.some((d) => d.key === key)) ui.flags.delete(key);
    const shown = matches();
    const t = terms();
    const nFilters = (ui.time !== 'any' ? 1 : 0) + ui.flags.size;
    const filtering = t.length > 0 || nFilters > 0;
    const tilesView = ui.cat === null && !filtering;

    $('qclear').hidden = ui.q === '';
    $('filt').hidden = all.length === 0;
    $('filt').classList.toggle('on', nFilters > 0);
    $('filt').setAttribute('aria-label', nFilters ? `Filter, ${nFilters} on` : 'Filter');
    $('badge').hidden = nFilters === 0; $('badge').textContent = nFilters;

    // what is switched on, each one removable
    const active = [...(ui.time !== 'any' ? [['time', timeLabel(ui.time)]] : []), ...[...ui.flags].map((f) => [f, f])];
    $('active').hidden = active.length === 0;
    $('active').innerHTML = active.map(([k, l]) => `<button class="chip on" data-x="${esc(k)}" aria-label="Remove ${esc(l)}">${esc(l)} ✕</button>`).join('');
    $('active').querySelectorAll('[data-x]').forEach((b) => (b.onclick = () => { b.dataset.x === 'time' ? (ui.time = 'any') : ui.flags.delete(b.dataset.x); draw(); }));

    $('count').hidden = tilesView || all.length === 0;
    $('count').innerHTML = `<span>${filtering ? `${shown.length} of ${pool.length}` : shown.length} ${pool.length === 1 && !filtering ? 'recipe' : 'recipes'}${t.length ? ` for “${esc(ui.q.trim().replace(/^[“"”]+|[“"”]+$/g, ''))}”` : ''}</span>${filtering ? '<button id="clear">Clear all</button>' : ''}`;
    if (filtering) $('clear').onclick = () => { ui.q = ''; ui.time = 'any'; ui.flags.clear(); $('q').value = ''; draw(); };

    // recipes still being read, or that failed, sit on top when nothing is filtered
    const st = $('status');
    st.innerHTML = '';
    if (!filtering && !ui.tag && !ui.source && (ui.cat === null || ui.cat === 'Everything')) for (const r of recipes.filter((r) => r.status !== 'ready')) st.append(statusCard(r));

    // category tiles
    const tiles = $('tiles');
    tiles.hidden = !tilesView || all.length === 0;
    if ($('tagslink')) $('tagslink').hidden = !tilesView || all.length === 0;
    if ($('attn')) {
      const n = attentionCount();
      $('attn').hidden = !tilesView || !n;
      $('attn').innerHTML = `<span><b>Needs attention</b><small>${n} ${n === 1 ? 'thing' : 'things'} to check</small></span><i class="go" aria-hidden="true">›</i>`;
    }
    if (!tiles.hidden) {
      const tile = (name, label, icon, n, wide) => `<a class="tile ${wide ? 'wide' : ''}" href="#/in/${encodeURIComponent(name)}"><span class="ti">${tileIcon(icon)}</span><span class="tn">${esc(label)}</span><span class="tc">${n}</span></a>`;
      const counted = GROUPS.map((g) => ({ ...g, n: all.filter((r) => inGroup(r, g.name)).length })).filter((g) => g.n >= 3); // tiny groups stay out of the way
      const block = (sec) => {
        const gs = counted.filter((g) => g.section === sec);
        const html = gs.map((g) => tile(g.name, g.name, g.icon, g.n)).join('');
        if (sec) return (gs.length ? `<h2 class="tsec">${esc(sec)}</h2>` : '') + html;
        // Recent sits beside High-protein, or takes the whole row when that tile is hidden.
        const nRecent = all.filter((r) => recentIds().includes(r.id)).length;
        return html + (nRecent ? tile('Recent', 'Recent', 'clock', nRecent, !gs.length) : '');
      };
      tiles.innerHTML = tile('Favourites', 'Favourites', 'Favourites', all.filter((r) => r.favAt || r.madeAt).length) + tile('Everything', 'All recipes', 'Everything', all.length) + SECTIONS.map(block).join('');
    }

    // Anything added in the last 3 days (up to 3), newest first, so a new recipe has somewhere to land.
    const touched = (r) => Math.max(r.createdAt, r.resharedAt || 0);
    const fresh = tilesView ? all.filter((r) => Date.now() - touched(r) < 3 * DAY).sort((a, b) => touched(b) - touched(a)).slice(0, 3) : [];
    $('fresh').hidden = !fresh.length;
    $('fresh').innerHTML = fresh.length ? '<h2 class="tsec">Just added</h2>' : '';
    for (const r of fresh) $('fresh').append(freshRow(r, draw));

    const box = $('list');
    box.innerHTML = '';
    if (!recipes.length) {
      box.append(el(`<div class="empty"><p><b>No recipes yet.</b></p><p>Take a screenshot of a recipe, tap the preview, tap Share, then tap <b>Recipe Box</b>.</p></div>`));
    }
    if (!tilesView) {
      if (ui.cat === 'Favourites' && !filtering && !shown.length) box.append(el(`<div class="empty"><p><b>No favourites yet.</b></p><p>Tap the heart on a recipe, or <b>I made this</b> at the end of it, to keep it here.</p></div>`));
      else if (ui.cat === 'Recent' && !filtering && !shown.length) box.append(el(`<div class="empty"><p><b>Nothing recent.</b></p><p>Recipes you open will show up here.</p></div>`));
      else if (!shown.length) box.append(el(`<div class="empty"><p>Nothing matches. Try fewer filters.</p></div>`));
      for (const r of shown) box.append(card(r, t, () => toggleFav(r, draw), (x) => askDuplicate(x, draw)));
    }
  }
  draw();
  window.scrollTo(0, takeScroll());

  const poll = () => {
    if (!recipes.some((r) => r.status === 'pending')) return;
    timer = setTimeout(async () => {
      const was = new Set(recipes.filter((r) => r.status === 'pending').map((r) => r.id));
      await fetchList();
      if (me !== view) return;
      draw();
      const fresh = recipes.find((r) => was.has(r.id) && r.status === 'ready' && r.dup);
      if (fresh) askDuplicate(fresh, draw);
      poll();
    }, 2500);
  };

  let reached = true;
  if (saved) {
    const was = JSON.stringify(recipes);
    reached = await fetchList();
    if (me !== view) return false;
    if (!reached) offline();
    else if (JSON.stringify(recipes) !== was) draw();
  }
  poll();
  if ($('attn')) fetchIgnored().then((changed) => { if (changed && me === view) draw(); });
  return reached;
}

function statusCard(r, redraw = showHome) {
  const thumb = `<img src="/img/${r.id}-thumb.jpg" alt="" loading="lazy">`;
  if (r.status === 'pending') {
    return el(`<div class="card">${thumb}<div class="body"><h3><span class="spin"></span>Reading…</h3><p class="meta">This takes a few seconds.</p></div></div>`);
  }
  const c = el(`<div class="card failed">${thumb}<div class="body"><h3>Couldn’t add this one</h3><p class="meta">${esc(r.error)}</p>${r.detail ? `<p class="meta detail">${esc(r.detail)}</p>` : ''}
    <div class="actions"><button data-a="retry">Try again</button><button class="quiet" data-a="del">Delete</button></div></div></div>`);
  c.querySelector('[data-a=retry]').onclick = async () => { await send(`/api/recipes/${r.id}/retry`, 'POST'); wantScroll = window.scrollY; redraw(); };
  c.querySelector('[data-a=del]').onclick = async () => { await send(`/api/recipes/${r.id}`, 'DELETE'); recipes = recipes.filter((x) => x.id !== r.id); save('list', recipes); wantScroll = window.scrollY; redraw(); };
  return c;
}

function card(r, t = [], onFav, onDup) {
  const meta = [r.totalMinutes && fmtMins(r.totalMinutes), r.main].filter(Boolean).join(' · ');
  const found = t.length ? [...new Set(r.ing.map(ingredientName).filter((n) => t.some((x) => x.test(n))))].slice(0, 3) : [];
  const pills = [...(r.dup ? ['<span class="pill warn">Possible duplicate</span>'] : []), ...r.diet.map((d) => `<span class="pill diet">${esc(d)}</span>`), ...r.occasions.filter((o) => o === 'Holiday').map((o) => `<span class="pill">${esc(o)}</span>`)].join('');
  // One mark per card: the check wins over the heart (a recipe both made and favourited shows the check), and an unmarked card offers an empty heart.
  const mark = r.madeAt ? '<span class="madetick" role="img" aria-label="Made it"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.25l4.5 4.5L19 7.25"/></svg></span>'
    : `<button class="heart ${r.favAt ? 'on' : ''}" aria-pressed="${!!r.favAt}" aria-label="${r.favAt ? 'Remove from favourites' : 'Add to favourites'}">${heartSvg(!!r.favAt)}</button>`;
  const c = el(`<a class="card" href="#/${r.id}"><img src="/img/${r.id}-thumb.jpg" alt="" loading="lazy"><div class="body"><h3>${esc(r.title)}</h3>
    ${meta ? `<div class="meta">${esc(meta)}</div>` : ''}${found.length ? `<div class="why">Has ${esc(found.join(', '))}</div>` : ''}${pills ? `<div class="pills">${pills}</div>` : ''}</div>${mark}</a>`);
  const heart = c.querySelector('.heart');
  if (heart) heart.onclick = (e) => { e.preventDefault(); e.stopPropagation(); onFav(); };
  if (r.dup && onDup) { c.classList.add('flagged'); c.onclick = (e) => { e.preventDefault(); onDup(r); }; } // decide first; the sheet can show either screenshot
  return c;
}

// A compact row for the "Just added" strip on the home screen.
function freshRow(r, redraw) {
  const meta = [r.totalMinutes && fmtMins(r.totalMinutes), r.main].filter(Boolean).join(' · ');
  const c = el(`<a class="jrow ${r.dup ? 'flagged' : ''}" href="#/${r.id}"><img src="/img/${r.id}-thumb.jpg" alt="" loading="lazy"><div class="body"><b>${esc(r.title)}</b>${meta ? `<span>${esc(meta)}</span>` : ''}${r.dup ? '<span class="pill warn">Possible duplicate</span>' : r.resharedAt && r.resharedAt > r.createdAt ? '<span class="pill">Already in your box</span>' : ''}</div></a>`);
  if (r.dup) c.onclick = (e) => { e.preventDefault(); askDuplicate(r, redraw); };
  return c;
}

// ---------- all the tags, with counts ----------
// Counted from the recipes already on the phone. Each main ingredient's count is what its page will show (hasTag, the same
// test), so "Caramel" counts "Caramel sauce" and "Caramel slice" too, and a recipe can sit under more than one row.
function tagGroups() {
  const list = ready();
  const count = (test) => list.filter(test).length;
  const named = (names, test) => names.map((n) => [n, count((r) => test(r, n))]).filter((x) => x[1] > 0);
  const mains = new Map(); // stemmed words -> { forms: Map(label -> n), n }
  for (const r of list) {
    const label = (r.main || '').trim();
    if (!label) continue;
    const key = stemWords(label).join(' ');
    const m = mains.get(key) || mains.set(key, { forms: new Map(), n: 0 }).get(key);
    m.n++; m.forms.set(label, (m.forms.get(label) || 0) + 1);
  }
  const types = new Set(DISH_TYPES.map((t) => stemWords(t).join(' ')));
  const dish = DISH_TYPES.map((n) => [n, count((r) => hasTag(r, n))]).filter((x) => x[1] >= 2).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const main = [...mains.values()].map((m) => [...m.forms].sort((a, b) => b[1] - a[1])[0][0])
    .filter((label) => !types.has(stemWords(label).join(' '))) // "Soup", "Pancakes" etc. are listed under Dish type
    .map((label) => [label, count((r) => hasTag(r, label))])
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return [
    ['Meal', named(COURSES, (r, n) => r.course === n)],
    ['Dish type', dish],
    ['Dietary', named(DIETS, (r, n) => r.diet.includes(n))],
    ['Season', named(OCCASIONS, (r, n) => r.occasions.includes(n))],
    ['Time', named(['Quick', 'Involved'], (r, n) => effortOf(r.totalMinutes) === n)],
    ['Main ingredient', main.filter((x) => x[1] >= 3), main.filter((x) => x[1] < 3)],
  ].filter((g) => g[1].length || g[2]?.length);
}

async function showTags() {
  stopPolling(); releaseWake();
  const me = ++view;
  if (load('list') === null) await fetchList();
  if (me !== view) return;
  const row = (kind) => ([n, c]) => `<a class="tr" href="#/${kind}/${encodeURIComponent(n)}"><span>${esc(n)}</span><small>${c}</small></a>`;
  const groups = tagGroups();
  app.innerHTML = `${nav()}
    <div><h1>Tags</h1><p class="meta" style="font-size:.95rem">Tap one to see its recipes.</p></div>
    ${groups.map(([title, shown, rare]) => `<div class="tgroup"><h2 class="tsec">${esc(title)}</h2>
      <div class="trows">${shown.map(row('tag')).join('')}</div>
      ${rare?.length ? `<details><summary>Used once or twice (${rare.length})</summary><div class="trows">${rare.map(row('tag')).join('')}</div></details>` : ''}</div>`).join('') || '<p class="meta">Nothing to browse yet. Tags show up as recipes are added.</p>'}`;
  window.scrollTo(0, takeScroll());
}

// ---------- where recipes came from ----------
// One entry per source: [label, recipes, key]. Several spellings of a source are already one key (sources.js).
function sourceList() {
  const by = new Map();
  for (const r of ready()) {
    const i = srcOf(r);
    const e = by.get(i.key) || by.set(i.key, { kind: i.kind, key: i.key, n: 0, labels: new Map() }).get(i.key);
    e.n++; e.labels.set(i.label, (e.labels.get(i.label) || 0) + 1);
  }
  return [...by.values()].map((e) => ({ kind: e.kind, key: e.key, n: e.n, label: [...e.labels].sort((a, b) => b[1] - a[1])[0][0] }))
    .sort((a, b) => b.n - a.n || a.label.localeCompare(b.label));
}
const sourceTitle = (key) => (key === IG_ALL ? 'Instagram' : sourceList().find((e) => e.key === key)?.label || 'Source');

async function showSources() {
  stopPolling(); releaseWake();
  const me = ++view;
  if (load('list') === null) await fetchList();
  if (me !== view) return;
  const all = sourceList();
  const none = all.find((e) => e.kind === 'none');
  const igTotal = all.filter((e) => e.kind === 'instagram').reduce((n, e) => n + e.n, 0);
  const web = all.filter((e) => e.kind === 'web'), ig = all.filter((e) => e.kind === 'instagram');
  const row = (e) => `<a class="tr" href="#/source/${encodeURIComponent(e.key)}"><span>${esc(e.label)}</span><small>${e.n}</small></a>`;
  const group = (title, items, fold, head = '', cls = '') => (items.length || head) ? `<div class="tgroup"><h2 class="tsec">${esc(title)}</h2>
      <div class="trows ${cls}">${head}${items.filter((e) => e.n >= 2).map(row).join('')}</div>
      ${items.some((e) => e.n < 2) ? `<details><summary>${fold} (${items.filter((e) => e.n < 2).length})</summary><div class="trows ${cls}">${items.filter((e) => e.n < 2).map(row).join('')}</div></details>` : ''}</div>` : '';
  const allIg = igTotal ? row({ key: IG_ALL, label: 'All of Instagram', n: igTotal }) : '';
  app.innerHTML = `${nav()}
    <div><h1>Sources</h1><p class="meta" style="font-size:.95rem">Where your recipes came from. Tap one to see its recipes${editMode() ? ', rename it or merge it' : ''}.</p></div>
    ${group('Websites & publications', web, 'Used once')}
    ${group('Instagram', ig, 'Accounts with one recipe', allIg, 'one')}
    ${none ? `<div class="tgroup"><h2 class="tsec">Not noted</h2><div class="trows">${row(none)}</div></div>` : ''}
    ${all.length ? '' : '<p class="meta">Nothing to browse yet.</p>'}`;
  window.scrollTo(0, takeScroll());
}

// Edit mode, on one source's page: rename it, merge it into another, or take a merged one back out.
function sourceTools(key, button, merged, current) {
  // The list is fetched again and the page follows the source to wherever it now lives.
  const moved = async (next) => {
    await fetchList();
    if (!current()) return;
    if (typeof next === 'function') next = next();
    ui.source = next;
    history.replaceState(history.state, '', `#/source/${encodeURIComponent(next)}`);
    lastHash = location.hash; visited[visited.length - 1] = location.hash;
    showHome();
  };
  button.onclick = () => {
    const list = sourceList();
    const me = list.find((e) => e.key === key);
    if (!me) return;
    openRename(me, list.filter((e) => e.key !== key && e.kind !== 'none' && e.key !== 'ig:'), moved);
  };
  api('/api/sources').then((all) => {
    const mine = Array.isArray(all) ? all.filter((e) => e.key === key) : [];
    if (!mine.length || !current()) return;
    // With no recipe of its own under this name, the one entry is a rename rather than something merged in.
    const own = ready().some((r) => sourceInfo(r.source, r.url).key === key);
    const renamed = (e) => e.from === key || (!own && mine.length === 1);
    merged.hidden = false;
    merged.innerHTML = mine.map((e, i) => `<p class="meta">${renamed(e) ? 'Renamed from' : 'Includes'} ${esc(e.was)} · <button class="link" data-i="${i}">${renamed(e) ? 'Undo' : 'Separate'}</button></p>`).join('');
    merged.querySelectorAll('[data-i]').forEach((b) => (b.onclick = async () => {
      const { from } = mine[b.dataset.i];
      await send('/api/sources/separate', 'POST', { from });
      await moved(() => (sourceList().some((e) => e.key === key) ? key : from)); // an undone rename goes back to the old name
    }));
  }).catch(() => {});
}

// What the recipe page calls the source: the cleaned name, or nothing when there is none.
function srcName(r) {
  const i = srcOf(r);
  if (i.kind === 'none') return '';
  return i.key === 'ig:' ? 'Instagram' : i.label;
}

// The sheet behind the "From …" line: where it came from, the original page, and the way to the rest of that source.
async function openSource(r) {
  if (load('list') === null) await fetchList(); // opened straight from a link: the list may not be here yet
  const i = srcOf(r), name = srcName(r);
  const n = sourceList().find((e) => e.key === i.key)?.n || 1;
  const find = findOriginal(r, i);
  const raw = (r.source || '').trim();
  const note = raw && plain(raw) !== plain(name) ? `<p class="srcnote"><small>As noted on the ${r.url ? 'page' : 'screenshot'}</small>${esc(raw)}</p>` : '';
  const sc = el(`<div class="scrim"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="srq">
    <div class="sheethead"><h2 id="srq">${esc(name)}</h2><button class="xbtn" id="srx" aria-label="Close">✕</button></div>
    <p class="meta" style="font-size:.95rem;margin:0">${r.url ? 'Added from a link.' : 'Added from a screenshot.'}</p>
    ${note}
    ${r.url ? `<a class="btn solid" href="${esc(r.url)}" target="_blank" rel="noopener">Open the original page</a>` : find ? `<a class="btn solid" href="${esc(find.url)}" target="_blank" rel="noopener">Find on ${esc(find.name)} ↗</a>` : ''}
    ${n > 1 ? `<a class="link sl" href="#/source/${encodeURIComponent(i.key)}" id="srall">See all ${n} recipes from ${esc(name)} ›</a>` : ''}
  </div></div>`);
  const close = () => { sc.remove(); document.body.classList.remove('noscroll'); };
  sc.querySelector('#srx').onclick = close;
  if (sc.querySelector('#srall')) sc.querySelector('#srall').onclick = close;
  sc.onclick = (e) => { if (e.target === sc) close(); };
  sc.onkeydown = (e) => { if (e.key === 'Escape') close(); };
  document.body.append(sc);
  document.body.classList.add('noscroll');
}

function openRename(source, others, moved) {
  const sc = el(`<div class="scrim"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="rq">
    <div class="sheethead"><h2 id="rq">Rename or merge</h2><button class="xbtn" id="rx" aria-label="Close">✕</button></div>
    <form class="rform"><label><b>Name</b><input name="name" type="text" maxlength="100" autocomplete="off" value="${esc(source.label)}"></label><button class="btn solid">Save name</button></form>
    ${others.length ? `<div class="fgroup"><h3>Or merge into</h3><div class="trows one">${others.map((e, i) => `<button class="tr" data-i="${i}"><span>${esc(e.label)}</span><small>${e.n}</small></button>`).join('')}</div></div>` : ''}
  </div></div>`);
  const close = () => { sc.remove(); document.body.classList.remove('noscroll'); };
  const change = async (body) => {
    const res = await send('/api/sources', 'POST', { from: source.key, ...body });
    if (res.error) return toast(res.error);
    close();
    await moved(res.key);
  };
  sc.querySelector('#rx').onclick = close;
  sc.onclick = (e) => { if (e.target === sc) close(); };
  sc.onkeydown = (e) => { if (e.key === 'Escape') close(); };
  sc.querySelector('form').onsubmit = (e) => {
    e.preventDefault();
    const name = e.target.elements.name.value.trim();
    if (name === source.label) return close();
    change({ name });
  };
  sc.querySelectorAll('[data-i]').forEach((b) => (b.onclick = () => {
    const to = others[b.dataset.i];
    if (confirm(`Merge “${source.label}” into “${to.label}”? ${source.n === 1 ? '1 recipe moves' : `${source.n} recipes move`}.`)) change({ into: to.key });
  }));
  document.body.append(sc);
  document.body.classList.add('noscroll');
  sc.querySelector('#rx').focus();
}

// ---------- needs attention (edit mode) ----------
// What she has said is fine as it is (kept on the server, with a copy here for drawing straight away).
const ignoredSet = () => new Set(load('ignored') || []);
async function fetchIgnored() {
  const before = JSON.stringify(load('ignored') || []);
  const list = await api('/api/ignored').catch(() => null);
  if (!Array.isArray(list)) return false;
  save('ignored', list);
  return JSON.stringify(list) !== before;
}
async function ignore(key) {
  await send('/api/ignored', 'POST', { key });
  save('ignored', [...ignoredSet(), key]);
}

function attention() {
  const ignored = ignoredSet();
  const list = ready();
  return {
    failed: recipes.filter((r) => r.status === 'failed'),
    dups: list.filter((r) => r.dup),
    incomplete: list.filter((r) => r.incomplete && !noWayBack(r, srcOf(r))),
    pairs: lookalikes(sourceList().filter((e) => e.kind !== 'none' && e.key !== 'ig:'), ignored),
  };
}
const attentionCount = () => Object.values(attention()).reduce((n, x) => n + x.length, 0);
// Cut off with nothing to check them against: kept out of the list and its count, folded away at the bottom.
const cutOff = () => ready().filter((r) => r.incomplete && noWayBack(r, srcOf(r)));
// No source at all: a full-screen screenshot shows none, so these are folded away too. ("Instagram" with no account counts as noted.)
const unsourced = () => { const ignored = ignoredSet(); return ready().filter((r) => srcOf(r).key === NONE && !ignored.has(`source:${r.id}`)); };
const foldsOpen = new Set(); // which folded lists she has opened, so a redraw keeps them open

async function showAttention() {
  stopPolling(); releaseWake();
  const me = ++view;
  if (!editMode()) { history.replaceState(history.state, '', '#'); return route(); }
  if (load('list') === null) await fetchList();
  if (me !== view) return;

  const draw = () => {
    if (me !== view) return;
    const y = window.scrollY;
    const a = attention();
    app.innerHTML = `${nav()}<h1>Needs attention</h1>${attentionCount() ? '' : '<div class="empty"><p><b>All tidy ✓</b></p><p>Nothing needs a look right now.</p></div>'}`;
    const section = (title, items, build) => {
      if (!items.length) return;
      app.append(el(`<h2>${title} <small class="meta">${items.length}</small></h2>`));
      for (const x of items) app.append(build(x));
    };
    // One recipe, with up to two things to do about it.
    const item = (r, ...actions) => {
      const c = el(`<div class="todo"><a href="#/${r.id}"><img src="/img/${r.id}-thumb.jpg" alt="" loading="lazy"><b>${esc(r.title)}</b></a><div>${actions.map(([label]) => `<button class="link">${label}</button>`).join('')}</div></div>`);
      c.querySelectorAll('button').forEach((b, i) => (b.onclick = actions[i][1]));
      return c;
    };
    section('Couldn’t be read', a.failed, (r) => statusCard(r, showAttention));
    section('Possible duplicates', a.dups, (r) => item(r, ['Compare', () => askDuplicate(r, draw)]));
    const partial = (r) => item(r, ['It’s fine', async () => {
      await send(`/api/recipes/${r.id}`, 'PATCH', { incomplete: false });
      r.incomplete = false; save('list', recipes); drop(`r:${r.id}`); draw();
    }]);
    section('Possibly incomplete', a.incomplete, partial);
    const blank = (r) => item(r, ['Add source', async () => {
      const source = await askTitle('', 'Add source', 'An @account or a website name.');
      if (!source) return;
      const res = await send(`/api/recipes/${r.id}`, 'PATCH', { source });
      if (res.error) return toast(res.error);
      drop(`r:${r.id}`);
      await fetchList(); draw();
    }], ['Leave blank', async () => { await ignore(`source:${r.id}`); draw(); }]);
    section('Sources that look alike', a.pairs, ([keep, other]) => {
      const link = (e) => `<a class="link" href="#/source/${encodeURIComponent(e.key)}">${esc(e.label)}</a> <small class="meta">${e.n}</small>`;
      const c = el(`<div class="todo"><p>${link(keep)} and ${link(other)}</p><div><button class="link" data-a="merge">Merge into ${esc(keep.label)}</button><button class="link" data-a="no">Not the same</button></div></div>`);
      c.querySelector('[data-a=merge]').onclick = async () => {
        if (!confirm(`Merge “${other.label}” into “${keep.label}”?`)) return;
        const res = await send('/api/sources', 'POST', { from: other.key, into: keep.key });
        if (res.error) return toast(res.error);
        await fetchList(); draw();
      };
      c.querySelector('[data-a=no]').onclick = async () => { await ignore(pairKey(keep, other)); draw(); };
      return c;
    });
    // Things with nothing to go on, folded at the bottom and left out of the count.
    const fold = (title, note, items, build) => {
      if (!items.length) return;
      const d = el(`<details class="tgroup stuck"><summary>${title} (${items.length})</summary><p class="meta">${note}</p></details>`);
      // Built only when opened: there can be hundreds.
      const fill = () => { if (d.open && !d.querySelector('.todo')) d.append(...items.map(build)); };
      d.open = foldsOpen.has(title); fill();
      d.ontoggle = () => { d.open ? foldsOpen.add(title) : foldsOpen.delete(title); fill(); };
      app.append(d);
    };
    fold('Cut-off screenshots', 'From social media or with no source, so there’s no page to check them against.', cutOff(), partial);
    fold('No source', 'Usually a full-screen screenshot that shows none.', unsourced(), blank);
    window.scrollTo(0, y);
  };
  draw();
  window.scrollTo(0, takeScroll());
  const was = JSON.stringify(recipes);
  const [, changed] = await Promise.all([fetchList(), fetchIgnored()]);
  if (changed || JSON.stringify(recipes) !== was) draw();
}

// ---------- settings ----------
function showSettings() {
  stopPolling(); releaseWake();
  ++view;
  const on = editMode();
  const theme = load('theme') || 'light';
  app.innerHTML = `${nav()}
    <h1>Settings</h1>
    <div class="setting stack"><span id="looks"><b>Appearance</b></span><div class="chips" role="group" aria-labelledby="looks">${[['light', 'Light'], ['dark', 'Dark'], ['auto', 'Match iPhone']].map(([v, l]) => `<button class="chip ${theme === v ? 'on' : ''}" aria-pressed="${theme === v}" data-theme-choice="${v}">${l}</button>`).join('')}</div></div>
    <button class="setting" id="editmode" role="switch" aria-checked="${on}"><span><b>Edit mode</b><small>Fix a recipe’s ingredients, method, source and tags.</small></span><i class="switch" aria-hidden="true"></i></button>
    ${on ? '<a class="setting" href="#/attention"><span><b>Needs attention</b><small>Recipes and sources worth a second look.</small></span><i class="go" aria-hidden="true">›</i></a>' : ''}
    <a class="setting" href="/backup.html"><span><b>Backup and restore</b><small>Save a copy of every recipe, or bring one back.</small></span><i class="go" aria-hidden="true">›</i></a>`;
  app.querySelectorAll('[data-theme-choice]').forEach((b) => (b.onclick = () => {
    setTheme(b.dataset.themeChoice);
    showSettings();
    app.querySelector(`[data-theme-choice=${b.dataset.themeChoice}]`).focus();
  }));
  app.querySelector('#editmode').onclick = () => { on ? drop('editMode') : save('editMode', true); showSettings(); app.querySelector('#editmode').focus(); };
  window.scrollTo(0, takeScroll());
}

// ---------- tonight ----------
const hash = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7);

// Dinner ideas: never made first, then longest since she last made them. Changes daily, stable within a day.
function ideas(time) {
  const limit = { quick: 30, hour: 75, any: Infinity }[time];
  let pool = ready().filter((r) => r.course === 'Dinner' && (time === 'any' || (r.totalMinutes && r.totalMinutes <= limit)));
  const fresh = pool.filter((r) => !r.madeAt || Date.now() - r.madeAt > 14 * DAY);
  if (fresh.length) pool = fresh;
  const day = new Date().toDateString();
  return pool.sort((a, b) => (a.madeAt ? 1 : 0) - (b.madeAt ? 1 : 0) || (a.madeAt && b.madeAt ? a.madeAt - b.madeAt : hash(a.id + day) - hash(b.id + day)));
}

async function showTonight() {
  stopPolling(); releaseWake();
  const me = ++view;
  if (load('list') === null) await fetchList();
  if (me !== view) return;
  const s = ui.tonight;
  const pool = ideas(s.time);
  const pages = Math.max(1, Math.ceil(pool.length / 3));
  const page = s.page % pages;
  const opts = [['quick', 'Under 30 min'], ['hour', 'About an hour'], ['any', 'No rush']];

  app.innerHTML = `
    ${nav()}
    <div><h1>Tonight?</h1><p class="meta" style="font-size:.95rem">How much time do you have?</p></div>
    <div class="chips timechips">${opts.map(([k, l]) => `<button class="chip ${s.time === k ? 'on' : ''}" data-time="${k}" aria-pressed="${s.time === k}">${l}</button>`).join('')}</div>
    <div id="ideas" style="display:flex;flex-direction:column;gap:.7rem"></div>
    ${pool.length > 3 ? '<button class="btn" id="more">Show different ideas</button>' : ''}`;
  app.querySelectorAll('[data-time]').forEach((b) => (b.onclick = () => { s.time = s.time === b.dataset.time && b.dataset.time !== 'any' ? 'any' : b.dataset.time; s.page = 0; showTonight(); }));
  app.querySelector('#more')?.addEventListener('click', () => { s.page = page + 1; showTonight(); });

  const box = app.querySelector('#ideas');
  if (!pool.length) {
    box.append(el(`<div class="empty"><p>${s.time === 'any' ? '<b>No dinner recipes yet.</b>' : 'Nothing that quick yet.'}</p><p>${s.time === 'any' ? 'Add a few and they will show up here.' : 'Try “No rush”.'}</p></div>`));
  }
  for (const r of pool.slice(page * 3, page * 3 + 3)) {
    const meta = [r.totalMinutes && fmtMins(r.totalMinutes), r.main].filter(Boolean).join(' · ');
    box.append(el(`<a class="card" href="#/${r.id}"><img src="/img/${r.id}-thumb.jpg" alt=""><div class="body"><h3>${esc(r.title)}</h3>
      ${meta ? `<div class="meta">${esc(meta)}</div>` : ''}<div class="why">${r.madeAt ? `Last made ${esc(ago(r.madeAt))}` : 'You haven’t made this yet'}</div></div><span class="chev">›</span></a>`));
  }
  window.scrollTo(0, takeScroll());
}

// ---------- one recipe ----------
// The other main-ingredient and dish-type tags a recipe falls under ("Gin cocktail" is also Gin and Cocktail), worked out from the tags
// already in the box. Only ones with two or more recipes, so a tag never leads to a page of one.
function relatedMains(r, have) {
  if (!r.main) return [];
  const stem = (x) => stemWords(x).join(' ');
  const seen = new Set(have.map(stem));
  const all = ready();
  const out = [];
  for (const m of new Set([...all.map((x) => x.main).filter(Boolean), ...DISH_TYPES])) {
    const k = stem(m);
    if (seen.has(k) || LISTED.has(m.toLowerCase()) || !hasTag(r, m)) continue;
    seen.add(k);
    if (all.filter((x) => hasTag(x, m)).length >= 2) out.push(m);
  }
  return out.sort((a, b) => a.localeCompare(b));
}

async function showRecipe(id) {
  stopPolling();
  const me = ++view;
  // Replaced rather than added, so Back never returns to a recipe that is gone.
  const gone = () => { history.replaceState(history.state, '', '#'); route(); };
  const get = () => api(`/api/recipes/${id}`).catch(() => null);
  const saved = load(`r:${id}`);
  let r = saved;
  if (!r) {
    app.innerHTML = `${nav()}<p class="meta">Loading…</p>`;
    r = await get();
    if (me !== view) return;
    if (!r) { app.innerHTML = `${nav()}<p>Couldn’t reach the server, and this recipe isn’t saved on this phone yet.</p>`; return; }
    if (r.error === 'not found' || r.status !== 'ready') return gone();
    save(`r:${id}`, r);
  }
  noteOpened(id);
  const ticks = new Set(loadTicks(id));
  let cleared = []; // what "I made this" wiped, so undoing it brings them back
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch {}
  let editing = false; // the tag chips are open
  let reading = false; // a "Read again" is under way
  let formOpen = false; // the full editor is on screen: nothing may redraw over it
  // Ticking things off a recipe she has made before means she is cooking it again: note the date quietly, so Tonight? holds it back.
  let noting = false;
  async function noteCooking() {
    if (noting || !r.madeAt || new Date(r.madeAt).toDateString() === new Date().toDateString()) return;
    noting = true;
    try {
      const res = await api(`/api/recipes/${r.id}/made`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"made":true}', quiet: true });
      if (r.madeAt && res.madeAt) { r.madeAt = res.madeAt; save(`r:${id}`, r); }
    } catch {} // offline at the stove: nothing she needs to hear about
    noting = false;
  }

  function render() {
    if (me !== view || formOpen) return;
    save(`r:${id}`, r);
    const y = window.scrollY;
    const facts = [['Serves', r.servings], ['Prep', r.prepTime], ['Cook', r.cookTime]].filter((f) => f[1]);
    if (!r.prepTime && !r.cookTime && r.totalMinutes) facts.push(['About', fmtMins(r.totalMinutes)]);
    const own = [r.course, r.main, effortOf(r.totalMinutes), ...r.occasions].filter(Boolean);
    const tags = [...own, ...relatedMains(r, own)];
    const ingredients = r.ingredients.map((g) => `${g.section ? `<p class="sub">${esc(g.section)}</p>` : ''}
      <div class="rows">${g.items.map((i) => `<button class="row" aria-pressed="false"><span class="box"></span><span class="txt">${esc(i)}</span></button>`).join('')}</div>`).join('');
    const chip = (label, on, attr) => `<button class="chip ${on ? 'on' : ''}" aria-pressed="${on}" ${attr}>${esc(label)}</button>`;

    app.innerHTML = `
      ${nav()}
      <h1>${esc(r.title)}</h1>
      <div class="actionrow"><button class="favbtn ${r.favAt ? 'on' : ''}" id="fav" aria-pressed="${!!r.favAt}">${heartSvg(!!r.favAt)}<span>Favourite</span></button><button class="favbtn" id="editTitle"><svg class="hrt" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4"/></svg><span>Edit title</span></button>${editMode() ? '<button class="favbtn" id="editAll">Edit recipe</button>' : ''}</div>
      ${facts.length ? `<div class="facts">${facts.map(([l, v]) => `<div><small>${l}</small><b>${esc(v)}</b></div>`).join('')}</div>` : ''}
      ${r.description ? `<p>${esc(r.description)}</p>` : ''}
      ${srcName(r) ? `<button class="srcline" id="srcline">From ${esc(srcName(r))} ›</button>` : ''}
      ${r.diet.length ? `<div class="pills">${r.diet.map((d) => `<a class="pill diet big" href="#/tag/${encodeURIComponent(d)}">${esc(d)}</a>`).join('')}</div>` : ''}
      ${r.incomplete ? `<div class="banner"><button class="bx" id="dismissBanner" aria-label="Dismiss this warning">✕</button><span>${r.url ? `Part of this recipe may be missing. <a href="${esc(r.url)}" target="_blank" rel="noopener">Open the original page</a> to check.` : r.pages === 0 ? 'Part of this recipe may be missing from the page that was shared.' : 'Part of this recipe looked cut off in the screenshot. Check the original below.'}</span></div>` : ''}
      <div class="h2row"><h2>Ingredients</h2><button class="link" id="copy">Copy list</button></div>${ingredients}
      <h2>Method</h2>
      <ol class="steps">${r.steps.map(stepItem).join('')}</ol>
      ${r.notes ? `<h2>Notes</h2><div>${notesBody(r.notes)}</div>` : ''}
      ${r.url ? `<p class="meta"><a href="${esc(r.url)}" target="_blank" rel="noopener">Open the original page</a></p>` : ''}
      ${r.url && !r.pages ? '' : `<h2>${r.url ? 'Photo from the page' : (r.pages || 1) > 1 ? 'Original screenshots' : 'Original screenshot'}</h2>`}
      ${r.url && !r.pages ? '' : Array.from({ length: r.pages || 1 }, (_, i) => `<img class="shot" src="/img/${r.id}${i ? '-' + i : ''}.jpg" alt="Original screenshot ${i + 1} of the recipe">`).join('')}
      <div style="height:.3rem"></div>
      <button class="btn ${r.madeAt ? 'on' : ''}" id="made" aria-pressed="${!!r.madeAt}">${r.madeAt ? '✓ Made it' : 'I made this'}</button>
      <div class="tags">
        <h3>Tags</h3>
        <div class="pills">${tags.map((t) => `<a class="pill big" href="#/tag/${encodeURIComponent(t)}">${esc(t)}</a>`).join('') || '<span class="meta">None yet</span>'}</div>
        <p class="meta">Added automatically.${editMode() ? ` <button class="link" id="edit">${editing ? 'Done' : 'Change'}</button>` : ''}</p>
        ${editing && editMode() ? `<div class="editor">
          <p class="sub">Category</p><div class="chips">${COURSES.map((c) => chip(c, r.course === c, `data-c="${esc(c)}"`)).join('')}</div>
          <p class="sub">Dietary (only if the recipe says so)</p><div class="chips">${DIETS.map((d) => chip(d, r.diet.includes(d), `data-d="${esc(d)}"`)).join('')}</div>
          <p class="sub">Occasion</p><div class="chips">${OCCASIONS.map((o) => chip(o, r.occasions.includes(o), `data-o="${esc(o)}"`)).join('')}</div></div>` : ''}
      </div>
      ${editMode() && (r.url || r.pages !== 0) ? `<div style="margin-top:1.2rem"><button class="btn quiet" id="reread"${reading ? ' disabled' : ''}>${reading ? '<span class="spin" aria-hidden="true"></span>Reading…' : 'Read again'}</button>
        <p class="meta" style="text-align:center;margin:.4rem 0 0">Reads the ${r.url ? 'original page' : 'screenshot'} again. You see the result before anything changes.</p></div>` : ''}
      <div style="margin-top:1.2rem"><button class="btn quiet" id="del">Delete this recipe</button></div>`;

    const $ = (s) => app.querySelector(s);
    $('#editTitle').onclick = async () => {
      const t = await askTitle(r.title);
      if (t == null || t === r.title) return;
      const res = await send(`/api/recipes/${r.id}`, 'PATCH', { title: t });
      if (res.error) return toast(res.error);
      r = res; render();
    };
    if ($('#srcline')) $('#srcline').onclick = () => openSource(r);
    $('#copy').onclick = async () => {
      // A real bulleted list for apps that take rich text (Notes turns it into bullets); "• " lines for the rest.
      const html = `<p><b>${esc(r.title)}</b></p>` + r.ingredients.map((g) => `${g.section ? `<p><b>${esc(g.section)}</b></p>` : ''}<ul>${g.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`).join('');
      const text = [r.title, '', ...r.ingredients.flatMap((g, n) => [...(g.section ? [...(n ? [''] : []), g.section] : []), ...g.items.map((i) => `• ${i}`)])].join('\n');
      const ok = await copyRich(html, text);
      $('#copy').textContent = ok ? 'Copied ✓' : 'Couldn’t copy';
      setTimeout(() => { const b = app.querySelector('#copy'); if (b) b.textContent = 'Copy list'; }, 2000);
    };
    if ($('#dismissBanner')) $('#dismissBanner').onclick = async () => {
      r.incomplete = false; render(); // gone at once; put back if it could not be saved
      try { await send(`/api/recipes/${r.id}`, 'PATCH', { incomplete: false }); } catch { r.incomplete = true; render(); }
    };
    $('#fav').onclick = async () => { r.favAt = r.favAt ? null : Date.now(); render(); await send(`/api/recipes/${r.id}/fav`, 'POST', { fav: !!r.favAt }); };
    const tickable = (sel, kind, show) => app.querySelectorAll(sel).forEach((node, i) => {
      const key = `${kind}${i}:${(node.querySelector('.txt') || node).textContent.trim()}`; // the text is part of the key, so a re-read recipe never ticks the wrong line
      show(node, ticks.has(key));
      node.onclick = () => { ticks.has(key) ? ticks.delete(key) : (ticks.add(key), noteCooking()); show(node, ticks.has(key)); saveTicks(r.id, ticks); };
    });
    tickable('.row', 'i', (b, on) => { b.classList.toggle('done', on); b.setAttribute('aria-pressed', on); b.querySelector('.box').textContent = on ? '✓' : ''; });
    tickable('.steps li:not(.sub)', 's', (li, on) => li.classList.toggle('done', on));
    $('#made').onclick = async () => {
      const made = !r.madeAt;
      r = { ...r, ...(await send(`/api/recipes/${r.id}/made`, 'POST', { made })) };
      // Done cooking: clear the ticks, ready for next time.
      if (made) { cleared = [...ticks]; ticks.clear(); } else cleared.forEach((k) => ticks.add(k));
      saveTicks(r.id, ticks); render();
    };
    if ($('#edit')) $('#edit').onclick = () => { editing = !editing; render(); };
    if ($('#editAll')) $('#editAll').onclick = () => {
      formOpen = true;
      openEditor({
        app, recipe: r, send, toast,
        done: async (next) => {
          formOpen = false;
          if (next) r = next;
          render();
          window.scrollTo(0, 0);
          if (next) await fetchList(); // search, sources and tags use the list
        },
      });
    };
    if ($('#reread')) $('#reread').onclick = async () => {
      reading = true; render();
      const res = await api(`/api/recipes/${r.id}/reread`, { method: 'POST', quiet: true }).catch(() => null);
      reading = false;
      if (me !== view || formOpen) return; // moved on: nothing has changed, so nothing to say
      render();
      if (!res || res.error) return toast(res?.error || 'Couldn’t read it. Check your connection.');
      showReread(r, res, async () => {
        const saved = await send(`/api/recipes/${r.id}/reread/apply`, 'POST');
        if (saved.error) return toast(saved.error);
        r = saved; render(); toast('Updated');
        await fetchList();
      });
    };
    const retag = async (patch) => { r = await send(`/api/recipes/${r.id}`, 'PATCH', patch); render(); };
    app.querySelectorAll('[data-c]').forEach((b) => (b.onclick = () => retag({ course: b.dataset.c })));
    app.querySelectorAll('[data-d]').forEach((b) => (b.onclick = () => retag({ diet: r.diet.includes(b.dataset.d) ? r.diet.filter((x) => x !== b.dataset.d) : [...r.diet, b.dataset.d] })));
    app.querySelectorAll('[data-o]').forEach((b) => (b.onclick = () => retag({ occasions: r.occasions.includes(b.dataset.o) ? r.occasions.filter((x) => x !== b.dataset.o) : [...r.occasions, b.dataset.o] })));
    $('#del').onclick = async () => {
      if (!confirm(`Delete “${r.title}”?`)) return;
      await send(`/api/recipes/${r.id}`, 'DELETE');
      drop(`r:${r.id}`);
      recipes = recipes.filter((x) => x.id !== r.id); save('list', recipes);
      location.hash = '';
    };
    window.scrollTo(0, y);
  }
  render();
  window.scrollTo(0, takeScroll());
  // Opened straight from a link: the list isn't here yet, so add the related tags once it arrives.
  if (load('list') === null) fetchList().then(() => { if (me === view && !editing) render(); }).catch(() => {});

  if (!saved) return;
  const before = writes;
  const fresh = await get();
  if (me !== view || !fresh || before !== writes) return;
  if (fresh.error === 'not found' || fresh.status !== 'ready') { drop(`r:${id}`); return gone(); }
  // Redraw only for a real change.
  if (JSON.stringify(fresh) !== JSON.stringify(r)) { r = fresh; render(); }
}

// ---------- possible duplicates ----------
const shortDate = (ms) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const pageUrls = (id, n) => Array.from({ length: n || 1 }, (_, i) => `/img/${id}${i ? '-' + i : ''}.jpg`);

function toastUndo(msg, onUndo) {
  const t = el(`<div class="toast act"><span>${esc(msg)}</span><button>Undo</button></div>`);
  t.querySelector('button').onclick = () => { t.remove(); onUndo(); };
  document.body.append(t); setTimeout(() => t.remove(), 6000);
}

// Full-screen look at the original screenshot(s) of either copy, with a toggle to flip between them.
function openViewer(r, which) {
  const d = r.dup;
  const v = el('<div class="viewer" role="dialog" aria-modal="true" aria-label="Compare recipes"></div>');
  // Recipes added from a link have no screenshot, only the food photo, so show what was actually read from the page.
  const textPane = (full, url) => `<div class="vtext"><h2>${esc(full.title)}</h2>
    ${[['Serves', full.servings], ['Prep', full.prepTime], ['Cook', full.cookTime]].filter((f) => f[1]).map(([l, x]) => `<span class="vfact">${l} ${esc(x)}</span>`).join(' ')}
    ${url ? `<p><a href="${esc(url)}" target="_blank" rel="noopener">Open the original page</a></p>` : ''}
    <h3>Ingredients</h3>${full.ingredients.map((g) => `${g.section ? `<p class="sub">${esc(g.section)}</p>` : ''}<ul>${g.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`).join('')}
    <h3>Method</h3><ol>${full.steps.map(stepItem).join('')}</ol></div>`;
  async function paint() {
    const mine = which === 'new';
    const id = mine ? r.id : d.of;
    const isLink = mine ? r.link : d.ofLink;
    const url = mine ? r.url : d.ofUrl;
    const urls = pageUrls(id, mine ? r.pages : d.ofPages);
    v.innerHTML = `<div class="vtabs"><button class="${mine ? 'on' : ''}" aria-pressed="${mine}" data-w="new">Just added</button><button class="${mine ? '' : 'on'}" aria-pressed="${!mine}" data-w="saved">Saved ${esc(shortDate(d.ofCreatedAt))}</button></div>
      <div class="vimgs">${isLink ? '<p class="vhint">Loading…</p>' : urls.map((u, i) => `<img src="${u}" alt="${mine ? 'The screenshot you just added' : 'The screenshot you saved earlier'}${urls.length > 1 ? `, page ${i + 1}` : ''}">`).join('')}</div>
      <p class="vhint">${isLink ? 'Read from the web page' : 'Pinch to zoom'}</p><button class="btn" id="vback">Back to your choices</button>`;
    v.querySelectorAll('[data-w]').forEach((b) => (b.onclick = () => flip(b.dataset.w)));
    v.querySelector('#vback').onclick = () => v.remove();
    if (isLink) {
      const full = await api(`/api/recipes/${id}`).catch(() => null);
      const box = v.querySelector('.vimgs');
      if (box && (which === 'new') === mine) box.innerHTML = full && full.ingredients ? textPane(full, url) : '<p class="vhint">Couldn’t load that recipe.</p>';
    }
    await Promise.all([...v.querySelectorAll('.vimgs img')].map((i) => i.decode().catch(() => {})));
  }
  // Show the other copy at the same place down the page.
  async function flip(to) {
    if (to === which) return;
    const top = v.querySelector('.vimgs').scrollTop;
    which = to;
    await paint();
    if (which === to) v.querySelector('.vimgs').scrollTop = top;
  }
  onSideSwipe(v, (right) => flip(right ? 'new' : 'saved')); // the order of the buttons
  paint();
  document.body.append(v);
  v.querySelector('#vback').focus();
}

// A sideways swipe: fn(true) for rightwards, fn(false) for leftwards. Only clearly sideways one-finger strokes count, so
// scrolling and pinching never trigger it, nor do strokes from the screen's edge (iOS uses those for Back) or while zoomed in.
function onSideSwipe(node, fn) {
  let from = null;
  node.ontouchstart = (e) => {
    const t = e.touches[0];
    const zoomed = (window.visualViewport?.scale || 1) > 1.01;
    from = !zoomed && e.touches.length === 1 && t.clientX > 30 && t.clientX < innerWidth - 30 ? [t.clientX, t.clientY] : null;
  };
  node.ontouchcancel = () => { from = null; };
  node.ontouchend = (e) => {
    if (!from) return;
    const dx = e.changedTouches[0].clientX - from[0], dy = e.changedTouches[0].clientY - from[1];
    from = null;
    if (Math.abs(dx) >= 60 && Math.abs(dx) >= 2 * Math.abs(dy)) fn(dx > 0);
  };
}

// The result of "Read again", next to what is saved now. Nothing changes unless she takes it.
const REREAD_NAMES = { title: 'title', description: 'description', servings: 'servings', prepTime: 'prep time', cookTime: 'cook time', totalMinutes: 'total time', ingredients: 'ingredients', steps: 'method', notes: 'notes', source: 'source', course: 'category', main: 'main ingredient', diet: 'dietary tags', occasions: 'occasions' };
function showReread(cur, { next, kept }, accept) {
  const changed = Object.keys(REREAD_NAMES).filter((k) => JSON.stringify(cur[k] || '') !== JSON.stringify(next[k] || ''));
  const held = kept.map((k) => REREAD_NAMES[k]).filter(Boolean).join(', ');
  const heldNote = held ? ` Your hand edits stay (${held}).` : '';
  if (!changed.length) return toast(`Read again: no differences.${heldNote}`);
  const sc = el('<div class="scrim"><div class="sheet reread" role="dialog" aria-modal="true" aria-labelledby="rrq"></div></div>');
  const sheet = sc.firstElementChild;
  const close = () => { sc.remove(); document.body.classList.remove('noscroll'); };
  const body = (x) => `<h3>${esc(x.title)}</h3>
    <p class="meta">${[['Serves', x.servings], ['Prep', x.prepTime], ['Cook', x.cookTime]].filter((f) => f[1]).map(([l, v]) => `${l} ${esc(v)}`).join(' · ')}</p>
    ${x.description ? `<p>${esc(x.description)}</p>` : ''}
    <h3>Ingredients</h3>${x.ingredients.map((g) => `${g.section ? `<p class="sub">${esc(g.section)}</p>` : ''}<ul>${g.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`).join('')}
    <h3>Method</h3><ol>${x.steps.map(stepItem).join('')}</ol>
    ${x.notes ? `<h3>Notes</h3>${notesBody(x.notes)}` : ''}`;
  let showNew = true, tallest = 0;
  const paint = () => {
    sheet.innerHTML = `<div class="sheethead"><h2 id="rrq">New reading</h2><button class="xbtn" id="rx" aria-label="Close">✕</button></div>
      <div class="chips"><button class="chip ${showNew ? 'on' : ''}" aria-pressed="${showNew}" data-v="new">New</button><button class="chip ${showNew ? '' : 'on'}" aria-pressed="${!showNew}" data-v="cur">Current</button></div>
      <p class="meta">Changes: ${esc(changed.map((k) => REREAD_NAMES[k]).join(', '))}.${esc(heldNote)}</p>
      <div class="rrbody">${body(showNew ? next : cur)}</div>
      <div class="rrbtns"><button class="btn solid" id="ruse">Use new reading</button><button class="btn quiet" id="rkeep">Keep current</button></div>`;
    // Both versions take the height of the longer one, so flipping to the shorter one doesn't lose her place.
    const shown = sheet.querySelector('.rrbody');
    if (shown && shown.offsetHeight) tallest = Math.max(tallest, shown.offsetHeight);
    if (shown && tallest) shown.style.minHeight = `${tallest}px`;
    sheet.querySelectorAll('[data-v]').forEach((b) => (b.onclick = () => { showNew = b.dataset.v === 'new'; const top = sheet.scrollTop; paint(); sheet.scrollTop = top; }));
    sheet.querySelector('#rx').onclick = close;
    sheet.querySelector('#rkeep').onclick = close;
    sheet.querySelector('#ruse').onclick = () => { close(); accept(); };
  };
  // Swipe left for Current, right for New (the order of the buttons).
  onSideSwipe(sheet, (right) => {
    if (showNew === right) return;
    showNew = right;
    const top = sheet.scrollTop;
    paint();
    sheet.scrollTop = top; // same place, so the two can be compared
  });
  sc.onclick = (e) => { if (e.target === sc) close(); };
  sc.onkeydown = (e) => { if (e.key === 'Escape') close(); };
  addEventListener('hashchange', close, { once: true });
  paint();
  document.body.append(sc);
  tallest = sheet.querySelector('.rrbody').offsetHeight;
  document.body.classList.add('noscroll');
  sheet.querySelector('#ruse').focus();
}

// "Already in your box?" Shown when a recipe she just added looks like one she has.
function askDuplicate(r, onChange) {
  if (document.querySelector('.dupsheet') || !r.dup) return;
  const d = r.dup;
  const same = d.strength === 'same';
  const when = shortDate(d.ofCreatedAt);
  const sc = el(`<div class="scrim"><div class="sheet dupsheet" role="dialog" aria-modal="true" aria-labelledby="dq">
    <h2 id="dq">Already in your box?</h2>
    <p class="dtext">${same ? `“${esc(r.title)}” looks like one you saved on ${esc(when)}.` : `“${esc(r.title)}” looks similar to “${esc(d.ofTitle)}”, saved on ${esc(when)}.`}</p>
    <div class="evidence ${same ? '' : 'soft'}"><span aria-hidden="true">${same ? '✓' : '≈'}</span>${d.sameTitle ? 'Same title' : 'Different title'} · ${d.matched} of ${d.total} ingredients match</div>
    <div class="cmp">
      <button class="cmpcard new" data-look="new" aria-label="Look closer at the one you just added"><small>Just added</small><img src="/img/${r.id}-thumb.jpg" alt=""><b>${esc(r.title)}</b><span>${esc([r.servings && `Serves ${r.servings}`, r.ing?.length && `${r.ing.length} ingredients`].filter(Boolean).join(' · '))}</span><em><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/></svg> Look closer</em></button>
      <button class="cmpcard" data-look="saved" aria-label="Look closer at the one saved on ${esc(when)}"><small>Saved ${esc(when)}</small><img src="/img/${d.of}-thumb.jpg" alt=""><b>${esc(d.ofTitle)}</b><span>${esc([d.ofServings && `Serves ${d.ofServings}`, d.ofIngredients && `${d.ofIngredients} ingredients`].filter(Boolean).join(' · '))}</span><em><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/></svg> Look closer</em></button>
    </div>
    <div class="cmp cmpbtns">
      <button class="btn solid" id="keepnew" aria-label="Keep the one you just added">Keep this one</button>
      <button class="btn solid" id="keepsaved" aria-label="Keep the one saved on ${esc(when)}">Keep this one</button>
    </div>
    <button class="btn" id="dkeep">Keep both</button>
    <button class="link dlater" id="dlater">Decide later</button></div></div>`);
  const close = () => { sc.remove(); document.body.classList.remove('noscroll'); };
  sc.querySelectorAll('[data-look]').forEach((b) => (b.onclick = () => openViewer(r, b.dataset.look)));
  sc.querySelector('#dlater').onclick = close;
  sc.onclick = (e) => { if (e.target === sc) close(); };
  sc.querySelector('#dkeep').onclick = async () => {
    close(); r.dup = null; onChange(); toast('Kept both.');
    await send(`/api/recipes/${r.id}/keep`, 'POST');
  };
  // Keep the saved one: the new one goes. Held back a few seconds so Undo is real.
  sc.querySelector('#keepsaved').onclick = () => {
    close();
    recipes = recipes.filter((x) => x.id !== r.id); onChange();
    const timer = setTimeout(() => send(`/api/recipes/${r.id}`, 'DELETE'), 6000);
    toastUndo('Removed the newer one.', () => { clearTimeout(timer); recipes.push(r); recipes.sort((a, b) => b.createdAt - a.createdAt); onChange(); });
  };
  // Keep the new one: the saved one goes.
  sc.querySelector('#keepnew').onclick = () => {
    close();
    const old = recipes.find((x) => x.id === d.of);
    const was = r.dup; r.dup = null; recipes = recipes.filter((x) => x.id !== d.of); onChange();
    const timer = setTimeout(() => send(`/api/recipes/${d.of}`, 'DELETE'), 6000);
    toastUndo('Removed the older one.', () => {
      clearTimeout(timer); r.dup = was;
      if (old) { recipes.push(old); recipes.sort((a, b) => b.createdAt - a.createdAt); }
      onChange();
    });
  };
  document.body.append(sc);
  document.body.classList.add('noscroll');
  sc.querySelector('#dlater').focus();
}

// Rich text first (so a list pastes as a list), then a hidden-selection copy for older iPhones, then plain text.
async function copyRich(html, text) {
  try {
    if (window.ClipboardItem && navigator.clipboard?.write) {
      await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
      return true;
    }
  } catch {}
  try {
    const d = Object.assign(document.createElement('div'), { contentEditable: 'true', innerHTML: html });
    d.style.cssText = 'position:fixed;opacity:0;top:0;left:0';
    document.body.append(d);
    const range = document.createRange(); range.selectNodeContents(d);
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range);
    const ok = document.execCommand('copy');
    sel.removeAllRanges(); d.remove();
    if (ok) return true;
  } catch {}
  return copyText(text);
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {}
  const ta = Object.assign(document.createElement('textarea'), { value: text });
  ta.style.cssText = 'position:fixed;opacity:0;top:0';
  document.body.append(ta); ta.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch {}
  ta.remove(); return ok;
}

// Rename dialog. Sits near the top so the keyboard never covers it. Resolves the new title, or null if cancelled.
function askTitle(current, heading = 'Edit title', hint = 'Fix a typo, or rename it to something you will remember.') {
  return new Promise((resolve) => {
    const d = el(`<div class="scrim top"><form class="ask" role="dialog" aria-modal="true" aria-labelledby="tq">
      <h2 id="tq">${esc(heading)}</h2>
      <input id="ttl" type="text" value="${esc(current)}" maxlength="200" autocomplete="off" aria-label="${esc(heading)}">
      <p class="meta">${esc(hint)}</p>
      <div class="two"><button type="button" class="btn quiet" data-a="no">Cancel</button><button class="btn solid" data-a="yes">Save</button></div></form></div>`);
    const done = (v) => { d.remove(); resolve(v); };
    d.querySelector('form').onsubmit = (e) => { e.preventDefault(); done(d.querySelector('#ttl').value.trim() || null); };
    d.onclick = (e) => { if (e.target === d || e.target.dataset?.a === 'no') done(null); };
    document.body.append(d);
    const i = d.querySelector('#ttl'); i.focus(); i.select();
  });
}

// Big, plain question shown when she picks 2 to 10 photos at once. Resolves true for "one recipe".
function askOneRecipe(n) {
  return new Promise((resolve) => {
    const d = el(`<div class="scrim"><div class="ask" role="dialog" aria-modal="true" aria-labelledby="askq">
      <h2 id="askq">You picked ${n} screenshots</h2>
      <p>Are they parts of one recipe?</p>
      <button class="btn" data-a="1">Yes, one recipe</button>
      <button class="btn quiet" data-a="0">No, separate recipes</button></div></div>`);
    d.onclick = (e) => { const a = e.target.dataset?.a; if (a == null) return; d.remove(); resolve(a === '1'); };
    document.body.append(d);
    d.querySelector('button').focus();
  });
}

// Something she should not miss: at the top where she is looking, stays a few seconds longer, and a tap clears it.
function notice(msg) {
  document.querySelector('.notice')?.remove();
  const n = el(`<button class="notice" role="status">${esc(msg)}<small>Tap to close</small></button>`);
  const done = () => n.remove();
  n.onclick = done;
  document.body.append(n); setTimeout(done, 5000);
}

function toast(msg) {
  const t = el(`<div class="toast">${esc(msg)}</div>`);
  document.body.append(t); setTimeout(() => t.remove(), 2500);
}

let lastHash = '';
const isRecipeHash = (h) => /^#\/[0-9a-f]{12}$/.test(h);
// Each history entry is numbered, so Back knows whether there is an earlier page of the app to return to.
let depth = -1;
function numberEntry() {
  if (history.state?.n == null) history.replaceState({ n: depth + 1 }, '');
  depth = history.state.n;
}
app.addEventListener('click', (e) => {
  const to = e.target.closest('[data-nav]')?.dataset.nav;
  if (to === 'back' && depth > 0) history.back();
  else if (to) { savedScroll[''] = 0; location.hash = ''; } // Home, or Back with nowhere to go back to
});
function route() {
  const h = location.hash;
  const cat = /^#\/in\/(.+)$/.exec(h);
  const tag = /^#\/tag\/(.+)$/.exec(h);
  const source = /^#\/source\/(.+)$/.exec(h);
  numberEntry();
  savedScroll[lastHash] = window.scrollY;
  const back = visited.length > 1 && visited[visited.length - 2] === h; // going back to the page before this one
  if (back) visited.pop(); else visited.push(h);
  wantScroll = back ? savedScroll[h] || 0 : 0;
  lastHash = h;
  if (cat) { setCat(decodeURIComponent(cat[1])); showHome(); }
  else if (tag) { setCat('Everything', decodeURIComponent(tag[1])); showHome(); }
  else if (source) { setCat('Everything', null, decodeURIComponent(source[1])); showHome(); }
  else if (h === '#/tonight') showTonight();
  else if (h === '#/tags') showTags();
  else if (h === '#/sources') showSources();
  else if (h === '#/settings') showSettings();
  else if (h === '#/attention') showAttention();
  else if (isRecipeHash(h)) showRecipe(h.slice(2));
  else { setCat(null); showHome(); }
}
addEventListener('hashchange', route);
document.addEventListener('visibilitychange', () => { if (!document.hidden && /^(#\/(in|tag|source)\/.*)?$/.test(location.hash)) { wantScroll = window.scrollY; showHome(); } });
route();
