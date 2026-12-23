// Each function is serialised and run inside the captured page, so none of them
// may refer to anything outside its own body (types are fine, they disappear).

declare global {
  interface Window {
    __snapThisPage?: {
      x: number;
      y: number;
      inner: { el: Element; top: number } | null;
      undo: (() => void)[];
    };
  }
}

export function pageMeasure() {
  return { width: innerWidth, height: innerHeight, dpr: devicePixelRatio };
}

/** Wakes up lazy content by sweeping through the page, then parks it at the top. */
export async function pagePrepare(maxHeight: number) {
  const root = document.scrollingElement || document.documentElement;
  const state = (window.__snapThisPage ??= { x: scrollX, y: scrollY, inner: null, undo: [] });
  // Resolves once a frame has been drawn: the timeout inside rAF runs after layout
  // and observers. rAF stops in covered windows, hence the limit; it is generous
  // because moving on before a slow frame is drawn would skip lazy content.
  const frame = () => new Promise<unknown>((r) => {
    requestAnimationFrame(() => setTimeout(r, 0));
    setTimeout(r, 250);
  });
  const wait = (ms: number) => new Promise<unknown>((r) => setTimeout(r, ms));

  let el: Element = state.inner?.el ?? root;
  if (el === root && root.scrollHeight - innerHeight < 100) {
    let best = innerWidth * innerHeight * 0.3;
    for (const node of document.querySelectorAll('body *')) {
      if (node.scrollHeight - node.clientHeight < 100) continue;
      const area = node.clientWidth * node.clientHeight;
      if (area > best && /auto|scroll|overlay/.test(getComputedStyle(node).overflowY)) {
        best = area;
        el = node;
      }
    }
    if (el !== root) state.inner = { el, top: el.scrollTop };
  }

  const go = (top: number) => el.scrollTo({ top, left: 0, behavior: 'instant' });
  if (maxHeight) {
    for (const img of document.querySelectorAll<HTMLImageElement>('img[loading=lazy]')) img.loading = 'eager';
    // Only the height known up front: chasing an endless feed would never finish.
    const end = Math.min(el.scrollHeight, maxHeight);
    const step = Math.max(el.clientHeight, end / 120);
    for (let y = step; y < end; y += step) {
      go(y);
      await frame();
    }
  }
  go(0);
  if (el !== root) root.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  await frame();

  const pending = [...document.images].filter((i) => !i.complete && i.getClientRects().length);
  await Promise.race([
    Promise.all(pending.map((i) => new Promise((r) => {
      i.addEventListener('load', r, { once: true });
      i.addEventListener('error', r, { once: true });
    }))),
    wait(2000),
  ]);
  await wait(100);
  // Jump reveal-on-scroll effects to their end. Infinite animations throw, and stay as they are.
  for (const a of document.getAnimations()) {
    try { a.finish(); } catch {}
  }
  await frame();
  return { innerExtra: el === root ? 0 : el.scrollHeight - el.clientHeight };
}

export function pageRestore() {
  const state = window.__snapThisPage;
  if (!state) return;
  for (const undo of state.undo.reverse()) undo();
  if (state.inner) state.inner.el.scrollTo({ top: state.inner.top, behavior: 'instant' });
  scrollTo({ left: state.x, top: state.y, behavior: 'instant' });
  delete window.__snapThisPage;
}
