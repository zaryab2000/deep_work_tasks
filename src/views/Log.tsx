import { useState } from 'react';
import { addDays, DAY_NAMES, formatDay, MONTHS, toUtc, weekday, weekStartOf } from '../../shared/dates';
import { setDone } from '../../shared/ops';
import { duration, rangeReport } from '../../shared/select';
import { act, today, useSettings, useStore } from '../store/store';
import { openTask } from '../lib/router';
import { Empty } from '../components/common';
import { Icon } from '../components/Icons';

const clock = (ts: number) => new Date(ts).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const short = (day: string) => `${toUtc(day).getUTCDate()} ${MONTHS[toUtc(day).getUTCMonth()]}`;

/** Hours of deep work and tasks finished: what replaces karma. */
export function Log() {
  const s = useStore();
  const settings = useSettings();
  const [back, setBack] = useState(0);
  const [shown, setShown] = useState(100);
  const now = today();
  const start = addDays(weekStartOf(now, settings.weekStart), -7 * back);
  const week = rangeReport(s, start, addDays(start, 6));
  const max = Math.max(3_600_000, ...week.days.map((d) => d.focusMs));
  const byProject = new Map<string, number>();
  for (const x of week.sessions) {
    const task = s.get('tasks', x.taskId);
    const name = task ? s.get('projects', task.projectId)?.name ?? 'Inbox' : 'Other';
    byProject.set(name, (byProject.get(name) ?? 0) + x.focusMs);
  }
  const history = s.all('completions').sort((a, b) => b.at - a.at);
  const days = new Map<string, typeof history>();
  for (const c of history.slice(0, shown)) {
    const day = new Date(c.at).toLocaleDateString('en-CA');
    days.set(day, [...(days.get(day) ?? []), c]);
  }
  const goal = (label: string, value: number, target: number, text: string) => (
    <div className="card p-4">
      <div className="text-soft text-sm">{label}</div>
      <div className="font-display font-bold text-3xl">{text}</div>
      <div className="progress mt-2"><i style={{ width: `${Math.min(100, target ? (100 * value) / target : 0)}%` }} /></div>
    </div>
  );

  return (
    <div className="page">
      <h1 className="mb-1">Log</h1>
      <div className="flex items-center gap-2 mb-4">
        <button type="button" className="icon-btn border border-line" aria-label="Previous week" onClick={() => setBack(back + 1)}>‹</button>
        <span className="text-soft">{back === 0 ? 'This week' : `${short(start)} to ${short(addDays(start, 6))}`}</span>
        <button type="button" className="icon-btn border border-line" aria-label="Next week" disabled={back === 0} onClick={() => setBack(back - 1)}>›</button>
      </div>
      <div className="grid sm:grid-cols-2 gap-3">
        {goal(`Deep work, goal ${settings.weeklyHours}h`, week.focusMs, settings.weeklyHours * 3_600_000, duration(week.focusMs))}
        {goal(`Tasks finished, goal ${settings.weeklyTasks}`, week.done, settings.weeklyTasks, String(week.done))}
      </div>

      <section className="card p-4 mt-3" aria-label="Focus by day">
        <div className="flex gap-2 items-end" style={{ height: 130 }}>
          {week.days.map((d) => (
            <div key={d.day} className="flex-1 flex flex-col justify-end items-center h-full gap-1" title={`${duration(d.focusMs)} focused, ${d.done} finished`}>
              <span className="text-xs text-soft">{d.focusMs ? duration(d.focusMs) : ''}</span>
              <div style={{ width: '100%', maxWidth: 44, height: `${(100 * d.focusMs) / max}%`, minHeight: 3, borderRadius: 4, background: d.focusMs ? 'var(--cobalt)' : 'var(--line)' }} />
              <span className={`text-xs ${d.day === now ? 'text-cobalt font-bold' : 'text-soft'}`}>{DAY_NAMES[weekday(d.day)].slice(0, 3)}</span>
              <span className="text-xs text-soft">{d.done || '·'}</span>
            </div>
          ))}
        </div>
        <p className="text-soft text-xs mt-2">Bars are focused time. The number under each day is tasks finished.</p>
      </section>

      {byProject.size > 0 && (
        <section className="mt-6">
          <h2 className="mb-1">Where the hours went</h2>
          {[...byProject].sort((a, b) => b[1] - a[1]).map(([name, ms]) => (
            <div key={name} className="flex gap-3 border-b border-line py-1.5"><span className="flex-1">{name}</span><span className="text-soft">{duration(ms)}</span></div>
          ))}
        </section>
      )}

      {week.sessions.length > 0 && (
        <section className="mt-6">
          <h2 className="mb-1">Cycles</h2>
          {week.sessions.slice(0, 50).map((x) => (
            <div key={x.id} className="border-b border-line py-1.5">
              <div className="flex gap-3">
                <button type="button" className="flex-1 text-left min-w-0 truncate" onClick={() => s.get('tasks', x.taskId) && openTask(x.taskId)}>{x.title}</button>
                <span className="text-soft text-sm whitespace-nowrap">{formatDay(new Date(x.startedAt).toLocaleDateString('en-CA'), now)} {clock(x.startedAt)}, {duration(x.focusMs)}</span>
              </div>
              {x.note && <div className="text-soft text-sm">{x.note}</div>}
            </div>
          ))}
        </section>
      )}

      <section className="mt-8">
        <h2 className="mb-1">Completed</h2>
        {!history.length && <Empty title="Nothing finished yet">Ticked tasks collect here, with no time limit.</Empty>}
        {[...days].map(([day, items]) => (
          <div key={day} className="mt-3">
            <h3 className="text-soft">{formatDay(day, now)}</h3>
            {items.map((c) => {
              const task = s.get('tasks', c.taskId);
              return (
                <div key={c.id} className="flex items-center gap-2 border-b border-line py-1">
                  <span className="text-sea"><Icon name="check" size={16} /></span>
                  <button type="button" className="flex-1 text-left min-w-0 truncate" onClick={() => task && openTask(task.id)}>{c.title}</button>
                  <span className="text-soft text-xs">{clock(c.at)}</span>
                  {task?.completedAt && <button type="button" className="link text-xs" onClick={() => act('Task reopened', (d, ctx) => setDone(d, ctx, task.id, false))}>Reopen</button>}
                </div>
              );
            })}
          </div>
        ))}
        {history.length > shown && <button type="button" className="btn mt-3" onClick={() => setShown(shown + 200)}>Show older</button>}
      </section>
    </div>
  );
}
