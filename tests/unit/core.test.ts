import { describe, expect, it } from 'vitest';
import { nextOccurrence } from '../../shared/dates';
import { compileFilter } from '../../shared/filters';
import { createClock, merge, newId } from '../../shared/merge';
import { addFromText, applyTemplate, BUILT_IN_TEMPLATES, createProject, createTask, duplicateTask, indent, move, outdent, removeProject, setDone, templateFrom } from '../../shared/ops';
import { todayLists, sweepCandidates, rangeReport } from '../../shared/select';
import { draft, emptyEntities, toEntity, type Snapshot } from '../../shared/snapshot';
import type { Change, Collection, Patch } from '../../shared/types';

const ctx = { today: '2026-12-27', now: Date.parse('2026-12-27T12:00:00Z') };

/** A tiny in-memory database to run the real task operations against. */
function memory() {
  const data = emptyEntities();
  const base: Snapshot = {
    all: (c) => [...data[c].values()].filter((x) => !x.deleted) as never,
    get: (c, id) => { const x = data[c].get(id); return (x?.deleted ? undefined : x) as never; },
  };
  const apply = (patches: Patch[]) => {
    for (const p of patches) (data[p.c] as Map<string, unknown>).set(p.id, toEntity(p.c as Collection, p.id, { ...data[p.c].get(p.id), ...p.f }));
  };
  const run = <T,>(fn: (d: ReturnType<typeof draft>) => T) => {
    const d = draft(base);
    const out = fn(d);
    apply(d.patches);
    return out;
  };
  return { ...base, run };
}

describe('merge', () => {
  const change = (title: string, at: number, extra: Record<string, [unknown, number]> = {}): Change => ({
    c: 'tasks', id: 'a', f: { title, ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, v[0]])) }, t: { title: at, ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, v[1]])) },
  });
  it('keeps the newest edit of each field, in any order', () => {
    const a = change('old', 1, { priority: [1, 5] });
    const b = change('new', 3, { priority: [2, 2] });
    const ab = merge(merge(undefined, a).rec, b).rec;
    const ba = merge(merge(undefined, b).rec, a).rec;
    expect(ab.f).toEqual({ title: 'new', priority: 1 });
    expect(ba.f).toEqual(ab.f);
  });
  it('settles a tie the same way on both sides', () => {
    const a = change('apple', 7);
    const b = change('pear', 7);
    expect(merge(merge(undefined, a).rec, b).rec.f.title).toBe('pear');
    expect(merge(merge(undefined, b).rec, a).rec.f.title).toBe('pear');
  });
  it('ignores prototype keys and bad stamps', () => {
    const evil = JSON.parse('{"c":"tasks","id":"a","f":{"__proto__":{"x":1},"title":"t"},"t":{"__proto__":1,"title":"no"}}') as Change;
    expect(merge(undefined, evil).rec.f).toEqual({});
  });
  it('has a clock that only moves forward and ignores absurd stamps', () => {
    let now = 1000;
    const clock = createClock(() => now);
    expect(clock.next()).toBe(1000);
    expect(clock.next()).toBe(1001);
    now = 500;
    expect(clock.next()).toBe(1002);
    clock.saw(10 ** 15);
    expect(clock.next()).toBe(1003);
  });
  it('makes distinct ids', () => expect(new Set(Array.from({ length: 1000 }, newId)).size).toBe(1000));
});

describe('tasks', () => {
  it('sends one patch per record, so a later write in the same action is not lost to a timestamp tie', () => {
    const d = draft(memory());
    const id = createTask(d, ctx, { title: 'Plan me' });
    d.put('tasks', id, { plannedFor: ctx.today });
    expect(d.patches).toHaveLength(1);
    expect(d.patches[0].f.plannedFor).toBe(ctx.today);
  });
  it('adds a pasted outline as a tree', () => {
    const db = memory();
    const ids = db.run((d) => addFromText(d, ctx, 'Parent p1\n  Child\n    Grandchild @x\nSecond'));
    const [parent, child, grand, second] = ids.map((id) => db.get('tasks', id)!);
    expect([child.parentId, grand.parentId, second.parentId]).toEqual([parent.id, child.id, null]);
    expect(parent.priority).toBe(1);
    expect(db.all('labels')).toHaveLength(1);
    expect(parent.order).toBeLessThan(second.order);
  });
  it('completes sub-tasks with the parent, and reopening a child reopens the parent', () => {
    const db = memory();
    const [a, b] = db.run((d) => addFromText(d, ctx, 'A\n  B'));
    db.run((d) => setDone(d, ctx, a, true));
    expect(db.get('tasks', b)!.completedAt).toBe(ctx.now);
    expect(db.all('completions')).toHaveLength(2);
    db.run((d) => setDone(d, ctx, b, false));
    expect(db.get('tasks', a)!.completedAt).toBeNull();
    expect(db.all('completions')).toHaveLength(0);
  });
  it('rolls a repeating task forward and logs each time', () => {
    const db = memory();
    const id = db.run((d) => createTask(d, ctx, { title: 'R', due: '2026-12-27', recurrence: { every: 1, unit: 'day' } }));
    db.run((d) => setDone(d, ctx, id, true));
    db.run((d) => setDone(d, ctx, id, true));
    expect(db.get('tasks', id)!).toMatchObject({ completedAt: null, due: '2026-12-29' });
    expect(db.all('completions')).toHaveLength(2);
  });
  it('ticks and unticks through a done column', () => {
    const db = memory();
    const project = db.run((d) => applyTemplate(d, ctx, BUILT_IN_TEMPLATES[0], 'R'));
    const sections = db.all('sections').sort((a, b) => a.order - b.order);
    const done = sections.find((s) => s.marksDone)!;
    const id = db.run((d) => createTask(d, ctx, { title: 'T', projectId: project, sectionId: sections[0].id }));
    db.run((d) => move(d, ctx, id, { sectionId: done.id }));
    expect(db.get('tasks', id)!.completedAt).toBeTruthy();
    db.run((d) => move(d, ctx, id, { sectionId: sections[1].id }));
    expect(db.get('tasks', id)!.completedAt).toBeNull();
    db.run((d) => setDone(d, ctx, id, true));
    expect(db.get('tasks', id)!.sectionId).toBe(done.id);
  });
  it('indents, outdents, and refuses to make a loop', () => {
    const db = memory();
    const [a, b] = db.run((d) => addFromText(d, ctx, 'A\nB'));
    db.run((d) => indent(d, ctx, b));
    expect(db.get('tasks', b)!.parentId).toBe(a);
    db.run((d) => move(d, ctx, a, { parentId: b }));
    expect(db.get('tasks', a)!.parentId).toBeNull();
    db.run((d) => outdent(d, ctx, b));
    expect(db.get('tasks', b)!.parentId).toBeNull();
  });
  it('duplicates a tree and deletes a project with everything in it', () => {
    const db = memory();
    const project = db.run((d) => createProject(d, ctx, { name: 'P' }));
    const [a] = db.run((d) => addFromText(d, ctx, 'A\n  B', { projectId: project }));
    db.run((d) => duplicateTask(d, ctx, a));
    expect(db.all('tasks')).toHaveLength(4);
    expect(templateFrom(db, project)!.sections[0].tasks.map((t) => t.depth)).toEqual([0, 1, 0, 1]);
    db.run((d) => removeProject(d, project));
    expect(db.all('tasks')).toHaveLength(0);
  });
  it('sorts today into plan, due, past and left over, and finds stale tasks', () => {
    const db = memory();
    db.run((d) => {
      createTask(d, ctx, { id: 'p', title: 'planned', plannedFor: '2026-12-27' });
      createTask(d, ctx, { id: 'd', title: 'due', due: '2026-12-27' });
      createTask(d, ctx, { id: 'o', title: 'old', due: '2026-12-01' });
      createTask(d, ctx, { id: 'y', title: 'yesterday', plannedFor: '2026-12-26' });
      createTask(d, { ...ctx, now: Date.parse('2026-09-01T00:00:00Z') }, { id: 's', title: 'stale' });
    });
    const lists = todayLists(db, ctx.today);
    expect([lists.planned, lists.due, lists.past, lists.leftOver].map((l) => l.map((t) => t.id))).toEqual([['p'], ['d'], ['o'], ['y']]);
    expect(sweepCandidates(db, ctx.today).map((t) => t.id)).toEqual(['s']);
  });
  it('adds up focus time in your own time zone', () => {
    const db = memory();
    // 20:00 UTC on the 26th is already the 27th in India.
    db.run((d) => {
      d.put('settings', 'user', { timeZone: 'Asia/Kolkata' });
      d.put('sessions', 'x', { startedAt: Date.parse('2026-12-26T20:00:00Z'), focusMs: 3_000_000 });
    });
    expect(rangeReport(db, '2026-12-27', '2026-12-27', 'Asia/Kolkata').focusMs).toBe(3_000_000);
    expect(rangeReport(db, '2026-12-27', '2026-12-27', 'UTC').focusMs).toBe(0);
  });
});

describe('repeats', () => {
  it('skips dates already gone and handles month ends', () => {
    expect(nextOccurrence('2026-12-01', { every: 1, unit: 'week' }, '2026-12-27')).toBe('2026-12-29');
    expect(nextOccurrence('2027-01-31', { every: 1, unit: 'month' }, '2027-01-31')).toBe('2027-02-28');
    expect(nextOccurrence('2026-12-01', { every: 2, unit: 'day', fromDone: true }, '2026-12-27')).toBe('2026-12-29');
    expect(nextOccurrence('2027-01-01', { every: 1, unit: 'weekday' }, '2027-01-01')).toBe('2027-01-04');
  });
});

describe('filters', () => {
  const db = memory();
  const project = db.run((d) => createProject(d, ctx, { name: '🧪 Research' }));
  const child = db.run((d) => createProject(d, ctx, { name: 'Sub', parentId: project }));
  db.run((d) => {
    createTask(d, ctx, { id: 'a', title: 'alpha report', priority: 1, projectId: project });
    createTask(d, ctx, { id: 'b', title: 'beta', due: '2026-12-30', projectId: child });
    createTask(d, ctx, { id: 'c', title: 'gamma', due: '2026-12-01' });
  });
  const run = (q: string) => db.all('tasks').filter(compileFilter(q, db, ctx.today)).map((t) => t.id).sort().join('');
  it('supports the query language', () => {
    expect(run('p1')).toBe('a');
    expect(run('p1 | 7 days')).toBe('ab');
    expect(run('overdue')).toBe('c');
    expect(run('#research')).toBe('a');
    expect(run('##Research')).toBe('ab');
    expect(run('!(p1 | overdue)')).toBe('b');
    expect(run('search: report & p1')).toBe('a');
    expect(run('no date')).toBe('a');
  });
  it('explains mistakes', () => {
    expect(() => compileFilter('p1 &', db, ctx.today)).toThrow();
    expect(() => compileFilter('wibble', db, ctx.today)).toThrow();
    expect(() => compileFilter('(p1', db, ctx.today)).toThrow();
  });
});
