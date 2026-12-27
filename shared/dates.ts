import type { Recurrence } from './types';

export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number) => String(n).padStart(2, '0');

/** Days are handled as YYYY-MM-DD strings; arithmetic is done in UTC so it never hits DST. */
export const toUtc = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};
export const fromUtc = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

export function dayKey(ts: number = Date.now(), timeZone?: string): string {
  if (timeZone) {
    try {
      return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ts);
    } catch { /* unknown zone: fall through to the machine's own */ }
  }
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export const addDays = (day: string, n: number) => {
  const d = toUtc(day);
  d.setUTCDate(d.getUTCDate() + n);
  return fromUtc(d);
};

export function addMonths(day: string, n: number) {
  const d = toUtc(day);
  const want = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(want, last));
  return fromUtc(d);
}

export const weekday = (day: string) => toUtc(day).getUTCDay();
export const diffDays = (a: string, b: string) => Math.round((toUtc(a).getTime() - toUtc(b).getTime()) / 86_400_000);

/** The next day after `from` that falls on `dow`. */
export const nextDow = (from: string, dow: number) => addDays(from, ((dow - weekday(from) + 6) % 7) + 1);

export const weekStartOf = (day: string, weekStart = 1) => addDays(day, -((weekday(day) - weekStart + 7) % 7));

export function formatDay(day: string, today: string): string {
  const diff = diffDays(day, today);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  if (diff > 1 && diff < 7) return DAY_NAMES[weekday(day)];
  const d = toUtc(day);
  const year = d.getUTCFullYear() === toUtc(today).getUTCFullYear() ? '' : ` ${d.getUTCFullYear()}`;
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${year}`;
}

export function recurrenceText(r: Recurrence): string {
  const bang = r.fromDone ? 'every!' : 'every';
  if (r.unit === 'weekday') return `${bang} weekday`;
  if (r.unit === 'week' && r.days?.length) {
    return `${bang} ${r.days.map((d) => DAY_NAMES[d].slice(0, 3).toLowerCase()).join(', ')}`;
  }
  return r.every === 1 ? `${bang} ${r.unit}` : `${bang} ${r.every} ${r.unit}s`;
}

function step(day: string, rule: Recurrence): string {
  // A broken rule must still move forward, or finding the next date would never end.
  const r = { ...rule, every: Math.max(1, Math.floor(rule.every) || 1) };
  if (r.unit === 'day') return addDays(day, r.every);
  if (r.unit === 'month') return addMonths(day, r.every);
  if (r.unit === 'year') return addMonths(day, r.every * 12);
  if (r.unit === 'weekday') {
    let d = addDays(day, 1);
    while (weekday(d) === 0 || weekday(d) === 6) d = addDays(d, 1);
    return d;
  }
  if (r.days?.length) return r.days.map((dow) => nextDow(day, dow)).sort()[0];
  return addDays(day, 7 * r.every);
}

/** When a repeating task is done: the next date after today that the pattern allows. */
export function nextOccurrence(due: string | null, r: Recurrence, today: string): string {
  let day = r.fromDone || !due ? today : due;
  do day = step(day, r);
  while (day <= today);
  return day;
}

/** The first date for a new repeating task that was given no date. */
export function firstOccurrence(r: Recurrence, today: string): string {
  if (r.unit === 'weekday') return weekday(today) === 0 || weekday(today) === 6 ? step(today, r) : today;
  if (r.unit === 'week' && r.days?.length) return r.days.includes(weekday(today)) ? today : step(today, r);
  return today;
}
