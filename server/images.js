import sharp from 'sharp';

// Keep a good-looking copy for viewing + a small thumbnail.
export async function makeStoredImages(buf) {
  const base = sharp(buf, { failOn: 'none' }).rotate();
  const [full, thumb] = await Promise.all([
    base.clone().resize({ width: 1170, withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer(),
    base.clone().resize({ width: 400, height: 400, fit: 'cover', position: 'top' }).jpeg({ quality: 75 }).toBuffer(),
  ]);
  return { full, thumb };
}

// Claude downsizes any image to roughly 1.15 megapixels. A long scrolling
// screenshot would be crushed to unreadable, so cut tall images into
// overlapping, roughly phone-shaped slices and send them all.
export async function sliceForReading(buf, { maxSlices = 8 } = {}) {
  // Apply EXIF rotation once, up front, so slices are cut from what she sees.
  const { data, info } = await sharp(buf, { failOn: 'none' }).rotate().png().toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const sliceH = Math.round(width * 1.8);
  const jpeg = (img) => img.jpeg({ quality: 88 }).toBuffer();
  if (height <= sliceH * 1.15) return [await jpeg(sharp(data))];

  const step = Math.round(sliceH * 0.88);
  const out = [];
  for (let top = 0; top < height && out.length < maxSlices; top += step) {
    const h = Math.min(sliceH, height - top);
    if (out.length > 0 && h < sliceH * 0.15) break; // sliver already covered by the overlap
    out.push(await jpeg(sharp(data).extract({ left: 0, top, width, height: h })));
  }
  return out;
}
