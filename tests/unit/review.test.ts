import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { compileFilter } from '../../shared/filters';
import { LIMITS } from '../../shared/limits';
import { createClock, MAX_SKEW_MS, merge, toServerTime } from '../../shared/merge';
import { addFromText, archivedProjectIds, createProject, createTask, move, setDone } from '../../shared/ops';
import { quickAdd } from '../../shared/quickadd';
import { occurrenceSessions, todayLists } from '../../shared/select';
import { draft, emptyEntities, toEntity, type Snapshot } from '../../shared/snapshot';
import type { Change, Collection, Patch } from '../../shared/types';

const ctx = { today: '2026-12-27', now: Date.parse('2026-12-27T12:00:00Z') };
const DAY = 86_400_000;
const change = (title: string, at: number, id = 'x'): Change => ({ c: 'tasks', id, f: { title }, t: { title: at } });

function memory() {
  const data = emptyEntities();
  const db: Snapshot = {
    all: <C extends Collection>(c: C) => [...data[c].values()].filter((x) => !x.deleted) as never,
    get: <C extends Collection>(c: C, id: string) => {
      const found = data[c].get(id);
      return (found && !found.deleted ? found : undefined) as never;
    },
  };
  const save = (patches: Patch[]) => {
    for (const p of patches) data[p.c].set(p.id, toEntity(p.c, p.id, { ...data[p.c].get(p.id), ...p.f }) as never);
  };
  const run = <T,>(fn: (d: ReturnType<typeof draft>) => T) => {
    const d = draft(db);
    const out = fn(d);
    save(d.patches);
    return out;
  };
  return { db, run };
}

describe('a device with a wrong clock', () => {
  const server = Date.parse('2026-12-27T12:00:00Z');

  it('can replace a stamp that could not be real', () => {
    const held = change('from the future', server + 365 * DAY);
    expect(merge(held, change('mine', server), server + MAX_SKEW_MS).rec.f.title).toBe('mine');
    // A small difference is still an ordinary "newest wins".
    expect(merge(change('newer', server + 1000), change('older', server), server + MAX_SKEW_MS).changed).toBe(false);
  });

  it.each([365 * DAY, -2 * DAY])('has its edits put into server time, in order (off by %i ms)', (skew) => {
    const sent = [change('first', server - 5000 + skew), change('second', server - 1000 + skew)];
    const fixed = toServerTime(sent, server, server + skew);
    expect(fixed.map((c) => c.t.title)).toEqual([server - 5000, server - 1000]);
  });

  it('leaves nothing in the future, keeping the order, when the device sends no time', () => {
    const fixed = toServerTime([change('a', server + DAY), change('b', server + 2 * DAY)], server);
    expect(fixed[0].t.title).toBeLessThan(fixed[1].t.title);
    expect(fixed[1].t.title).toBe(server);
  });

  it('stamps by the server once told the difference', () => {
    let now = server + 365 * DAY;
    const clock = createClock(() => now);
    clock.next();
    clock.setOffset(-365 * DAY);
    expect(clock.next()).toBe(server + 1); // never the same stamp twice
    now += 1;
    expect(clock.next()).toBe(server + 2);
  });
});

describe('the local store', () => {
  it('applies an edit over an impossible stamp, queues it, and survives a server verdict', async () => {
    const store = await import('../../src/store/store');
    const { openDb } = await import('../../src/store/db');
    await store.loadStore('review-1');
    const db = await openDb('review-1');
    await store.receive([{ c: 'tasks', id: 'x', f: { title: 'old', createdAt: 1 }, t: { title: Date.now() + 365 * DAY, createdAt: 1 } }]);

    store.act(null, (d) => d.put('tasks', 'x', { title: 'typed now' }));
    await store.flush();
    expect(store.snapshot.get('tasks', 'x')!.title).toBe('typed now');
    expect((await db.pending()).changes.at(-1)!.f.title).toBe('typed now');

    // The server's copy wins over what was sent, but not over an edit still waiting to go.
    const { keys } = await db.pending();
    store.act(null, (d) => d.put('tasks', 'x', { description: 'added while syncing' }));
    await store.receive([], [{ c: 'tasks', id: 'x', f: { title: 'corrected', createdAt: 1 }, t: { title: Date.now(), createdAt: 1 } }], keys);
    expect(store.snapshot.get('tasks', 'x')).toMatchObject({ title: 'corrected', description: 'added while syncing' });
  });
});

describe('filters', () => {
  const m = memory();
  const [rd, paren] = [m.run((d) => createProject(d, ctx, { name: 'AI R&D' })), m.run((d) => createProject(d, ctx, { name: 'Ship (v2)!' }))];
  m.run((d) => {
    createTask(d, ctx, { id: 'a', title: 'beta & gamma notes', projectId: rd, priority: 1 });
    createTask(d, ctx, { id: 'b', title: 'fix bug (urgent)!', projectId: paren });
    createTask(d, ctx, { id: 'c', title: 'plain', labels: [] });
  });
  const run = (q: string) => m.db.all('tasks').filter(compileFilter(q, m.db, ctx.today)).map((t) => t.id).sort().join('');

  it('handles names and words that contain operators', () => {
    expect(run('#AI R&D')).toBe('a');
    expect(run('#AI R&D & p1')).toBe('a');
    expect(run('##ai r&d | #Ship (v2)!')).toBe('ab');
    expect(run('!(#AI R&D)')).toBe('bc');
    expect(run('search: "beta & gamma"')).toBe('a');
    expect(run('search: beta \\& gamma')).toBe('a');
    expect(run('search: bug (urgent)!')).toBe('b');
    expect(run('(search: bug) | p1')).toBe('ab');
    expect(run('search: beta & p1')).toBe('a');
  });
  it('still rejects mistakes', () => {
    for (const bad of ['p1 &', '(p1', 'wibble', 'p1)', '!', '#AI R&D &']) expect(() => run(bad), bad).toThrow();
  });
});

describe('task rules', () => {
  it('reopens finished parents when an open task is put under them', () => {
    const m = memory();
    m.run((d) => {
      createTask(d, ctx, { id: 'top', title: 'top' });
      createTask(d, ctx, { id: 'mid', title: 'mid', parentId: 'top' });
      createTask(d, ctx, { id: 'other', title: 'other' });
    });
    m.run((d) => setDone(d, ctx, 'top', true));
    m.run((d) => createTask(d, ctx, { id: 'new', title: 'new', parentId: 'mid' }));
    expect(['top', 'mid'].map((id) => m.db.get('tasks', id)!.completedAt)).toEqual([null, null]);
    m.run((d) => setDone(d, ctx, 'top', true));
    m.run((d) => move(d, ctx, 'other', { parentId: 'top' }));
    expect(m.db.get('tasks', 'top')!.completedAt).toBeNull();
  });

  it('hides everything under an archived project', () => {
    const m = memory();
    const parent = m.run((d) => createProject(d, ctx, { name: 'Old' }));
    const child = m.run((d) => createProject(d, ctx, { name: 'Sub', parentId: parent }));
    m.run((d) => createTask(d, ctx, { id: 't', title: 't', projectId: child, plannedFor: ctx.today }));
    m.run((d) => d.put('projects', parent, { archived: true }));
    expect([...archivedProjectIds(m.db)].sort()).toEqual([parent, child].sort());
    expect(todayLists(m.db, ctx.today).planned).toHaveLength(0);
    m.run((d) => addFromText(d, ctx, 'x #Sub'));
    expect(m.db.all('tasks').find((t) => t.title === 'x #Sub')!.projectId).toBe('inbox');
  });

  it('counts only this occurrence of a repeating task', () => {
    const m = memory();
    const session = (at: number) => ({ taskId: 'r', startedAt: at, endedAt: at, focusMs: 1, full: true, createdAt: at });
    m.run((d) => {
      createTask(d, ctx, { id: 'r', title: 'r', due: ctx.today, recurrence: { every: 1, unit: 'day' } });
      d.put('sessions', 's1', session(ctx.now - 1000));
    });
    m.run((d) => setDone(d, ctx, 'r', true));
    m.run((d) => d.put('sessions', 's2', session(ctx.now + 1000)));
    expect(occurrenceSessions(m.db, m.db.get('tasks', 'r')!).map((x) => x.id)).toEqual(['s2']);
  });

  it('keeps the whole of an overlong title', () => {
    const m = memory();
    const long = 'word '.repeat(1000).trim();
    m.run((d) => createTask(d, ctx, { id: 'l', title: long }));
    const task = m.db.get('tasks', 'l')!;
    expect(task.title.length).toBe(LIMITS.title);
    expect(task.description).toBe(long);
  });

  it('allows twenty cycles', () => {
    expect(quickAdd('x ~12', { today: ctx.today, projects: [], sections: [] }).estimate).toBe(12);
  });
});

