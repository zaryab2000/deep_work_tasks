import { addDays, dayKey } from './dates';
import { plain, parseDate } from './quickadd';
import type { Snapshot } from './snapshot';
import type { Task } from './types';

/**
 * The part of Todoist's filter language that makes sense for one person:
 * & | ! ( )  today tomorrow overdue  no date  no deadline  recurring  subtask  someday
 * 7 days  p1..p4  @label  no labels  #Project  ##Project  /Section  search: words
 * date: / date before: / date after: / deadline: / created before: -30 days
 */
export function compileFilter(query: string, s: Snapshot, today: string): (t: Task) => boolean {
  const tokens = query.split(/([&|()]|!(?!=))/).map((x) => x.trim()).filter(Boolean);
  let i = 0;
  type Test = (t: Task) => boolean;

  const or = (): Test => {
    let left = and();
    while (tokens[i] === '|') {
      i++;
      const a = left, b = and();
      left = (t) => a(t) || b(t);
    }
    return left;
  };
  const and = (): Test => {
    let left = unary();
    while (tokens[i] === '&') {
      i++;
      const a = left, b = unary();
      left = (t) => a(t) && b(t);
    }
    return left;
  };
  const unary = (): Test => {
    const token = tokens[i++];
    if (token === undefined) throw new Error('The filter ends too early.');
    if (token === '!') {
      const inner = unary();
      return (t) => !inner(t);
    }
    if (token === '(') {
      const inner = or();
      if (tokens[i++] !== ')') throw new Error('A bracket is not closed.');
      return inner;
    }
    return term(token);
  };

  const day = (text: string) => {
    const rel = text.match(/^([+-]?\d+) days?$/);
    if (rel) return addDays(today, +rel[1]);
    const d = text === 'yesterday' ? addDays(today, -1) : parseDate(text, today);
    if (!d) throw new Error(`"${text}" is not a date.`);
    return d;
  };

  const term = (raw: string): Test => {
    const q = raw.toLowerCase();
    if (q === 'today') return (t) => t.due === today;
    if (q === 'tomorrow') return (t) => t.due === addDays(today, 1);
    if (q === 'overdue' || q === 'od') return (t) => Boolean(t.due && t.due < today);
    if (q === 'no date') return (t) => !t.due;
    if (q === 'no deadline') return (t) => !t.deadline;
    if (q === 'recurring') return (t) => Boolean(t.recurrence);
    if (q === 'subtask') return (t) => Boolean(t.parentId);
    if (q === 'someday') return (t) => t.someday;
    if (q === 'view all') return () => true;
    if (q === 'no labels') return (t) => !t.labels.length;
    if (q === 'no priority') return (t) => t.priority === 4;
    if (/^p[1-4]$/.test(q)) return (t) => t.priority === +q[1];
    const days = q.match(/^(?:next )?(\d+) days$/);
    if (days) return (t) => Boolean(t.due && t.due >= today && t.due < addDays(today, +days[1]));
    let m = q.match(/^(date|deadline|created)( before| after)?:\s*(.+)$/);
    if (m) {
      const [, field, how, value] = m;
      const target = day(value);
      const read = (t: Task) => (field === 'date' ? t.due : field === 'deadline' ? t.deadline : dayKey(t.createdAt));
      return (t) => {
        const v = read(t);
        if (!v) return false;
        return how === ' before' ? v < target : how === ' after' ? v > target : v === target;
      };
    }
    m = q.match(/^search:\s*(.+)$/);
    if (m) {
      const words = m[1].split(/\s+/);
      return (t) => words.every((w) => `${t.title} ${t.description}`.toLowerCase().includes(w));
    }
    if (q.startsWith('@')) {
      const name = plain(q.slice(1));
      const ids = new Set(s.all('labels').filter((l) => plain(l.name) === name).map((l) => l.id));
      return (t) => t.labels.some((id) => ids.has(id));
    }
    if (q.startsWith('#')) {
      const deep = q.startsWith('##');
      const name = plain(q.replace(/^#+/, ''));
      const projects = s.all('projects');
      const ids = new Set(name === 'inbox' ? ['inbox'] : projects.filter((p) => plain(p.name) === name).map((p) => p.id));
      for (let grew = deep; grew;) {
        grew = false;
        for (const p of projects) if (p.parentId && ids.has(p.parentId) && !ids.has(p.id)) { ids.add(p.id); grew = true; }
      }
      return (t) => ids.has(t.projectId);
    }
    if (q.startsWith('/')) {
      const name = plain(q.slice(1));
      const ids = new Set(s.all('sections').filter((x) => plain(x.name) === name).map((x) => x.id));
      return (t) => Boolean(t.sectionId && ids.has(t.sectionId));
    }
    throw new Error(`"${raw}" is not something a filter understands.`);
  };

  const test = or();
  if (i < tokens.length) throw new Error(`Unexpected "${tokens[i]}".`);
  return test;
}
