import { useSyncExternalStore } from 'react';
import { dayKey } from '../../shared/dates';
import { createClock, merge, type Rec } from '../../shared/merge';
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

export async function loadStore(name?: string) {
  db = await openDb(name);
  for (const rec of await db.records()) {
    index(rec);
    Object.values(rec.t).forEach((t) => clock.saw(t));
  }
  if (typeof BroadcastChannel !== 'undefined') {
    // Another tab (or the capture window) wrote something: read those records again.
    channel = new BroadcastChannel('deep-work-tasks');
    channel.onmessage = async (e: MessageEvent<[string, string][]>) => {
      (await db.getRecords(e.data)).forEach(index);
      emit();
    };
  }
  emit();
  return db;
}

export const ctx = (): Ctx => ({ today: today(), now: Date.now() });
export const today = () => dayKey(Date.now());

function commit(patches: Patch[]): Patch[] {
  const touched = new Map<string, Rec>();
  const outgoing: Change[] = [];
  const inverse: Patch[] = [];
  const stamp = clock.next();
  for (const p of patches) {
    const key = `${p.c}/${p.id}`;
    const before = records.get(key);
    const changed = Object.entries(p.f).filter(([k, v]) => !before || JSON.stringify(before.f[k]) !== JSON.stringify(v));
    if (!changed.length) continue;
    // A record that did not exist is undone by deleting it.
    inverse.unshift({
      c: p.c, id: p.id,
      f: before ? Object.fromEntries(changed.map(([k]) => [k, before.f[k] ?? (k === 'deleted' ? false : toEntity(p.c, p.id, {})[k as 'id'] ?? null)])) : { deleted: true },
    });
    const change: Change = { c: p.c, id: p.id, f: Object.fromEntries(changed), t: Object.fromEntries(changed.map(([k]) => [k, stamp])) };
    const { rec } = merge(before, change);
    index(rec);
    touched.set(key, rec);
    outgoing.push(change);
  }
  if (!outgoing.length) return inverse;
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

/** One user action. `label` offers an Undo; without it the change is silent. */
export function act<T>(label: string | null, fn: (d: Draft, c: Ctx) => T): T {
  const d = draft(snapshot);
  const result = fn(d, ctx());
  const inverse = commit(d.patches);
  if (label !== null && inverse.length) {
    undoStack.push({ label, patches: inverse });
    if (undoStack.length > 50) undoStack.shift();
    if (label) notify(label, true);
  }
  return result;
}

export function undo() {
  const last = undoStack.pop();
  if (!last) return notify('Nothing to undo');
  // Apply in order, so the oldest value of a field written twice wins.
  const d = draft(snapshot);
  for (const p of last.patches) d.put(p.c, p.id, p.f as never);
  const merged = new Map<string, Patch>();
  for (const p of d.patches) merged.set(`${p.c}/${p.id}`, { ...p, f: { ...merged.get(`${p.c}/${p.id}`)?.f, ...p.f } });
  commit([...merged.values()]);
  notify('Undone');
}

/** Changes that arrived from the server. */
export async function receive(changes: Change[]) {
  const touched = new Map<string, Rec>();
  for (const change of changes) {
    Object.values(change.t).forEach((t) => clock.saw(t));
    const key = `${change.c}/${change.id}`;
    const { rec, changed } = merge(records.get(key), change);
    if (!changed) continue;
    index(rec);
    touched.set(key, rec);
  }
  if (!touched.size) return;
  persist([...touched.values()], []);
  emit();
  await pendingWrite;
}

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
