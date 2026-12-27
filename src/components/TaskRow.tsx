import { forwardRef, type CSSProperties, type HTMLAttributes } from 'react';
import { formatDay, recurrenceText } from '../../shared/dates';
import { descendants, indent, outdent } from '../../shared/ops';
import { focusOf, occurrenceSessions } from '../../shared/select';
import type { Task } from '../../shared/types';
import { act, snapshot, today, useStore } from '../store/store';
import { confirmDelete, copyTask, deleteTask, patchTask, toggleDone, togglePlan } from '../lib/actions';
import { focusOn, useCycle } from '../lib/bridge';
import { openTask } from '../lib/router';
import { setUi, useUi } from '../lib/ui';
import { Cycles, Menu, type MenuItem } from './common';
import { Icon } from './Icons';
import { RichTitle } from './RichTitle';

export function Check({ task }: { task: Task }) {
  const done = Boolean(task.completedAt);
  return (
    <button type="button" className={`check ${done ? 'done' : `p${task.priority}`}`} role="checkbox" aria-checked={done}
      aria-label={done ? `Reopen: ${task.title}` : `Complete: ${task.title}`} onClick={(e) => { e.stopPropagation(); toggleDone(task); }}>
      <Icon name="check" size={13} />
    </button>
  );
}

export function taskMenu(task: Task): (MenuItem | null)[] {
  const pick = (kind: 'date' | 'deadline' | 'priority' | 'labels' | 'move') => () => setUi({ picker: { kind, id: task.id } });
  return [
    { label: 'Open', icon: <Icon name="open" size={16} />, hint: 'Enter', onSelect: () => openTask(task.id) },
    { label: task.plannedFor === today() ? 'Remove from Today' : 'Plan for Today', icon: <Icon name="today" size={16} />, hint: 'P', onSelect: () => togglePlan(task) },
    task.completedAt ? null : { label: 'Focus with Deep Cycle', icon: <Icon name="focus" size={16} />, onSelect: () => focusOn(task) },
    null,
    { label: 'Date', icon: <Icon name="calendar" size={16} />, hint: 'T', onSelect: pick('date') },
    { label: 'Deadline', icon: <Icon name="flag" size={16} />, hint: 'D', onSelect: pick('deadline') },
    { label: 'Priority', icon: <Icon name="flag" size={16} />, hint: 'Y', onSelect: pick('priority') },
    { label: 'Labels', icon: <Icon name="tag" size={16} />, hint: 'L', onSelect: pick('labels') },
    { label: 'Move to', icon: <Icon name="inbox" size={16} />, hint: 'V', onSelect: pick('move') },
    { label: task.someday ? 'Bring back from Someday' : 'Park in Someday', icon: <Icon name="someday" size={16} />, onSelect: () => patchTask(task.id, { someday: !task.someday, plannedFor: null }, task.someday ? 'Brought back' : 'Parked in Someday') },
    null,
    { label: 'Make sub-task', icon: <Icon name="tree" size={16} />, hint: 'Tab', onSelect: () => act('Indented', (d, c) => indent(d, c, task.id)) },
    ...(task.parentId ? [{ label: 'Move up a level', icon: <Icon name="tree" size={16} />, hint: '⇧Tab', onSelect: () => act('Outdented', (d, c) => outdent(d, c, task.id)) }] : []),
    { label: 'Duplicate', icon: <Icon name="plus" size={16} />, onSelect: () => copyTask(task.id) },
    { label: 'Delete', icon: <Icon name="trash" size={16} />, danger: true, onSelect: () => removeWithCare(task) },
  ];
}

export function removeWithCare(task: Task) {
  const count = descendants(snapshot, task.id).length;
  if (count) confirmDelete('Delete task and sub-tasks?', `This also deletes ${count} sub-task${count === 1 ? '' : 's'}.`, () => deleteTask(task.id));
  else deleteTask(task.id);
}

export interface RowProps extends HTMLAttributes<HTMLDivElement> {
  task: Task;
  depth?: number;
  showProject?: boolean;
  focusButton?: boolean;
  collapsible?: boolean;
}

export const TaskRow = forwardRef<HTMLDivElement, RowProps>(function TaskRow(
  { task, depth = 0, showProject, focusButton, collapsible = true, className = '', style, ...rest }, ref,
) {
  const s = useStore();
  const { cursor } = useUi();
  const cycle = useCycle();
  const now = today();
  const kids = descendants(s, task.id);
  const doneKids = kids.filter((k) => k.completedAt).length;
  const comments = s.all('comments').filter((c) => c.taskId === task.id).length;
  const focus = focusOf(occurrenceSessions(s, task));
  const project = showProject ? s.get('projects', task.projectId) : undefined;
  const parent = showProject && task.parentId ? s.get('tasks', task.parentId) : undefined;
  const labels = task.labels.map((id) => s.get('labels', id)).filter((l) => l !== undefined);
  const late = (d: string | null) => Boolean(d && d < now && !task.completedAt);
  const planned = task.plannedFor === now;
  const focusing = cycle.taskId === task.id && (cycle.phase === 'focus' || cycle.phase === 'paused');
  const hasMeta = task.due || task.deadline || labels.length || kids.length || comments || showProject || task.estimate || focus.cycles || task.recurrence;

  return (
    <div ref={ref} data-task={task.id} className={`row-task ${cursor === task.id ? 'cursor' : ''} ${className}`}
      style={{ marginLeft: depth * 28, ...(style as CSSProperties) }}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('button, a, input')) return;
        setUi({ cursor: task.id });
        openTask(task.id);
      }} {...rest}>
      {collapsible && kids.length > 0 && (
        <button type="button" className="icon-btn" style={{ position: 'absolute', left: -28, top: 4, width: 26 }} aria-label={task.collapsed ? 'Show sub-tasks' : 'Hide sub-tasks'}
          aria-expanded={!task.collapsed} onClick={() => patchTask(task.id, { collapsed: !task.collapsed }, null)}>
          <Icon name={task.collapsed ? 'chevron' : 'down'} size={15} />
        </button>
      )}
      <Check task={task} />
      <div className="flex-1 min-w-0">
        <div className={`${task.completedAt ? 'title-done' : ''} break-words`}>
          <button type="button" className="text-left" onClick={() => { setUi({ cursor: task.id }); openTask(task.id); }}><RichTitle text={task.title} /></button>
        </div>
        {task.description && <div className="text-soft text-sm truncate">{task.description.replace(/[#*_`>]/g, '').split('\n')[0]}</div>}
        {hasMeta ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-soft mt-0.5">
            {(task.estimate > 0 || focus.cycles > 0) && <Cycles estimate={task.estimate} done={focus.cycles} />}
            {kids.length > 0 && (
              <span className="inline-flex items-center gap-1.5"><Icon name="tree" size={13} />{doneKids}/{kids.length}
                <span className="progress" style={{ width: 44 }}><i style={{ width: `${(100 * doneKids) / kids.length}%` }} /></span>
              </span>
            )}
            {task.due && (
              <span className="inline-flex items-center gap-1" style={{ color: late(task.due) ? 'var(--red)' : task.due === now ? 'var(--sea)' : undefined }}>
                <Icon name={task.recurrence ? 'repeat' : 'calendar'} size={13} />{formatDay(task.due, now)}{task.time && ` ${task.time}`}
                {task.recurrence && <span className="sr-only">, repeats {recurrenceText(task.recurrence)}</span>}
              </span>
            )}
            {task.deadline && <span className="inline-flex items-center gap-1" style={{ color: late(task.deadline) ? 'var(--red)' : undefined }}><Icon name="flag" size={13} />{formatDay(task.deadline, now)}</span>}
            {comments > 0 && <span className="inline-flex items-center gap-1"><Icon name="comment" size={13} />{comments}</span>}
            {labels.map((l) => <span key={l.id}>@{l.name}</span>)}
            {showProject && <span className="ml-auto truncate max-w-[60%]">{project?.name ?? 'Inbox'}{parent && ` / ${parent.title.slice(0, 30)}`}</span>}
          </div>
        ) : null}
      </div>
      <div className="row-actions">
        {!task.completedAt && (focusButton || focusing) && (
          <button type="button" className={`btn ${focusing ? 'primary' : ''}`} style={{ padding: '3px 9px' }} onClick={() => focusOn(task)}>
            {focusing ? 'Focusing' : 'Focus'}
          </button>
        )}
        {!task.completedAt && (
          <button type="button" className={`icon-btn reveal desktop ${planned ? 'on' : ''}`} aria-pressed={planned}
            aria-label={planned ? 'Remove from Today' : 'Plan for Today'} title={planned ? 'Remove from Today' : 'Plan for Today'} onClick={() => togglePlan(task)}>
            <Icon name="today" />
          </button>
        )}
        <Menu label="Task actions" className="icon-btn reveal" trigger={<Icon name="more" />} items={() => taskMenu(task)} />
      </div>
    </div>
  );
});
