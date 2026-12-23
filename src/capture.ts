// All coordinates here are DIPs (CSS px × browser zoom), so image pixels are
// always exactly DIP × devicePixelRatio, whatever the page zoom is.
import { pageMeasure, pagePrepare, pageRestore, pageStitchStart, pageStitchStep } from './page-scripts.ts';
import type { Capture, Tile } from './types.ts';

type Progress = (percent: number) => void;

const TILE = 2000; // DIPs. Keeps each image well under the 16384px GPU texture limit at 2-3x.
const MAX_HEIGHT = 100_000; // endless feeds have to stop somewhere

export async function captureTab(
  tab: chrome.tabs.Tab,
  onProgress: Progress = () => {},
): Promise<Capture & { title: string; url: string }> {
  if (/^(chrome|edge|brave|about|devtools|view-source|chrome-extension):/.test(tab.url || '') ||
      /^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)/.test(tab.url || '')) {
    throw new Error('Chrome does not let extensions capture its own pages or the Web Store.');
  }
  const zoom = await chrome.tabs.getZoom(tab.id!);
  let image: Capture;
  try {
    image = await captureFast(tab.id!, zoom, onProgress);
  } catch (err) {
    // Typical causes: another extension's iframe in the page, or a policy blocking the debugger.
    console.warn('Fast capture failed, scrolling instead:', (err as Error).message);
    image = await captureByScrolling(tab, zoom, onProgress);
  }
  return { title: tab.title || 'page', url: tab.url || '', ...image };
}

/** Renders off-screen parts of the page straight through the DevTools protocol. */
async function captureFast(tabId: number, zoom: number, onProgress: Progress): Promise<Capture> {
  const target = { tabId };
  // Protocol replies are untyped here; each caller picks out the fields it needs.
  const send = (method: string, params?: object) =>
    chrome.debugger.sendCommand(target, method, params as Record<string, unknown>) as Promise<any>;
  const evaluate = async <A extends unknown[], R>(fn: (...args: A) => R, ...args: A): Promise<Awaited<R>> => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', {
      expression: `(${fn})(...${JSON.stringify(args)})`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  };

  await chrome.debugger.attach(target, '1.3');
  let prepared = false;
  try {
    // Chrome's "is debugging this browser" bar slides in and shrinks the page.
    // Pinning the viewport stops that from reflowing the page mid-capture.
    const view = await evaluate(pageMeasure);
    const width = Math.round(view.width * zoom);
    const screen = Math.round(view.height * zoom);
    const pin = (height: number) => send('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: 0, mobile: false,
    });
    await pin(screen);
    prepared = true;
    const { innerExtra } = await evaluate(pagePrepare, MAX_HEIGHT / zoom);
    if (innerExtra) {
      // App-style page that scrolls inside a panel: give it a viewport tall enough to need no scrolling.
      await pin(Math.min(MAX_HEIGHT, screen + Math.ceil(innerExtra * zoom)));
      await evaluate(pagePrepare, 0);
    }

    const { cssContentSize } = await send('Page.getLayoutMetrics');
    const height = Math.min(MAX_HEIGHT, Math.max(1, Math.floor(cssContentSize.height * zoom)));
    const tiles: Tile[] = [];
    for (let y = 0; y < height; y += TILE) {
      const h = Math.min(TILE, height - y);
      const { data } = await send('Page.captureScreenshot', {
        format: 'png',
        optimizeForSpeed: true,
        captureBeyondViewport: true,
        clip: { x: 0, y, width, height: h, scale: 1 },
      });
      tiles.push({ y, h, blob: await (await fetch(`data:image/png;base64,${data}`)).blob() });
      onProgress(Math.round(((y + h) / height) * 100));
    }
    return { width, height, screen, tiles, pixelScale: view.dpr / zoom, method: 'fast' };
  } finally {
    await send('Emulation.clearDeviceMetricsOverride').catch(() => {});
    if (prepared) await evaluate(pageRestore).catch(() => {});
    await chrome.debugger.detach(target).catch(() => {});
  }
}

/** Fallback: scroll and shoot. Chrome allows only 2 of these captures per second. */
async function captureByScrolling(tab: chrome.tabs.Tab, zoom: number, onProgress: Progress): Promise<Capture> {
  const run = async <A extends unknown[], R>(func: (...args: A) => R, ...args: A): Promise<Awaited<R>> => {
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id! }, func, args });
    return result as Awaited<R>;
  };
  let view: ReturnType<typeof pageMeasure>;
  try {
    view = await run(pageMeasure);
  } catch {
    throw new Error('Chrome does not allow capturing this page.');
  }
  try {
    await run(pagePrepare, MAX_HEIGHT / zoom);
    const total = Math.min(MAX_HEIGHT / zoom, await run(pageStitchStart));
    const tiles: Tile[] = [];
    let last = 0;
    for (let y = 0; ; y += view.height) {
      const at = await run(pageStitchStep, y);
      await new Promise((r) => setTimeout(r, Math.max(0, last + 510 - Date.now())));
      last = Date.now();
      const url = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
      tiles.push({ y: at * zoom, h: view.height * zoom, blob: await (await fetch(url)).blob() });
      onProgress(Math.min(100, Math.round(((at + view.height) / total) * 100)));
      if (y + view.height >= total) break;
    }
    return {
      width: Math.round(view.width * zoom),
      height: Math.floor(Math.max(view.height, total) * zoom),
      screen: Math.round(view.height * zoom),
      tiles,
      pixelScale: view.dpr / zoom,
      method: 'scroll',
    };
  } finally {
    await run(pageRestore).catch(() => {});
  }
}
