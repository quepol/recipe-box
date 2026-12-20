const app = document.getElementById('app');
const $ = (html) => Object.assign(document.createElement('div'), { innerHTML: html }).firstElementChild;
const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Keep the key when "Add to Home Screen" is used from a page that still has it.
const k = new URLSearchParams(location.search).get('key');
if (k) document.getElementById('manifest').href = '/manifest.webmanifest?key=' + encodeURIComponent(k);

async function api(path, opts) {
  const r = await fetch(path, opts);
  if (r.status === 401) { app.innerHTML = '<h1>Recipe Box</h1><p>Please open the link you were sent.</p>'; throw new Error('locked'); }
  return r.json();
}

let timer, wakeLock;
const stopPolling = () => clearTimeout(timer);
const releaseWake = () => { wakeLock?.release?.().catch(() => {}); wakeLock = null; };

// ---------- list ----------
let query = '';
async function showList() {
  stopPolling(); releaseWake();
  let recipes = await api('/api/recipes');
  const draw = () => {
    const q = query.trim().toLowerCase();
    const shown = q ? recipes.filter((r) => `${r.title} ${r.description}`.toLowerCase().includes(q)) : recipes;
    const list = app.querySelector('#list');
    list.innerHTML = '';
    if (!recipes.length) {
      list.append($(`<div class="empty"><p><b>No recipes yet.</b></p><p>Take a screenshot of a recipe, tap the preview, tap Share, then tap <b>Recipe Box</b>.</p></div>`));
    } else if (!shown.length) {
      list.append($(`<div class="empty"><p>Nothing matches “${esc(query)}”.</p></div>`));
    }
    for (const r of shown) list.append(card(r));
  };

  app.innerHTML = `
    <h1>Recipe Box</h1>
    <button class="primary" id="add">＋ Add screenshots</button>
    <input id="file" type="file" accept="image/*" multiple hidden>
    <input id="q" type="search" placeholder="Search recipes" aria-label="Search recipes" value="${esc(query)}">
    <div id="list"></div>`;
  app.querySelector('#add').onclick = () => app.querySelector('#file').click();
  app.querySelector('#file').onchange = async (e) => {
    const files = [...e.target.files];
    if (!files.length) return;
    toast(`Adding ${files.length} ${files.length > 1 ? 'recipes' : 'recipe'}…`);
    for (const f of files) await fetch('/api/recipes', { method: 'POST', headers: { 'Content-Type': f.type || 'image/jpeg' }, body: f });
    showList();
  };
  app.querySelector('#q').oninput = (e) => { query = e.target.value; draw(); };
  draw();

  const poll = async () => {
    if (!recipes.some((r) => r.status === 'pending')) return;
    timer = setTimeout(async () => {
      recipes = await api('/api/recipes'); draw(); poll();
    }, 2500);
  };
  poll();
}

function card(r) {
  const thumb = `<img src="/img/${r.id}-thumb.jpg" alt="" loading="lazy">`;
  if (r.status === 'pending') {
    return $(`<div class="card">${thumb}<div><h3><span class="spin"></span>Reading…</h3><p class="meta">This takes a few seconds.</p></div></div>`);
  }
  if (r.status === 'failed') {
    const el = $(`<div class="card failed">${thumb}<div><h3>Couldn’t add this one</h3><p class="meta">${esc(r.error)}</p>${r.detail ? `<p class="meta" style="font-size:.75rem;word-break:break-word">${esc(r.detail)}</p>` : ''}
      <div class="actions"><button data-a="retry">Try again</button><button class="quiet" data-a="del">Delete</button></div></div></div>`);
    el.querySelector('[data-a=retry]').onclick = async () => { await api(`/api/recipes/${r.id}/retry`, { method: 'POST' }); showList(); };
    el.querySelector('[data-a=del]').onclick = async () => { await api(`/api/recipes/${r.id}`, { method: 'DELETE' }); showList(); };
    return el;
  }
  const meta = [r.servings && `Serves ${r.servings}`, r.time].filter(Boolean).join(' · ');
  return $(`<a class="card" href="#/${r.id}">${thumb}<div><h3>${esc(r.title)}</h3>${meta ? `<p class="meta">${esc(meta)}</p>` : ''}</div><span class="chev">›</span></a>`);
}

// ---------- one recipe ----------
async function showRecipe(id) {
  stopPolling();
  const r = await api(`/api/recipes/${id}`);
  if (r.error === 'not found' || r.status !== 'ready') return (location.hash = '');
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch {}

  const meta = [r.servings && `Serves ${r.servings}`, r.prepTime && `Prep ${r.prepTime}`, r.cookTime && `Cook ${r.cookTime}`].filter(Boolean);
  const ingredients = r.ingredients.map((g) => `
    ${g.section ? `<p class="sub">${esc(g.section)}</p>` : ''}
    <ul class="checks">${g.items.map((i) => `<li><span class="box"></span><span class="txt">${esc(i)}</span></li>`).join('')}</ul>`).join('');

  app.innerHTML = `
    <button class="back" id="back">‹ All recipes</button>
    <h1>${esc(r.title)}</h1>
    ${r.description ? `<p>${esc(r.description)}</p>` : ''}
    ${meta.length ? `<div class="chips">${meta.map((m) => `<span class="chip">${esc(m)}</span>`).join('')}</div>` : ''}
    ${r.incomplete ? `<div class="banner">Part of this recipe looked cut off in the screenshot. Check the original below.</div>` : ''}
    <h2>Ingredients</h2>${ingredients}
    <h2>Method</h2>
    <ol class="steps">${r.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
    ${r.notes ? `<h2>Notes</h2><p>${esc(r.notes)}</p>` : ''}
    ${r.source ? `<p class="meta" style="margin-top:1.5rem">From ${esc(r.source)}</p>` : ''}
    <h2>Original screenshot</h2>
    <img class="shot" src="/img/${r.id}.jpg" alt="Original screenshot of the recipe">
    <div style="margin-top:2rem"><button class="quiet" id="del">Delete this recipe</button></div>`;

  app.querySelector('#back').onclick = () => (location.hash = '');
  app.querySelectorAll('.checks li').forEach((li) => (li.onclick = () => {
    li.classList.toggle('done'); li.querySelector('.box').textContent = li.classList.contains('done') ? '✓' : '';
  }));
  app.querySelectorAll('.steps li').forEach((li) => (li.onclick = () => li.classList.toggle('done')));
  app.querySelector('#del').onclick = async () => {
    if (!confirm(`Delete “${r.title}”?`)) return;
    await api(`/api/recipes/${r.id}`, { method: 'DELETE' });
    location.hash = '';
  };
  window.scrollTo(0, 0);
}

function toast(msg) {
  const t = $(`<div class="toast">${esc(msg)}</div>`);
  document.body.append(t); setTimeout(() => t.remove(), 2500);
}

function route() {
  const m = /^#\/(\w+)/.exec(location.hash);
  m ? showRecipe(m[1]) : showList();
}
addEventListener('hashchange', route);
document.addEventListener('visibilitychange', () => { if (!document.hidden && !location.hash) showList(); });
route();
