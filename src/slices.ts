import type { Slice } from './types.ts';

/**
 * Splits a page into slices no taller than `max`. `findCut(from, to)` may return
 * a better place to cut (a blank row between lines of text), or null.
 */
export async function slicePage(
  height: number,
  max: number,
  findCut: (from: number, to: number) => Promise<number | null> = async () => null,
): Promise<Slice[]> {
  if (!max || height <= max) return [{ y0: 0, y1: height }];
  const slices: Slice[] = [];
  let y = 0;
  while (height - y > max) {
    const left = height - y;
    // Share the remainder between the last two, rather than leave a sliver at the end.
    const target = left < max * 1.4 ? left * 0.6 : max;
    const cut = await findCut(Math.round(y + target * 0.75), Math.round(y + target));
    const y1 = cut ?? Math.round(y + target);
    slices.push({ y0: y, y1 });
    y = y1;
  }
  slices.push({ y0: y, y1: height });
  return slices;
}
