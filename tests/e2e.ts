// Drives the real extension in Chromium. First time: bunx playwright install --no-shell chromium
// Runs one scenario when named (node tests/e2e.ts zoom), else all of them side by side.
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { chromium, type Page } from 'playwright';

const SCENARIOS = ['long', 'redact', 'zoom', 'app', 'short', 'fallback'];
const scenario = process.argv[2];
if (!scenario) {
  const codes = await Promise.all(SCENARIOS.map((name) => new Promise<number | null>((done) => {
    spawn(process.execPath, [import.meta.filename, name], { stdio: 'inherit' }).on('exit', done);
  })));
  process.exit(codes.every((c) => c === 0) ? 0 : 1);
}
assert.ok(SCENARIOS.includes(scenario), `unknown scenario ${scenario}`);
const out = new URL(`./output/${scenario}/`, import.meta.url).pathname;
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
// The test cannot click the toolbar icon, which is what grants activeTab, so
// this copy asks for host access instead. Only the scrolling fallback needs it.
await cp('dist', `${out}ext`, { recursive: true });
const manifest = JSON.parse(await readFile(`${out}ext/manifest.json`, 'utf8'));
await writeFile(`${out}ext/manifest.json`, JSON.stringify({ ...manifest, host_permissions: ['<all_urls>'] }));

const rows = (n: number) => Array.from({ length: n }, (_, i) =>
  `<div class=row style="background:hsl(${i * 7 % 360} 70% 80%)">row ${i}</div>`).join('');
const css = `<style>*{box-sizing:border-box}body{margin:0;font:30px sans-serif}
  .row{height:200px;padding:20px;border-bottom:4px solid #000}
  header{position:fixed;inset:0 0 auto;height:60px;background:#d22;color:#fff}
  .hero{height:100vh;background:#08f}</style>`;
const lazy = `<script>const o=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting)e.target.dataset.seen=1}));
  document.querySelectorAll('.row').forEach(r=>o.observe(r))</script>`;
const pages: Record<string, string> = {
  '/long': `<title>Long: page / 1</title>${css}<header>head</header><div class=hero></div>${rows(150)}${lazy}`,
  '/short': `<title>Short</title>${css}<div style="height:300px;background:#0a0"></div>`,
  '/app': `<title>App</title>${css}<div style="display:flex;height:100vh"><nav style="width:200px;background:#333"></nav>
    <div id=pane style="flex:1;overflow:auto">${rows(30)}</div></div>`,
};
pages['/text'] = `<title>Text</title><body style="margin:0;font:16px/24px sans-serif">${
  Array.from({ length: 200 }, (_, i) => `<div>Line ${i} secret 4929 1234 5678 ${'lorem ipsum '.repeat(8)}</div>`).join('')}`;
const server = createServer((req, res) => {
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(`<!doctype html>${pages[req.url!] ?? ''}`);
}).listen(0);
const origin = `http://localhost:${(server.address() as { port: number }).port}`;

const context = await chromium.launchPersistentContext(`${out}profile`, {
  channel: 'chromium',
  headless: !process.env.HEADED,
  viewport: null,
  acceptDownloads: true,
  permissions: ['clipboard-read', 'clipboard-write'],
  args: [`--disable-extensions-except=${out}ext`, `--load-extension=${out}ext`, '--force-device-scale-factor=2', '--window-size=1280,900'],
});
const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');

async function snap(path: string, before?: (p: Page) => Promise<unknown>, zoom = 1) {
  const page = await context.newPage();
  await page.goto(origin + path);
  await page.bringToFront();
  await worker.evaluate(async ([url, z]) => {
    const [tab] = await chrome.tabs.query({ url: url as string });
    await chrome.tabs.setZoom(tab.id!, z as number);
  }, [origin + path, zoom]);
  await before?.(page);
  const opened = context.waitForEvent('page');
  await worker.evaluate(async (url) => {
    const [tab] = await chrome.tabs.query({ url });
    await (globalThis as any).snap(tab);
  }, origin + path);
  const editor = await opened;
  editor.on('pageerror', (e) => { console.error('EDITOR ERROR', e); process.exitCode = 1; });
  await editor.locator('.pane canvas').first().waitFor();
  await editor.locator('#download:enabled').waitFor();
  await editor.waitForTimeout(500);
  return { page, editor };
}

/** Colour at page units (x, y) of the stored, unedited capture. */
const pixel = (editor: Page, x: number, y: number) => editor.evaluate(async ([px, py]) => {
  const db = await new Promise<IDBDatabase>((r) => { const q = indexedDB.open('snap-this-page'); q.onsuccess = () => r(q.result); });
  const id = new URLSearchParams(location.search).get('id')!;
  const shot = await new Promise<any>((r) => { const q = db.transaction('shots').objectStore('shots').get(id); q.onsuccess = () => r(q.result); });
  db.close();
  const y0 = py < 0 ? shot.height + py : py;
  const tile = shot.tiles.findLast((t: any) => t.y <= y0 && t.y + t.h > y0);
  const c = new OffscreenCanvas(1, 1).getContext('2d')!;
  const bmp = await createImageBitmap(tile.blob);
  c.drawImage(bmp, -px * shot.pixelScale, -(y0 - tile.y) * shot.pixelScale);
  return { rgb: [...c.getImageData(0, 0, 1, 1).data].slice(0, 3).join(), w: shot.width, h: shot.height,
    imageWidth: bmp.width, scale: shot.pixelScale, screen: shot.screen, ms: shot.tookMs, method: shot.method };
}, [x, y]);
const near = (a: string, b: number[]) => a.split(',').every((v, i) => Math.abs(Number(v) - b[i]) < 12);
const HEAD = [221, 34, 34];
const HERO = [0, 136, 255];

// --- long page ---
if (scenario === 'long') {
  const { page, editor } = await snap('/long', (p) => p.evaluate(() => scrollTo(0, 5000)));
  const top = await pixel(editor, 600, 10);
  console.log('long', top);
  assert.equal(top.method, 'fast');
  assert.equal(top.h, 30000 + top.screen);
  assert.equal(top.imageWidth, top.w * 2);
  assert.ok(near(top.rgb, HEAD));
  assert.ok(near((await pixel(editor, 600, top.screen - 5)).rgb, HERO), 'hero keeps its height');
  assert.ok(near((await pixel(editor, 600, -2)).rgb, [0, 0, 0]), 'bottom border is last');
  assert.ok(!near((await pixel(editor, 600, 2010)).rgb, HEAD), 'header is not repeated');
  assert.equal(await page.evaluate(() => scrollY), 5000, 'scroll position restored');
  assert.equal(await page.evaluate(() => document.querySelectorAll('.row:not([data-seen])').length), 0, 'lazy content woken');

  assert.equal(await editor.locator('.card').count(), 1, 'whole page by default');

  // Right-clicking the last part of a long page still copies all of it.
  await editor.evaluate(() => scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }));
  await editor.waitForTimeout(300);
  await editor.mouse.click(600, 300, { button: 'right' });
  const lit = () => editor.locator('#menu button').evaluateAll((all) => all
    .filter((b) => getComputedStyle(b).backgroundColor !== getComputedStyle(b.parentElement!).backgroundColor && getComputedStyle(b).backgroundColor !== 'rgba(0, 0, 0, 0)')
    .map((b) => b.id));
  await editor.mouse.move(300, 400);
  assert.deepEqual(await lit(), [], 'nothing highlighted at first');
  await editor.hover('#menu-copy');
  assert.deepEqual(await lit(), ['menu-copy']);
  await editor.hover('#menu-save');
  assert.deepEqual(await lit(), ['menu-save'], 'only the hovered item is highlighted');
  await editor.screenshot({ path: `${out}menu.png` });
  await editor.click('#menu-copy');
  await editor.locator('.card button.done').waitFor();
  assert.deepEqual(await editor.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    const bmp = await createImageBitmap(await item.getType('image/png'));
    return [bmp.width, bmp.height];
  }), [top.w * 2, top.h * 2], 'right-click copies the whole page');
  await editor.mouse.click(600, 300, { button: 'right' });
  await editor.mouse.click(300, 400);
  assert.ok(await editor.locator('#menu').isHidden(), 'clicking away closes the menu');
  assert.ok(await editor.locator('#undo').isDisabled(), 'and draws nothing');
  await editor.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  await editor.selectOption('#split', '2');
  await editor.locator('.card').nth(10).waitFor();
  const cards = await editor.locator('.card').count();
  assert.ok(cards > 10);
  await editor.screenshot({ path: `${out}editor.png` });

  // draw with every tool
  const box = (await editor.locator('.pane').first().boundingBox())!;
  const drag = async (tool: string, a: number[], b: number[], opts = '') => {
    await editor.click(`#tools [data-tool=${tool}]`);
    if (opts) await editor.click(opts);
    await editor.mouse.move(box.x + a[0], box.y + a[1]);
    await editor.mouse.down();
    await editor.mouse.move(box.x + (a[0] + b[0]) / 2, box.y + (a[1] + b[1]) / 2 + 10, { steps: 5 });
    await editor.mouse.move(box.x + b[0], box.y + b[1], { steps: 5 });
    await editor.mouse.up();
  };
  const saved = () => editor.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((r) => { const q = indexedDB.open('snap-this-page'); q.onsuccess = () => r(q.result); });
    const v = await new Promise<any>((r) => { const q = db.transaction('edits').objectStore('edits').get(new URLSearchParams(location.search).get('id')!); q.onsuccess = () => r(q.result ?? []); });
    db.close();
    return v as { type: string; pts: number[][]; text?: string }[];
  });
  await drag('pen', [50, 100], [250, 160]);
  await drag('marker', [50, 200], [250, 200]);
  await drag('arrow', [300, 100], [450, 180]);
  await drag('line', [300, 200], [450, 230]);
  await drag('rect', [500, 100], [650, 200]);
  await drag('ellipse', [700, 100], [850, 200]);
  await drag('blur', [0, 5], [100, 50], '[data-brush="0"]');
  await drag('mosaic', [110, 30], [300, 40], '[data-brush="1"]');
  await editor.click('#tools [data-tool=text]');
  await editor.mouse.click(box.x + 60, box.y + 260);
  await editor.keyboard.type('Hello text');
  await editor.keyboard.press('Escape');
  await editor.waitForTimeout(200);
  assert.deepEqual((await saved()).map((s) => s.type),
    ['pen', 'marker', 'arrow', 'line', 'rect', 'ellipse', 'blur', 'mosaic', 'text']);

  // move, undo, redo, delete, undo
  const x0 = (await saved())[4].pts[0][0];
  await drag('select', [500, 150], [540, 150]);
  await editor.waitForTimeout(100);
  assert.ok(Math.abs((await saved())[4].pts[0][0] - x0 - 40) < 3, 'moved');
  await editor.screenshot({ path: `${out}drawn.png` });
  await editor.keyboard.press('Meta+z');
  await editor.waitForTimeout(100);
  assert.ok(Math.abs((await saved())[4].pts[0][0] - x0) < 1, 'undone');
  await editor.click('#redo');
  await editor.mouse.click(box.x + 540, box.y + 150);
  await editor.keyboard.press('Delete');
  await editor.waitForTimeout(100);
  assert.equal((await saved()).length, 8, 'deleted');
  await editor.click('#undo');
  await drag('eraser', [375, 205], [375, 225]);
  await editor.waitForTimeout(100);
  assert.equal((await saved()).length, 8, 'erased');

  // copy
  await editor.locator('.card button', { hasText: 'Copy' }).first().click();
  await editor.locator('.card button.done').waitFor();
  const clip = await editor.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    const bmp = await createImageBitmap(await item.getType('image/png'));
    return [bmp.width, bmp.height];
  });
  assert.equal(clip[0], top.w * 2);
  assert.ok(clip[1] <= top.screen * 4);

  // reload keeps drawings
  await editor.reload();
  await editor.locator('#download:enabled').waitFor();
  assert.equal((await saved()).length, 8);

  // download, watching what the extension asks Chrome for
  await editor.evaluate(() => {
    const w = window as any;
    w.asked = [];
    const real = chrome.downloads.download.bind(chrome.downloads);
    (chrome.downloads as any).download = async (o: any) => {
      const blob = await (await fetch(o.url)).blob();
      const bmp = await createImageBitmap(blob);
      const id = await real(o);
      w.asked.push({ name: o.filename, type: blob.type, w: bmp.width, h: bmp.height, id });
    };
  });
  const downloadAll = async (format: string, split: string) => {
    await editor.evaluate(() => { (window as any).asked = []; });
    await editor.selectOption('#format', format);
    await editor.selectOption('#split', split);
    await editor.waitForTimeout(1500);
    const n = await editor.locator('.card').count();
    const t = Date.now();
    await editor.click('#download');
    await editor.waitForFunction((k) => (window as any).asked.length === k, n, { timeout: 60000 });
    console.log(`download ${n} ${format}: ${Date.now() - t}ms`);
    return editor.evaluate(() => (window as any).asked as { name: string; type: string; w: number; h: number }[]);
  };
  const series = await downloadAll('jpg', '2');
  console.log(series[0]);
  assert.match(series[0].name, /^SnapThisPage\/Long page 1 [\d-]+ [\d.]+\/01\.jpg$/);
  assert.equal(series[0].type, 'image/jpeg');
  assert.equal(series.reduce((s, x) => s + x.h, 0), top.h * 2, 'series covers the page exactly');
  const [whole] = await downloadAll('png', '0');
  console.log(whole);
  assert.match(whole.name, /^SnapThisPage\/[^/]+\.png$/);
  assert.equal(whole.h, top.h * 2);
  await editor.waitForTimeout(500);
  const states = await editor.evaluate(async () => (await chrome.downloads.search({})).map((d) => d.state + (d.error ?? '')));
  assert.ok(states.every((s) => s === 'complete'), states.join());

  await editor.close();
  await page.close();
}

// --- blur and mosaic in exported files, across a cut ---
if (scenario === 'redact') {
  const { editor } = await snap('/text');
  await editor.selectOption('#split', '2');
  await editor.locator('.card').nth(2).waitFor();
  const cards = editor.locator('.pages');
  await cards.nth(1).scrollIntoViewIfNeeded();
  await editor.evaluate(() => {
    const top = document.querySelectorAll('.pages')[1].getBoundingClientRect().top;
    scrollBy({ top: top - innerHeight / 2, behavior: 'instant' });
  });
  const a = (await cards.nth(0).boundingBox())!;
  const b = (await cards.nth(1).boundingBox())!;
  const redact = async (tool: string, x: number, brush: 0 | 1) => {
    await editor.click(`#tools [data-tool=${tool}]`);
    await editor.click(`[data-brush="${brush}"]`);
    await editor.mouse.move(a.x + x, a.y + a.height - 100);
    await editor.mouse.down();
    await editor.mouse.move(a.x + x + (brush ? 0 : 150), b.y + 100, { steps: 12 });
    await editor.mouse.up();
  };
  await redact('blur', 20, 0);
  await redact('mosaic', 200, 0);
  await redact('blur', 420, 1);
  await redact('mosaic', 500, 1);
  await editor.waitForTimeout(300);
  await editor.screenshot({ path: `${out}editor.png` });
  const zoom = a.width / 1280;
  // Sharpest step between neighbouring pixels: high for text, low for hidden text.
  const measure = (card: number, bottom: boolean) => editor.evaluate(async ([i, atBottom, z]) => {
    (document.querySelectorAll('.card')[i as number].querySelectorAll('button')[0] as HTMLElement).click();
    while (document.querySelectorAll('.card button.done').length <= (i as number)) await new Promise((r) => setTimeout(r, 50));
    const [item] = await navigator.clipboard.read();
    const bmp = await createImageBitmap(await item.getType('image/png'));
    const c = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d', { willReadFrequently: true })!;
    c.drawImage(bmp, 0, 0);
    const top = atBottom ? bmp.height - 160 : 0;
    const sharp = (x: number, w: number) => {
      const { data } = c.getImageData(Math.round(x / z * 2), top, w * 2, 160);
      let max = 0;
      for (let p = 4; p < data.length; p += 4) if ((p / 4) % (w * 2)) max = Math.max(max, Math.abs(data[p] - data[p - 4]));
      return max;
    };
    return { blur: sharp(30, 130), mosaic: sharp(210, 130), blurBrush: sharp(412, 14), mosaicBrush: sharp(492, 14), plain: sharp(600, 100) };
  }, [card, bottom, zoom] as const);
  for (const m of [await measure(0, true), await measure(1, false)]) {
    console.log('sharpness', m);
    assert.ok(m.plain > 150, 'untouched text stays sharp');
    assert.ok(m.blur < 30 && m.blurBrush < 30, 'blur hides text');
    assert.ok(m.mosaic < 130 && m.mosaicBrush < 130, 'mosaic hides text');
  }
}

// --- browser zoom ---
if (scenario === 'zoom') {
  const { page, editor } = await snap('/long', undefined, 1.25);
  const p = await pixel(editor, 600, 40);
  console.log('zoom 1.25', p);
  assert.equal(p.method, 'fast');
  assert.equal(p.imageWidth, Math.round(p.w * 2));
  assert.ok(near(p.rgb, HEAD));
  assert.ok(near((await pixel(editor, 600, 73)).rgb, HEAD), 'header is 75 units tall at 125%');
  assert.ok(near((await pixel(editor, 600, -3)).rgb, [0, 0, 0]), 'nothing cut off at the bottom');
  await editor.close();
  await page.close();
}

// --- page that scrolls inside a panel ---
if (scenario === 'app') {
  const { page, editor } = await snap('/app', (p) => p.evaluate(() => document.querySelector('#pane')!.scrollTo(0, 700)));
  const p = await pixel(editor, 600, -2);
  console.log('app', p);
  assert.equal(p.h, 6000);
  assert.ok(near(p.rgb, [0, 0, 0]));
  assert.equal(await page.evaluate(() => document.querySelector('#pane')!.scrollTop), 700);
  await editor.close();
  await page.close();
}

// --- short page ---
if (scenario === 'short') {
  const { page, editor } = await snap('/short');
  assert.equal(await editor.locator('.card').count(), 1);
  assert.equal(await editor.locator('#download').textContent(), 'Download image');
  await editor.close();
  await page.close();
}

// --- scrolling fallback when the debugger is refused ---
if (scenario === 'fallback') {
  await worker.evaluate(() => { chrome.debugger.attach = (async () => { throw new Error('refused'); }) as any; });
  pages['/long'] = pages['/long'].replace(rows(150), rows(12));
  const { page, editor } = await snap('/long');
  const p = await pixel(editor, 600, 10);
  console.log('fallback', p);
  assert.equal(p.method, 'scroll');
  assert.equal(p.h, 2400 + p.screen);
  assert.ok(near(p.rgb, HEAD));
  assert.ok(!near((await pixel(editor, 600, p.screen + 10)).rgb, HEAD), 'header hidden after first screen');
  assert.ok(near((await pixel(editor, 600, -2)).rgb, [0, 0, 0]));
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('header')!).visibility), 'visible');
}

await context.close();
server.close();
console.log(`${scenario}: passed`);
