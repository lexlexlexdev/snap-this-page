import type { Shot, Slice } from './types.ts';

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

/**
 * Row in the middle of the lowest quiet band, or null. `data` is RGBA. A row is
 * quiet when it matches the row above it: that holds between lines of text, and
 * unlike "all one colour" it also holds beside sidebars and card borders.
 */
export function blankRow(data: Uint8ClampedArray, width: number, rows: number, tolerance = 6): number | null {
  const stride = width * 4;
  const blank = (row: number) => {
    if (row === 0) return false;
    for (let i = row * stride; i < (row + 1) * stride; i++) {
      if (Math.abs(data[i] - data[i - stride]) > tolerance) return false;
    }
    return true;
  };
  let best: { size: number; at: number } | null = null;
  let end = -1;
  for (let row = rows - 1; row >= -1; row--) {
    if (row >= 0 && blank(row)) {
      if (end < 0) end = row;
    } else if (end >= 0) {
      const size = Math.min(end - row, 24); // past 24 rows a gap is as good as any
      if (!best || size > best.size) best = { size, at: Math.round((row + 1 + end) / 2) };
      if (size === 24) break;
      end = -1;
    }
  }
  return best && best.size >= 3 ? best.at : null;
}

export function safeName(text: string) {
  const clean = text.replace(/[\\/:*?"<>|~%\p{C}]+/gu, ' ').replace(/\s+/g, ' ').trim();
  return [...clean].slice(0, 60).join('').replace(/^[. ]+|[. ]+$/g, '') || 'page';
}

export function folderName(shot: Pick<Shot, 'title' | 'createdAt'>) {
  const d = new Date(shot.createdAt);
  const p = (n: number) => String(n).padStart(2, '0');
  const time = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}.${p(d.getSeconds())}`;
  return `${safeName(shot.title)} ${time}`;
}

/** Shrink factor that keeps a canvas inside Chrome's side and area limits. */
export function fitCanvas(w: number, h: number) {
  return Math.min(1, 65000 / w, 65000 / h, Math.sqrt(260_000_000 / (w * h)));
}
