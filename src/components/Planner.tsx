import { useState } from 'react';
import { MAX_CYCLES } from '../../shared/limits';
import { byDue, openTasks, todayLists } from '../../shared/select';
import type { Task } from '../../shared/types';
import { today, useStore } from '../store/store';
import { patchTask, togglePlan } from '../lib/actions';
import { setUi, useUi } from '../lib/ui';
import { Cycles, Modal } from './common';
import { Icon } from './Icons';
import { RichTitle } from './RichTitle';

/** Choosing the day: a short list of likely candidates, or search everything. */
export function Planner() {
  const { planner } = useUi();
  return planner ? <Body /> : null;
}

function Body() {
  const s = useStore();
  const [text, setText] = useState('');
  const now = today();
  const close = () => setUi({ planner: false });
  const open = openTasks(s);
  const { due, past, leftOver, planned } = todayLists(s, now);
  const marked = new Set<string>();
  const take = (title: string, list: Task[], max = 8) => {
    const items = list.filter((t) => !marked.has(t.id) && t.plannedFor !== now).slice(0, max);
    items.forEach((t) => marked.add(t.id));
    return { title, items };
  };
  const active = new Set(s.all('sections').filter((x) => /progress|doing|draft/i.test(x.name)).map((x) => x.id));
  const worked = [...s.all('sessions')].sort((a, b) => b.startedAt - a.startedAt).map((x) => s.get('tasks', x.taskId)).filter((t): t is Task => Boolean(t && !t.completedAt));
  const groups = text.trim()
    ? [take('Matches', open.filter((t) => t.title.toLowerCase().includes(text.toLowerCase())), 40)]
    : [
        take('Unfinished from yesterday', leftOver),
        take('Due now or soon', [...due, ...past.slice(-3), ...open.filter((t) => t.due && t.due > now).sort(byDue).slice(0, 3)]),
        take('Recently focused', worked, 5),
        take('In progress', open.filter((t) => t.sectionId && active.has(t.sectionId))),
        take('P1', open.filter((t) => t.priority === 1).sort((a, b) => b.touchedAt - a.touchedAt)),
        take('P2', open.filter((t) => t.priority === 2).sort((a, b) => b.touchedAt - a.touchedAt), 5),
        take('Recently added', [...open].sort((a, b) => b.createdAt - a.createdAt), 5),
      ];
  const cycles = planned.filter((t) => !t.completedAt).reduce((n, t) => n + t.estimate, 0);

  return (
    <Modal label="Plan your day" onClose={close}>
      <div className="p-4">
        <div className="flex items-center justify-between mb-1">
          <h2>Plan your day</h2>
          <button type="button" className="btn primary" onClick={close}>Done</button>
        </div>
        <p className="text-soft text-sm mb-3">{planned.length} picked{cycles > 0 && `, ${cycles} ${cycles === 1 ? 'cycle' : 'cycles'}`}. A few you will finish beats a long list.</p>
        <input className="field mb-3" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search all open tasks" aria-label="Search all open tasks" />
        {planned.filter((t) => !t.completedAt).map((t) => <Choice key={t.id} task={t} on />)}
        {groups.map((g) => g.items.length > 0 && (
          <section key={g.title} className="mt-3">
            <h3 className="text-soft mb-1">{g.title}</h3>
            {g.items.map((t) => <Choice key={t.id} task={t} />)}
          </section>
        ))}
        {!open.length && <p className="text-soft">No open tasks yet. Add some first with the plus button.</p>}
      </div>
    </Modal>
  );
}

function Choice({ task, on }: { task: Task; on?: boolean }) {
  const s = useStore();
  return (
    <div className="flex items-center gap-2 border-b border-line py-1.5">
      <button type="button" className={`icon-btn border border-line ${on ? 'on' : ''}`} aria-pressed={Boolean(on)} aria-label={`${on ? 'Remove' : 'Pick'}: ${task.title}`} onClick={() => togglePlan(task)}>
        <Icon name={on ? 'check' : 'plus'} size={16} />
      </button>
      <div className="flex-1 min-w-0">
        <div className="truncate"><RichTitle text={task.title} /></div>
        <div className="text-soft text-xs truncate">{s.get('projects', task.projectId)?.name ?? 'Inbox'}</div>
      </div>
      {on && <Cycles estimate={task.estimate} done={0} />}
      {on && (
        <select className="field !w-auto !py-1" value={task.estimate} aria-label="Size in cycles" onChange={(e) => patchTask(task.id, { estimate: +e.target.value }, null)}>
          {Array.from({ length: Math.max(MAX_CYCLES, task.estimate) + 1 }, (_, n) => n).map((n) => <option key={n} value={n}>{n ? `${n} ${n === 1 ? 'cycle' : 'cycles'}` : 'Size'}</option>)}
        </select>
      )}
    </div>
  );
}
