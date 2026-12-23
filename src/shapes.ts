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
