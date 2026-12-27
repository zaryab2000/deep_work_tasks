import { useSyncExternalStore } from 'react';
import type { Change } from '../../shared/types';
import type { Db } from './db';
import { flush, onWrite, receive } from './store';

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

async function exchange() {
  await flush();
  for (let round = 0; round < 500; round++) {
    const { keys, changes } = await db.outbox(BATCH);
    const cursor = (await db.getMeta<number>('cursor')) ?? 0;
    const res = await api<{ cursor: number; changes: Change[]; more: boolean; serverId: string }>('/api/sync', { cursor, changes });
    await receive(res.changes);
    await db.drop(keys);
    if ((await db.getMeta('serverId')) !== res.serverId) {
      // A new or emptied server: send it everything this device holds, and read it from the start.
      await db.setMeta('serverId', res.serverId);
      await db.requeueAll();
      continue;
    }
    await db.setMeta('cursor', res.cursor);
    if (!res.more && !(await db.outboxCount())) return;
  }
}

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
      set('synced');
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
