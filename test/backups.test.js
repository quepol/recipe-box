import test from 'node:test';
import assert from 'node:assert/strict';
import { writeBackup, listBackups, KEEP } from '../src/backups.js';

// Just enough of an R2 bucket.
function bucket() {
  const files = new Map();
  return {
    files,
    put: async (key, body, o) => files.set(key, { key, uploaded: new Date(), customMetadata: o.customMetadata }),
    list: async () => ({ objects: [...files.values()] }),
    delete: async (keys) => keys.forEach((k) => files.delete(k)),
  };
}
const week = (n) => ({ exportedAt: Date.UTC(2027, 0, 4 + 7 * n), recipes: [{}] });

test('only the newest copies are kept', async () => {
  const b = bucket();
  for (let n = 0; n < KEEP + 3; n++) await writeBackup(b, week(n));
  const all = await listBackups(b);
  assert.equal(all.length, KEEP);
  assert.equal(all[0].name, 'recipe-box-backup-2027-04-12.json');
  assert.equal(all.at(-1).name, 'recipe-box-backup-2027-01-25.json');
});

test('an empty box is not saved over good copies', async () => {
  const b = bucket();
  assert.equal(await writeBackup(b, { exportedAt: Date.now(), recipes: [] }), null);
  assert.equal(b.files.size, 0);
});
