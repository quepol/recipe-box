// The last recipes seen, kept on the phone. Storage can be full or blocked, so nothing here may throw.
const PREFIX = 'rb:';

export function load(key) {
  try { return JSON.parse(localStorage.getItem(PREFIX + key)); } catch { return null; }
}

export function save(key, value) {
  try { localStorage.setItem(PREFIX + key, JSON.stringify(value)); } catch {}
}

export function drop(key) {
  try { localStorage.removeItem(PREFIX + key); } catch {}
}

// Used when the key no longer works: nothing of the box stays behind.
export async function wipe() {
  try { for (const k of Object.keys(localStorage)) if (k.startsWith(PREFIX)) localStorage.removeItem(k); } catch {}
  try { for (const k of await caches.keys()) if (k.startsWith('rb-')) await caches.delete(k); } catch {}
}
