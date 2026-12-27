import type { Change } from './types';

export type Rec = Change;

/**
 * Field-level "newest edit wins". Returns the merged record and whether anything changed.
 * A tie on the timestamp is broken by value, so every device ends up with the same answer
 * whatever order the changes arrive in.
 */
export function merge(current: Rec | undefined, change: Change): { rec: Rec; changed: boolean } {
  const rec: Rec = current
    ? { c: current.c, id: current.id, f: { ...current.f }, t: { ...current.t } }
    : { c: change.c, id: change.id, f: {}, t: {} };
  let changed = false;
  for (const key of Object.keys(change.f)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    const at = change.t[key];
    if (typeof at !== 'number' || !Number.isFinite(at)) continue;
    const mine = Object.hasOwn(rec.t, key) ? rec.t[key] : -1;
    if (at < mine) continue;
    if (at === mine && JSON.stringify(change.f[key]) <= JSON.stringify(rec.f[key])) continue;
    rec.f[key] = change.f[key];
    rec.t[key] = at;
    changed = true;
  }
  return { rec, changed };
}

/** A clock that never goes backwards, so two quick edits keep their order. */
export function createClock(now: () => number = Date.now) {
  let last = 0;
  return {
    next() {
      last = Math.max(now(), last + 1);
      return last;
    },
    saw(t: number) {
      // Ignore stamps far in the future: one wrong device clock must not pin fields forever.
      if (t <= now() + 86_400_000) last = Math.max(last, t);
    },
  };
}

export const newId = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(12)); // works on http://192.168.x.x too
  return Array.from(bytes, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 20);
};
