import { useEffect, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import { dayKey, formatDay, recurrenceText } from '../../shared/dates';
import { ancestors, children, updateTask } from '../../shared/ops';
import { duration, focusOf, occurrenceSessions } from '../../shared/select';
import { newId } from '../../shared/merge';
import { LIMITS, MAX_CYCLES } from '../../shared/limits';
import type { Task } from '../../shared/types';
import { act, today, useSettings, useStore, zone } from '../store/store';
import { confirmDelete, deleteTask, patchTask, togglePlan } from '../lib/actions';
import { focusOn, useCycle } from '../lib/bridge';
import { go, openTask } from '../lib/router';
import { AddTask } from './AddTask';
import { Menu, Minutes, Popover, useEscape } from './common';
import { Icon } from './Icons';
import { DatePicker, LabelList, moveTo, PriorityList, PRIORITY_NAMES, usePlaces } from './pickers';
import { RichTitle } from './RichTitle';
import { Check, taskMenu, TaskRow } from './TaskRow';

/** Click to edit; saves when you leave the box. */
function Editable({ value, onSave, label, placeholder, markdown, className = '', maxLength = LIMITS.text }: {
  value: string; onSave: (v: string) => void; label: string; placeholder: string; markdown?: boolean; className?: string; maxLength?: number;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(value);
  const ref = useRef<HTMLTextAreaElement>(null);
  const shown = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);
  const latest = useRef({ text, value, editing });
  latest.current = { text, value, editing };
  const commit = () => {
    const { text: t, value: v, editing: on } = latest.current;
    latest.current.editing = false;
    setEditing(false);
    const next = markdown ? t.replace(/\s+$/, '') : t.replace(/\s+/g, ' ').trim();
    if (on && next !== v && (markdown || next)) onSave(next);
  };
  // While editing, the box is the top layer: the first Escape throws the edit away,
  // and only the next one closes the panel.
  useEscape(() => {
    latest.current.editing = false;
    refocus.current = true;
    setText(value);
    setEditing(false);
  }, editing);
  useEffect(() => {
    if (!editing && refocus.current) {
      refocus.current = false;
      shown.current?.focus();
    }
  }, [editing]);
  // Closing the panel must not lose what was typed.
  const save = useRef(commit);
  save.current = commit;
  useEffect(() => () => save.current(), []);
  useEffect(() => {
    const el = ref.current;
    if (!editing || !el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [editing, text]);

  if (!editing) {
    const start = () => { setText(value); setEditing(true); };
    return (
      <div ref={shown} role="button" tabIndex={0} aria-label={`Edit ${label}`} className={`rounded-md cursor-text ${className} ${value ? '' : 'text-soft'}`}
        onClick={(e) => { if (!(e.target as HTMLElement).closest('a')) start(); }} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); start(); } }}>
        {!value ? placeholder : markdown
          ? <div className="prose-task"><Markdown components={{ a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noopener noreferrer" /> }}>{value}</Markdown></div>
          : <RichTitle text={value} />}
      </div>
    );
  }
  return (
    <textarea ref={ref} className={`field resize-none ${className}`} value={text} aria-label={label} autoFocus rows={markdown ? 5 : 1}
      maxLength={maxLength} onChange={(e) => setText(e.target.value)} onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (!markdown || e.metaKey || e.ctrlKey)) { e.preventDefault(); refocus.current = true; commit(); }
      }} />
  );
}

function Property({ label, value, children: content, popover }: { label: string; value: string; children: React.ReactNode; popover: (close: () => void) => React.ReactNode }) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  return (
    <div className="flex items-center gap-3 border-b border-line py-1">
      <span className="text-soft text-sm w-20 flex-none">{label}</span>
      <button type="button" aria-label={`${label}: ${value}`} aria-haspopup="dialog" className="flex-1 text-left rounded-md px-1.5 py-1 hover:bg-wash min-w-0" onClick={(e) => setAnchor(e.currentTarget.getBoundingClientRect())}>{content}</button>
      {anchor && <Popover anchor={anchor} onClose={() => setAnchor(null)}>{popover(() => setAnchor(null))}</Popover>}
    </div>
  );
}

function Comments({ task }: { task: Task }) {
  const s = useStore();
  const [text, setText] = useState('');
  const list = s.all('comments').filter((c) => c.taskId === task.id).sort((a, b) => a.createdAt - b.createdAt);
  return (
    <section className="mt-6" aria-label="Comments">
      <h3 className="mb-2">Comments</h3>
      {list.map((c) => (
        <div key={c.id} className="card p-2.5 mb-2">
          <div className="flex justify-between items-center text-soft text-xs">
            <span>{new Date(c.createdAt).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: zone() })}</span>
            <button type="button" className="icon-btn" aria-label="Delete comment" onClick={() => act('Comment deleted', (d) => d.put('comments', c.id, { deleted: true }))}><Icon name="trash" size={15} /></button>
          </div>
          <Editable value={c.body} label="comment" placeholder="Empty" markdown onSave={(body) => act(null, (d) => d.put('comments', c.id, { body }))} />
        </div>
      ))}
      <form className="flex gap-2 items-end" onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim()) return;
        act(null, (d, c) => {
          d.put('comments', newId(), { taskId: task.id, body: text.trim(), createdAt: c.now });
          updateTask(d, c, task.id, {});
          d.put('tasks', task.id, { touchedAt: c.now });
        });
        setText('');
      }}>
        <textarea className="field resize-none" rows={Math.min(6, text.split('\n').length)} value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a comment" aria-label="Add a comment" maxLength={LIMITS.text}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); e.currentTarget.form!.requestSubmit(); } }} />
        <button type="submit" className="btn" disabled={!text.trim()}>Comment</button>
      </form>
    </section>
  );
}

function Focus({ task }: { task: Task }) {
  const s = useStore();
  const cycle = useCycle();
  const settings = useSettings();
  const sessions = s.all('sessions').filter((x) => x.taskId === task.id).sort((a, b) => b.startedAt - a.startedAt);
  const total = focusOf(occurrenceSessions(s, task)); // a repeating task starts again each time
  const ever = focusOf(sessions).ms;
  const size = cycle.connected ? cycle.focusMin : settings.cycleMin;
  const planned = task.estimate * size;
  const spent = Math.round(total.ms / 60_000);
  return (
    <section className="mt-4" aria-label="Focus time">
      <div className="flex items-center justify-between">
        <span className="text-soft text-sm">Size in cycles</span>
        <span className="flex items-center gap-1">
          <button type="button" className="icon-btn border border-line" aria-label="One cycle fewer" disabled={!task.estimate} onClick={() => patchTask(task.id, { estimate: task.estimate - 1 }, null)}>−</button>
          <strong className="w-7 text-center">{task.estimate || '–'}</strong>
          <button type="button" className="icon-btn border border-line" aria-label="One cycle more" disabled={task.estimate >= MAX_CYCLES} onClick={() => patchTask(task.id, { estimate: task.estimate + 1 }, null)}>+</button>
        </span>
      </div>
      {(planned > 0 || spent > 0) && (
        <div className="mt-2 text-cobalt">
          <Minutes total={Math.max(planned, spent)} done={spent} cols={Math.max(planned, spent) > 50 ? 20 : 10} />
          <div className="text-sm text-soft mt-1.5">{duration(total.ms)} focused{planned > 0 && ` of ${duration(planned * 60_000)} planned`}{ever > total.ms && `. ${duration(ever)} over all repeats`}</div>
        </div>
      )}
      {!task.completedAt && <button type="button" className="btn primary w-full mt-2.5" onClick={() => focusOn(task)}><Icon name="focus" size={16} />Focus on this</button>}
      {!cycle.connected && <p className="text-soft text-xs mt-1.5">Timer and blocking need the Deep Cycle extension. <a className="link" href="#/settings">How to connect</a></p>}
      {sessions.length > 0 && (
        <ul className="mt-2 text-sm">
          {sessions.slice(0, 5).map((x) => (
            <li key={x.id} className="border-b border-line py-1">
              <span className="text-soft">{new Date(x.startedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: zone() })}, {duration(x.focusMs)}</span>
              {x.note && <div>{x.note}</div>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function TaskDetail({ id, onClose, page }: { id: string; onClose: () => void; page?: boolean }) {
  const s = useStore();
  const task = s.get('tasks', id);
  const places = usePlaces();
  const now = today();
  if (!task) {
    return <div className="p-8 text-center"><h3>This task no longer exists</h3><button type="button" className="btn mt-3" onClick={onClose}>Close</button></div>;
  }
  const kids = children(s, id);
  const up = ancestors(s, task).reverse();
  const project = s.get('projects', task.projectId);
  const labels = task.labels.map((l) => s.get('labels', l)?.name).filter(Boolean);

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex items-center gap-2 px-4 py-2 border-b border-line">
        <nav className="flex-1 min-w-0 text-sm text-soft truncate" aria-label="Where this task is">
          <button type="button" className="hover:text-ink" onClick={() => go(task.projectId === 'inbox' ? '/inbox' : `/project/${task.projectId}`)}>{project?.name ?? 'Inbox'}</button>
          {up.map((p) => <span key={p.id}> / <button type="button" className="hover:text-ink" onClick={() => (page ? go(`/task/${p.id}`) : openTask(p.id))}>{p.title.slice(0, 40)}</button></span>)}
        </nav>
        {!page && <button type="button" className="icon-btn" aria-label="Open as a page" title="Open as a page" onClick={() => go(`/task/${id}`)}><Icon name="open" /></button>}
        <Menu label="Task actions" trigger={<Icon name="more" />} items={() => taskMenu(task).filter((x) => x?.label !== 'Open')} />
        {!page && <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" /></button>}
      </div>
      <div className="flex-1 min-h-0 overflow-auto md:grid md:grid-cols-[1fr_290px]">
        <div className="p-4 md:overflow-auto">
          <div className="flex gap-3">
            <div className="pt-1.5"><Check task={task} /></div>
            <div className="flex-1 min-w-0">
              <Editable key={`t${id}`} value={task.title} label="task name" placeholder="Task name" maxLength={LIMITS.title} className={`font-display font-bold text-xl ${task.completedAt ? 'title-done' : ''}`} onSave={(title) => patchTask(id, { title })} />
              <Editable key={`d${id}`} value={task.description} label="description" placeholder="Add a description. Markdown works." markdown className="mt-2 min-h-10" onSave={(description) => patchTask(id, { description })} />
            </div>
          </div>
          <section className="mt-5 pl-5 md:pl-0" aria-label="Sub-tasks">
            {kids.length > 0 && (
              <h3 className="flex items-center gap-2 border-b border-line pb-1">Sub-tasks
                <span className="text-soft font-normal">{kids.filter((k) => k.completedAt).length}/{kids.length}</span>
                <span className="progress ml-1" style={{ width: 80 }}><i style={{ width: `${(100 * kids.filter((k) => k.completedAt).length) / kids.length}%` }} /></span>
              </h3>
            )}
            {kids.map((k) => <TaskRow key={k.id} task={k} collapsible={false} />)}
            <AddTask key={id} defaults={{ parentId: id, projectId: task.projectId }} label="Add sub-task" />
          </section>
          <Comments key={id} task={task} />
        </div>
        <aside className="p-4 border-t md:border-t-0 md:border-l border-line md:overflow-auto">
          <button type="button" className={`btn w-full mb-2 ${task.plannedFor === now ? '!border-cobalt text-cobalt' : ''}`} onClick={() => togglePlan(task)}>
            <Icon name="today" size={16} />{task.plannedFor === now ? 'In today’s plan' : 'Plan for today'}
          </button>
          <div className="flex items-center gap-3 border-b border-line py-1">
            <span className="text-soft text-sm w-20 flex-none">Project</span>
            <select className="field !border-0 !bg-transparent !p-1" aria-label="Project and section" value={`${task.projectId}|${task.sectionId ?? ''}`} onChange={(e) => moveTo(id, e.target.value)}>
              {places.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
            </select>
          </div>
          <Property label="Date" value={task.due ? [formatDay(task.due, now), task.time, task.recurrence && recurrenceText(task.recurrence)].filter(Boolean).join(' ') : 'None'} popover={(close) => <DatePicker task={task} kind="date" onDone={close} />}>
            {task.due ? <>{formatDay(task.due, now)} {task.time}{task.recurrence && <div className="text-soft text-xs">{recurrenceText(task.recurrence)}</div>}</> : <span className="text-soft">None</span>}
          </Property>
          <Property label="Deadline" value={task.deadline ? formatDay(task.deadline, now) : 'None'} popover={(close) => <DatePicker task={task} kind="deadline" onDone={close} />}>
            {task.deadline ? formatDay(task.deadline, now) : <span className="text-soft">None</span>}
          </Property>
          <Property label="Priority" value={task.priority < 4 ? PRIORITY_NAMES[task.priority] : 'None'} popover={(close) => <PriorityList value={task.priority} onPick={(p) => { patchTask(id, { priority: p }, null); close(); }} />}>
            {task.priority < 4 ? PRIORITY_NAMES[task.priority] : <span className="text-soft">None</span>}
          </Property>
          <Property label="Labels" value={labels.join(', ') || 'None'} popover={() => <LabelList task={task} />}>
            {labels.length ? labels.map((l) => `@${l}`).join(' ') : <span className="text-soft">None</span>}
          </Property>
          <Focus task={task} />
          <p className="text-soft text-xs mt-4">Added {formatDay(dayKey(task.createdAt, zone()), now)}</p>
          <button type="button" className="btn quiet text-red mt-1 !px-0" onClick={() => confirmDelete('Delete this task?', kids.length ? 'Its sub-tasks are deleted too.' : '', () => { onClose(); deleteTask(id); })}>
            <Icon name="trash" size={16} />Delete task
          </button>
        </aside>
      </div>
    </div>
  );
}
