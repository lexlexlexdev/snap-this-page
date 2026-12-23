import { bounds, isEffect, lineWidth } from './render.ts';
import type { Point, Shape } from './types.ts';

export type Box = [x0: number, y0: number, x1: number, y1: number];

function distance([px, py]: Point, [ax, ay]: Point, [bx, by]: Point): number {
  const [dx, dy] = [bx - ax, by - ay];
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

function touches(shape: Shape, p: Point, slack: number): boolean {
  const reach = lineWidth(shape) / 2 + slack;
  const [x0, y0, x1, y1] = bounds(shape);
  if (p[0] < x0 - reach || p[0] > x1 + reach || p[1] < y0 - reach || p[1] > y1 + reach) return false;
  if (shape.type === 'text' || (isEffect(shape) && !shape.brush)) return true;
  if (shape.type === 'rect') {
    return Math.min(p[0] - x0, x1 - p[0], p[1] - y0, y1 - p[1]) <= reach;
  }
  if (shape.type === 'ellipse') {
    const [rx, ry] = [Math.max(1, (x1 - x0) / 2), Math.max(1, (y1 - y0) / 2)];
    const r = Math.hypot((p[0] - (x0 + x1) / 2) / rx, (p[1] - (y0 + y1) / 2) / ry);
    return Math.abs(r - 1) * Math.min(rx, ry) <= reach;
  }
  return shape.pts.some((pt, i) => distance(p, shape.pts[Math.max(0, i - 1)], pt) <= reach);
}

/** Topmost shape at p. Drawings sit above blurs; inside of a hollow box counts last. */
export function hitShape(shapes: Shape[], p: Point, slack: number): Shape | undefined {
  const top = [...shapes.filter(isEffect), ...shapes.filter((s) => !isEffect(s))].reverse();
  return top.find((s) => touches(s, p, slack)) ?? top.find((s) => {
    if (s.type !== 'rect' && s.type !== 'ellipse') return false;
    const [x0, y0, x1, y1] = bounds(s);
    return p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1;
  });
}

export const moveShape = (shape: Shape, dx: number, dy: number): Shape => ({
  ...shape,
  pts: shape.pts.map(([x, y]): Point => [x + dx, y + dy]),
});

const isLine = (shape: Shape) => shape.type === 'line' || shape.type === 'arrow';

/** Draggable points: both ends of a line, else corners clockwise from top left. */
export function handles(shape: Shape): Point[] {
  if (isLine(shape)) return [shape.pts[0], shape.pts.at(-1)!];
  const [x0, y0, x1, y1] = bounds(shape);
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
}

/** Drags handle `index` of a shape, whose original bounds were `box`, to `to`. */
export function resizeShape(shape: Shape, box: Box, index: number, to: Point): Shape {
  if (isLine(shape)) return { ...shape, pts: shape.pts.map((p, i) => (i === index ? to : p)) };
  const [x0, y0, x1, y1] = box;
  const left = index === 0 || index === 3;
  const upper = index < 2;
  const fixed: Point = [left ? x1 : x0, upper ? y1 : y0];
  const w = Math.max(1, x1 - x0) * (left ? -1 : 1);
  const h = Math.max(1, y1 - y0) * (upper ? -1 : 1);
  if (shape.type === 'text') {
    const k = Math.max(0.3, (to[1] - fixed[1]) / h);
    return {
      ...shape,
      scale: (shape.scale ?? 1) * k,
      pts: [[left ? x1 - (x1 - x0) * k : x0, upper ? y1 - (y1 - y0) * k : y0]],
    };
  }
  const [kx, ky] = [(to[0] - fixed[0]) / w, (to[1] - fixed[1]) / h];
  return {
    ...shape,
    pts: shape.pts.map(([x, y]): Point => [fixed[0] + (x - fixed[0]) * kx, fixed[1] + (y - fixed[1]) * ky]),
  };
}

/** Undo history. Shape lists are never mutated, so a step is just a reference. */
export class History {
  #past: Shape[][] = [];
  #future: Shape[][] = [];
  #now: Shape[];

  constructor(initial: Shape[]) {
    this.#now = initial;
  }

  get canUndo() { return this.#past.length > 0; }
  get canRedo() { return this.#future.length > 0; }

  push(shapes: Shape[]) {
    this.#past.push(this.#now);
    this.#future = [];
    this.#now = shapes;
  }

  undo(): Shape[] {
    if (this.canUndo) {
      this.#future.push(this.#now);
      this.#now = this.#past.pop()!;
    }
    return this.#now;
  }

  redo(): Shape[] {
    if (this.canRedo) {
      this.#past.push(this.#now);
      this.#now = this.#future.pop()!;
    }
    return this.#now;
  }
}
