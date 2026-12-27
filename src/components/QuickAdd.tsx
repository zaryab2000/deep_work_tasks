import { useState } from 'react';
import { LIMITS } from '../../shared/limits';
import { activeProjects } from '../../shared/ops';
import { outline, quickAdd } from '../../shared/quickadd';
import { INBOX, type Priority, type Task } from '../../shared/types';
import { addTasks } from '../lib/actions';
import { setUi, useUi } from '../lib/ui';
import { today, useStore } from '../store/store';
import { QuickInput, Understood } from './AddTask';
import { Modal } from './common';
import { usePlaces } from './pickers';

export function QuickAddDialog() {
  const { quickAdd } = useUi();
  return quickAdd ? <Form initial={quickAdd} /> : null;
}

function Form({ initial }: { initial: Partial<Task> }) {
  const s = useStore();
  const places = usePlaces();
  const [text, setText] = useState('');
  const [description, setDescription] = useState('');
  const [place, setPlace] = useState(`${initial.projectId ?? INBOX}|${initial.sectionId ?? ''}`);
  const [priority, setPriority] = useState<Priority>(initial.priority ?? 4);
  const [due, setDue] = useState(initial.due ?? '');
  const [planChoice, setPlan] = useState<boolean | null>(null); // null: follow where you opened it from
  const [projectId, sectionId] = place.split('|');
  const defaults: Partial<Task> = { ...initial, projectId, sectionId: sectionId || null, priority, due: due || null, description: description.trim() };
  delete defaults.plannedFor;
  const typed = outline(text).length === 1
    ? quickAdd(text, { today: today(), projects: [{ id: INBOX, name: 'Inbox' }, ...activeProjects(s)], sections: s.all('sections'), currentProject: projectId })
    : null;
  const shownPlace = typed?.project || typed?.section ? `${typed.project ?? projectId}|${typed.section ?? ''}` : place;
  const later = (typed?.due ?? due) > today();
  const plan = planChoice ?? (initial.plannedFor === today() && !later);
  const close = () => setUi({ quickAdd: null });
  const parent = initial.parentId ? s.get('tasks', initial.parentId) : null;

  const submit = () => {
    if (!text.trim()) return;
    addTasks(text, defaults, 'bottom', plan ? { plannedFor: today(), planOrder: Date.now() } : undefined, planChoice === true);
    close();
  };

  return (
    <Modal label="Add task" onClose={close}>
      <form className="p-4 flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <QuickInput value={text} onChange={setText} onSubmit={submit} autoFocus label="Task name" placeholder="Draft the intro tomorrow #project p1 ~2" />
        <Understood text={text} defaults={defaults} />
        <textarea className="field resize-none" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Description (optional)" aria-label="Description" maxLength={LIMITS.text} />
        {parent && <p className="text-soft text-sm">Sub-task of {parent.title}</p>}
        <div className="flex flex-wrap gap-2 items-center">
          {!parent && (
            <select className="field !w-auto max-w-[55%]" value={shownPlace} disabled={shownPlace !== place} onChange={(e) => setPlace(e.target.value)} aria-label="Project and section">
              {places.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
            </select>
          )}
          <input type="date" className="field !w-auto" value={typed?.due ?? due} disabled={Boolean(typed?.due)} onChange={(e) => setDue(e.target.value)} aria-label="Date" />
          <select className="field !w-auto" value={typed?.priority ?? priority} disabled={Boolean(typed?.priority)} onChange={(e) => setPriority(+e.target.value as Priority)} aria-label="Priority">
            <option value={4}>No priority</option><option value={1}>P1</option><option value={2}>P2</option><option value={3}>P3</option>
          </select>
          <button type="button" className={`chip ${plan ? 'on' : ''}`} aria-pressed={plan} onClick={() => setPlan(!plan)}>Plan for today</button>
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn" onClick={close}>Cancel</button>
          <button type="submit" className="btn primary" disabled={!text.trim()}>Add task</button>
        </div>
      </form>
    </Modal>
  );
}
