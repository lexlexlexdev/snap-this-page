import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { blankRow, fitCanvas, folderName, safeName, slicePage } from '../src/slices.ts';
import { History, hitShape, moveShape, resizeShape } from '../src/shapes.ts';
import type { Point, Shape, ShapeType } from '../src/types.ts';

test('slices cover the page with no gaps, none above the limit, no slivers', async () => {
  for (const height of [1, 999, 1000, 1001, 1399, 1401, 2050, 30918]) {
    const s = await slicePage(height, 1000);
    assert.equal(s[0].y0, 0);
    assert.equal(s.at(-1)!.y1, height);
    s.forEach((x, i) => {
      if (i) assert.equal(x.y0, s[i - 1].y1);
      assert.ok(x.y1 - x.y0 <= 1000);
      if (s.length > 1) assert.ok(x.y1 - x.y0 >= 300, `${height}: ${x.y1 - x.y0}`);
    });
  }
});

test('no limit means one slice', async () => {
  assert.deepEqual(await slicePage(5000, 0), [{ y0: 0, y1: 5000 }]);
});

test('uses the suggested cut', async () => {
  const s = await slicePage(3000, 1000, async (from) => from + 10);
  assert.equal(s[0].y1, 760);
});

test('blankRow finds the gap between lines of text, even next to a vertical border', () => {
  const w = 10, rows = 40, data = new Uint8ClampedArray(w * rows * 4).fill(255);
  for (let r = 0; r < rows; r++) {
    data[r * w * 4] = 0; // border
    if (r < 15 || r > 24) data[r * w * 4 + 16] = r % 2 ? 0 : 255; // text
  }
  const cut = blankRow(data, w, rows)!;
  assert.ok(cut >= 15 && cut <= 24, String(cut));
  for (let r = 0; r < rows; r++) data[r * w * 4 + 16] = r % 2 ? 0 : 255;
  assert.equal(blankRow(data, w, rows), null);
});

test('file names are safe for chrome.downloads', () => {
  assert.equal(safeName('../a/b: "c"? | d.'), 'a b c d');
  assert.equal(safeName('...'), 'page');
  assert.match(folderName({ title: 'Hi', createdAt: 0 }), /^Hi \d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d$/);
});

test('fitCanvas only shrinks oversized images', () => {
  assert.equal(fitCanvas(2400, 60000), 1);
  assert.ok(200000 * fitCanvas(2400, 200000) <= 65000);
});

const shape = (type: ShapeType, pts: Point[], extra: Partial<Shape> = {}): Shape =>
  ({ id: type + pts, type, pts, color: 0, size: 0, ...extra });

test('hit testing prefers what is drawn over what surrounds it', () => {
  const box = shape('rect', [[0, 0], [100, 100]]);
  const line = shape('line', [[20, 50], [80, 50]]);
  assert.equal(hitShape([line, box], [50, 50], 4), line);
  assert.equal(hitShape([line, box], [50, 20], 4), box);
  assert.equal(hitShape([line, box], [150, 20], 4), undefined);
});

test('moving and resizing map every point', () => {
  const pen = shape('pen', [[0, 0], [5, 10], [10, 20]]);
  assert.deepEqual(moveShape(pen, 1, 2).pts, [[1, 2], [6, 12], [11, 22]]);
  assert.deepEqual(resizeShape(pen, [0, 0, 10, 20], 2, [20, 40]).pts, [[0, 0], [10, 20], [20, 40]]);
  const line = shape('line', [[0, 0], [10, 10]]);
  assert.deepEqual(resizeShape(line, [0, 0, 10, 10], 1, [3, 4]).pts, [[0, 0], [3, 4]]);
});

test('history undoes, redoes, and drops redo after a new edit', () => {
  const a = [shape('pen', [[0, 0]])], b = [...a, shape('pen', [[1, 1]])];
  const h = new History([]);
  h.push(a); h.push(b);
  assert.equal(h.undo(), a);
  assert.equal(h.redo(), b);
  h.undo(); h.push([]);
  assert.equal(h.canRedo, false);
});
