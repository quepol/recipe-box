// Weekly copies of the recipe text in Cloudflare R2, outside the database they protect.
// Same format as Download backup, so any copy can be restored the same way.
export const KEEP = 12; // about three months
const PREFIX = 'weekly/';
export const NAME = /^recipe-box-backup-\d{4}-\d{2}-\d{2}\.json$/;
export const fileName = (at = Date.now()) => `recipe-box-backup-${new Date(at).toISOString().slice(0, 10)}.json`;

// Newest first.
export async function listBackups(bucket) {
  const { objects } = await bucket.list({ prefix: PREFIX, include: ['customMetadata'] });
  return objects
    .map((o) => ({ name: o.key.slice(PREFIX.length), at: o.uploaded.getTime(), recipes: Number(o.customMetadata?.recipes) || 0 }))
    .filter((b) => NAME.test(b.name))
    .sort((a, b) => b.name.localeCompare(a.name));
}

export const readBackup = (bucket, name) => bucket.get(PREFIX + name);

// An empty box is never saved: it must not push good copies out.
export async function writeBackup(bucket, data) {
  if (!data.recipes.length) return null;
  const name = fileName(data.exportedAt);
  await bucket.put(PREFIX + name, JSON.stringify(data), {
    httpMetadata: { contentType: 'application/json' },
    customMetadata: { recipes: String(data.recipes.length) },
  });
  const old = (await listBackups(bucket)).slice(KEEP).map((b) => PREFIX + b.name);
  if (old.length) await bucket.delete(old);
  return name;
}
