import { COURSES, DIETS, OCCASIONS, fmtMins, effortOf, ingredientName, ago } from '/tags.js';

const app = document.getElementById('app');
const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const el = (html) => Object.assign(document.createElement('div'), { innerHTML: html.trim() }).firstElementChild;
const DAY = 86400000;

// Keep the key when "Add to Home Screen" is used from a page that still has it.
const k = new URLSearchParams(location.search).get('key');
if (k) document.getElementById('manifest').href = '/manifest.webmanifest?key=' + encodeURIComponent(k);

async function api(path, opts) {
  const r = await fetch(path, opts);
  if (r.status === 401) { app.innerHTML = '<h1>Recipe Box</h1><p>Please open the link you were sent.</p>'; throw new Error('locked'); }
  return r.json();
}
const send = (path, method, body) => api(path, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });

// What she was looking at, so coming back from a recipe lands her where she was.
const ui = { q: '', course: 'All', flags: new Set(), open: false, scroll: 0, tonight: { time: 'any', page: 0 } };
let recipes = [];
let timer, wakeLock;
const stopPolling = () => clearTimeout(timer);
const releaseWake = () => { wakeLock?.release?.().catch(() => {}); wakeLock = null; };
const ready = () => recipes.filter((r) => r.status === 'ready');

// ---------- searching and filtering ----------
const hay = (r) => (r._hay ||= [r.title, r.main, r.course, ...r.diet, ...r.occasions, ...r.ing].filter(Boolean).map((s) => s.toLowerCase()));
const terms = () => ui.q.trim().toLowerCase().split(/\s+/).filter(Boolean);

function flagDefs() {
  const list = ready();
  const defs = [];
  if (list.some((r) => r.totalMinutes && r.totalMinutes <= 30)) defs.push({ key: 'Quick', label: 'Quick, 30 min or less', test: (r) => r.totalMinutes && r.totalMinutes <= 30 });
  for (const o of OCCASIONS) if (list.some((r) => r.occasions.includes(o))) defs.push({ key: o, label: o, test: (r) => r.occasions.includes(o) });
  for (const d of DIETS) if (list.some((r) => r.diet.includes(d))) defs.push({ key: d, label: d, test: (r) => r.diet.includes(d) });
  return defs;
}

function matches() {
  const t = terms();
  const defs = flagDefs().filter((d) => ui.flags.has(d.key));
  return ready().filter((r) =>
    t.every((x) => hay(r).some((h) => h.includes(x))) &&
    (ui.course === 'All' || r.course === ui.course) &&
    defs.every((d) => d.test(r)));
}

function topMains() {
  const n = {};
  for (const r of ready()) if (r.main) n[r.main.toLowerCase()] = (n[r.main.toLowerCase()] || 0) + 1;
  return Object.entries(n).sort((a, b) => b[1] - a[1]).slice(0, 3).map((e) => e[0]);
}

// ---------- home ----------
async function showHome() {
  stopPolling(); releaseWake();
  recipes = await api('/api/recipes');
  app.innerHTML = `
    <div class="top"><h1>Recipe Box</h1><button class="add" id="add">+ Add</button></div>
    <input id="file" type="file" accept="image/*" multiple hidden>
    <a class="tonight" href="#/tonight"><div><b>Tonight?</b><span>Dinner ideas for right now</span></div><i>›</i></a>
    <div class="searchbox"><input id="q" type="search" placeholder="Search recipes or ingredients" aria-label="Search recipes and ingredients" value="${esc(ui.q)}"><button class="qclear" id="qclear" aria-label="Clear search" hidden>✕</button></div>
    <div class="try" id="try"></div>
    <div class="chips" id="chips"></div>
    <button class="narrow" id="narrow"></button>
    <div class="chips" id="flags"></div>
    <div class="count" id="count"></div>
    <div id="list" style="display:flex;flex-direction:column;gap:.7rem"></div>`;

  const $ = (id) => app.querySelector('#' + id);
  $('add').onclick = () => $('file').click();
  $('file').onchange = async (e) => {
    const files = [...e.target.files];
    if (!files.length) return;
    e.target.value = ''; // so picking the same photos again still fires
    // Two or three photos are probably two halves of one recipe; ask. Four or more is a batch.
    const together = files.length >= 2 && files.length <= 3 ? await askOneRecipe(files.length) : false;
    toast(together ? 'Adding 1 recipe…' : `Adding ${files.length} ${files.length > 1 ? 'recipes' : 'recipe'}…`);
    if (together) {
      const form = new FormData();
      for (const f of files) form.append('image', f, f.name || 'screenshot.jpg');
      await fetch('/api/recipes', { method: 'POST', body: form });
    } else {
      for (const f of files) await fetch('/api/recipes', { method: 'POST', headers: { 'Content-Type': f.type || 'image/jpeg' }, body: f });
    }
    ui.course = 'All'; ui.flags.clear(); ui.q = '';
    showHome();
  };
  $('q').oninput = (e) => { ui.q = e.target.value; draw(); };
  $('qclear').onclick = () => { ui.q = ''; $('q').value = ''; draw(); $('q').focus(); };
  $('narrow').onclick = () => { ui.open = !ui.open; draw(); };
  $('list').addEventListener('click', () => { ui.scroll = window.scrollY; });

  function draw() {
    const list = ready();
    const defs = flagDefs();
    for (const key of [...ui.flags]) if (!defs.some((d) => d.key === key)) ui.flags.delete(key);
    const shown = matches();
    const t = terms();
    const filtering = t.length > 0 || ui.course !== 'All' || ui.flags.size > 0;

    $('qclear').hidden = ui.q === '';

    // "Try: chicken, pasta, salmon" from what is actually in her box
    const tr = $('try');
    const mains = topMains();
    tr.hidden = t.length > 0 || mains.length === 0;
    tr.innerHTML = mains.length ? 'Try:' + mains.map((m, i) => `<span><button data-try="${esc(m)}">${esc(m)}</button>${i < mains.length - 1 ? ',' : ''}</span>`).join('') : '';
    tr.querySelectorAll('[data-try]').forEach((b) => (b.onclick = () => { ui.q = b.dataset.try; $('q').value = ui.q; draw(); }));

    // meal chips: only meals she actually has
    const courses = COURSES.filter((c) => list.some((r) => r.course === c));
    $('chips').hidden = list.length === 0;
    $('chips').innerHTML = [['All', list.length], ...courses.map((c) => [c, list.filter((r) => r.course === c).length])]
      .map(([c, n]) => `<button class="chip ${ui.course === c ? 'on' : ''}" data-course="${esc(c)}">${esc(c)} <small>${n}</small></button>`).join('');
    $('chips').querySelectorAll('[data-course]').forEach((b) => (b.onclick = () => { ui.course = b.dataset.course; draw(); }));

    // narrow down by tag (drawer)
    $('narrow').hidden = defs.length === 0;
    $('narrow').setAttribute('aria-expanded', ui.open);
    $('narrow').innerHTML = `<span>${ui.flags.size ? 'Narrowed by: ' + esc([...ui.flags].map((f) => f.split(',')[0]).join(', ')) : 'Narrow down by tag'}</span><span>${ui.open ? '▴' : '▾'}</span>`;
    $('flags').hidden = !ui.open || defs.length === 0;
    $('flags').innerHTML = defs.map((d) => `<button class="chip ${ui.flags.has(d.key) ? 'on' : ''}" aria-pressed="${ui.flags.has(d.key)}" data-flag="${esc(d.key)}">${esc(d.label)}</button>`).join('');
    $('flags').querySelectorAll('[data-flag]').forEach((b) => (b.onclick = () => { ui.flags.has(b.dataset.flag) ? ui.flags.delete(b.dataset.flag) : ui.flags.add(b.dataset.flag); draw(); }));

    $('count').innerHTML = `<span>${shown.length} ${shown.length === 1 ? 'recipe' : 'recipes'}${t.length ? ` for “${esc(ui.q.trim())}”` : ''}</span>${filtering ? '<button id="clear">Clear all</button>' : ''}`;
    if (filtering) $('clear').onclick = () => { ui.q = ''; ui.course = 'All'; ui.flags.clear(); $('q').value = ''; draw(); };
    $('count').hidden = list.length === 0;

    const box = $('list');
    box.innerHTML = '';
    if (!recipes.length) {
      box.append(el(`<div class="empty"><p><b>No recipes yet.</b></p><p>Take a screenshot of a recipe, tap the preview, tap Share, then tap <b>Recipe Box</b>.</p></div>`));
    }
    if (!filtering) for (const r of recipes.filter((r) => r.status !== 'ready')) box.append(statusCard(r));
    if (list.length && !shown.length) box.append(el(`<div class="empty"><p>Nothing matches. Try fewer filters.</p></div>`));
    for (const r of shown) box.append(card(r, t));
  }
  draw();
  if (ui.scroll) { window.scrollTo(0, ui.scroll); ui.scroll = 0; }

  const poll = () => {
    if (!recipes.some((r) => r.status === 'pending')) return;
    timer = setTimeout(async () => { recipes = await api('/api/recipes'); draw(); poll(); }, 2500);
  };
  poll();
}

function statusCard(r) {
  const thumb = `<img src="/img/${r.id}-thumb.jpg" alt="" loading="lazy">`;
  if (r.status === 'pending') {
    return el(`<div class="card">${thumb}<div class="body"><h3><span class="spin"></span>Reading…</h3><p class="meta">This takes a few seconds.</p></div></div>`);
  }
  const c = el(`<div class="card failed">${thumb}<div class="body"><h3>Couldn’t add this one</h3><p class="meta">${esc(r.error)}</p>${r.detail ? `<p class="meta detail">${esc(r.detail)}</p>` : ''}
    <div class="actions"><button data-a="retry">Try again</button><button class="quiet" data-a="del">Delete</button></div></div></div>`);
  c.querySelector('[data-a=retry]').onclick = async () => { await send(`/api/recipes/${r.id}/retry`, 'POST'); showHome(); };
  c.querySelector('[data-a=del]').onclick = async () => { await send(`/api/recipes/${r.id}`, 'DELETE'); showHome(); };
  return c;
}

function card(r, t = []) {
  const meta = [r.totalMinutes && fmtMins(r.totalMinutes), r.main].filter(Boolean).join(' · ');
  const found = t.length ? [...new Set(r.ing.map(ingredientName).filter((n) => t.some((x) => n.includes(x))))].slice(0, 3) : [];
  const pills = [...r.diet.map((d) => `<span class="pill diet">${esc(d)}</span>`), ...r.occasions.filter((o) => o === 'Holiday').map((o) => `<span class="pill">${esc(o)}</span>`)].join('');
  return el(`<a class="card" href="#/${r.id}"><img src="/img/${r.id}-thumb.jpg" alt="" loading="lazy"><div class="body"><h3>${esc(r.title)}</h3>
    ${meta ? `<div class="meta">${esc(meta)}</div>` : ''}${found.length ? `<div class="why">Has ${esc(found.join(', '))}</div>` : ''}${pills ? `<div class="pills">${pills}</div>` : ''}</div><span class="chev">›</span></a>`);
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
  recipes = await api('/api/recipes');
  const s = ui.tonight;
  const pool = ideas(s.time);
  const pages = Math.max(1, Math.ceil(pool.length / 3));
  const page = s.page % pages;
  const opts = [['quick', 'Under 30 min'], ['hour', 'About an hour'], ['any', 'No rush']];

  app.innerHTML = `
    <button class="back" id="back">‹ Recipe Box</button>
    <div><h1>Tonight?</h1><p class="meta" style="font-size:.95rem">How much time do you have?</p></div>
    <div class="chips timechips">${opts.map(([k, l]) => `<button class="chip ${s.time === k ? 'on' : ''}" data-time="${k}" aria-pressed="${s.time === k}">${l}</button>`).join('')}</div>
    <div id="ideas" style="display:flex;flex-direction:column;gap:.7rem"></div>
    ${pool.length > 3 ? '<button class="btn" id="more">Show different ideas</button>' : ''}`;
  app.querySelector('#back').onclick = () => (location.hash = '');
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
  window.scrollTo(0, 0);
}

// ---------- one recipe ----------
async function showRecipe(id) {
  stopPolling();
  let r = await api(`/api/recipes/${id}`);
  if (r.error === 'not found' || r.status !== 'ready') return (location.hash = '');
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch {}
  let editing = false;
  const todayMade = () => r.madeAt && new Date(r.madeAt).toDateString() === new Date().toDateString();

  function render() {
    const y = window.scrollY;
    const facts = [['Serves', r.servings], ['Prep', r.prepTime], ['Cook', r.cookTime]].filter((f) => f[1]);
    if (!r.prepTime && !r.cookTime && r.totalMinutes) facts.push(['About', fmtMins(r.totalMinutes)]);
    const tags = [r.course, r.main, effortOf(r.totalMinutes), ...r.occasions].filter(Boolean);
    const ingredients = r.ingredients.map((g) => `${g.section ? `<p class="sub">${esc(g.section)}</p>` : ''}
      <div class="rows">${g.items.map((i) => `<button class="row" aria-pressed="false"><span class="box"></span><span class="txt">${esc(i)}</span></button>`).join('')}</div>`).join('');
    const chip = (label, on, attr) => `<button class="chip ${on ? 'on' : ''}" aria-pressed="${on}" ${attr}>${esc(label)}</button>`;

    app.innerHTML = `
      <button class="back" id="back">‹ All recipes</button>
      <h1>${esc(r.title)}</h1>
      ${facts.length ? `<div class="facts">${facts.map(([l, v]) => `<div><small>${l}</small><b>${esc(v)}</b></div>`).join('')}</div>` : ''}
      ${r.description ? `<p>${esc(r.description)}</p>` : ''}
      ${r.diet.length ? `<div class="pills">${r.diet.map((d) => `<span class="pill diet big">${esc(d)}</span>`).join('')}</div>` : ''}
      ${r.incomplete ? `<div class="banner">Part of this recipe looked cut off in the screenshot. Check the original below.</div>` : ''}
      <h2>Ingredients</h2>${ingredients}
      <h2>Method</h2>
      <ol class="steps">${r.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
      ${r.notes ? `<h2>Notes</h2><p>${esc(r.notes)}</p>` : ''}
      ${r.source ? `<p class="meta" style="margin-top:1rem">From ${esc(r.source)}</p>` : ''}
      <h2>${(r.pages || 1) > 1 ? 'Original screenshots' : 'Original screenshot'}</h2>
      ${Array.from({ length: r.pages || 1 }, (_, i) => `<img class="shot" src="/img/${r.id}${i ? '-' + i : ''}.jpg" alt="Original screenshot ${i + 1} of the recipe">`).join('')}
      <div style="height:.3rem"></div>
      <button class="btn ${todayMade() ? 'on' : ''}" id="made" aria-pressed="${!!todayMade()}">${todayMade() ? '✓ Made it today' : r.madeAt ? 'I made this again' : 'I made this'}</button>
      ${todayMade() ? '<p class="meta">Nice. Tonight? will hold this one back for a while.</p>' : r.madeAt ? `<p class="meta">Last made ${esc(ago(r.madeAt))}</p>` : ''}
      <div class="tags">
        <h3>Tags</h3>
        <div class="pills">${tags.map((t) => `<span class="pill big">${esc(t)}</span>`).join('') || '<span class="meta">None yet</span>'}</div>
        <p class="meta">Added automatically. <button class="link" id="edit">${editing ? 'Done' : 'Change'}</button></p>
        ${editing ? `<div class="editor">
          <p class="sub">Category</p><div class="chips">${COURSES.map((c) => chip(c, r.course === c, `data-c="${esc(c)}"`)).join('')}</div>
          <p class="sub">Dietary (only if the recipe says so)</p><div class="chips">${DIETS.map((d) => chip(d, r.diet.includes(d), `data-d="${esc(d)}"`)).join('')}</div>
          <p class="sub">Occasion</p><div class="chips">${OCCASIONS.map((o) => chip(o, r.occasions.includes(o), `data-o="${esc(o)}"`)).join('')}</div></div>` : ''}
      </div>
      <div style="margin-top:1.2rem"><button class="btn quiet" id="del">Delete this recipe</button></div>`;

    const $ = (s) => app.querySelector(s);
    $('#back').onclick = () => (location.hash = '');
    app.querySelectorAll('.row').forEach((b) => (b.onclick = () => {
      b.classList.toggle('done'); b.setAttribute('aria-pressed', b.classList.contains('done'));
      b.querySelector('.box').textContent = b.classList.contains('done') ? '✓' : '';
    }));
    app.querySelectorAll('.steps li').forEach((li) => (li.onclick = () => li.classList.toggle('done')));
    $('#made').onclick = async () => { r = { ...r, ...(await send(`/api/recipes/${r.id}/made`, 'POST', { made: !todayMade() })) }; render(); };
    $('#edit').onclick = () => { editing = !editing; render(); };
    const save = async (patch) => { r = await send(`/api/recipes/${r.id}`, 'PATCH', patch); render(); };
    app.querySelectorAll('[data-c]').forEach((b) => (b.onclick = () => save({ course: b.dataset.c })));
    app.querySelectorAll('[data-d]').forEach((b) => (b.onclick = () => save({ diet: r.diet.includes(b.dataset.d) ? r.diet.filter((x) => x !== b.dataset.d) : [...r.diet, b.dataset.d] })));
    app.querySelectorAll('[data-o]').forEach((b) => (b.onclick = () => save({ occasions: r.occasions.includes(b.dataset.o) ? r.occasions.filter((x) => x !== b.dataset.o) : [...r.occasions, b.dataset.o] })));
    $('#del').onclick = async () => {
      if (!confirm(`Delete “${r.title}”?`)) return;
      await send(`/api/recipes/${r.id}`, 'DELETE');
      location.hash = '';
    };
    window.scrollTo(0, y);
  }
  render();
  window.scrollTo(0, 0);
}

// Big, plain question shown when she picks 2 or 3 photos at once. Resolves true for "one recipe".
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

function toast(msg) {
  const t = el(`<div class="toast">${esc(msg)}</div>`);
  document.body.append(t); setTimeout(() => t.remove(), 2500);
}

function route() {
  const m = /^#\/(\w+)/.exec(location.hash);
  if (m && m[1] === 'tonight') showTonight();
  else if (m) showRecipe(m[1]);
  else showHome();
}
addEventListener('hashchange', route);
document.addEventListener('visibilitychange', () => { if (!document.hidden && !location.hash) showHome(); });
route();
