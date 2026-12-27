import { useState } from 'react';
import { addDays, firstOccurrence, formatDay, nextDow, recurrenceText, weekday } from '../../shared/dates';
import { byOrder, labelId, move } from '../../shared/ops';
import { quickAdd } from '../../shared/quickadd';
import { INBOX, type Priority, type Task } from '../../shared/types';
import { act, today, useStore } from '../store/store';
import { patchTask } from '../lib/actions';
import { setUi, useUi } from '../lib/ui';
import { Modal } from './common';
import { Icon } from './Icons';

/** Quick days, a calendar, or words: "next fri", "in 2 weeks", "every monday". */
export function DatePicker({ task, kind, onDone }: { task: Task; kind: 'date' | 'deadline'; onDone: () => void }) {
  const [text, setText] = useState('');
  const now = today();
  const value = kind === 'date' ? task.due : task.deadline;
  const save = (fields: Partial<Task>) => { patchTask(task.id, fields, kind === 'date' ? 'Date changed' : 'Deadline changed'); onDone(); };
  const set = (day: string | null) => save(kind === 'date' ? { due: day, ...(day ? {} : { time: null, recurrence: null }) } : { deadline: day });
  const parsed = text.trim() ? quickAdd(`x ${text}`, { today: now, projects: [], sections: [] }) : null;
  const understood = parsed && parsed.title === 'x';
  const quick: [string, string][] = [['Today', now], ['Tomorrow', addDays(now, 1)], ['Weekend', weekday(now) === 6 ? addDays(now, 7) : nextDow(now, 6)], ['Next week', nextDow(now, 1)]];
  return (
    <form className="flex flex-col gap-2 p-1" style={{ minWidth: 240 }} onSubmit={(e) => {
      e.preventDefault();
      if (!understood) return;
      if (kind === 'deadline') return save({ deadline: parsed.deadline ?? parsed.due });
      const recurrence = parsed.recurrence ?? task.recurrence;
      save({
        due: parsed.recurrence && !/\d|today|tom|next|mon|tue|wed|thu|fri|sat|sun/i.test(text) ? task.due ?? firstOccurrence(parsed.recurrence, now) : parsed.due ?? task.due,
        time: parsed.time ?? task.time, recurrence,
      });
    }}>
      <input className="field" value={text} onChange={(e) => setText(e.target.value)} aria-label={kind === 'date' ? 'Type a date' : 'Type a deadline'}
        placeholder={kind === 'date' ? 'next fri, 5pm, every week' : 'next fri, 28 dec'} autoFocus={matchMedia('(hover: hover)').matches} />
      {text.trim() && (
        <button type="submit" className="menu-item" disabled={!understood}>
          {understood
            ? <span>{[parsed.due && formatDay(parsed.due, now), parsed.time, parsed.recurrence && recurrenceText(parsed.recurrence)].filter(Boolean).join(', ') || 'Press Enter'}</span>
            : <span className="text-soft">Not a date yet</span>}
        </button>
      )}
      {quick.map(([label, day]) => (
        <button type="button" key={label} className="menu-item" onClick={() => set(day)}>
          <span className="flex-1">{label}</span><span className="text-soft text-xs">{formatDay(day, now) === label ? '' : formatDay(day, now)}</span>
        </button>
      ))}
      <input type="date" className="field" value={value ?? ''} aria-label="Pick from calendar" onChange={(e) => e.target.value && set(e.target.value)} />
      {kind === 'date' && (
        <label className="flex items-center gap-2 text-sm text-soft">Time
          <input type="time" className="field" value={task.time ?? ''} onChange={(e) => patchTask(task.id, { time: e.target.value || null, due: task.due ?? now }, null)} />
        </label>
      )}
      {value && <button type="button" className="menu-item danger" onClick={() => set(null)}>{kind === 'date' ? 'Remove date' : 'Remove deadline'}</button>}
    </form>
  );
}

export const PRIORITY_NAMES: Record<Priority, string> = { 1: 'P1, urgent', 2: 'P2, high', 3: 'P3, medium', 4: 'No priority' };

export function PriorityList({ value, onPick }: { value: Priority; onPick: (p: Priority) => void }) {
  return (
    <>
      {([1, 2, 3, 4] as Priority[]).map((p) => (
        <button type="button" key={p} className="menu-item" onClick={() => onPick(p)}>
          <span style={{ color: p === 1 ? 'var(--red)' : p === 2 ? 'var(--amber)' : p === 3 ? 'var(--cobalt)' : 'var(--soft)' }}><Icon name="flag" size={16} /></span>
          <span className="flex-1">{PRIORITY_NAMES[p]}</span>
          {value === p && <Icon name="check" size={15} />}
        </button>
      ))}
    </>
  );
}

export function LabelList({ task }: { task: Task }) {
  const s = useStore();
  const [text, setText] = useState('');
  const labels = s.all('labels').sort((a, b) => a.name.localeCompare(b.name));
  const shown = labels.filter((l) => l.name.toLowerCase().includes(text.toLowerCase()));
  const toggle = (id: string) => patchTask(task.id, { labels: task.labels.includes(id) ? task.labels.filter((x) => x !== id) : [...task.labels, id] }, null);
  return (
    <form className="flex flex-col gap-1 p-1" onSubmit={(e) => {
      e.preventDefault();
      const name = text.trim().replace(/^@/, '').replace(/\s+/g, '-');
      if (!name) return;
      act(null, (d, c) => {
        const id = labelId(d, c, name);
        d.put('tasks', task.id, { labels: [...new Set([...task.labels, id])], touchedAt: c.now });
      });
      setText('');
    }}>
      <input className="field" value={text} onChange={(e) => setText(e.target.value)} placeholder="Find or create a label" aria-label="Find or create a label" autoFocus={matchMedia('(hover: hover)').matches} />
      {shown.map((l) => (
        <button type="button" key={l.id} className="menu-item" onClick={() => toggle(l.id)}>
          <Icon name="tag" size={15} /><span className="flex-1">{l.name}</span>
          {task.labels.includes(l.id) && <Icon name="check" size={15} />}
        </button>
      ))}
      {text.trim() && !labels.some((l) => l.name.toLowerCase() === text.trim().toLowerCase()) && (
        <button type="submit" className="menu-item"><Icon name="plus" size={15} /> Create “{text.trim()}”</button>
      )}
    </form>
  );
}

/** Projects in tree order, for pickers and the sidebar. */
export function projectTree(projects: { id: string; parentId: string | null; order: number; createdAt: number; archived: boolean; name: string }[]) {
  const out: { id: string; name: string; depth: number }[] = [];
  const open = projects.filter((p) => !p.archived);
  const ids = new Set(open.map((p) => p.id));
  const seen = new Set<string>();
  const walk = (parent: string | null, depth: number) => {
    for (const p of open.filter((x) => (x.parentId && ids.has(x.parentId) ? x.parentId : null) === parent).sort(byOrder)) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      out.push({ id: p.id, name: p.name, depth });
      walk(p.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

/** "project|section" values for a select or a list. */
export function usePlaces() {
  const s = useStore();
  const sections = s.all('sections').sort(byOrder);
  return [{ id: INBOX, name: 'Inbox', depth: 0 }, ...projectTree(s.all('projects'))].flatMap((p) => [
    { value: `${p.id}|`, label: `${'\u00a0\u00a0'.repeat(p.depth)}${p.name}` },
    ...sections.filter((x) => x.projectId === p.id).map((x) => ({ value: `${p.id}|${x.id}`, label: `${'\u00a0\u00a0'.repeat(p.depth)}${p.name} / ${x.name}` })),
  ]);
}

export const moveTo = (id: string, value: string) => {
  const [projectId, sectionId] = value.split('|');
  act('Task moved', (d, c) => move(d, c, id, { projectId, sectionId: sectionId || null, parentId: null }));
};

export function MoveList({ task, onDone }: { task: Task; onDone: () => void }) {
  const [text, setText] = useState('');
  const places = usePlaces().filter((p) => p.label.toLowerCase().includes(text.toLowerCase()));
  return (
    <form className="flex flex-col gap-1 p-1" onSubmit={(e) => { e.preventDefault(); if (places[0]) { moveTo(task.id, places[0].value); onDone(); } }}>
      <input className="field" value={text} onChange={(e) => setText(e.target.value)} placeholder="Move to" aria-label="Move to project or section" autoFocus={matchMedia('(hover: hover)').matches} />
      {places.map((p) => (
        <button type="button" key={p.value} className="menu-item whitespace-pre" onClick={() => { moveTo(task.id, p.value); onDone(); }}>{p.label}</button>
      ))}
    </form>
  );
}

/** The picker a keyboard shortcut or row menu asked for. */
export function PickerDialog() {
  const { picker } = useUi();
  const s = useStore();
  if (!picker) return null;
  const task = s.get('tasks', picker.id);
  if (!task) return null;
  const close = () => setUi({ picker: null });
  const label = { date: 'Date', deadline: 'Deadline', priority: 'Priority', labels: 'Labels', move: 'Move task' }[picker.kind];
  return (
    <Modal label={label} onClose={close}>
      <div className="p-4 flex flex-col gap-2">
        <div className="flex justify-between items-center"><h2>{label}</h2><button type="button" className="icon-btn" aria-label="Close" onClick={close}><Icon name="x" /></button></div>
        {(picker.kind === 'date' || picker.kind === 'deadline') && <DatePicker task={task} kind={picker.kind} onDone={close} />}
        {picker.kind === 'priority' && <PriorityList value={task.priority} onPick={(p) => { patchTask(task.id, { priority: p }, 'Priority changed'); close(); }} />}
        {picker.kind === 'labels' && <LabelList task={task} />}
        {picker.kind === 'move' && <MoveList task={task} onDone={close} />}
      </div>
    </Modal>
  );
}
