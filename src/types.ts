export type Point = [x: number, y: number];

export type ShapeType =
  | 'pen' | 'marker' | 'arrow' | 'line' | 'rect' | 'ellipse' | 'text' | 'blur' | 'mosaic';

/** Coordinates are page units: DIPs from the top left of the whole page. */
export interface Shape {
  id: string;
  type: ShapeType;
  pts: Point[];
  /** Index into COLORS. */
  color: number;
  /** Index into the size tables, 0-3. */
  size: number;
  /** Blur and mosaic only: painted with a brush instead of a rectangle. */
  brush?: boolean;
  text?: string;
  /** Text only: extra factor from resizing. */
  scale?: number;
}

export interface Tile {
  y: number;
  h: number;
  blob: Blob;
}

export interface Capture {
  width: number;
  height: number;
  /** Height of the visible browser area. */
  screen: number;
  /** Image pixels per page unit. */
  pixelScale: number;
  method: 'fast' | 'scroll';
  tiles: Tile[];
}

export interface Shot extends Capture {
  id: string;
  title: string;
  url: string;
  createdAt: number;
  tookMs: number;
}

export interface Slice {
  y0: number;
  y1: number;
}
