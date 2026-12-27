import type { Change } from './types';

export type Rec = Change;

/** A stamp further ahead of a trusted clock than this cannot be real. */
export const MAX_SKEW_MS = 5 * 60_000;
/** Clock differences smaller than this are network delay, not a wrong clock. */
export const DRIFT_MS = 30_000;

/**
 * Field-level "newest edit wins". Returns the merged record and whether anything changed.
 * A tie on the timestamp is broken by value, so every device ends up with the same answer
 * whatever order the changes arrive in.
 *
 * `ceiling` is the latest stamp a held field can honestly have. A field stamped beyond it
 * was written by a wrong clock, so any change may replace it.
 */
export function merge(current: Rec | undefined, change: Change, ceiling = Infinity): { rec: Rec; changed: boolean } {
  const rec: Rec = current
    ? { c: current.c, id: current.id, f: { ...current.f }, t: { ...current.t } }
    : { c: change.c, id: change.id, f: {}, t: {} };
  let changed = false;
  for (const key of Object.keys(change.f)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    const at = change.t[key];
    if (typeof at !== 'number' || !Number.isFinite(at)) continue;
    let mine = Object.hasOwn(rec.t, key) ? rec.t[key] : -1;
    if (mine > ceiling) mine = -1;
    if (at < mine) continue;
    if (at === mine && JSON.stringify(change.f[key]) <= JSON.stringify(rec.f[key])) continue;
    rec.f[key] = change.f[key];
    rec.t[key] = at;
    changed = true;
  }
  return { rec, changed };
}

/**
 * Rewrites a device's stamps into server time before they are merged. A clock that is wrong
 * (fast or slow) is corrected by the difference the device reports, and nothing is left in
 * the future. Edits keep the order they were made in.
 */
export function toServerTime(changes: Change[], serverNow: number, deviceNow?: unknown): Change[] {
  const offset = typeof deviceNow === 'number' && Number.isFinite(deviceNow) && Math.abs(serverNow - deviceNow) > DRIFT_MS
    ? Math.round(serverNow - deviceNow) : 0;
  const late = [...new Set(changes.flatMap((c) => Object.values(c.t).map((t) => t + offset).filter((t) => t > serverNow)))].sort((a, b) => a - b);
  const capped = new Map(late.map((t, i) => [t, serverNow - (late.length - 1 - i)]));
  return changes.map((c) => ({
    ...c,
    t: Object.fromEntries(Object.entries(c.t).map(([k, t]) => [k, capped.get(t + offset) ?? t + offset])),
  }));
}

/** A clock that never goes backwards, so two quick edits keep their order. */
export function createClock(now: () => number = Date.now) {
  let last = 0;
  let offset = 0;
  /** This device's best idea of the real time. */
  const wall = () => now() + offset;
  return {
    wall,
    ceiling: () => wall() + MAX_SKEW_MS,
    next() {
      last = Math.max(wall(), last + 1);
      return last;
    },
    saw(t: number) {
      // Impossible stamps are ignored here and replaceable in merge(): one rule for both.
      if (t <= wall() + MAX_SKEW_MS) last = Math.max(last, t);
    },
    /** How far the server's clock is from this device's. */
    setOffset(ms: number) {
      offset = Math.abs(ms) > DRIFT_MS ? Math.round(ms) : 0;
      if (last > wall() + MAX_SKEW_MS) last = wall();
    },
  };
}

export const newId = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(12)); // works on http://192.168.x.x too
  return Array.from(bytes, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 20);
};
