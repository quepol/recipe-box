// Image work uses Cloudflare's Images binding (runs off-thread, no CPU cost to the Worker).
const stream = (bytes) => new Response(bytes).body;
const run = async (pending) => new Uint8Array(await (await pending).response().arrayBuffer());

export async function inspect(env, bytes) {
  const info = await env.IMAGES.info(stream(bytes)); // throws if it is not an image
  return { width: info.width, height: info.height, format: info.format };
}

// A good-looking copy for viewing, plus a small square thumbnail.
export async function makeStored(env, bytes) {
  const [full, thumb] = await Promise.all([
    env.IMAGES.input(stream(bytes)).transform({ width: 1170, fit: 'scale-down' }).output({ format: 'image/jpeg', quality: 82 }).then(run),
    env.IMAGES.input(stream(bytes)).transform({ width: 400, height: 400, fit: 'cover', gravity: { x: 0.5, y: 0 } }).output({ format: 'image/jpeg', quality: 75 }).then(run),
  ]);
  return { full, thumb };
}

// Claude downsizes any image to roughly 1.15 megapixels. A long scrolling screenshot
// would be crushed to unreadable, so cut tall ones into overlapping phone-shaped slices.
export async function sliceForReading(env, bytes, { maxSlices = 8 } = {}) {
  const { width, height } = await inspect(env, bytes);
  const sliceH = Math.round(width * 1.8);
  if (height <= sliceH * 1.15) return [bytes];

  const step = Math.round(sliceH * 0.88);
  const out = [];
  for (let top = 0; top < height && out.length < maxSlices; top += step) {
    const h = Math.min(sliceH, height - top);
    if (out.length > 0 && h < sliceH * 0.15) break; // sliver already covered by the overlap
    out.push(
      await run(
        env.IMAGES.input(stream(bytes))
          .transform({ trim: { top, bottom: height - top - h, left: 0, right: 0 } })
          .output({ format: 'image/jpeg', quality: 88 }),
      ),
    );
  }
  return out;
}
