import { addDays, addMonths, firstOccurrence, nextDow, toUtc, fromUtc, weekday } from './dates';
import type { Priority, Recurrence } from './types';

export interface Parsed {
  title: string;
  priority: Priority | null;
  labels: string[];
  project: string | null; // a known project's id
  section: string | null; // a known section's id
  due: string | null;
  time: string | null;
  deadline: string | null;
  recurrence: Recurrence | null;
  estimate: number | null;
}

export interface ParseContext {
  today: string;
  projects: { id: string; name: string }[];
  sections: { id: string; name: string; projectId: string }[];
  /** Project the new task would land in if the text names none. */
  currentProject?: string;
  /** Leave @words in the title: for text captured from elsewhere. */
  noLabels?: boolean;
}

const DOW: Record<string, number> = {
  sunday: 0, sun: 0, monday: 1, mon: 1, tuesday: 2, tue: 2, tues: 2, wednesday: 3, wed: 3,
  thursday: 4, thu: 4, thur: 4, thurs: 4, friday: 5, fri: 5, saturday: 6, sat: 6,
};
const MONTH: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};
const alt = (o: Record<string, number>) => Object.keys(o).sort((a, b) => b.length - a.length).join('|');
const DOWS = alt(DOW);
const MONTHS = alt(MONTH);

/** Compare names without emoji, punctuation spacing or case: "🗂️ AI R&D" matches "#ai r&d". */
export const plain = (name: string) =>
  name.replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, '').replace(/\s+/g, ' ').trim().toLowerCase();

function calendarDay(day: number, month: number, year: number | null, today: string): string | null {
  const build = (y: number) => {
    const d = new Date(Date.UTC(y, month - 1, day));
    return d.getUTCMonth() === month - 1 ? fromUtc(d) : null;
  };
  if (year) return build(year < 100 ? 2000 + year : year);
  const y = toUtc(today).getUTCFullYear();
  const soon = build(y);
  return soon && soon >= today ? soon : build(y + 1);
}

/** A date written in words or numbers. `match` must cover the whole phrase. */
const DATE_RULES: [RegExp, (m: RegExpMatchArray, today: string) => string | null][] = [
  [/(today|tod)/, (_, t) => t],
  [/(tomorrow|tmrw)/, (_, t) => addDays(t, 1)],
  [/next week/, (_, t) => nextDow(t, 1)],
  [/next month/, (_, t) => addMonths(t, 1)],
  [/(?:next |this )?weekend/, (_, t) => (weekday(t) === 6 ? addDays(t, 7) : nextDow(t, 6))],
  [/in (\d{1,3}) (day|week|month)s?/, (m, t) => (m[2] === 'month' ? addMonths(t, +m[1]) : addDays(t, +m[1] * (m[2] === 'week' ? 7 : 1)))],
  [new RegExp(`(?:next |on )?(${DOWS})`), (m, t) => nextDow(t, DOW[m[1]])],
  [new RegExp(`(\\d{1,2})(?:st|nd|rd|th)? (${MONTHS})(?: (\\d{4}))?`), (m, t) => calendarDay(+m[1], MONTH[m[2]], m[3] ? +m[3] : null, t)],
  [new RegExp(`(${MONTHS}) (\\d{1,2})(?:st|nd|rd|th)?(?: (\\d{4}))?`), (m, t) => calendarDay(+m[2], MONTH[m[1]], m[3] ? +m[3] : null, t)],
  [/(\d{4})-(\d{2})-(\d{2})/, (m, t) => calendarDay(+m[3], +m[2], +m[1], t)],
  [/(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/, (m, t) => calendarDay(+m[1], +m[2], m[3] ? +m[3] : null, t)], // day/month
];

export function parseDate(text: string, today: string): string | null {
  const value = text.trim().toLowerCase();
  for (const [re, build] of DATE_RULES) {
    const m = value.match(new RegExp(`^${re.source}$`));
    if (m) return build(m, today);
  }
  return null;
}

function parseTime(h: string, min: string | undefined, ampm: string | undefined): string | null {
  let hour = +h;
  const minute = min ? +min : 0;
  if (ampm) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (ampm === 'pm' ? 12 : 0);
  }
  if (hour > 23 || minute > 59) return null;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/**
 * Reads Todoist-style Quick Add text:
 *   Write intro tomorrow at 9am #Decipher Club /Drafts @writing p1 {28 dec} ~3
 * Web addresses are left alone, and anything that is not understood stays in the title.
 */
export function quickAdd(input: string, ctx: ParseContext): Parsed {
  const out: Parsed = {
    title: '', priority: null, labels: [], project: null, section: null,
    due: null, time: null, deadline: null, recurrence: null, estimate: null,
  };
  const urls: string[] = [];
  // Protect links (bare or markdown) from being read as dates, labels or projects.
  let text = ` ${input} `.replace(/\[[^\]]*\]\([^)\s]+\)|https?:\/\/\S+/g, (u) => `\u0001${urls.push(u) - 1}\u0001`);

  const take = (re: RegExp, use: (m: RegExpExecArray) => boolean) => {
    const global = new RegExp(re.source, 'giu');
    let m: RegExpExecArray | null;
    while ((m = global.exec(text))) {
      if (use(m)) {
        text = `${text.slice(0, m.index)} ${text.slice(m.index + m[0].length)}`;
        return;
      }
      global.lastIndex = m.index + 1;
    }
  };

  take(/\{([^}]+)\}/, (m) => Boolean((out.deadline = parseDate(m[1], ctx.today))));

  // Longest name first, so "#AI Research Projects" is not read as "#AI".
  const byLength = <T extends { name: string }>(list: T[]) => [...list].sort((a, b) => plain(b.name).length - plain(a.name).length);
  const emoji = '[\\p{Extended_Pictographic}\\uFE0F\\u200D]';
  const named = <T extends { name: string }>(mark: string, list: T[]): T | null => {
    for (const item of byLength(list)) {
      const words = plain(item.name).split(' ').filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      if (!words.length) continue;
      // The name may be typed with or without its emoji; emoji elsewhere in the title stay.
      const re = new RegExp(`(\\s)${mark}(?:\\s|${emoji})*${words.join(`(?:\\s|${emoji})+`)}${emoji}*(?=\\s)`, 'iu');
      if (re.test(text)) {
        text = text.replace(re, '$1');
        return item;
      }
    }
    return null;
  };
  out.project = named('#', ctx.projects)?.id ?? null;
  const target = out.project ?? ctx.currentProject;
  out.section = named('/', ctx.sections.filter((s) => s.projectId === target))?.id ?? null;

  for (; !ctx.noLabels;) {
    const before = out.labels.length;
    take(/(?<=\s)@([\p{L}\p{N}_-]+)(?=\s)/u, (m) => Boolean(out.labels.push(m[1])));
    if (out.labels.length === before) break;
  }
  take(/(?<=\s)p([1-4])(?=\s)/, (m) => Boolean((out.priority = +m[1] as Priority)));
  take(/(?<=\s)~(\d{1,2})(?=\s)/, (m) => Boolean((out.estimate = Math.min(20, +m[1]))));

  // Repeats come before single dates, so "every monday" is not read as "monday".
  const each = `(?:${DOWS})`;
  take(new RegExp(`(?<=\\s)(every!?) (${each}(?:\\s*,\\s*${each})*)(?=\\s)`), (m) => {
    out.recurrence = { every: 1, unit: 'week', days: m[2].toLowerCase().split(/\s*,\s*/).map((d) => DOW[d]), ...(m[1].endsWith('!') && { fromDone: true }) };
    return true;
  });
  if (!out.recurrence) {
    take(/(?<=\s)(?:(every!?) (?:(\d{1,3}) )?(day|weekday|week|month|year)s?|(daily|weekly|monthly|yearly))(?=\s)/, (m) => {
      const unit = m[3]?.toLowerCase() ?? ({ daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year' } as const)[m[4].toLowerCase() as 'daily'];
      out.recurrence = { every: Math.max(1, +(m[2] ?? 1)), unit: unit as Recurrence['unit'], ...(m[1]?.endsWith('!') && { fromDone: true }) };
      return true;
    });
  }

  for (const [re, build] of DATE_RULES) {
    if (out.due) break;
    take(new RegExp(`(?<=\\s)${re.source}(?=\\s)`), (m) => {
      const lower = m.map((g) => g?.toLowerCase()) as unknown as RegExpExecArray;
      // "sat", "sun" and "wed" are ordinary words too: only read them as days after "on" or "next".
      if (/^(sat|sun|wed)$/.test(lower[0])) return false;
      return Boolean((out.due = build(lower, ctx.today)));
    });
  }

  take(/(?<=\s)(?:at )(\d{1,2})(?::(\d{2}))?\s?(am|pm)?(?=\s)/, (m) => Boolean((out.time = parseTime(m[1], m[2], m[3]?.toLowerCase()))));
  if (!out.time) take(/(?<=\s)(\d{1,2})(?::(\d{2}))?\s?(am|pm)(?=\s)/, (m) => Boolean((out.time = parseTime(m[1], m[2], m[3].toLowerCase()))));
  if (!out.time) take(/(?<=\s)([01]?\d|2[0-3]):([0-5]\d)(?=\s)/, (m) => Boolean((out.time = parseTime(m[1], m[2], undefined))));

  if (out.recurrence && !out.due) out.due = firstOccurrence(out.recurrence, ctx.today);
  if (out.time && !out.due) out.due = ctx.today;

  out.title = text.replace(/\s+/g, ' ').trim().replace(/\u0001(\d+)\u0001/g, (_, i) => urls[+i]);
  return out;
}

/** Splits pasted lines into tasks; leading indentation or list markers set the depth. */
export function outline(text: string): { title: string; depth: number }[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const stack: number[] = [];
  return lines.map((line) => {
    const indent = line.match(/^\s*/)![0].replace(/\t/g, '    ').length;
    while (stack.length && stack[stack.length - 1] >= indent) stack.pop();
    const depth = Math.min(stack.length, 4);
    stack.push(indent);
    return { title: line.trim().replace(/^(?:[-*+•]|\d+[.)])\s+(?:\[[ xX]?\]\s*)?|^\[[ xX]?\]\s*/, ''), depth };
  });
}
