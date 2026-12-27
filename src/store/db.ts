import type { Rec } from '../../shared/merge';
import type { Change } from '../../shared/types';

const open = (name: string) => new Promise<IDBDatabase>((resolve, reject) => {
  const req = indexedDB.open(name, 1);
  req.onupgradeneeded = () => {
    req.result.createObjectStore('records', { keyPath: ['c', 'id'] });
    req.result.createObjectStore('outbox', { autoIncrement: true });
    req.result.createObjectStore('meta');
  };
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

const done = (tx: IDBTransaction) => new Promise<void>((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onabort = tx.onerror = () => reject(tx.error);
});

const value = <T>(req: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

export async function openDb(name = 'deep-work-tasks') {
  const db = await open(name);
  return {
    async records(): Promise<Rec[]> {
      return value(db.transaction('records').objectStore('records').getAll());
    },
    async getRecords(keys: [string, string][]): Promise<Rec[]> {
      const store = db.transaction('records').objectStore('records');
      const found = await Promise.all(keys.map((k) => value(store.get(k))));
      return found.filter(Boolean);
    },
    /** Records and the changes still to be sent are saved together, or not at all. */
    async write(records: Rec[], outgoing: Change[]) {
      const tx = db.transaction(['records', 'outbox'], 'readwrite');
      for (const r of records) tx.objectStore('records').put(r);
      for (const c of outgoing) tx.objectStore('outbox').add(c);
      await done(tx);
    },
    async outbox(limit: number): Promise<{ keys: IDBValidKey[]; changes: Change[] }> {
      const store = db.transaction('outbox').objectStore('outbox');
      const [keys, changes] = await Promise.all([value(store.getAllKeys(null, limit)), value(store.getAll(null, limit))]);
      return { keys, changes };
    },
    async pending(): Promise<{ keys: IDBValidKey[]; changes: Change[] }> {
      const store = db.transaction('outbox').objectStore('outbox');
      const [keys, changes] = await Promise.all([value(store.getAllKeys()), value(store.getAll())]);
      return { keys, changes };
    },
    async outboxCount() {
      return value(db.transaction('outbox').objectStore('outbox').count());
    },
    async drop(keys: IDBValidKey[]) {
      const tx = db.transaction('outbox', 'readwrite');
      for (const k of keys) tx.objectStore('outbox').delete(k);
      await done(tx);
    },
    /** Queue everything again, for a first sign-in to a new server. */
    async requeueAll() {
      const all = await this.records();
      const tx = db.transaction(['outbox', 'meta'], 'readwrite');
      tx.objectStore('outbox').clear();
      for (const r of all) tx.objectStore('outbox').add(r);
      tx.objectStore('meta').put(0, 'cursor');
      await done(tx);
    },
    async getMeta<T>(key: string): Promise<T | undefined> {
      return value(db.transaction('meta').objectStore('meta').get(key));
    },
    async setMeta(key: string, v: unknown) {
      const tx = db.transaction('meta', 'readwrite');
      tx.objectStore('meta').put(v, key);
      await done(tx);
    },
  };
}

export type Db = Awaited<ReturnType<typeof openDb>>;
