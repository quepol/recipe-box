import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
const vars = (selector) => Object.fromEntries([...css.slice(css.indexOf(`${selector} {`)).split('}')[0].matchAll(/--([\w-]+): (#[0-9a-f]{3,6})/g)].map((m) => [m[1], m[2]]));
const light = vars('\n:root');
const dark = vars(':root[data-theme=dark]');

const lum = (hex) => {
  const h = hex.length === 4 ? [...hex.slice(1)].map((c) => c + c).join('') : hex.slice(1);
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);

test('text is readable (WCAG AA) in both themes', () => {
  for (const [name, t] of Object.entries({ light, dark })) {
    for (const fg of ['ink', 'muted', 'accent', 'why']) for (const bg of ['bg', 'card']) assert.ok(contrast(t[fg], t[bg]) >= 4.5, `${name}: ${fg} on ${bg}`);
    assert.ok(contrast('#ffffff', t.fill || t.accent) >= 4.5, `${name}: white on a solid button`);
  }
});

test('no pseudo-element inside :is(), where the browser silently ignores it', () => {
  assert.doesNotMatch(css, /:(is|where)\([^)]*::/);
});
