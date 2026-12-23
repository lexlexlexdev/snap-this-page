// Drawing code shared by the on-screen preview and the exports, so what you see
// is what you save. Works in page units (DIPs); `s` is output pixels per unit.

import type { Point, Shape, Shot, Tile } from './types.ts';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Unedited page pixels for a strip, with PAD extra on every side. */
export interface Base {
  canvas: OffscreenCanvas;
  y: number;
  width: number;
  height: number;
}

export const COLORS = ['#e5383b', '#f77f00', '#fcbf49', '#2a9d4e', '#2f6bff', '#8b3dff', '#111111', '#ffffff'];
export const INK = [2, 4, 7, 12];
export const TEXT = [16, 24, 36, 56];
export const CELL = [8, 12, 18, 28]; // mosaic block
export const BLUR = [5, 8, 13, 22];
export const BRUSH = [18, 32, 52, 84]; // blur / mosaic brush width
const FONT = '600 {}px ui-rounded, "SF Pro Rounded", system-ui, sans-serif';

/** Extra page around a strip, so effects near its edges see their real surroundings. */
export const PAD = 96;

export const isEffect = (shape: Shape) => shape.type === 'blur' || shape.type === 'mosaic';

let measurer: OffscreenCanvasRenderingContext2D | undefined;
export const fontOf = (shape: Shape) => FONT.replace('{}', String(TEXT[shape.size] * (shape.scale || 1)));

/** Outer line width of a shape in page units. */
export function lineWidth(shape: Shape): number {
  if (isEffect(shape)) return shape.brush ? BRUSH[shape.size] : 0;
  if (shape.type === 'marker') return INK[shape.size] * 5;
  return shape.type === 'text' ? 0 : INK[shape.size];
}

/** Bounding box [x0, y0, x1, y1] without line width. */
export function bounds(shape: Shape): [number, number, number, number] {
  if (shape.type === 'text') {
    measurer ??= new OffscreenCanvas(1, 1).getContext('2d')!;
    measurer.font = fontOf(shape);
    const lines = shape.text!.split('\n');
    const [x, y] = shape.pts[0];
    const w = Math.max(10, ...lines.map((l) => measurer!.measureText(l).width));
    return [x, y, x + w, y + lines.length * TEXT[shape.size] * (shape.scale || 1) * 1.25];
  }
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of shape.pts) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y);
    x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  return [x0, y0, x1, y1];
}

function tracePath(ctx: Ctx, pts: Point[]) {
  ctx.beginPath();
  ctx.moveTo(...pts[0]);
  if (pts.length === 1) ctx.lineTo(pts[0][0] + 0.01, pts[0][1]);
  for (let i = 1; i < pts.length - 1; i++) {
    ctx.quadraticCurveTo(...pts[i], (pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2);
  }
  if (pts.length > 1) ctx.lineTo(...pts.at(-1)!);
}

function drawInk(ctx: Ctx, shape: Shape) {
  ctx.save();
  ctx.strokeStyle = ctx.fillStyle = COLORS[shape.color];
  ctx.lineWidth = lineWidth(shape);
  ctx.lineCap = ctx.lineJoin = 'round';
  const [a, b] = [shape.pts[0], shape.pts.at(-1)!];
  switch (shape.type) {
    case 'marker':
      ctx.globalAlpha = 0.4;
      ctx.globalCompositeOperation = 'multiply';
    // falls through
    case 'pen':
      tracePath(ctx, shape.pts);
      ctx.stroke();
      break;
    case 'line':
    case 'arrow': {
      ctx.beginPath();
      ctx.moveTo(...a);
      ctx.lineTo(...b);
      if (shape.type === 'arrow') {
        const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
        const head = Math.min(ctx.lineWidth * 3 + 8, Math.hypot(b[0] - a[0], b[1] - a[1]));
        for (const turn of [-0.5, 0.5]) {
          ctx.moveTo(...b);
          ctx.lineTo(b[0] - head * Math.cos(angle + turn), b[1] - head * Math.sin(angle + turn));
        }
      }
      ctx.stroke();
      break;
    }
    case 'rect': {
      const [x0, y0, x1, y1] = bounds(shape);
      ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
      break;
    }
    case 'ellipse': {
      const [x0, y0, x1, y1] = bounds(shape);
      ctx.beginPath();
      ctx.ellipse((x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2, (y1 - y0) / 2, 0, 0, Math.PI * 2);
      ctx.stroke();
      break;
    }
    case 'text': {
      ctx.font = fontOf(shape);
      ctx.textBaseline = 'middle';
      const lh = TEXT[shape.size] * (shape.scale || 1) * 1.25;
      shape.text!.split('\n').forEach((line, i) => ctx.fillText(line, a[0], a[1] + lh * (i + 0.5)));
      break;
    }
  }
  ctx.restore();
}

/**
 * One pixel per cell, each the true average of the page under it. Repeated
 * halving, because a single large downscale only samples a few pixels per cell
 * and would let recognisable detail through.
 */
function averageCells(base: Base, gx: number, gy: number, gw: number, gh: number, cell: number, s: number) {
  let k = 2 ** Math.ceil(Math.log2(Math.max(1, cell * s)));
  let from = new OffscreenCanvas(gw * k, gh * k);
  const ctx = from.getContext('2d')!;
  ctx.setTransform(k / cell, 0, 0, k / cell, -gx * k, -gy * k);
  ctx.drawImage(base.canvas, -PAD, base.y, base.width + 2 * PAD, base.height);
  while (k > 1) {
    k /= 2;
    const half = new OffscreenCanvas(gw * k, gh * k);
    half.getContext('2d')!.drawImage(from, 0, 0, half.width, half.height);
    from = half;
  }
  return from;
}

interface Effect {
  canvas: OffscreenCanvas;
  x: number;
  y: number;
}

// Shapes are replaced, never changed, so an effect stays valid for as long as
// both its shape and its strip of page exist.
const effects = new WeakMap<Base, WeakMap<Shape, Effect | null>>();

function drawEffect(ctx: Ctx, base: Base, shape: Shape, y0: number, y1: number, s: number) {
  let cache = effects.get(base);
  if (!cache) effects.set(base, (cache = new WeakMap()));
  let effect = cache.get(shape);
  if (effect === undefined) cache.set(shape, (effect = makeEffect(base, shape, y0, y1, s)));
  if (effect) ctx.drawImage(effect.canvas, effect.x, effect.y, effect.canvas.width / s, effect.canvas.height / s);
}

function makeEffect(base: Base, shape: Shape, y0: number, y1: number, s: number): Effect | null {
  const half = lineWidth(shape) / 2;
  const b = bounds(shape);
  const x = Math.max(0, b[0] - half);
  const y = Math.max(y0, b[1] - half);
  const w = Math.min(base.width, b[2] + half) - x;
  const h = Math.min(y1, b[3] + half) - y;
  if (w <= 0 || h <= 0) return null;

  // Average into coarse blocks first, for blur too: a plain blur of text can be reversed.
  const mosaic = shape.type === 'mosaic';
  const cell = mosaic ? CELL[shape.size] : BLUR[shape.size] * 0.75;
  const around = mosaic ? 0 : BLUR[shape.size] * 2.5;
  const gx = Math.floor((x - around) / cell);
  const gy = Math.floor((y - around) / cell); // grid is page-aligned, so slices line up
  const gw = Math.ceil((x + w + around) / cell) - gx;
  const gh = Math.ceil((y + h + around) / cell) - gy;
  const small = averageCells(base, gx, gy, gw, gh, cell, s);

  const out = new OffscreenCanvas(Math.ceil(w * s), Math.ceil(h * s));
  const oc = out.getContext('2d')!;
  oc.setTransform(s, 0, 0, s, -x * s, -y * s);
  oc.imageSmoothingEnabled = !mosaic;
  oc.drawImage(small, gx * cell, gy * cell, gw * cell, gh * cell);
  if (!mosaic) {
    oc.filter = `blur(${BLUR[shape.size] * 0.7 * s}px)`;
    oc.drawImage(small, gx * cell, gy * cell, gw * cell, gh * cell);
    oc.filter = 'none';
  }
  if (shape.brush) {
    oc.globalCompositeOperation = 'destination-in';
    oc.lineWidth = lineWidth(shape);
    oc.lineCap = oc.lineJoin = 'round';
    tracePath(oc, shape.pts);
    oc.stroke();
  }
  return { canvas: out, x, y };
}

/**
 * Paints page rows y0..y1 at the canvas origin. `base` comes from makeBase and
 * must cover at least PAD rows beyond them.
 */
export function paintStrip(ctx: Ctx, base: Base, shapes: Shape[], y0: number, y1: number, s: number) {
  ctx.save();
  ctx.setTransform(s, 0, 0, s, 0, -Math.round(y0 * s));
  ctx.beginPath();
  ctx.rect(0, y0 - 1, base.width, y1 - y0 + 2);
  ctx.clip();
  ctx.drawImage(base.canvas, -PAD, base.y, base.width + 2 * PAD, base.height);
  for (const shape of shapes) if (isEffect(shape)) drawEffect(ctx, base, shape, y0, y1, s);
  for (const shape of shapes) if (!isEffect(shape)) drawInk(ctx, shape);
  ctx.restore();
}

/** Decodes capture tiles on demand and keeps only the recent ones. */
export class PageImage {
  readonly shot: Shot;
  readonly width: number;
  readonly height: number;
  #cache = new Map<Tile, Promise<ImageBitmap>>();

  constructor(shot: Shot) {
    this.shot = shot;
    this.width = shot.width;
    this.height = shot.height;
  }

  #bitmap(tile: Tile): Promise<ImageBitmap> {
    const hit = this.#cache.get(tile) ?? createImageBitmap(tile.blob);
    this.#cache.delete(tile);
    this.#cache.set(tile, hit);
    if (this.#cache.size > 6) this.#cache.delete(this.#cache.keys().next().value!);
    return hit;
  }

  /** Draws unedited rows y0..y1 into a context whose transform is in page units. */
  async draw(ctx: Ctx, y0: number, y1: number) {
    for (const tile of this.shot.tiles) {
      if (tile.y >= y1 || tile.y + tile.h <= y0) continue;
      ctx.drawImage(await this.#bitmap(tile), 0, tile.y, this.width, tile.h);
    }
  }

  /** Rows y0..y1 plus PAD on every side; page edges are stretched outwards to fill it. */
  async makeBase(y0: number, y1: number, s: number): Promise<Base> {
    const pad = Math.round(PAD * s);
    const w = Math.round(this.width * s);
    const top = Math.round(y0 * s) - pad;
    const canvas = new OffscreenCanvas(w + 2 * pad, Math.round(y1 * s) + pad - top);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(s, 0, 0, s, pad, -top);
    ctx.imageSmoothingQuality = 'high';
    await this.draw(ctx, y0 - PAD, y1 + PAD);
    ctx.resetTransform();
    const first = Math.max(0, -top);
    const last = Math.min(canvas.height, Math.round(this.height * s) - top) - 1;
    if (first > 0) ctx.drawImage(canvas, pad, first, w, 1, pad, 0, w, first);
    if (last < canvas.height - 1) ctx.drawImage(canvas, pad, last, w, 1, pad, last + 1, w, canvas.height - last - 1);
    ctx.drawImage(canvas, pad, 0, 1, canvas.height, 0, 0, pad, canvas.height);
    ctx.drawImage(canvas, pad + w - 1, 0, 1, canvas.height, pad + w, 0, pad, canvas.height);
    return { canvas, y: top / s, width: this.width, height: canvas.height / s };
  }
}
