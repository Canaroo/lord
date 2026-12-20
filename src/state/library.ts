/**
 * Songs kept in the browser (IndexedDB "beatfrets", shared with Beat Frets 1.x so imported MP3s
 * and already-synthesised pack songs carry over):
 *   files   MP3 bytes of imported songs
 *   meta    their titles and dates (keyPath "key")
 *   cache   synthesised pack-song audio (compact PCM), so a song is built once per device
 *   charts  generated charts of imported songs (new in 3)
 */
import type { SongCharts } from '../chart/schema.ts';

const DB_NAME = 'beatfrets';
const DB_VERSION = 3;
let dbp: Promise<IDBDatabase> | null = null;

export interface SongMeta {
  key: string;
  title: string;
  size: number;
  added: string;
  played: string;
  bpm?: number;
  duration?: number;
}

function open(): Promise<IDBDatabase> {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('This browser cannot store songs.')); return; }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('files')) db.createObjectStore('files');
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('cache')) db.createObjectStore('cache');
      if (!db.objectStoreNames.contains('charts')) db.createObjectStore('charts');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Close other Beat Frets tabs and try again.'));
  });
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  return dbp;
}

const req2p = <T>(r: IDBRequest<T>) => new Promise<T>((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

async function tx<T>(stores: string[], mode: IDBTransactionMode, fn: (t: IDBTransaction) => Promise<T> | T): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const t = db.transaction(stores, mode);
    let out: T;
    Promise.resolve(fn(t)).then((v) => { out = v; }, reject);
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Storage aborted'));
  });
}

export const Library = {
  async put(meta: Omit<SongMeta, 'added' | 'played' | 'size'>, bytes: ArrayBuffer, charts: SongCharts): Promise<void> {
    await tx(['files', 'meta', 'charts'], 'readwrite', async (t) => {
      const store = t.objectStore('meta');
      const prev = (await req2p(store.get(meta.key))) as SongMeta | undefined;
      const now = new Date().toISOString();
      t.objectStore('files').put(bytes, meta.key);
      t.objectStore('charts').put(charts, meta.key);
      store.put({ ...meta, size: bytes.byteLength, added: prev ? prev.added : now, played: now });
    });
  },
  async putCharts(key: string, charts: SongCharts): Promise<void> {
    await tx(['charts'], 'readwrite', (t) => { t.objectStore('charts').put(charts, key); });
  },
  async charts(key: string): Promise<SongCharts | null> {
    return tx(['charts'], 'readonly', (t) => req2p(t.objectStore('charts').get(key))).then((v) => (v as SongCharts) || null).catch(() => null);
  },
  async bytes(key: string): Promise<ArrayBuffer | null> {
    return tx(['files'], 'readonly', (t) => req2p(t.objectStore('files').get(key))).then((v) => (v as ArrayBuffer) || null);
  },
  async list(): Promise<SongMeta[]> {
    return tx(['meta'], 'readonly', (t) => req2p(t.objectStore('meta').getAll()))
      .then((all) => ((all || []) as SongMeta[]).sort((a, b) => (b.played || '').localeCompare(a.played || '')))
      .catch(() => []);
  },
  async touch(key: string): Promise<void> {
    await tx(['meta'], 'readwrite', async (t) => {
      const store = t.objectStore('meta');
      const m = (await req2p(store.get(key))) as SongMeta | undefined;
      if (m) { m.played = new Date().toISOString(); store.put(m); }
    }).catch(() => {});
  },
  async remove(key: string): Promise<void> {
    await tx(['files', 'meta', 'charts'], 'readwrite', (t) => {
      t.objectStore('files').delete(key);
      t.objectStore('meta').delete(key);
      t.objectStore('charts').delete(key);
    });
  },
  cacheGet<T>(key: string): Promise<T | null> {
    return tx(['cache'], 'readonly', (t) => req2p(t.objectStore('cache').get(key))).then((v) => (v as T) || null).catch(() => null);
  },
  cachePut(key: string, value: unknown): Promise<void> {
    return tx(['cache'], 'readwrite', (t) => { t.objectStore('cache').put(value, key); }).catch(() => {});
  },
};

/** FNV-1a over bytes, with the length (the same keys Beat Frets 1.x used). */
export function hashBytes(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) { h ^= bytes[i]; h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16) + '-' + bytes.length.toString(16);
}
