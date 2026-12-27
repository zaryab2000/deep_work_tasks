import { indent, outdent } from '../../shared/ops';
import { act, snapshot, today, undo } from '../store/store';
import { patchTask, toggleDone, togglePlan } from './actions';
import { closeTask, go, openTask, route } from './router';
import { overlayOpen, setUi, ui } from './ui';
import { removeWithCare } from '../components/TaskRow';

export const SHORTCUTS: [string, [string, string][]][] = [
  ['Anywhere', [['Q', 'Add a task'], ['Ctrl K or /', 'Search and commands'], ['Z', 'Undo'], ['M', 'Show or hide the sidebar'], ['?', 'This list'], ['Esc', 'Close']]],
  ['Go to', [['G then T', 'Today'], ['G then I', 'Inbox'], ['G then U', 'Upcoming'], ['G then V', 'Filters and labels'], ['G then L', 'Log'], ['G then S', 'Settings']]],
  ['In a list', [['J or ↓', 'Next task'], ['K or ↑', 'Previous task'], ['Enter', 'Open'], ['A', 'Add at the bottom'], ['S', 'Add a section'], ['Shift E', 'Fold or unfold all sub-tasks']]],
  ['On a task', [['E', 'Complete'], ['P', 'Plan for today'], ['T', 'Date'], ['Shift T', 'Remove date'], ['D', 'Deadline'], ['Y', 'Priority'], ['1 to 4', 'Set priority'], ['L', 'Labels'], ['V', 'Move'], ['Tab or Ctrl ]', 'Make sub-task'], ['Shift Tab or Ctrl [', 'Move up a level'], ['Ctrl Delete', 'Delete']]],
];

const rows = () => [...document.querySelectorAll<HTMLElement>('.main [data-task]')];

function moveCursor(by: number) {
  const list = rows();
  if (!list.length) return;
  const at = list.findIndex((el) => el.dataset.task === ui().cursor);
  const next = list[at < 0 ? (by > 0 ? 0 : list.length - 1) : Math.max(0, Math.min(list.length - 1, at + by))];
  setUi({ cursor: next.dataset.task! });
  next.scrollIntoView({ block: 'nearest' });
  (document.activeElement as HTMLElement)?.blur();
}

let pendingGo = 0;

export function onKey(e: KeyboardEvent) {
  if (e.defaultPrevented || e.isComposing) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    setUi({ search: !ui().search });
    return;
  }
  const el = e.target as HTMLElement;
  if (el.closest('input, textarea, select, [contenteditable]') || overlayOpen()) return;
  const taskInPanel = route().query.get('task');
  const id = taskInPanel ?? ui().cursor;
  const task = id ? snapshot.get('tasks', id) : undefined;
  const handled = () => e.preventDefault();

  if (mod) {
    if (task && (e.key === ']' || e.key === '[')) { handled(); act(null, (d, c) => (e.key === ']' ? indent : outdent)(d, c, task.id)); }
    else if (task && (e.key === 'Backspace' || e.key === 'Delete')) { handled(); removeWithCare(task); if (taskInPanel) closeTask(); }
    else if (e.key === 'z') { handled(); undo(); }
    return;
  }
  if (e.altKey) return;
  const key = e.key;

  if (pendingGo && Date.now() - pendingGo < 1200) {
    pendingGo = 0;
    const to = ({ t: '/today', h: '/today', i: '/inbox', u: '/upcoming', v: '/filters', l: '/log', a: '/log', s: '/settings' } as Record<string, string>)[key.toLowerCase()];
    if (to) { handled(); go(to); return; }
  }

  // Tab indents only when a row is picked with the keyboard, so it still moves focus elsewhere.
  if (key === 'Tab' && task && !taskInPanel && (el === document.body || el.classList.contains('main'))) {
    handled();
    act(null, (d, c) => (e.shiftKey ? outdent : indent)(d, c, task.id));
    return;
  }

  switch (key) {
    case 'q': handled(); setUi({ quickAdd: taskInPanel ? { parentId: taskInPanel } : contextDefaults() }); return;
    case '/': case 'f': handled(); setUi({ search: true }); return;
    case '?': handled(); setUi({ help: true }); return;
    case 'm': handled(); setUi({ sidebar: !ui().sidebar }); return;
    case 'g': handled(); pendingGo = Date.now(); return;
    case 'z': handled(); undo(); return;
    case 'j': case 'ArrowDown': if (!taskInPanel) { handled(); moveCursor(1); } return;
    case 'k': case 'ArrowUp': if (!taskInPanel) { handled(); moveCursor(-1); } return;
    case 'Escape': if (taskInPanel) closeTask(); else setUi({ cursor: null }); return;
    case 'a': case 'A': {
      const buttons = [...document.querySelectorAll<HTMLElement>('.main [data-add]')];
      const target = key === 'A' ? buttons[0] : buttons[buttons.length - 1];
      if (target) { handled(); target.click(); }
      return;
    }
    case 's': { const b = [...document.querySelectorAll<HTMLElement>('.main button')].find((x) => x.textContent === 'Add section'); if (b) { handled(); b.click(); } return; }
    case 'E': {
      handled();
      const parents = rows().map((r) => r.dataset.task!).filter((x) => snapshot.all('tasks').some((t) => t.parentId === x));
      const fold = parents.some((x) => !snapshot.get('tasks', x)?.collapsed);
      act(null, (d) => parents.forEach((x) => d.put('tasks', x, { collapsed: fold })));
      return;
    }
  }

  if (!task) return;
  const pick = (kind: 'date' | 'deadline' | 'priority' | 'labels' | 'move') => { handled(); setUi({ picker: { kind, id: task.id } }); };
  switch (key) {
    case 'Enter': if (el.closest('button, a')) return; handled(); openTask(task.id); return;
    case 'e': handled(); if (!taskInPanel) moveCursor(1); toggleDone(task); return;
    case 'p': handled(); togglePlan(task); return;
    case 't': return pick('date');
    case 'T': handled(); patchTask(task.id, { due: null, time: null, recurrence: null }, 'Date removed'); return;
    case 'd': return pick('deadline');
    case 'D': handled(); patchTask(task.id, { deadline: null }, 'Deadline removed'); return;
    case 'y': return pick('priority');
    case 'l': return pick('labels');
    case 'v': return pick('move');
    case '1': case '2': case '3': case '4': handled(); patchTask(task.id, { priority: +key as 1 }, 'Priority changed'); return;
  }
}

/** A task added from a project lands in it; from Today it joins the plan. */
export function contextDefaults() {
  const { path } = route();
  if (path[0] === 'project') return { projectId: path[1] };
  if (path[0] === 'today' || !path[0]) return { plannedFor: today() };
  return {};
}
