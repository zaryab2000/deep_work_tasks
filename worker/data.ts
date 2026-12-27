import { merge, type Rec } from '../shared/merge';
import { dayKey } from '../shared/dates';
import { draft, emptyEntities, settingsOf, toEntity, type Draft, type Snapshot } from '../shared/snapshot';
import { COLLECTIONS, type Change, type Collection, type Patch } from '../shared/types';
import type { Ctx } from '../shared/ops';
import { HttpError } from './env';

export const PAGE = 300;
const CHUNK_CHARS = 400_000;
const MAX_RECORD_CHARS = 1_000_000;

interface Row { c: Collection; id: string; f: string; t: string; seq: number }

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function isChange(x: unknown): x is Change {
  return isObject(x) && COLLECTIONS.includes(x.c as Collection)
    && typeof x.id === 'string' && x.id.length > 0 && x.id.length <= 120
    && isObject(x.f) && isObject(x.t) && Object.keys(x.f).length <= 60
    && JSON.stringify(x).length <= MAX_RECORD_CHARS;
}

export const meta = async (db: D1Database) => (await db
  .prepare('SELECT version, server_id AS serverId, (SELECT COALESCE(MAX(seq), 0) FROM records) AS top FROM meta WHERE id = 1')
  .first<{ version: number; serverId: string; top: number }>())!;

const keyOf = (x: { c: string; id: string }) => `${x.c}\n${x.id}`;

async function fetchRecords(db: D1Database, items: { c: Collection; id: string }[]) {
  const wanted = [...new Map(items.map((x) => [keyOf(x), [x.c, x.id]])).values()];
  const { results } = await db
    .prepare(`SELECT r.c, r.id, r.f, r.t FROM json_each(?1) AS j CROSS JOIN records AS r
              ON r.c = json_extract(j.value, '$[0]') AND r.id = json_extract(j.value, '$[1]')`)
    .bind(JSON.stringify(wanted))
    .all<Row>();
  return new Map<string, Rec>(results.map((r) => [keyOf(r), { c: r.c, id: r.id, f: JSON.parse(r.f), t: JSON.parse(r.t) }]));
}

/**
 * Merges items into the database, newest edit of each field winning, in one transaction.
 * If someone else wrote in between, it reads again and retries.
 */
async function commit<T extends { c: Collection; id: string }>(db: D1Database, items: T[], stamp: (current: Rec | undefined, item: T) => Change) {
  if (!items.length) return;
  for (let attempt = 0; attempt < 8; attempt++) {
    const { version, top } = await meta(db);
    const records = await fetchRecords(db, items);
    const changed = new Set<string>();
    for (const item of items) {
      const key = keyOf(item);
      const result = merge(records.get(key), stamp(records.get(key), item));
      records.set(key, result.rec);
      if (result.changed) changed.add(key);
    }
    if (!changed.size) return;
    const rows = [...changed].map((key, i) => {
      const r = records.get(key)!;
      return [r.c, r.id, JSON.stringify(r.f), JSON.stringify(r.t), top + i + 1];
    });
    const token = crypto.randomUUID();
    const statements = [db.prepare('UPDATE meta SET version = version + 1, writer = ?1 WHERE id = 1 AND version = ?2').bind(token, version)];
    let chunk: unknown[] = [];
    let size = 0;
    const push = () => {
      if (!chunk.length) return;
      statements.push(db.prepare(
        `INSERT INTO records (c, id, f, t, seq)
         SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]'), json_extract(value, '$[4]')
         FROM json_each(?1) WHERE (SELECT writer FROM meta WHERE id = 1) = ?2
         ON CONFLICT (c, id) DO UPDATE SET f = excluded.f, t = excluded.t, seq = excluded.seq`,
      ).bind(JSON.stringify(chunk), token));
      chunk = [];
      size = 0;
    };
    for (const row of rows) {
      const length = (row[2] as string).length + (row[3] as string).length;
      if (size + length > CHUNK_CHARS) push();
      chunk.push(row);
      size += length;
    }
    push();
    const results = await db.batch(statements);
    if (results[0].meta.changes) return;
  }
  throw new HttpError(503, 'The database is busy. Try again.');
}

export const applyChanges = (db: D1Database, changes: Change[]) => commit(db, changes, (_current, change) => change);

/** An edit made by the server is stamped now, and always after what it replaces. */
export const applyPatches = (db: D1Database, patches: Patch[]) => {
  const now = Date.now();
  return commit(db, patches, (current, patch) => ({
    ...patch,
    t: Object.fromEntries(Object.keys(patch.f).map((k) => [k, Math.max(now, (current?.t[k] ?? 0) + 1)])),
  }));
};

export async function changesSince(db: D1Database, cursor: number) {
  const { results } = await db.prepare('SELECT c, id, f, t, seq FROM records WHERE seq > ?1 ORDER BY seq LIMIT ?2').bind(cursor, PAGE + 1).all<Row>();
  const page = results.slice(0, PAGE);
  return {
    changes: page.map((r): Change => ({ c: r.c, id: r.id, f: JSON.parse(r.f), t: JSON.parse(r.t) })),
    cursor: page.length ? page[page.length - 1].seq : cursor,
    more: results.length > PAGE,
  };
}

/** Everything not deleted in the given collections, in the same shape the app sees. */
export async function load(db: D1Database, collections: Collection[] = COLLECTIONS): Promise<Snapshot> {
  const { results } = await db
    .prepare(`SELECT c, id, f FROM records WHERE c IN (SELECT value FROM json_each(?1)) AND json_extract(f, '$.deleted') IS NOT 1`)
    .bind(JSON.stringify([...collections, 'settings']))
    .all<Row>();
  const entities = emptyEntities();
  for (const r of results) (entities[r.c] as Map<string, unknown>).set(r.id, toEntity(r.c, r.id, JSON.parse(r.f)));
  return {
    all: (c) => [...entities[c].values()] as never,
    get: (c, id) => entities[c].get(id) as never,
  };
}

export function context(s: Snapshot): Ctx {
  const now = Date.now();
  return { now, today: dayKey(now, settingsOf(s).timeZone || 'UTC') };
}

/** Runs the app's own task logic on the server and saves what it changed. */
export async function edit<R>(db: D1Database, run: (d: Draft, ctx: Ctx) => R, collections?: Collection[]): Promise<R> {
  const snapshot = await load(db, collections);
  const d = draft(snapshot);
  const result = run(d, context(snapshot));
  await applyPatches(db, d.patches);
  return result;
}
