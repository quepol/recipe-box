// Tiny JSON-file store. One family, a few hundred recipes: no database needed.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export function createStore(dataDir) {
  fs.mkdirSync(path.join(dataDir, 'img'), { recursive: true });
  const file = path.join(dataDir, 'recipes.json');
  let db = { recipes: {} };
  try {
    db = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {}

  function save() {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db));
    fs.renameSync(tmp, file);
  }

  return {
    dataDir,
    all: () => Object.values(db.recipes).sort((a, b) => b.createdAt - a.createdAt),
    get: (id) => db.recipes[id],
    findByHash: (hash) => Object.values(db.recipes).find((r) => r.hash === hash),
    create(fields) {
      const id = crypto.randomBytes(6).toString('hex');
      db.recipes[id] = { id, createdAt: Date.now(), status: 'pending', ...fields };
      save();
      return db.recipes[id];
    },
    update(id, fields) {
      if (!db.recipes[id]) return null;
      Object.assign(db.recipes[id], fields);
      save();
      return db.recipes[id];
    },
    remove(id) {
      if (!db.recipes[id]) return false;
      delete db.recipes[id];
      save();
      for (const f of [`${id}.jpg`, `${id}-thumb.jpg`]) {
        fs.rmSync(path.join(dataDir, 'img', f), { force: true });
      }
      return true;
    },
    imagePath: (name) => path.join(dataDir, 'img', name),
  };
}
