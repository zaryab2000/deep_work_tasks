/** Things the interface does that are more than one store write. */
import { addFromText, duplicateTask, planTask, removeTask, setDone, updateTask } from '../../shared/ops';
import type { Task } from '../../shared/types';
import { api, signedIn } from '../store/sync';
import { act, notify, snapshot, today } from '../store/store';
import { setUi, ui } from './ui';

export function toggleDone(task: Task) {
  const done = !task.completedAt;
  const label = !done ? 'Task reopened' : task.recurrence ? 'Done. Moved to the next date' : 'Task completed';
  act(label, (d, c) => setDone(d, c, task.id, done));
}

export function togglePlan(task: Task) {
  const on = task.plannedFor !== today();
  act(on ? 'Added to Today' : 'Removed from Today', (d, c) => planTask(d, c, task.id, on ? c.today : null));
}

export const patchTask = (id: string, fields: Partial<Task>, label: string | null = '') =>
  act(label, (d, c) => updateTask(d, c, id, fields));

export function deleteTask(id: string) {
  act('Task deleted', (d) => removeTask(d, id));
  if (ui().cursor === id) setUi({ cursor: null });
}

export const copyTask = (id: string) => act('Task duplicated', (d, c) => duplicateTask(d, c, id));

/** `insist` plans a task for today even though its own date is later. */
export function addTasks(text: string, defaults: Partial<Task>, position: 'top' | 'bottom' = 'bottom', extra?: Partial<Task>, insist = false) {
  const ids = act('', (d, c) => {
    const added = addFromText(d, c, text, defaults, position);
    if (extra) {
      added.forEach((id, i) => {
        // Typing "tomorrow" while looking at Today should not put the task in today's plan.
        const due = d.get('tasks', id)?.due;
        if (!insist && extra.plannedFor && due && due > extra.plannedFor) return;
        // Planned together, kept in the order typed.
        updateTask(d, c, id, extra.planOrder === undefined ? extra : { ...extra, planOrder: extra.planOrder + i });
      });
    }
    return added;
  });
  if (ids.length) notify(ids.length === 1 ? 'Task added' : `${ids.length} tasks added`, true);
  void enrichLinks(ids);
  return ids;
}

const bare = /^https?:\/\/\S+$/;
const linkText = (s: string) => s.replace(/[\[\]\n]+/g, ' ').trim().slice(0, 200);

/** A pasted link becomes a titled link, when a sync server is there to read the page. */
export async function enrichLinks(ids: string[]) {
  if (!signedIn()) return;
  for (const id of ids) {
    const url = snapshot.get('tasks', id)?.title;
    if (!url || !bare.test(url)) continue;
    try {
      const { title } = await api<{ title: string }>('/api/title', { url });
      if (title && snapshot.get('tasks', id)?.title === url) {
        act(null, (d, c) => updateTask(d, c, id, { title: `[${linkText(title)}](${url.replace(/\)/g, '%29')})` }));
      }
    } catch { /* keep the plain link */ }
  }
}

export function confirmDelete(title: string, body: string, onDone: () => void) {
  setUi({ ask: { title, body, confirm: 'Delete', danger: true, onDone } });
}

export function askText(title: string, value: string, placeholder: string, confirm: string, onDone: (v: string) => void) {
  setUi({ ask: { title, confirm, input: { value, placeholder }, onDone } });
}
