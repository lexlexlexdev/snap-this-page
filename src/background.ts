import { captureTab } from './capture.ts';
import { saveShot } from './db.ts';

const busy = new Set<number>();

const badge = (tabId: number, text: string) => chrome.action.setBadgeText({ tabId, text }).catch(() => {});

async function snap(tab: chrome.tabs.Tab) {
  const tabId = tab.id;
  if (tabId === undefined || busy.has(tabId)) return;
  busy.add(tabId);
  chrome.action.setBadgeBackgroundColor({ color: '#3b5bfd' });
  badge(tabId, '…');
  let query: string;
  try {
    const createdAt = Date.now();
    const capture = await captureTab(tab, (percent) => badge(tabId, `${percent}%`));
    const id = `${createdAt}-${crypto.randomUUID().slice(0, 8)}`;
    await saveShot({ ...capture, id, createdAt, tookMs: Date.now() - createdAt });
    query = `id=${id}`;
  } catch (err) {
    console.error(err);
    query = `error=${encodeURIComponent((err as Error).message)}`;
  } finally {
    busy.delete(tabId);
    badge(tabId, '');
  }
  await chrome.tabs.create({
    url: chrome.runtime.getURL(`editor.html?${query}`),
    index: tab.index + 1,
    windowId: tab.windowId,
    openerTabId: tabId,
  });
}

chrome.action.onClicked.addListener(snap);
Object.assign(globalThis, { snap, captureTab }); // for the end-to-end test: it cannot click the toolbar icon
