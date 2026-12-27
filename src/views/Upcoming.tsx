import { closestCenter, DndContext, type DragEndEvent } from '@dnd-kit/core';
import { useState } from 'react';
import { addDays, DAY_NAMES, formatDay, MONTHS, toUtc, weekday } from '../../shared/dates';
import { byDue, openTasks } from '../../shared/select';
import { updateTask } from '../../shared/ops';
import { act, today, useStore } from '../store/store';
import { AddTask } from '../components/AddTask';
import { Droppable, Sortable, useDragSensors } from '../components/dnd';
import { TaskRow } from '../components/TaskRow';

export function Upcoming() {
  const s = useStore();
  const sensors = useDragSensors();
  const [days, setDays] = useState(14);
  const now = today();
  const dated = openTasks(s).filter((t) => t.due || t.deadline);
  const past = dated.filter((t) => (t.due && t.due < now) || (t.deadline && t.deadline < now)).sort(byDue);
  const list = Array.from({ length: days }, (_, i) => addDays(now, i));
  const later = dated.filter((t) => (t.due ?? t.deadline)! > list[list.length - 1]).sort(byDue);

  const drop = ({ active, over }: DragEndEvent) => {
    if (!over) return;
    const overId = String(over.id);
    const day = overId.startsWith('day:') ? overId.slice(4) : s.get('tasks', overId)?.due;
    const task = s.get('tasks', String(active.id));
    if (!day || !task || task.due === day) return;
    act(`Moved to ${formatDay(day, now)}`, (d, c) => updateTask(d, c, task.id, { due: day }));
  };

  return (
    <div className="page">
      <h1 className="mb-3">Upcoming</h1>
      <nav className="flex gap-1.5 overflow-x-auto pb-2 mb-3" aria-label="Jump to a day">
        {list.map((day) => (
          <button type="button" key={day} className={`chip flex-col !rounded-lg !px-3 !py-1 ${day === now ? 'on' : ''}`}
            onClick={() => document.getElementById(`day-${day}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
            <span>{DAY_NAMES[weekday(day)].slice(0, 3)}</span><strong className="text-ink">{toUtc(day).getUTCDate()}</strong>
          </button>
        ))}
      </nav>
      {past.length > 0 && <p className="text-soft text-sm mb-3">{past.length === 1 ? '1 task with a past date is' : `${past.length} tasks with a past date are`} waiting quietly on the <a className="link" href="#/today">Today</a> screen.</p>}
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={drop}>
        {list.map((day) => {
          const items = dated.filter((t) => (t.due ?? t.deadline) === day || (t.deadline === day && t.due !== day)).sort(byDue);
          return (
            <Droppable key={day} id={`day:${day}`}>
              <section id={`day-${day}`} className="mb-5">
                <h3 className="border-b border-line pb-1">
                  {toUtc(day).getUTCDate()} {MONTHS[toUtc(day).getUTCMonth()]}
                  <span className="text-soft font-normal ml-2">{day === now ? 'Today' : day === addDays(now, 1) ? 'Tomorrow' : DAY_NAMES[weekday(day)]}</span>
                </h3>
                {items.map((t) => <Sortable key={t.id} id={t.id}><TaskRow task={t} showProject collapsible={false} /></Sortable>)}
                <AddTask defaults={{ due: day }} />
              </section>
            </Droppable>
          );
        })}
      </DndContext>
      {later.length > 0 && (
        <section className="mb-5">
          <h3 className="border-b border-line pb-1">Later</h3>
          {later.map((t) => <TaskRow key={t.id} task={t} showProject collapsible={false} />)}
        </section>
      )}
      <button type="button" className="btn" onClick={() => setDays(days + 14)}>Show two more weeks</button>
    </div>
  );
}
