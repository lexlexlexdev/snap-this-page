// Captures live in IndexedDB so the service worker can hand large images to the
// editor without message-size limits, and a reloaded editor keeps its work.
// Edits are a separate store: autosaving a stroke must not rewrite the images.
import type { Shape, Shot } from './types.ts';

const KEEP = 15;

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('snap-this-page', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('shots', { keyPath: 'id' });
      req.result.createObjectStore('edits');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(
  mode: IDBTransactionMode,
  fn: (shots: IDBObjectStore, edits: IDBObjectStore) => IDBRequest<T> | void,
): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(['shots', 'edits'], mode);
      const req = fn(tx.objectStore('shots'), tx.objectStore('edits'));
      tx.oncomplete = () => resolve(req?.result as T);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

/** Saves a capture and drops all but the newest KEEP. Ids sort by time. */
export async function saveShot(shot: Shot) {
  await run('readwrite', (shots) => shots.put(shot));
  const keys = (await run('readonly', (shots) => shots.getAllKeys())) as string[];
  const old = keys.sort().slice(0, -KEEP);
  if (old.length) {
    await run('readwrite', (shots, edits) => {
      for (const key of old) {
        shots.delete(key);
        edits.delete(key);
      }
    });
  }
}

export const loadShot = (id: string) => run<Shot | undefined>('readonly', (shots) => shots.get(id));
export const loadEdits = (id: string) => run<Shape[] | undefined>('readonly', (_, edits) => edits.get(id));
export const saveEdits = (id: string, shapes: Shape[]) => run('readwrite', (_, edits) => edits.put(shapes, id));
