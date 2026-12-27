import { addDays, dayKey, diffDays, weekStartOf } from './dates';
import { archivedProjectIds, byOrder } from './ops';
import { settingsOf, type Snapshot } from './snapshot';
import type { FocusSession, Task } from './types';

/** Open tasks that belong on screen: not done, not parked, not in an archived project. */
export function openTasks(s: Snapshot, includeSomeday = false): Task[] {
  const hidden = archivedProjectIds(s);
  return s.all('tasks').filter((t) => !t.completedAt && !hidden.has(t.projectId) && (includeSomeday || !t.someday));
}

export const byDue = (a: Task, b: Task) =>
  (a.due ?? '9999').localeCompare(b.due ?? '9999') || (a.time ?? '99').localeCompare(b.time ?? '99') || a.priority - b.priority || byOrder(a, b);

export function todayLists(s: Snapshot, today: string) {
  const hidden = archivedProjectIds(s);
  const all = s.all('tasks').filter((t) => t.plannedFor === today && !hidden.has(t.projectId));
  const planned = all.sort((a, b) => Number(Boolean(a.completedAt)) - Number(Boolean(b.completedAt)) || a.planOrder - b.planOrder);
  const rest = openTasks(s).filter((t) => t.plannedFor !== today);
  return {
    planned,
    due: rest.filter((t) => t.due === today || t.deadline === today).sort(byDue),
    past: rest.filter((t) => (t.due && t.due < today) || (t.deadline && t.deadline < today)).sort(byDue),
    leftOver: rest.filter((t) => t.plannedFor === addDays(today, -1)),
  };
}

/**
 * The focus sessions that count towards a task as it stands now. A repeating task keeps one id
 * for every occurrence, so only the sessions since it was last ticked off count.
 */
export function occurrenceSessions(s: Snapshot, task: Task): FocusSession[] {
  const list = s.all('sessions').filter((x) => x.taskId === task.id);
  if (!task.recurrence) return list;
  const since = s.all('completions').reduce((n, c) => (c.taskId === task.id && c.at > n ? c.at : n), 0);
  return list.filter((x) => x.startedAt >= since);
}

export const focusOf = (list: FocusSession[] | undefined) => ({
  ms: (list ?? []).reduce((n, x) => n + x.focusMs, 0),
  cycles: (list ?? []).filter((x) => x.full).length,
});

/** Untouched for a long time and not scheduled: worth a decision. */
export function sweepCandidates(s: Snapshot, today: string): Task[] {
  const { sweepDays, timeZone } = settingsOf(s);
  return openTasks(s)
    .filter((t) => !t.parentId && !t.plannedFor && !(t.due && t.due >= today))
    .filter((t) => {
      const latest = Math.max(t.touchedAt, t.createdAt, ...s.all('tasks').filter((c) => c.parentId === t.id).map((c) => c.touchedAt));
      return diffDays(today, dayKey(latest, timeZone)) >= sweepDays;
    })
    .sort((a, b) => a.touchedAt - b.touchedAt);
}

export function weekReport(s: Snapshot, today: string) {
  const { weekStart, timeZone } = settingsOf(s);
  const start = weekStartOf(today, weekStart);
  return rangeReport(s, start, addDays(start, 6), timeZone);
}

export function rangeReport(s: Snapshot, from: string, to: string, timeZone?: string) {
  const inRange = (ts: number) => {
    const day = dayKey(ts, timeZone);
    return day >= from && day <= to;
  };
  const completions = s.all('completions').filter((c) => inRange(c.at)).sort((a, b) => b.at - a.at);
  const sessions = s.all('sessions').filter((x) => inRange(x.startedAt)).sort((a, b) => b.startedAt - a.startedAt);
  const days: { day: string; focusMs: number; done: number }[] = [];
  for (let day = from; day <= to && days.length < 366; day = addDays(day, 1)) {
    days.push({
      day,
      focusMs: sessions.filter((x) => dayKey(x.startedAt, timeZone) === day).reduce((n, x) => n + x.focusMs, 0),
      done: completions.filter((c) => dayKey(c.at, timeZone) === day).length,
    });
  }
  return { from, to, completions, sessions, days, focusMs: sessions.reduce((n, x) => n + x.focusMs, 0), done: completions.length };
}

export function duration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
}
