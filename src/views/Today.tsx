import { closestCenter, DndContext, type DragEndEvent } from '@dnd-kit/core';
import { arrayMove, SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { useState } from 'react';
import { DAY_NAMES, formatDay, MONTHS, toUtc, weekday } from '../../shared/dates';
import { duration, focusOf, occurrenceSessions, sweepCandidates, todayLists, weekReport } from '../../shared/select';
import { planTask, updateTask } from '../../shared/ops';
import type { Task } from '../../shared/types';
import { act, today, useSettings, useStore } from '../store/store';
import { setUi } from '../lib/ui';
import { go } from '../lib/router';
import { AddTask } from '../components/AddTask';
import { Cycles, Empty } from '../components/common';
import { Sortable, useDragSensors } from '../components/dnd';
import { Icon } from '../components/Icons';
import { TaskRow } from '../components/TaskRow';

export function Today() {
  const s = useStore();
  const settings = useSettings();
  const sensors = useDragSensors();
  const [showPast, setShowPast] = useState(false);
  const now = today();
  const { planned, due, past, leftOver } = todayLists(s, now);
  const open = planned.filter((t) => !t.completedAt);

  const cyclesDone = (t: Task) => focusOf(occurrenceSessions(s, t)).cycles;
  const pastDue = (t: Task) => Boolean(t.due && t.due < now);
  const pastDeadline = (t: Task) => Boolean(t.deadline && t.deadline < now);
  const clearPast = (t: Task) => ({
    ...(pastDue(t) && { due: null, time: null, recurrence: null }), ...(pastDeadline(t) && { deadline: null }),
  });
  const estimate = planned.reduce((n, t) => n + (t.estimate || 0), 0);
  const left = open.reduce((n, t) => n + Math.max(0, t.estimate - cyclesDone(t)), 0);
  const unsized = open.filter((t) => !t.estimate).length;
  const report = weekReport(s, now);
  const todayMs = report.days.find((d) => d.day === now)?.focusMs ?? 0;
  const sweep = Date.now() - settings.lastSweep > 7 * 86_400_000 ? sweepCandidates(s, now).length : 0;
  const d = toUtc(now);

  const reorder = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const ids = planned.map((t) => t.id);
    const next = arrayMove(ids, ids.indexOf(String(active.id)), ids.indexOf(String(over.id)));
    act(null, (draft) => next.forEach((id, i) => draft.put('tasks', id, { planOrder: i + 1 })));
  };

  return (
    <div className="page">
      <header className="mb-5">
        <h1>Today</h1>
        <div className="text-soft">{DAY_NAMES[weekday(now)]} {d.getUTCDate()} {MONTHS[d.getUTCMonth()]}</div>
      </header>

      <div className="card p-4 mb-5">
        <div className="flex items-baseline justify-between gap-3 flex-wrap">
          <div>
            <span className="font-display font-bold text-2xl">{left ? `${left} ${left === 1 ? 'cycle' : 'cycles'} to go` : estimate ? 'Plan done' : 'No cycles planned'}</span>
            {left > 0 && <span className="text-soft ml-2">{duration(left * settings.cycleMin * 60_000)} of focus</span>}
          </div>
          <span className="text-soft text-sm">{duration(todayMs)} focused today, {duration(report.focusMs)} of {settings.weeklyHours}h this week</span>
        </div>
        {(estimate > 0) && (
          <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-2">
            {planned.filter((t) => t.estimate).map((t) => <Cycles key={t.id} estimate={t.estimate} done={cyclesDone(t)} />)}
          </div>
        )}
        {unsized > 0 && <div className="text-soft text-sm mt-2">{unsized} planned {unsized === 1 ? 'task has' : 'tasks have'} no size yet. Open a task to give it cycles, or type ~2 when adding it.</div>}
      </div>

      {sweep > 0 && (
        <button type="button" className="card p-3 mb-5 w-full flex items-center gap-3 text-left" onClick={() => setUi({ sweep: true })}>
          <span className="text-cobalt"><Icon name="broom" size={20} /></span>
          <span className="flex-1">Weekly sweep: {sweep} {sweep === 1 ? 'task has' : 'tasks have'} not been touched in {settings.sweepDays} days.</span>
          <span className="btn">Review</span>
        </button>
      )}

      <section aria-label="Planned">
        <div className="flex items-center justify-between">
          <h2>The plan</h2>
          <button type="button" className="btn" onClick={() => setUi({ planner: true })}><Icon name="plus" size={16} />Pick tasks</button>
        </div>
        {planned.length === 0 ? (
          <Empty title="Nothing picked for today">
            <p>Choose a few tasks you will really work on.</p>
            <button type="button" className="btn primary mt-3" onClick={() => setUi({ planner: true })}>Plan my day</button>
          </Empty>
        ) : (
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={reorder}>
            <SortableContext items={planned.map((t) => t.id)} strategy={verticalListSortingStrategy}>
              {planned.map((t) => <Sortable key={t.id} id={t.id}><TaskRow task={t} showProject focusButton collapsible={false} /></Sortable>)}
            </SortableContext>
          </DndContext>
        )}
        <AddTask defaults={{}} extra={{ plannedFor: now, planOrder: Date.now() }} label="Add a task to today" />
      </section>

      {leftOver.length > 0 && planned.length === 0 && (
        <button type="button" className="link mt-1" onClick={() => act('Carried over', (dr, c) => leftOver.forEach((t) => planTask(dr, c, t.id, now)))}>
          Bring over {leftOver.length} unfinished from yesterday
        </button>
      )}

      {due.length > 0 && (
        <section className="mt-8" aria-label="Due today">
          <h2 className="mb-1">Due today</h2>
          {due.map((t) => <TaskRow key={t.id} task={t} showProject focusButton collapsible={false} />)}
        </section>
      )}

      {past.length > 0 && (
        <section className="mt-8" aria-label="Past date">
          <div className="flex items-center gap-3 border-b border-line pb-1">
            <button type="button" className="flex items-center gap-2 flex-1 text-left" aria-expanded={showPast} onClick={() => setShowPast(!showPast)}>
              <Icon name={showPast ? 'down' : 'chevron'} size={15} /><h3 className="text-soft">Past date ({past.length})</h3>
            </button>
            {showPast && <button type="button" className="link text-sm" onClick={() => act(`Cleared ${past.length} dates`, (dr, c) => past.forEach((t) => updateTask(dr, c, t.id, clearPast(t))))}>Clear all dates</button>}
          </div>
          {showPast && past.map((t) => (
            <div key={t.id}>
              <TaskRow task={t} showProject collapsible={false} />
              <div className="flex gap-2 pl-9 py-1">
                <button type="button" className="chip" onClick={() => act('Moved to today', (dr, c) => updateTask(dr, c, t.id, { ...(pastDue(t) && { due: now }), ...(pastDeadline(t) && { deadline: now }) }))}>{formatDay(now, now)}</button>
                <button type="button" className="chip" onClick={() => setUi({ picker: { kind: pastDue(t) ? 'date' : 'deadline', id: t.id } })}>New date</button>
                <button type="button" className="chip" onClick={() => act('Date cleared', (dr, c) => updateTask(dr, c, t.id, clearPast(t)))}>Clear</button>
              </div>
            </div>
          ))}
        </section>
      )}
      <div className="mt-10"><button type="button" className="link text-sm" onClick={() => go('/log')}>See this week in the Log</button></div>
    </div>
  );
}
