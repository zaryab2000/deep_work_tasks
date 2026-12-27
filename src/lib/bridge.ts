/** Talks to the Deep Cycle extension through its content script on this page. */
import { useSyncExternalStore } from 'react';
import { createTask, planTask, setDone } from '../../shared/ops';
import { focusOf, occurrenceSessions, todayLists } from '../../shared/select';
import { INBOX, type FocusSession, type Task } from '../../shared/types';
import { act, notify, onWrite, recordOf, snapshot, today } from '../store/store';
import { enrichLinks } from './actions';
import { openTask } from './router';

export interface Cycle {
  connected: boolean;
  phase: 'idle' | 'focus' | 'paused' | 'break';
  taskId: string;
  title: string;
  endsAt: number;
  remainingMs: number;
  plannedMin: number;
  focusMin: number;
}

let cycle: Cycle = { connected: false, phase: 'idle', taskId: '', title: '', endsAt: 0, remainingMs: 0, plannedMin: 50, focusMin: 50 };
const listeners = new Set<() => void>();
export const useCycle = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => cycle);

const send = (type: string, payload: Record<string, unknown> = {}) =>
  window.postMessage({ source: 'deep-work-tasks', type, ...payload }, window.location.origin);

export function focusOn(task: Task) {
  if (task.completedAt) return;
  if (!cycle.connected) {
    notify('Deep Cycle is not connected in this browser. Settings shows how.');
    return;
  }
  // What you focus on belongs in today's plan, so the day shows where the time went.
  if (task.plannedFor !== today()) act(null, (d, c) => planTask(d, c, task.id, c.today));
  const doneCycles = focusOf(occurrenceSessions(snapshot, task)).cycles;
  send('focus', { taskId: task.id, title: plainTitle(task.title), cycles: Math.max(1, task.estimate - doneCycles) });
}

export const plainTitle = (title: string) => title.replace(/\[([^\]]*)\]\([^)\s]+\)/g, '$1').replace(/[*_`]/g, '').slice(0, 200);

interface Capture { id: string; title: string; url: string; note: string }
type Incoming = { id: string; taskId: string; title: string; startedAt: number; endedAt: number; focusMs: number; full: boolean; outcome: string; note: string; taskDone: boolean; rev: number };

function receiveSessions(list: Incoming[]) {
  const ack: [string, number][] = [];
  for (const x of list) {
    if (typeof x?.id !== 'string' || typeof x.taskId !== 'string') continue;
    const known = snapshot.get('sessions', x.id) as (FocusSession & { taskDone?: boolean }) | undefined;
    const tick = x.taskDone && !known?.taskDone;
    act(null, (d, c) => {
      d.put('sessions', x.id, {
        taskId: x.taskId, title: String(x.title), startedAt: +x.startedAt, endedAt: +x.endedAt, focusMs: +x.focusMs,
        full: Boolean(x.full), outcome: String(x.outcome), note: String(x.note), createdAt: +x.startedAt,
        ...(x.taskDone && { taskDone: true }),
      } as Partial<FocusSession>);
      if (tick) setDone(d, c, x.taskId, true);
    });
    if (tick) notify('Cycle logged and task completed');
    ack.push([x.id, x.rev]);
  }
  if (ack.length) send('ack-sessions', { ack });
}

function receiveCaptures(list: Capture[]) {
  const ids: string[] = [];
  const added: string[] = [];
  for (const x of list) {
    if (typeof x?.id !== 'string') continue;
    const id = `cap-${x.id}`;
    ids.push(x.id);
    if (recordOf('tasks', id)) continue; // saved before, even if deleted since
    const url = /^https?:\/\//.test(x.url) ? x.url : '';
    const name = String(x.title || url).replace(/[\[\]\n]+/g, ' ').trim().slice(0, 200);
    const title = url ? (name === url ? url : `[${name}](${url.replace(/\)/g, '%29')})`) : name;
    if (!title) continue;
    act(null, (d, c) => createTask(d, c, { id, title, description: String(x.note || '').slice(0, 5000), projectId: INBOX }, 'top'));
    added.push(id);
  }
  if (ids.length) send('ack-captures', { ids });
  if (added.length) {
    notify(added.length === 1 ? 'Added to Inbox' : `${added.length} added to Inbox`);
    void enrichLinks(added);
    // The little window the extension opens for a capture closes itself.
    if (window.location.hash.startsWith('#/capture')) setTimeout(() => window.close(), 900);
  }
}

export function startBridge() {
  window.addEventListener('message', (e) => {
    if (e.source !== window || e.origin !== window.location.origin || e.data?.source !== 'deep-cycle') return;
    const m = e.data;
    if (m.type === 'state') {
      cycle = { ...cycle, ...m.state, connected: true };
      listeners.forEach((l) => l());
    } else if (m.type === 'sessions' && Array.isArray(m.sessions)) receiveSessions(m.sessions);
    else if (m.type === 'captures' && Array.isArray(m.captures)) receiveCaptures(m.captures);
    else if (m.type === 'focus-result') {
      if (m.ok) notify('Focus started');
      else notify(m.error || 'Deep Cycle could not start');
    } else if (m.type === 'open-task' && typeof m.taskId === 'string') openTask(m.taskId);
    else if (m.type === 'ready') hello();
  });

  const hello = () => {
    last = '';
    send('hello');
    sendToday();
  };
  // The popup lists today's tasks, so keep its copy fresh.
  let last = '';
  let timer: ReturnType<typeof setTimeout>;
  const sendToday = () => {
    if (!cycle.connected) return;
    const tasks = todayLists(snapshot, today()).planned.filter((t) => !t.completedAt)
      .slice(0, 30).map((t) => ({ id: t.id, title: plainTitle(t.title) }));
    const json = JSON.stringify(tasks);
    if (json !== last) {
      last = json;
      send('today', { tasks });
    }
  };
  onWrite(() => {
    clearTimeout(timer);
    timer = setTimeout(sendToday, 500);
  });
  listeners.add(() => sendToday());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) hello(); });
  hello();
}
