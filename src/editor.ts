import { loadEdits, loadShot, saveEdits } from './db.ts';
import { renderSlice } from './export.ts';
import { bounds, COLORS, fontOf, isEffect, lineWidth, PageImage } from './render.ts';
import { SeriesView } from './series.ts';
import { type Box, handles, History, hitShape, moveShape, resizeShape } from './shapes.ts';
import { blankRow, folderName, slicePage } from './slices.ts';
import type { Point, Shape, ShapeType, Shot } from './types.ts';

type Tool = ShapeType | 'select' | 'eraser';

const TOOLS: [Tool, string, string][] = [
  ['select', 'Select', 'M5 3l14 8-6 2-3 6z'],
  ['pen', 'Pen', 'M4 20l1-4L16 5l3 3L8 19zM14 7l3 3'],
  ['marker', 'Highlighter', 'M9 15l-3-3 9-9 6 6-9 9zM6 12l-1 5 2 2 5-1M3 21h7'],
  ['arrow', 'Arrow', 'M5 19L19 5M10 5h9v9'],
  ['line', 'Line', 'M5 19L19 5'],
  ['rect', 'Rectangle', 'M4 6h16v12H4z'],
  ['ellipse', 'Ellipse', 'M3 12a9 7 0 1 0 18 0a9 7 0 1 0-18 0'],
  ['text', 'Text', 'M5 7V5h14v2M12 5v14M9 19h6'],
  ['blur', 'Blur', 'M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11M9 14a3 3 0 0 0 3 3'],
  ['mosaic', 'Mosaic', 'M4 4h16v16H4zM4 9.3h16M4 14.7h16M9.3 4v16M14.7 4v16'],
  ['eraser', 'Eraser', 'M8 20l-5-5L14 4l6 6-10 10zM9 9l6 6M8 20h12'],
];

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const buttons = (id: string) => [...$(id).querySelectorAll('button')];

let toastTimer = 0;
function toast(text: string) {
  $('toast').textContent = text;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => $('toast').classList.remove('show'), 3500);
}

function showMessage(text: string) {
  const p = document.createElement('p');
  p.className = 'message';
  p.textContent = text;
  $('series').replaceChildren(p);
  document.querySelectorAll<HTMLElement>('header label').forEach((l) => { l.hidden = true; });
  $('download').hidden = true;
}

const params = new URLSearchParams(location.search);
if (params.has('error')) {
  showMessage(`Couldn't capture that page. ${params.get('error')}`);
} else {
  const id = params.get('id') ?? '';
  const shot = await loadShot(id);
  if (shot) await openEditor(shot, (await loadEdits(id)) ?? []);
  else showMessage('This capture is no longer stored. Only the 15 most recent ones are kept.');
}

async function openEditor(shot: Shot, initial: Shape[]) {
  const page = new PageImage(shot);
  const history = new History(initial);
  let shapes = initial;
  let selected: string | null = null;
  let editing: { shape: Shape; input: HTMLTextAreaElement } | null = null;
  const copied = new Set<number>();
  const folder = folderName(shot);

  const prefs = {
    split: '0', custom: 2000, zoom: 'fit', format: 'png',
    tool: 'pen' as Tool, color: 0, size: 1, brush: false,
    ...JSON.parse(localStorage.getItem('prefs-v2') ?? '{}'),
  };
  const savePrefs = () => localStorage.setItem('prefs-v2', JSON.stringify(prefs));

  document.title = `${shot.title} · SnapThisPage`;
  $('title').textContent = shot.title;
  const px = (n: number) => Math.round(n * shot.pixelScale);
  $('info').textContent =
    `${px(shot.width)} × ${px(shot.height)} px · captured in ${(shot.tookMs / 1000).toFixed(1)}s` +
    (shot.method === 'scroll' ? ' by scrolling (fast capture was blocked here)' : '');

  const current = () => shapes.find((s) => s.id === selected);

  const view = new SeriesView($('series'), page, {
    shapes: () => (editing ? shapes.filter((s) => s.id !== editing!.shape.id) : shapes),
    overlay(ctx, unit) {
      const shape = current();
      if (!shape || editing) return;
      const [x0, y0, x1, y1] = bounds(shape);
      const m = lineWidth(shape) / 2;
      ctx.strokeStyle = '#3b5bfd';
      ctx.fillStyle = '#fff';
      ctx.lineWidth = 1.5 * unit;
      ctx.setLineDash([5 * unit, 4 * unit]);
      ctx.strokeRect(x0 - m, y0 - m, x1 - x0 + 2 * m, y1 - y0 + 2 * m);
      ctx.setLineDash([]);
      for (const [x, y] of handles(shape)) {
        ctx.beginPath();
        ctx.arc(x, y, 5 * unit, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    },
    copy: copySlice,
    save: (i) => download([i]),
    menu: openMenu,
  });

  // --- editing state -------------------------------------------------------

  /** Shows a new list without recording it: used while a drag is in progress. */
  function show(next: Shape[]) {
    shapes = next;
    view.refresh();
  }

  function apply(next: Shape[], before: Shape[]) {
    const changed = [
      ...next.filter((s) => !before.includes(s)),
      ...before.filter((s) => !next.includes(s)),
    ].map((s) => {
      const [, y0, , y1] = bounds(s);
      const m = lineWidth(s) / 2;
      return [y0 - m, y1 + m];
    });
    // An edited screenshot is no longer the one in the user's clipboard history.
    for (const i of copied) {
      const { y0, y1 } = view.slices[i];
      if (changed.some(([a, b]) => a < y1 && b > y0)) {
        copied.delete(i);
        view.setCopied(i, false);
      }
    }
    shapes = next;
    if (!current()) selected = null;
    saveEdits(shot.id, shapes).catch(() => toast('Could not store your drawing. Download before closing this tab.'));
    view.refresh();
    syncControls();
  }

  function commit(next: Shape[], before = shapes) {
    history.push(next);
    apply(next, before);
  }

  const replace = (shape: Shape) => shapes.map((s) => (s.id === shape.id ? shape : s));
  const undo = () => { finishText(); apply(history.undo(), shapes); };
  const redo = () => { finishText(); apply(history.redo(), shapes); };
  const removeSelected = () => { if (current()) commit(shapes.filter((s) => s.id !== selected)); };

  // --- text ----------------------------------------------------------------

  function editText(shape: Shape) {
    selected = null;
    const [x, y] = shape.pts[0];
    const pane = view.paneAt(y);
    const input = document.createElement('textarea');
    input.className = 'text-input';
    input.rows = 1;
    input.value = shape.text ?? '';
    input.style.left = `${x * view.zoom}px`;
    input.style.top = `${(y - pane.y0) * view.zoom}px`;
    input.style.font = fontOf({ ...shape, scale: (shape.scale ?? 1) * view.zoom });
    input.style.lineHeight = '1.25';
    input.style.color = COLORS[shape.color];
    input.onblur = finishText;
    input.onkeydown = (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') finishText();
    };
    editing = { shape, input };
    pane.el.append(input);
    input.focus();
    view.refresh();
  }

  function finishText() {
    if (!editing) return;
    const { shape, input } = editing;
    editing = null; // before remove(), which fires blur
    const text = input.value.trimEnd();
    input.remove();
    const exists = shapes.some((s) => s.id === shape.id);
    if (!text.trim()) {
      if (exists) commit(shapes.filter((s) => s.id !== shape.id));
    } else if (!exists) {
      commit([...shapes, { ...shape, text }]);
    } else if (text !== shape.text) {
      commit(replace({ ...shape, text }));
    }
    view.refresh();
  }

  // --- pointer -------------------------------------------------------------

  function startDrag(e: PointerEvent) {
    if (e.button !== 0 || !(e.target as Element).closest('.pane') || e.target === editing?.input) return;
    if (editing) {
      finishText();
      if (prefs.tool === 'text') return;
    }
    e.preventDefault();
    (document.activeElement as HTMLElement | null)?.blur();
    const start = view.toPage(e);
    const before = shapes;
    let move: (p: Point, e: PointerEvent) => void;

    if (prefs.tool === 'text') {
      const hit = hitShape(shapes, start, 2 / view.zoom);
      if (hit?.type === 'text') editText(hit);
      else editText(newShape('text', [start]));
      return;
    }

    if (prefs.tool === 'eraser') {
      move = (p) => {
        const hit = hitShape(shapes, p, 4 / view.zoom);
        if (hit) show(shapes.filter((s) => s !== hit));
      };
      move(start, e);
    } else if (prefs.tool === 'select') {
      const active = current();
      const grip = active
        ? handles(active).findIndex(([x, y]) => Math.hypot(x - start[0], y - start[1]) < 10 / view.zoom)
        : -1;
      if (active && grip >= 0) {
        const box: Box = bounds(active);
        move = (p) => show(replace(resizeShape(active, box, grip, p)));
      } else {
        const hit = hitShape(shapes, start, 5 / view.zoom);
        selected = hit?.id ?? null;
        syncControls();
        view.refresh();
        if (!hit) return;
        move = (p) => show(replace(moveShape(hit, p[0] - start[0], p[1] - start[1])));
      }
    } else {
      selected = null;
      let shape = newShape(prefs.tool, [start]);
      const freehand = shape.type === 'pen' || shape.type === 'marker' || shape.brush;
      if (freehand) show([...before, shape]);
      move = (p, ev) => {
        // Always a new object: painted effects are cached per shape.
        shape = { ...shape, pts: freehand ? [...shape.pts, p] : [start, ev.shiftKey ? constrain(shape.type, start, p) : p] };
        show([...before, shape]);
      };
    }

    const stop = new AbortController();
    const finish = (keep: boolean) => {
      stop.abort();
      if (!keep) return show(before);
      if (shapes === before) return;
      const last = shapes.at(-1)!;
      const [x0, y0, x1, y1] = bounds(last);
      const isNew = !before.some((s) => s.id === last.id) && shapes.length > before.length;
      // A click without a drag leaves a dot for brushes, but nothing for boxes and lines.
      if (isNew && Math.hypot(x1 - x0, y1 - y0) < 3 && !(last.type === 'pen' || last.type === 'marker' || last.brush)) {
        return show(before);
      }
      commit(shapes, before);
    };
    const { signal } = stop;
    window.addEventListener('pointermove', (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      for (const c of ev.getCoalescedEvents?.().length ? ev.getCoalescedEvents() : [ev]) move(view.toPage(c), ev);
    }, { signal });
    window.addEventListener('pointerup', (ev) => { if (ev.pointerId === e.pointerId) finish(true); }, { signal });
    window.addEventListener('pointercancel', () => finish(false), { signal });
    window.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Escape') return;
      ev.stopImmediatePropagation();
      finish(false);
    }, { signal, capture: true });
  }

  function newShape(type: ShapeType, pts: Point[]): Shape {
    const shape: Shape = { id: crypto.randomUUID(), type, pts, color: prefs.color, size: prefs.size };
    if (isEffect(shape)) shape.brush = prefs.brush;
    return shape;
  }

  /** With Shift held: squares, circles, and lines at 45° steps. */
  function constrain(type: ShapeType, [ax, ay]: Point, [x, y]: Point): Point {
    if (type === 'line' || type === 'arrow') {
      const angle = Math.round(Math.atan2(y - ay, x - ax) / (Math.PI / 4)) * (Math.PI / 4);
      const length = Math.hypot(x - ax, y - ay);
      return [ax + Math.cos(angle) * length, ay + Math.sin(angle) * length];
    }
    const side = Math.max(Math.abs(x - ax), Math.abs(y - ay));
    return [ax + side * (Math.sign(x - ax) || 1), ay + side * (Math.sign(y - ay) || 1)];
  }

  $('series').addEventListener('pointerdown', startDrag);
  $('series').addEventListener('dblclick', (e) => {
    if (prefs.tool !== 'select' || !(e.target as Element).closest('.pane')) return;
    const hit = hitShape(shapes, view.toPage(e), 5 / view.zoom);
    if (hit?.type === 'text') editText(hit);
  });

  window.addEventListener('keydown', (e) => {
    if (editing || (e.target as Element).matches?.('input, select')) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && selected) {
      e.preventDefault();
      removeSelected();
    } else if (e.key === 'Escape' && selected) {
      selected = null;
      syncControls();
      view.refresh();
    }
  });

  // --- toolbar -------------------------------------------------------------

  $('tools').innerHTML = TOOLS.map(([tool, name, path]) =>
    `<button data-tool="${tool}" title="${name}" aria-label="${name}"><svg viewBox="0 0 24 24"><path d="${path}"/></svg></button>`).join('');
  $('colors').innerHTML = COLORS.map((c, i) =>
    `<button data-color="${i}" style="--c:${c}" aria-label="Color ${c}"></button>`).join('');

  function syncControls() {
    const shape = current();
    const type = shape?.type ?? prefs.tool;
    const effect = type === 'blur' || type === 'mosaic';
    document.body.dataset.tool = prefs.tool;
    for (const b of buttons('tools')) b.ariaPressed = String(b.dataset.tool === prefs.tool);
    for (const b of buttons('colors')) b.ariaPressed = String(Number(b.dataset.color) === (shape?.color ?? prefs.color));
    for (const b of buttons('sizes')) b.ariaPressed = String(Number(b.dataset.size) === (shape?.size ?? prefs.size));
    for (const b of buttons('brush')) b.ariaPressed = String((b.dataset.brush === '1') === prefs.brush);
    $('options').hidden = type === 'select' || type === 'eraser';
    $('colors').hidden = effect;
    $('brush').hidden = !effect || !!shape;
    $<HTMLButtonElement>('undo').disabled = !history.canUndo;
    $<HTMLButtonElement>('redo').disabled = !history.canRedo;
    $<HTMLButtonElement>('delete').disabled = !shape;
  }

  function choose(change: Partial<typeof prefs>, shapeChange?: Partial<Shape>) {
    finishText();
    Object.assign(prefs, change);
    const shape = current();
    if (change.tool) selected = null;
    else if (shape && shapeChange) commit(replace({ ...shape, ...shapeChange }));
    savePrefs();
    syncControls();
    view.refresh();
  }
  for (const b of buttons('tools')) b.onclick = () => choose({ tool: b.dataset.tool as Tool });
  for (const b of buttons('brush')) b.onclick = () => choose({ brush: b.dataset.brush === '1' });
  for (const b of buttons('colors')) {
    const color = Number(b.dataset.color);
    b.onclick = () => choose({ color }, { color });
  }
  for (const b of buttons('sizes')) {
    const size = Number(b.dataset.size);
    b.onclick = () => choose({ size }, { size });
  }
  $('undo').onclick = undo;
  $('redo').onclick = redo;
  $('delete').onclick = removeSelected;

  // --- splitting and zoom --------------------------------------------------

  const probe = new OffscreenCanvas(400, 1);
  async function findCut(from: number, to: number) {
    probe.height = to - from;
    const ctx = probe.getContext('2d', { willReadFrequently: true })!;
    ctx.setTransform(probe.width / page.width, 0, 0, 1, 0, -from);
    await page.draw(ctx, from, to);
    const row = blankRow(ctx.getImageData(0, 0, probe.width, probe.height).data, probe.width, probe.height);
    return row === null ? null : from + row;
  }

  function zoomValue() {
    if (prefs.zoom !== 'fit') return Number(prefs.zoom);
    return Math.min(1, ($('series').clientWidth - 48) / page.width);
  }

  let run = 0;
  async function resplit() {
    const mine = ++run;
    finishText();
    const max = prefs.split === 'custom' ? prefs.custom : Number(prefs.split) * shot.screen;
    const slices = await slicePage(page.height, max, findCut);
    if (mine !== run) return; // a newer choice won
    copied.clear();
    view.layout(slices, zoomValue());
    const button = $<HTMLButtonElement>('download');
    button.textContent = slices.length === 1 ? 'Download image' : `Download all ${slices.length}`;
    button.disabled = false;
  }

  function rezoom() {
    finishText();
    const main = document.scrollingElement!;
    const place = main.scrollTop / main.scrollHeight;
    view.layout(view.slices, zoomValue());
    for (const i of copied) view.setCopied(i, true);
    main.scrollTop = place * main.scrollHeight;
  }

  const split = $<HTMLSelectElement>('split');
  const custom = $<HTMLInputElement>('custom');
  const zoom = $<HTMLSelectElement>('zoom');
  const format = $<HTMLSelectElement>('format');
  split.value = prefs.split;
  custom.value = String(prefs.custom);
  zoom.value = prefs.zoom;
  format.value = prefs.format;
  $('custom-label').hidden = prefs.split !== 'custom';
  split.onchange = () => {
    prefs.split = split.value;
    $('custom-label').hidden = prefs.split !== 'custom';
    savePrefs();
    resplit();
  };
  custom.onchange = () => {
    prefs.custom = Math.max(200, Math.min(20000, Math.round(custom.valueAsNumber) || 2000));
    custom.value = String(prefs.custom);
    savePrefs();
    resplit();
  };
  zoom.onchange = () => { prefs.zoom = zoom.value; savePrefs(); rezoom(); };
  format.onchange = () => { prefs.format = format.value; savePrefs(); };
  let width = innerWidth;
  window.addEventListener('resize', () => {
    if (innerWidth === width) return;
    width = innerWidth;
    if (prefs.zoom === 'fit') rezoom();
  });

  // --- right-click menu ----------------------------------------------------

  const menu = $('menu');
  let menuIndex = 0;

  function openMenu(index: number, e: MouseEvent) {
    if (e.target === editing?.input) return; // keep Chrome's menu for text: paste, spelling
    e.preventDefault();
    menuIndex = index;
    menu.hidden = false;
    menu.style.left = `${Math.min(e.clientX, innerWidth - menu.offsetWidth - 8)}px`;
    menu.style.top = `${Math.min(e.clientY, innerHeight - menu.offsetHeight - 8)}px`;
    menu.focus({ preventScroll: true });
  }
  const closeMenu = () => { menu.hidden = true; };
  for (const b of buttons('menu')) {
    b.onpointerenter = () => b.focus({ preventScroll: true });
    b.onpointerleave = () => menu.focus({ preventScroll: true });
  }
  $('menu-copy').onclick = () => { closeMenu(); copySlice(menuIndex); };
  $('menu-save').onclick = () => { closeMenu(); download([menuIndex]); };
  // Capture phase, so the click or key that closes the menu does not also draw or deselect.
  window.addEventListener('pointerdown', (e) => {
    if (menu.hidden || menu.contains(e.target as Node)) return;
    closeMenu();
    if (e.button === 0 && (e.target as Element).closest('.pane')) e.stopImmediatePropagation();
  }, { capture: true });
  window.addEventListener('keydown', (e) => {
    if (menu.hidden || e.key !== 'Escape') return;
    closeMenu();
    e.stopImmediatePropagation();
  }, { capture: true });
  window.addEventListener('scroll', closeMenu, { passive: true });
  window.addEventListener('blur', closeMenu);

  // --- copy and download ---------------------------------------------------

  const shrunkNote = 'The image was scaled down to fit Chrome’s size limit. Split the page to keep full detail.';

  async function copySlice(index: number) {
    finishText();
    const sliced = view.slices;
    try {
      const work = renderSlice(page, shapes, sliced[index]);
      // Chrome's clipboard only takes PNG. Passing the promise keeps the click's permission alive.
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': work.then((r) => r.blob) })]);
      if (view.slices !== sliced) return;
      copied.add(index);
      view.setCopied(index, true);
      const done = sliced.length === 1 ? 'Copied the whole page' : `Copied ${index + 1} of ${sliced.length}`;
      toast((await work).shrunk ? shrunkNote : done);
    } catch (err) {
      console.error(err);
      toast(`Could not copy: ${(err as Error).message}`);
    }
  }

  async function download(indexes: number[]) {
    finishText();
    const [slices, drawn, ext] = [view.slices, shapes, prefs.format];
    const digits = Math.max(2, String(slices.length).length);
    const button = $<HTMLButtonElement>('download');
    const label = button.textContent;
    button.disabled = true;
    let shrunk = false;
    try {
      for (const [n, i] of indexes.entries()) {
        if (indexes.length > 1) button.textContent = `Saving ${n + 1} of ${indexes.length}…`;
        const image = await renderSlice(page, drawn, slices[i], ext === 'jpg' ? 'image/jpeg' : 'image/png');
        shrunk ||= image.shrunk;
        const url = URL.createObjectURL(image.blob);
        const name = slices.length === 1 ? `${folder}.${ext}` : `${folder}/${String(i + 1).padStart(digits, '0')}.${ext}`;
        await chrome.downloads.download({ url, filename: `SnapThisPage/${name}`, saveAs: false });
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }
      const where = slices.length === 1 ? 'SnapThisPage' : `SnapThisPage/${folder}`;
      toast(shrunk ? shrunkNote : `Saved to Downloads/${where}`);
    } catch (err) {
      console.error(err);
      toast(`Could not download: ${(err as Error).message}`);
    } finally {
      button.disabled = false;
      button.textContent = label;
    }
  }
  $('download').onclick = () => download([...view.slices.keys()]);

  $('dock').hidden = false;
  syncControls();
  await resplit();
}
