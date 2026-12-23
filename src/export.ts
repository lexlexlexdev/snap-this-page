import { type PageImage, paintStrip } from './render.ts';
import { fitCanvas } from './slices.ts';
import type { Shape, Slice } from './types.ts';

const STRIP = 1500;

/** Renders rows y0..y1 with edits at full resolution. */
export async function renderSlice(
  page: PageImage,
  shapes: Shape[],
  { y0, y1 }: Slice,
  type = 'image/png',
): Promise<{ blob: Blob; shrunk: boolean }> {
  const full = page.shot.pixelScale;
  const s = full * fitCanvas(page.width * full, (y1 - y0) * full);
  const top = Math.round(y0 * s);
  const canvas = new OffscreenCanvas(Math.round(page.width * s), Math.max(1, Math.round(y1 * s) - top));
  const ctx = canvas.getContext('2d')!;
  // Strip by strip, so a huge page never needs a second full-size canvas.
  for (let a = y0; a < y1; a += STRIP) {
    const b = Math.min(y1, a + STRIP);
    const base = await page.makeBase(a, b, s);
    const strip = new OffscreenCanvas(canvas.width, Math.max(1, Math.round(b * s) - Math.round(a * s)));
    paintStrip(strip.getContext('2d')!, base, shapes, a, b, s);
    ctx.drawImage(strip, 0, Math.round(a * s) - top);
  }
  const blob = await canvas.convertToBlob({ type, quality: 0.92 });
  return { blob, shrunk: s < full };
}
