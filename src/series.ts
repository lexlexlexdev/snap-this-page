import { type Base, type PageImage, paintStrip } from './render.ts';
import type { Point, Shape, Slice } from './types.ts';

const PANE = 1000; // page units per canvas; a whole-page view would exceed canvas limits otherwise

interface Pane extends Slice {
  el: HTMLElement;
  canvas: HTMLCanvasElement;
  scale: number;
  base?: Base;
  visible: boolean;
}

interface Hooks {
  shapes: () => Shape[];
  /** Draws selection marks above a pane; the context is in page units. */
  overlay: (ctx: CanvasRenderingContext2D, unit: number) => void;
  copy: (index: number) => void;
  save: (index: number) => void;
  menu: (index: number, e: MouseEvent) => void;
}

/** The scrolling list of screenshots. Only panes near the viewport hold pixels. */
export class SeriesView {
  zoom = 1;
  slices: Slice[] = [];
  #root: HTMLElement;
  #page: PageImage;
  #hooks: Hooks;
  #panes: Pane[] = [];
  #copyButtons: HTMLButtonElement[] = [];
  #observer: IntersectionObserver;
  #queued = false;

  constructor(root: HTMLElement, page: PageImage, hooks: Hooks) {
    this.#root = root;
    this.#page = page;
    this.#hooks = hooks;
    this.#observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const pane = this.#panes.find((p) => p.el === entry.target);
        if (pane) this.#setVisible(pane, entry.isIntersecting);
      }
    }, { rootMargin: '800px 0px' });
  }

  layout(slices: Slice[], zoom: number) {
    this.slices = slices;
    this.zoom = zoom;
    this.#observer.disconnect();
    this.#panes = [];
    this.#copyButtons = [];
    this.#root.replaceChildren(...slices.map((slice, i) => this.#card(slice, i)));
    for (const pane of this.#panes) this.#observer.observe(pane.el);
  }

  #card(slice: Slice, index: number): HTMLElement {
    const px = (n: number) => Math.round(n * this.#page.shot.pixelScale);
    const card = document.createElement('section');
    card.className = 'card';
    const bar = document.createElement('div');
    bar.className = 'card-bar';
    const label = document.createElement('span');
    const number = document.createElement('b');
    number.textContent = `${index + 1} / ${this.slices.length}`;
    label.append(number, `  ${px(this.#page.width)} × ${px(slice.y1 - slice.y0)} px`);
    const button = (text: string, run: (i: number) => void) => {
      const b = document.createElement('button');
      b.textContent = text;
      b.onclick = () => run(index);
      return b;
    };
    const copy = button('Copy', this.#hooks.copy);
    this.#copyButtons.push(copy);
    bar.append(label, copy, button('Save', this.#hooks.save));

    const pages = document.createElement('div');
    pages.className = 'pages';
    // Chrome's own "Copy image" would take just the one pane under the pointer.
    pages.oncontextmenu = (e) => this.#hooks.menu(index, e);
    for (let y0 = slice.y0; y0 < slice.y1; y0 += PANE) {
      const y1 = Math.min(slice.y1, y0 + PANE);
      const el = document.createElement('div');
      el.className = 'pane';
      el.style.width = `${this.#page.width * this.zoom}px`;
      el.style.height = `${(y1 - y0) * this.zoom}px`;
      const canvas = document.createElement('canvas');
      el.append(canvas);
      pages.append(el);
      const scale = Math.min(this.zoom * devicePixelRatio, this.#page.shot.pixelScale);
      this.#panes.push({ y0, y1, el, canvas, scale, visible: false });
    }
    card.append(bar, pages);
    return card;
  }

  async #setVisible(pane: Pane, visible: boolean) {
    pane.visible = visible;
    if (!visible) {
      pane.base = undefined;
      pane.canvas.width = pane.canvas.height = 0; // frees the memory now, not at the next GC
      return;
    }
    if (pane.base) return;
    const base = await this.#page.makeBase(pane.y0, pane.y1, pane.scale);
    if (!pane.visible) return;
    pane.base = base;
    this.#paint(pane);
  }

  #paint(pane: Pane) {
    if (!pane.base) return;
    const { canvas, scale: s } = pane;
    const w = Math.round(this.#page.width * s);
    const h = Math.round((pane.y1 - pane.y0) * s);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d')!;
    paintStrip(ctx, pane.base, this.#hooks.shapes(), pane.y0, pane.y1, s);
    ctx.setTransform(s, 0, 0, s, 0, -Math.round(pane.y0 * s));
    this.#hooks.overlay(ctx, 1 / this.zoom);
    ctx.resetTransform();
  }

  /** Repaints visible panes, at most once per frame. */
  refresh() {
    if (this.#queued) return;
    this.#queued = true;
    requestAnimationFrame(() => {
      this.#queued = false;
      for (const pane of this.#panes) if (pane.visible) this.#paint(pane);
    });
  }

  /** Page position under the pointer. Between two screenshots it sticks to the nearer edge. */
  toPage(e: { clientX: number; clientY: number }): Point {
    let best: { gap: number; point: Point } | undefined;
    for (const pane of this.#panes) {
      const r = pane.el.getBoundingClientRect();
      const y = Math.max(r.top, Math.min(r.bottom, e.clientY));
      const gap = Math.abs(y - e.clientY);
      if (!best || gap < best.gap) {
        const x = Math.max(0, Math.min(this.#page.width, (e.clientX - r.left) / this.zoom));
        best = { gap, point: [x, pane.y0 + (y - r.top) / this.zoom] };
      }
      if (gap === 0) break;
    }
    return best!.point;
  }

  /** Pane showing page row y, to place the text box in. */
  paneAt(y: number) {
    return this.#panes.find((p) => y < p.y1) ?? this.#panes.at(-1)!;
  }

  setCopied(index: number, copied: boolean) {
    const button = this.#copyButtons[index];
    button.textContent = copied ? 'Copied ✓' : 'Copy';
    button.classList.toggle('done', copied);
  }
}
