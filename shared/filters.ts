import { addDays, dayKey } from './dates';
import { plain, parseDate } from './quickadd';
import type { Snapshot } from './snapshot';
import type { Task } from './types';

type Names = Record<'#' | '/' | '@', string[]>;

const OPERATORS = '&|()';

/** Splits a filter into operators ("&", "|", "!", "(", ")") and terms. */
function tokenize(query: string, names: Names): (string | { term: string })[] {
  const out: (string | { term: string })[] = [];
  const known = (Object.keys(names) as (keyof Names)[]).reduce((all, key) => {
    all[key] = names[key].map(plain).filter(Boolean).sort((a, b) => b.length - a.length);
    return all;
  }, {} as Names);

  /** How far an existing name reaches from `at`, so that its own & or ( is not read as an operator. */
  const nameEnd = (at: number) => {
    const sign = query[at] as keyof Names;
    let from = at + 1;
    if (sign === '#' && query[from] === '#') from++;
    for (const name of known[sign]) {
      for (let end = from + name.length; end <= query.length; end++) {
        const piece = plain(query.slice(from, end));
        if (piece.length > name.length) break;
        if (piece === name && /^\s*($|[&|)])/.test(query.slice(end))) return end;
      }
    }
    return at;
  };

  let i = 0;
  while (i < query.length) {
    const ch = query[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (OPERATORS.includes(ch) || ch === '!') { out.push(ch); i++; continue; }

    let term = '';
    if (ch === '#' || ch === '/' || ch === '@') {
      const end = nameEnd(i);
      if (end > i) { term = query.slice(i, end); i = end; }
    }
    const search = /^search:/i.test(query.slice(i, i + 7));
    let depth = 0;
    let quoted = false;
    for (; i < query.length; i++) {
      const c = query[i];
      if (c === '\\' && i + 1 < query.length) { term += query[++i]; continue; }
      if (search && c === '"') quoted = !quoted;
      if (!quoted) {
        if (c === '&' || c === '|') break;
        // In a search, brackets that open and close inside the words belong to the words.
        if (c === '(') { if (!search) break; depth++; }
        if (c === ')') { if (!depth) break; depth--; }
      }
      term += c;
    }
    out.push({ term: term.trim() });
  }
  return out;
}

/**
 * The part of Todoist's filter language that makes sense for one person:
 * & | ! ( )  today tomorrow overdue  no date  no deadline  recurring  subtask  someday
 * 7 days  p1..p4  @label  no labels  #Project  ##Project  /Section  search: words
 * date: / date before: / date after: / deadline: / created before: -30 days
 * Names may contain & | ( ) !  ("#AI R&D"). search: "a & b" looks for text with operators in it,
 * and a backslash makes the next character plain.
 */
export function compileFilter(query: string, s: Snapshot, today: string, timeZone?: string): (t: Task) => boolean {
  const tokens = tokenize(query, {
    '#': ['inbox', ...s.all('projects').map((p) => p.name)],
    '/': s.all('sections').map((x) => x.name),
    '@': s.all('labels').map((l) => l.name),
  });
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
    if (typeof token !== 'object') throw new Error(`Unexpected "${token}".`);
    return term(token.term);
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
      const read = (t: Task) => (field === 'date' ? t.due : field === 'deadline' ? t.deadline : dayKey(t.createdAt, timeZone));
      return (t) => {
        const v = read(t);
        if (!v) return false;
        return how === ' before' ? v < target : how === ' after' ? v > target : v === target;
      };
    }
    m = q.match(/^search:\s*(.+)$/);
    if (m) {
      const quoted = m[1].match(/^"(.*)"$/)?.[1];
      const words = quoted !== undefined ? [quoted] : m[1].split(/\s+/);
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
  const left = tokens[i];
  if (left !== undefined) throw new Error(`Unexpected "${typeof left === 'object' ? left.term : left}".`);
  return test;
}
