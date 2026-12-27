import { useRef, useState } from 'react';
import { formatDay, recurrenceText } from '../../shared/dates';
import { LIMITS } from '../../shared/limits';
import { activeProjects } from '../../shared/ops';
import { outline, quickAdd } from '../../shared/quickadd';
import { INBOX, type Task } from '../../shared/types';
import { today, useStore } from '../store/store';
import { addTasks } from '../lib/actions';
import { useEscape } from './common';
import { Icon } from './Icons';

/** Shows what Quick Add understood before you press Enter. */
export function Understood({ text, defaults }: { text: string; defaults: Partial<Task> }) {
  const s = useStore();
  if (!text.trim()) return null;
  const lines = outline(text);
  if (lines.length > 1) return <div className="text-sm text-soft">{lines.length} tasks, one per line</div>;
  const p = quickAdd(text, {
    today: today(), projects: [{ id: INBOX, name: 'Inbox' }, ...activeProjects(s)],
    sections: s.all('sections'), currentProject: defaults.projectId,
  });
  const chips = [
    p.project && (p.project === INBOX ? 'Inbox' : s.get('projects', p.project)?.name),
    p.section && `/ ${s.get('sections', p.section)?.name}`,
    p.due && `${formatDay(p.due, today())}${p.time ? ` ${p.time}` : ''}`,
    p.recurrence && recurrenceText(p.recurrence),
    p.deadline && `Deadline ${formatDay(p.deadline, today())}`,
    p.priority && p.priority < 4 && `P${p.priority}`,
    p.estimate && `${p.estimate} ${p.estimate === 1 ? 'cycle' : 'cycles'}`,
    ...p.labels.map((l) => `@${l}`),
  ].filter(Boolean) as string[];
  return chips.length ? <div className="flex flex-wrap gap-1.5" aria-label="Recognised">{chips.map((c) => <span key={c} className="chip on">{c}</span>)}</div> : null;
}

/** A textarea that behaves like one line but accepts a pasted list. */
export function QuickInput({ value, onChange, onSubmit, placeholder, label, autoFocus }: {
  value: string; onChange: (v: string) => void; onSubmit: () => void; placeholder: string; label: string; autoFocus?: boolean;
}) {
  return (
    <textarea className="field resize-none" rows={Math.min(8, value.split('\n').length)} value={value} placeholder={placeholder} aria-label={label}
      autoFocus={autoFocus} enterKeyHint="done" maxLength={LIMITS.input} onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
          e.preventDefault();
          onSubmit();
        }
      }} />
  );
}

export function AddTask({ defaults, extra, label = 'Add task', placeholder = 'Task name, then: tomorrow, p1, @label, ~2 cycles', position = 'bottom' }: {
  defaults: Partial<Task>; extra?: Partial<Task>; label?: string; placeholder?: string; position?: 'top' | 'bottom';
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const form = useRef<HTMLFormElement>(null);
  const close = () => { setOpen(false); setText(''); };
  useEscape(close, open);
  const submit = () => {
    if (!text.trim()) return close();
    addTasks(text, defaults, position, extra);
    setText('');
  };
  if (!open) {
    return (
      <button type="button" className="nav text-soft my-1" data-add onClick={() => setOpen(true)}>
        <span className="text-cobalt"><Icon name="plus" size={17} /></span>{label}
      </button>
    );
  }
  return (
    <form ref={form} className="card p-2.5 flex flex-col gap-2 my-2" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <QuickInput value={text} onChange={setText} onSubmit={submit} autoFocus label={label} placeholder={placeholder} />
      <Understood text={text} defaults={defaults} />
      <div className="flex justify-end gap-2">
        <button type="button" className="btn" onClick={close}>Cancel</button>
        <button type="submit" className="btn primary" disabled={!text.trim()}>Add task</button>
      </div>
    </form>
  );
}
