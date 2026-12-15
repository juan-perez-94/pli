// Converts the How-it-works animations (white-background GIFs exported from Figma) into
// animated WebP with a transparent background.
//
//   node scripts/optimize-steps.mjs            → writes src/assets/how/step-N.webp
//
// How the transparency works: the source GIFs sit on pure white. Every pixel that is (almost) pure
// white becomes fully transparent; everything else keeps its colour and stays opaque. Soft shadows
// fade to near-white before the cut, so on a light surface (our letter card) the edge is invisible,
// and solid alpha compresses ~4× better than semi-transparent alpha. Not meant for dark
// backgrounds: white paper would show through. For that, re-export the source with real alpha.
//
// Options (env): QUALITY (default 90), STEP = keep every Nth frame (default 1 = all, ~30 fps;
// 2 halves the weight but motion looks less smooth),
// WHITE = channel value at/above which a pixel counts as background (default 253),
// SIZE = max width in px (default 800 = source size; the card shows 416 CSS px, so retina wants ~830).
// Lower settings were tried (600px, q75): handwriting got visibly soft and blotchy.
import sharp from 'sharp';
import { mkdir, stat } from 'node:fs/promises';

const SRC = 'src/assets/figma';
const OUT = 'src/assets/how';
const QUALITY = Number(process.env.QUALITY ?? 90);
const STEP = Number(process.env.STEP ?? 1);
const WHITE = Number(process.env.WHITE ?? 253);
const SIZE = Number(process.env.SIZE ?? 800);

await mkdir(OUT, { recursive: true });

for (const n of [1, 2, 3]) {
  const input = `${SRC}/step-${n}.gif`;
  const meta = await sharp(input, { animated: true }).metadata();
  const { data: src, info } = await sharp(input, { animated: true })
    .resize({ width: SIZE, withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.pageHeight ?? info.height / meta.pages, frameBytes = W * H * 4;

  // Keep every STEP-th frame; each kept frame lasts as long as the ones it replaces.
  const kept = Math.ceil(meta.pages / STEP);
  const data = Buffer.alloc(kept * frameBytes);
  const delay = [];
  for (let j = 0; j < kept; j++) {
    const f = j * STEP;
    src.copy(data, j * frameBytes, f * frameBytes, (f + 1) * frameBytes);
    delay.push(meta.delay.slice(f, f + STEP).reduce((sum, d) => sum + d, 0));
  }

  for (let i = 0; i < data.length; i += 4) {
    if (data[i] >= WHITE && data[i + 1] >= WHITE && data[i + 2] >= WHITE) data.fill(0, i, i + 4);
  }

  const output = `${OUT}/step-${n}.webp`;
  await sharp(data, {
    raw: { width: W, height: H * kept, channels: 4, pageHeight: H },
  })
    .webp({
      quality: QUALITY,
      alphaQuality: QUALITY,
      effort: 6,
      smartSubsample: true,
      loop: 0,
      delay,
    })
    .toFile(output);

  const before = (await stat(input)).size / 1024;
  const after = (await stat(output)).size / 1024;
  console.log(
    `step-${n}: ${W}×${H}, ${meta.pages} → ${kept} frames, ${(delay.reduce((a, b) => a + b, 0) / 1000).toFixed(2)}s · ${before.toFixed(0)} KB → ${after.toFixed(0)} KB`,
  );
}
