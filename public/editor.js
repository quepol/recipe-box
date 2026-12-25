// The full recipe editor (edit mode only). Only the boxes actually changed are sent, so opening and saving alters nothing else.
import { ingredientsToText, textToIngredients, stepsToText, textToSteps } from '/edittext.js';

const esc = (s = '') => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const asIs = (v) => v;

// name, label, value as text, text back to value, rows (0 = a single line), hint
const fields = (r) => [
  ['ingredients', 'Ingredients', ingredientsToText(r.ingredients), textToIngredients, 10, 'One per line. End a heading with a colon, like “Sauce:”.'],
  ['steps', 'Method', stepsToText(r.steps), textToSteps, 12, 'One step per line. End a heading with a colon, like “Sauce:”.'],
  ['notes', 'Notes', r.notes, asIs, 4, 'End a heading with a colon, like “Storage:”.'],
  ['source', 'Source', r.source, asIs, 0, 'An @account or a website name.'],
  ['description', 'Description', r.description, asIs, 2],
  ['servings', 'Serves', r.servings, asIs, 0],
  ['prepTime', 'Prep time', r.prepTime, asIs, 0],
  ['cookTime', 'Cook time', r.cookTime, asIs, 0],
  ['totalMinutes', 'Total minutes', r.totalMinutes, asIs, 0, 'Used by Tonight? and the time filter.'],
  ['main', 'Main ingredient', r.main, asIs, 0],
];

// The screenshot(s) over the top of the editor; what has been typed stays underneath.
function peek(r) {
  const v = document.createElement('div');
  v.className = 'viewer';
  v.setAttribute('role', 'dialog');
  v.setAttribute('aria-label', 'Original screenshot');
  v.innerHTML = `<div class="vimgs">${Array.from({ length: r.pages || 1 }, (_, i) => `<img src="/img/${r.id}${i ? '-' + i : ''}.jpg" alt="Original screenshot ${i + 1}">`).join('')}</div>
    <p class="vhint">Pinch to zoom</p><button class="btn">Back to editing</button>`;
  v.querySelector('button').onclick = () => v.remove();
  document.body.append(v);
  v.querySelector('button').focus();
}

// done(updatedRecipe) after a save or revert, done() on cancel.
export function openEditor({ app, recipe: r, send, toast, done }) {
  const list = fields(r);
  const original = r.url
    ? `<a class="link" href="${esc(r.url)}" target="_blank" rel="noopener">Open the original page</a>`
    : '<button type="button" class="link" id="peek">Show original screenshot</button>';
  app.innerHTML = `<form class="rform" novalidate>
    <div class="formbar"><button type="button" class="navlink" id="cancel">Cancel</button><button class="navlink" id="save">Save</button></div>
    <h1>${esc(r.title)}</h1>
    <div>${original}</div>
    ${list.map(([name, label, value, , rows, hint]) => `<label><b>${label}</b>${hint ? `<small>${hint}</small>` : ''}${rows
    ? `<textarea name="${name}" rows="${rows}">${esc(value)}</textarea>`
    : `<input name="${name}" type="text" autocomplete="off" ${name === 'totalMinutes' ? 'inputmode="numeric"' : ''} value="${esc(value)}">`}</label>`).join('')}
    ${r.original ? '<button type="button" class="btn quiet" id="revert">Revert to original</button>' : ''}
  </form>`;
  window.scrollTo(0, 0);
  const form = app.querySelector('form');
  // Compared with what the browser actually shows, which may not match the stored text character for character.
  const start = Object.fromEntries(list.map(([name]) => [name, form.elements[name].value]));
  const changed = () => list.filter(([name]) => form.elements[name].value !== start[name]);
  // Leaving by swipe or Home replaces the page; a late answer must not draw over wherever they went.
  const gone = () => !form.isConnected;

  const submit = async (path, method, body) => {
    const buttons = form.querySelectorAll('button');
    buttons.forEach((b) => (b.disabled = true));
    try {
      const res = await send(path, method, body);
      if (res.error) toast(res.error);
      else if (!gone()) done(res);
    } catch { /* api() has already said so; what was typed is still there */ }
    buttons.forEach((b) => (b.disabled = false));
  };

  form.onsubmit = (e) => {
    e.preventDefault();
    const edits = changed();
    if (!edits.length) return done();
    submit(`/api/recipes/${r.id}`, 'PATCH', Object.fromEntries(edits.map(([name, , , parse]) => [name, parse(form.elements[name].value)])));
  };
  // Return in a one-line box must not save half-way through.
  form.onkeydown = (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); e.target.blur(); } };
  form.querySelector('#cancel').onclick = () => { if (!changed().length || confirm('Throw away your changes?')) done(); };
  form.querySelector('#peek')?.addEventListener('click', () => peek(r));
  form.querySelector('#revert')?.addEventListener('click', () => {
    if (confirm('Put back what was first read from the recipe? Your fixes will be lost. The title stays.')) submit(`/api/recipes/${r.id}/revert`, 'POST');
  });
}
