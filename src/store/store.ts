import { useSyncExternalStore } from 'react';
import { dayKey } from '../../shared/dates';
import { createClock, DRIFT_MS, merge, type Rec } from '../../shared/merge';
import type { Ctx } from '../../shared/ops';
import { draft, emptyEntities, settingsOf, toEntity, type Draft, type Snapshot } from '../../shared/snapshot';
import type { Change, Collection, Collections, Patch } from '../../shared/types';
import { openDb, type Db } from './db';

type Listener = () => void;
export interface Toast { id: number; text: string; undo: boolean }

const records = new Map<string, Rec>();
const entities = emptyEntities();
const lists = new Map<Collection, unknown[]>();
const listeners = new Set<Listener>();
const writeListeners = new Set<Listener>();
const clock = createClock();
const undoStack: { label: string; patches: Patch[] }[] = [];
let version = 0;
let db: Db;
let channel: BroadcastChannel | null = null;
let toast: Toast | null = null;
let pendingWrite: Promise<unknown> = Promise.resolve();
let writes = 0;
let failed = false;

export const snapshot: Snapshot = {
  all<C extends Collection>(c: C): Collections[C][] {
    let list = lists.get(c) as Collections[C][] | undefined;
    if (!list) {
      list = [...(entities[c] as Map<string, Collections[C]>).values()];
      lists.set(c, list);
    }
    return list;
  },
  get<C extends Collection>(c: C, id: string) {
    return (entities[c] as Map<string, Collections[C]>).get(id);
  },
};

function index(rec: Rec) {
  records.set(`${rec.c}/${rec.id}`, rec);
  const map = entities[rec.c] as Map<string, unknown> | undefined;
  if (!map) return; // a newer version of the app may sync collections this one does not know
  if (rec.f.deleted) map.delete(rec.id);
  else map.set(rec.id, toEntity(rec.c, rec.id, rec.f));
  lists.delete(rec.c);
}

function emit() {
  version++;
  listeners.forEach((l) => l());
}

const saw = (rec: Change) => Object.values(rec.t).forEach((t) => clock.saw(t));

export async function loadStore(name?: string) {
  records.clear();
  Object.values(entities).forEach((map) => map.clear());
  lists.clear();
  db = await openDb(name);
  clock.setOffset((await db.getMeta<number>('clockOffset')) ?? 0);
  for (const rec of await db.records()) {
    index(rec);
    saw(rec);
  }
  if (typeof BroadcastChannel !== 'undefined') {
    // Another tab (or the capture window) wrote something: read those records again.
    channel = new BroadcastChannel('deep-work-tasks');
    channel.onmessage = async (e: MessageEvent<[string, string][]>) => {
      for (const rec of await db.getRecords(e.data)) {
        index(rec);
        saw(rec);
      }
      emit();
    };
  }
  emit();
  return db;
}

export const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
/** Your time zone: the one in Settings, or this device's until one is recorded. */
export const zone = () => settingsOf(snapshot).timeZone || undefined;
export const ctx = (): Ctx => ({ today: today(), now: Date.now() });
export const today = () => dayKey(Date.now(), zone());

function commit(patches: Patch[]): Patch[] {
  const touched = new Map<string, Rec>();
  const outgoing: Change[] = [];
  const inverse: Patch[] = [];
  const stamp = clock.next();
  let lost = 0;
  for (const p of patches) {
    const key = `${p.c}/${p.id}`;
    const before = records.get(key);
    const changed = Object.entries(p.f).filter(([k, v]) => !before || JSON.stringify(before.f[k]) !== JSON.stringify(v));
    if (!changed.length) continue;
    const { rec } = merge(before, { c: p.c, id: p.id, f: Object.fromEntries(changed), t: Object.fromEntries(changed.map(([k]) => [k, stamp])) }, clock.ceiling());
    // Only what the merge really applied counts as saved, sent or undoable.
    const applied = changed.filter(([k]) => rec.t[k] === stamp);
    lost += changed.length - applied.length;
    if (!applied.length) continue;
    // A record that did not exist is undone by deleting it.
    inverse.unshift({
      c: p.c, id: p.id,
      f: before ? Object.fromEntries(applied.map(([k]) => [k, before.f[k] ?? (k === 'deleted' ? false : toEntity(p.c, p.id, {})[k as 'id'] ?? null)])) : { deleted: true },
    });
    index(rec);
    touched.set(key, rec);
    outgoing.push({ c: p.c, id: p.id, f: Object.fromEntries(applied), t: Object.fromEntries(applied.map(([k]) => [k, stamp])) });
  }
  if (lost) {
    failed = true;
    notify('That change could not be saved. Reload and try again.');
  }
  if (!outgoing.length) return inverse;
  writes++;
  persist([...touched.values()], outgoing);
  emit();
  writeListeners.forEach((l) => l());
  return inverse;
}

function persist(recs: Rec[], outgoing: Change[]) {
  pendingWrite = pendingWrite
    .then(() => db.write(recs, outgoing))
    .then(() => channel?.postMessage(recs.map((r) => [r.c, r.id])))
    .catch((e) => notify(`Could not save: ${e?.message ?? e}. Export a backup from Settings.`));
}

export const flush = () => pendingWrite;
/** The device's best idea of the real time, sent with each sync. */
export const wallClock = () => clock.wall();

/** The server told us the time: stamp future edits by it. */
export async function setServerTime(offset: number) {
  clock.setOffset(offset);
  await db.setMeta('clockOffset', Math.abs(offset) > DRIFT_MS ? Math.round(offset) : 0);
}

/** One user action. `label` offers an Undo; without it the change is silent. */
export function act<T>(label: string | null, fn: (d: Draft, c: Ctx) => T): T {
  const d = draft(snapshot);
  const result = fn(d, ctx());
  failed = false;
  const inverse = commit(d.patches);
  if (label !== null && inverse.length) {
    undoStack.push({ label, patches: inverse });
    if (undoStack.length > 50) undoStack.shift();
    if (label && !failed) notify(label, true);
  }
  return result;
}

export function undo() {
  const last = undoStack.pop();
  if (!last) return notify('Nothing to undo');
  commit(last.patches);
  notify('Undone');
}

/**
 * Changes that arrived from the server. `canonical` records are the server's verdict on
 * something this device just sent: they replace the local copy, and edits still waiting to
 * be sent (every queued one except `sent`) are laid back on top.
 */
export async function receive(changes: Change[], canonical: Change[] = [], sent: IDBValidKey[] = []) {
  let pending: Change[] = [];
  if (canonical.length) {
    // Read the queue again if an edit is made while we are reading it.
    let before: number;
    do {
      before = writes;
      await flush();
      const queue = await db.pending();
      pending = queue.changes.filter((_, i) => !sent.includes(queue.keys[i]));
    } while (before !== writes);
  }
  const touched = new Map<string, Rec>();
  for (const change of changes) {
    saw(change);
    const key = `${change.c}/${change.id}`;
    const { rec, changed } = merge(records.get(key), change, clock.ceiling());
    if (!changed) continue;
    index(rec);
    touched.set(key, rec);
  }
  for (const truth of canonical) {
    saw(truth);
    const key = `${truth.c}/${truth.id}`;
    let rec: Rec = truth;
    for (const mine of pending) if (mine.c === truth.c && mine.id === truth.id) rec = merge(rec, mine, clock.ceiling()).rec;
    index(rec);
    touched.set(key, rec);
  }
  if (!touched.size) return;
  persist([...touched.values()], []);
  emit();
  await pendingWrite;
}

export const recordOf = (c: string, id: string) => records.get(`${c}/${id}`);

export function notify(text: string, canUndo = false) {
  toast = { id: Date.now() + Math.random(), text, undo: canUndo };
  emit();
}
export const dismissToast = () => { toast = null; emit(); };
export const currentToast = () => toast;

export const onWrite = (l: Listener) => { writeListeners.add(l); return () => writeListeners.delete(l); };
const subscribe = (l: Listener) => { listeners.add(l); return () => listeners.delete(l); };

/** Re-renders when anything in the store changes. */
export const useStore = () => {
  useSyncExternalStore(subscribe, () => version);
  return snapshot;
};
export const useVersion = () => useSyncExternalStore(subscribe, () => version);
export const useSettings = () => settingsOf(useStore());
