import { useSyncExternalStore } from 'react';
import type { Change, Collection } from '../../shared/types';
import type { Db } from './db';
import { flush, notify, onWrite, receive, recordOf, setServerTime, wallClock } from './store';

export type SyncState = 'checking' | 'signed-out' | 'syncing' | 'synced' | 'offline' | 'error' | 'no-server';
export interface SyncStatus { state: SyncState; at: number; message: string }

let status: SyncStatus = { state: 'checking', at: 0, message: '' };
const listeners = new Set<() => void>();
let db: Db;
let running: Promise<void> | null = null;
let again = false;
let timer: ReturnType<typeof setTimeout> | undefined;

const set = (state: SyncState, message = '') => {
  status = { state, message, at: state === 'synced' ? Date.now() : status.at };
  listeners.forEach((l) => l());
};
export const useSync = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => status);
export const signedIn = () => ['synced', 'syncing', 'offline', 'error'].includes(status.state);

export async function api<T = unknown>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
  });
  if (!res.headers.get('content-type')?.includes('json')) throw Object.assign(new Error('No sync server here.'), { status: 0 });
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error ?? `Request failed (${res.status})`), { status: res.status });
  return data as T;
}

const BATCH = 100;
const REQUEST_CHARS = 1_000_000; // well inside the server's limit, even for non-Latin text

/** A record the server refused. It stays on this device and is offered again once edited. */
interface Stuck { c: Collection; id: string; stamp: number; reason: string }

const latest = (rec: Change) => Math.max(0, ...Object.values(rec.t));
const keyOf = (x: { c: string; id: string }) => `${x.c}/${x.id}`;

interface SyncReply { cursor: number; changes: Change[]; more: boolean; serverId: string; now?: number; canonical?: Change[]; rejected?: { index: number; reason: string }[] }

async function exchange() {
  await flush();
  for (let round = 0; round < 500; round++) {
    const queued = await db.outbox(BATCH);
    let stuck = (await db.getMeta<Stuck[]>('stuck')) ?? [];
    let size = 0;
    let take = 0;
    while (take < queued.changes.length && (take === 0 || size + JSON.stringify(queued.changes[take]).length <= REQUEST_CHARS)) {
      size += JSON.stringify(queued.changes[take++]).length;
    }
    const keys = queued.keys.slice(0, take);
    const changes = queued.changes.slice(0, take);
    // Offer a refused record again, whole, if it has been edited since.
    const offered = new Set<string>();
    if (round === 0) {
      for (const x of stuck) {
        const rec = recordOf(x.c, x.id);
        if (rec && latest(rec) > x.stamp && changes.length < BATCH * 2 && size + JSON.stringify(rec).length <= REQUEST_CHARS) {
          size += JSON.stringify(rec).length;
          changes.push(rec);
          offered.add(keyOf(x));
        }
      }
    }
    const cursor = (await db.getMeta<number>('cursor')) ?? 0;
    const asked = Date.now();
    const res = await api<SyncReply>('/api/sync', { cursor, changes, now: wallClock() });
    if (res.now) await setServerTime(res.now - (asked + Date.now()) / 2);
    await receive(res.changes, res.canonical ?? [], keys);

    const refused = new Map((res.rejected ?? []).map((r) => [r.index, r.reason]));
    // Only accepting the whole record proves that nothing of it is missing on the server.
    const stillStuck = stuck.filter((x) => !offered.has(keyOf(x)));
    changes.forEach((change, i) => {
      const reason = refused.get(i);
      if (!reason || stillStuck.some((x) => keyOf(x) === keyOf(change))) return;
      const rec = recordOf(change.c, change.id);
      stillStuck.push({ c: change.c, id: change.id, stamp: rec ? latest(rec) : latest(change), reason });
      if (!stuck.some((x) => keyOf(x) === keyOf(change))) notify(`One item could not sync (${reason}). It is still saved on this device.`);
    });
    stuck = stillStuck;
    await db.setMeta('stuck', stuck);
    await db.drop(keys);

    if ((await db.getMeta('serverId')) !== res.serverId) {
      // A new or emptied server: send it everything this device holds, and read it from the start.
      await db.setMeta('serverId', res.serverId);
      await db.setMeta('stuck', []);
      await db.requeueAll();
      continue;
    }
    await db.setMeta('cursor', res.cursor);
    if (!res.more && !(await db.outboxCount())) return;
  }
}

const syncedListeners = new Set<() => void>();
export const onSynced = (l: () => void) => { syncedListeners.add(l); };

export function syncNow(): Promise<void> {
  if (status.state === 'signed-out' || status.state === 'no-server') return Promise.resolve();
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    set('syncing');
    try {
      do {
        again = false;
        // Two tabs must not send the same queue at once.
        if (navigator.locks) await navigator.locks.request('dwt-sync', exchange);
        else await exchange();
      } while (again);
      const stuck = (await db.getMeta<Stuck[]>('stuck')) ?? [];
      if (stuck.length) set('error', `${stuck.length} ${stuck.length === 1 ? 'item' : 'items'} could not sync (${stuck[0].reason}). Shorten or fix, and it will be sent.`);
      else set('synced');
      syncedListeners.forEach((l) => l());
    } catch (e) {
      const err = e as Error & { status?: number };
      if (err.status === 401) set('signed-out');
      else if (!navigator.onLine || err instanceof TypeError || err.status === 0) set('offline', 'Changes are saved here and will sync later.');
      else set('error', err.message);
    } finally {
      running = null;
    }
  })();
  return running;
}

async function probe() {
  try {
    const { signedIn: yes } = await api<{ signedIn: boolean }>('/api/session');
    if (yes) {
      set('syncing');
      await syncNow();
    } else set('signed-out');
  } catch (e) {
    const err = e as { status?: number };
    const known = await db.getMeta<boolean>('server');
    set(err.status === 0 && !known ? 'no-server' : 'offline', 'Changes are saved here and will sync later.');
  }
}

export async function signIn(key: string) {
  await api('/api/login', { key });
  await db.setMeta('server', true);
  set('syncing');
  await syncNow();
}

export async function signOut() {
  await api('/api/logout', {});
  set('signed-out');
}

export function startSync(store: Db) {
  db = store;
  onWrite(() => {
    clearTimeout(timer);
    timer = setTimeout(syncNow, 800);
  });
  const wake = () => (status.state === 'offline' || status.state === 'checking' ? probe() : syncNow());
  window.addEventListener('online', wake);
  window.addEventListener('focus', wake);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });
  setInterval(() => { if (!document.hidden) wake(); }, 30_000);
  return probe();
}
