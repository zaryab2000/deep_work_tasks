import { nextOccurrence } from './dates';
import { newId } from './merge';
import { LIMITS } from './limits';
import { outline, plain, quickAdd } from './quickadd';
import type { Draft, Snapshot } from './snapshot';
import { INBOX, type Project, type Section, type Task, type Template } from './types';

export interface Ctx {
  today: string;
  now: number;
}

export const byOrder = <T extends { order: number; createdAt: number; id: string }>(a: T, b: T) =>
  a.order - b.order || a.createdAt - b.createdAt || a.id.localeCompare(b.id);

export const children = (s: Snapshot, parentId: string) => s.all('tasks').filter((t) => t.parentId === parentId).sort(byOrder);

export function descendants(s: Snapshot, id: string): Task[] {
  const all = s.all('tasks');
  const out: Task[] = [];
  const seen = new Set([id]);
  const walk = (parent: string) => {
    for (const t of all.filter((x) => x.parentId === parent).sort(byOrder)) {
      if (seen.has(t.id)) continue; // two devices can create a loop; never follow it twice
      seen.add(t.id);
      out.push(t);
      walk(t.id);
    }
  };
  walk(id);
  return out;
}

export function ancestors(s: Snapshot, task: Task): Task[] {
  const out: Task[] = [];
  const seen = new Set([task.id]);
  let parent = task.parentId ? s.get('tasks', task.parentId) : undefined;
  while (parent && !seen.has(parent.id)) {
    seen.add(parent.id);
    out.push(parent);
    parent = parent.parentId ? s.get('tasks', parent.parentId) : undefined;
  }
  return out;
}

export const siblings = (s: Snapshot, projectId: string, sectionId: string | null, parentId: string | null) =>
  s.all('tasks').filter((t) => t.parentId === parentId && (parentId ? true : t.projectId === projectId && t.sectionId === sectionId)).sort(byOrder);

/** An order value that places something at `index` among `list` (which excludes it). */
export function orderAt(list: { order: number }[], index: number): number {
  const before = list[index - 1]?.order;
  const after = list[index]?.order;
  if (before === undefined && after === undefined) return 1;
  if (before === undefined) return after! - 1;
  if (after === undefined) return before + 1;
  return (before + after) / 2;
}

/** Archived projects and everything filed under them. */
export function archivedProjectIds(s: Snapshot): Set<string> {
  const projects = s.all('projects');
  const ids = new Set(projects.filter((p) => p.archived).map((p) => p.id));
  for (let grew = ids.size > 0; grew;) {
    grew = false;
    for (const p of projects) if (p.parentId && ids.has(p.parentId) && !ids.has(p.id)) { ids.add(p.id); grew = true; }
  }
  return ids;
}

export const activeProjects = (s: Snapshot) => {
  const hidden = archivedProjectIds(s);
  return s.all('projects').filter((p) => !hidden.has(p.id));
};

/** An open task cannot sit under a finished one, so the finished ones reopen. */
function reopenAbove(d: Draft, ctx: Ctx, parentId: string | null | undefined) {
  const parent = parentId ? d.get('tasks', parentId) : undefined;
  if (parent && [parent, ...ancestors(d, parent)].some((t) => t.completedAt)) {
    for (const t of [...ancestors(d, parent).reverse(), parent]) if (t.completedAt) setDone(d, ctx, t.id, false);
  }
}

const doneSection = (s: Snapshot, projectId: string) =>
  s.all('sections').filter((x) => x.projectId === projectId && x.marksDone).sort(byOrder)[0];

/** A pasted title longer than the limit keeps its full text in the description. */
function fitTitle({ title = '', description = '' }: Partial<Task>) {
  if (title.length <= LIMITS.title) return {};
  return { title: `${title.slice(0, LIMITS.title - 1)}…`, description: [title, description].filter(Boolean).join('\n\n').slice(0, LIMITS.text) };
}

export function createTask(d: Draft, ctx: Ctx, fields: Partial<Task>, position: 'top' | 'bottom' = 'bottom'): string {
  const id = fields.id ?? newId();
  if (!fields.completedAt) reopenAbove(d, ctx, fields.parentId);
  const parent = fields.parentId ? d.get('tasks', fields.parentId) : undefined;
  const projectId = parent?.projectId ?? fields.projectId ?? INBOX;
  const sectionId = parent ? parent.sectionId : fields.sectionId ?? null;
  const list = siblings(d, projectId, sectionId, parent?.id ?? null);
  d.put('tasks', id, {
    title: '', description: '', priority: 4, labels: [], due: null, time: null, deadline: null, recurrence: null,
    completedAt: null, someday: false, collapsed: false, plannedFor: null, planOrder: 0, estimate: 0,
    ...fields,
    ...fitTitle(fields),
    deleted: false,
    projectId, sectionId, parentId: parent?.id ?? null,
    order: fields.order ?? orderAt(list, position === 'top' ? 0 : list.length),
    createdAt: ctx.now, touchedAt: ctx.now,
  });
  if (sectionId && d.get('sections', sectionId)?.marksDone) setDone(d, ctx, id, true);
  return id;
}

export function labelId(d: Draft, ctx: Ctx, name: string): string {
  const found = d.all('labels').find((l) => plain(l.name) === plain(name));
  if (found) return found.id;
  const id = newId();
  d.put('labels', id, { name, color: 'cobalt', createdAt: ctx.now });
  return id;
}

/** Adds one task per line of Quick Add text. Indented lines become sub-tasks. */
export function addFromText(d: Draft, ctx: Ctx, text: string, defaults: Partial<Task> = {}, position: 'top' | 'bottom' = 'bottom', captured = false): string[] {
  const projects = captured ? [] : activeProjects(d);
  const sections = captured ? [] : d.all('sections');
  const lines = outline(text);
  const ids: string[] = [];
  const stack: string[] = [];
  const ordered = position === 'top' ? [] as string[] : null;
  for (const line of lines) {
    const parsed = quickAdd(line.title, {
      today: ctx.today, projects: captured ? [] : [{ id: INBOX, name: 'Inbox' }, ...projects], sections, currentProject: defaults.projectId, noLabels: captured,
    });
    if (!parsed.title) continue;
    const parentId = line.depth ? stack[line.depth - 1] : defaults.parentId ?? null;
    const movedProject = parsed.project && parsed.project !== defaults.projectId;
    const id = createTask(d, ctx, {
      ...defaults,
      title: parsed.title,
      parentId: movedProject && !line.depth ? null : parentId,
      projectId: parsed.project ?? defaults.projectId ?? INBOX,
      sectionId: parsed.section ?? (movedProject ? null : defaults.sectionId ?? null),
      priority: parsed.priority ?? defaults.priority ?? 4,
      labels: [...new Set([...(defaults.labels ?? []), ...parsed.labels.map((n) => labelId(d, ctx, n))])],
      due: parsed.due ?? defaults.due ?? null,
      time: parsed.time,
      deadline: parsed.deadline,
      recurrence: parsed.recurrence,
      estimate: parsed.estimate ?? defaults.estimate ?? 0,
    }, line.depth ? 'bottom' : position);
    stack[line.depth] = id;
    stack.length = line.depth + 1;
    ids.push(id);
    ordered?.push(id);
  }
  // Keep pasted lines in the order written when adding to the top.
  if (ordered && ordered.length > 1) {
    const tops = ordered.map((id) => d.get('tasks', id)!).filter((t) => t.parentId === (defaults.parentId ?? null));
    const orders = tops.map((t) => t.order).sort((a, b) => a - b);
    tops.forEach((t, i) => d.put('tasks', t.id, { order: orders[i] }));
  }
  return ids;
}

export function updateTask(d: Draft, ctx: Ctx, id: string, fields: Partial<Task>) {
  d.put('tasks', id, { ...fields, touchedAt: ctx.now });
}

const completionId = (t: Task) => (t.recurrence ? `${t.id}.${t.due ?? 'x'}` : t.id);

function logCompletion(d: Draft, ctx: Ctx, t: Task) {
  d.put('completions', completionId(t), {
    taskId: t.id, title: t.title, projectId: t.projectId, at: ctx.now, createdAt: ctx.now, deleted: false,
  });
}

export function setDone(d: Draft, ctx: Ctx, id: string, done: boolean) {
  const task = d.get('tasks', id);
  if (!task || Boolean(task.completedAt) === done) return;
  if (done && task.recurrence) {
    logCompletion(d, ctx, task);
    updateTask(d, ctx, id, { due: nextOccurrence(task.due, task.recurrence, ctx.today), plannedFor: null });
    for (const child of descendants(d, id)) if (child.completedAt) updateTask(d, ctx, child.id, { completedAt: null });
    return;
  }
  if (done) {
    for (const t of [task, ...descendants(d, id)]) {
      if (t.completedAt) continue;
      updateTask(d, ctx, t.id, { completedAt: ctx.now });
      logCompletion(d, ctx, t);
    }
    const target = doneSection(d, task.projectId);
    if (target && !task.parentId && !d.get('sections', task.sectionId ?? '')?.marksDone) move(d, ctx, id, { sectionId: target.id });
    return;
  }
  // Reopening a sub-task reopens what it belongs to.
  for (const t of [task, ...ancestors(d, task)]) {
    if (!t.completedAt) continue;
    updateTask(d, ctx, t.id, { completedAt: null });
    // A task that started repeating after it was finished was logged under its plain id.
    for (const key of [t.id, completionId(t)]) if (d.get('completions', key)) d.put('completions', key, { deleted: true });
    if (!t.parentId && d.get('sections', t.sectionId ?? '')?.marksDone) {
      const open = d.all('sections').filter((x) => x.projectId === t.projectId && !x.marksDone).sort(byOrder)[0];
      move(d, ctx, t.id, { sectionId: open?.id ?? null });
    }
  }
}

export interface Destination {
  projectId?: string;
  sectionId?: string | null;
  parentId?: string | null;
  order?: number;
}

/** Moves a task; its sub-tasks come with it, and "done" columns tick or untick it. */
export function move(d: Draft, ctx: Ctx, id: string, to: Destination) {
  const task = d.get('tasks', id);
  if (!task) return;
  let parentId = to.parentId !== undefined ? to.parentId : task.parentId;
  if (to.parentId === undefined && ((to.projectId && to.projectId !== task.projectId) || (to.sectionId !== undefined && to.sectionId !== task.sectionId))) {
    parentId = null;
  }
  if (parentId && (parentId === id || descendants(d, id).some((t) => t.id === parentId))) return;
  if (parentId !== task.parentId && !task.completedAt) reopenAbove(d, ctx, parentId);
  const parent = parentId ? d.get('tasks', parentId) : undefined;
  const projectId = parent?.projectId ?? to.projectId ?? task.projectId;
  const sectionId = parent ? parent.sectionId
    : to.sectionId !== undefined ? to.sectionId
    : projectId === task.projectId ? task.sectionId : null;
  const list = siblings(d, projectId, sectionId, parent?.id ?? null).filter((t) => t.id !== id);
  updateTask(d, ctx, id, { projectId, sectionId, parentId: parent?.id ?? null, order: to.order ?? orderAt(list, list.length) });
  for (const child of descendants(d, id)) {
    if (child.projectId !== projectId || child.sectionId !== sectionId) updateTask(d, ctx, child.id, { projectId, sectionId });
  }
  if (!parent && sectionId !== task.sectionId) {
    const wasDone = Boolean(task.sectionId && d.get('sections', task.sectionId)?.marksDone);
    const isDone = Boolean(sectionId && d.get('sections', sectionId)?.marksDone);
    if (isDone !== wasDone) setDone(d, ctx, id, isDone);
  }
}

export function removeTask(d: Draft, id: string) {
  for (const t of [...descendants(d, id).map((x) => x.id), id]) d.put('tasks', t, { deleted: true });
}

export function duplicateTask(d: Draft, ctx: Ctx, id: string): string | null {
  const task = d.get('tasks', id);
  if (!task) return null;
  const copy = (t: Task, parentId: string | null, order: number): string => {
    const kids = children(d, t.id);
    const next = newId();
    d.put('tasks', next, { ...t, id: next, parentId, order, completedAt: null, plannedFor: null, createdAt: ctx.now, touchedAt: ctx.now });
    kids.forEach((k) => copy(k, next, k.order));
    return next;
  };
  const list = siblings(d, task.projectId, task.sectionId, task.parentId);
  return copy(task, task.parentId, orderAt(list, list.findIndex((t) => t.id === id) + 1));
}

export function indent(d: Draft, ctx: Ctx, id: string) {
  const task = d.get('tasks', id);
  if (!task) return;
  const list = siblings(d, task.projectId, task.sectionId, task.parentId).filter((t) => !t.completedAt || t.id === id);
  const above = list[list.findIndex((t) => t.id === id) - 1];
  if (!above) return;
  move(d, ctx, id, { parentId: above.id });
  if (above.collapsed) updateTask(d, ctx, above.id, { collapsed: false });
}

export function outdent(d: Draft, ctx: Ctx, id: string) {
  const task = d.get('tasks', id);
  const parent = task?.parentId ? d.get('tasks', task.parentId) : undefined;
  if (!task || !parent) return;
  const list = siblings(d, parent.projectId, parent.sectionId, parent.parentId);
  move(d, ctx, id, { parentId: parent.parentId, order: orderAt(list, list.findIndex((t) => t.id === parent.id) + 1) });
}

export function planTask(d: Draft, ctx: Ctx, id: string, day: string | null) {
  const last = Math.max(0, ...d.all('tasks').filter((t) => t.plannedFor === day).map((t) => t.planOrder));
  updateTask(d, ctx, id, { plannedFor: day, planOrder: day ? last + 1 : 0, ...(day && { someday: false }) });
}

/* ---------- projects and sections ---------- */

export function createProject(d: Draft, ctx: Ctx, fields: Partial<Project>): string {
  const id = newId();
  const peers = d.all('projects').filter((p) => p.parentId === (fields.parentId ?? null)).sort(byOrder);
  d.put('projects', id, { name: 'New project', color: 'cobalt', parentId: null, view: 'list', favorite: false, archived: false, order: orderAt(peers, peers.length), createdAt: ctx.now, ...fields });
  return id;
}

export function createSection(d: Draft, ctx: Ctx, fields: Partial<Section> & { projectId: string }): string {
  const id = newId();
  const peers = d.all('sections').filter((s) => s.projectId === fields.projectId).sort(byOrder);
  d.put('sections', id, { name: 'New section', marksDone: false, collapsed: false, order: orderAt(peers, peers.length), createdAt: ctx.now, ...fields });
  return id;
}

export function removeSection(d: Draft, id: string) {
  for (const t of d.all('tasks').filter((x) => x.sectionId === id)) d.put('tasks', t.id, { deleted: true });
  d.put('sections', id, { deleted: true });
}

export function removeProject(d: Draft, id: string) {
  for (const child of d.all('projects').filter((p) => p.parentId === id)) removeProject(d, child.id);
  for (const s of d.all('sections').filter((x) => x.projectId === id)) d.put('sections', s.id, { deleted: true });
  for (const t of d.all('tasks').filter((x) => x.projectId === id)) d.put('tasks', t.id, { deleted: true });
  d.put('projects', id, { deleted: true });
}

export const BUILT_IN_TEMPLATES: Template[] = [
  {
    id: 'research', createdAt: 0, name: 'Research pipeline', view: 'board',
    sections: ['Ideation', 'In progress', 'Testing and review', 'Completed', 'Backlog', 'On hold']
      .map((name) => ({ name, marksDone: name === 'Completed', tasks: [] })),
  },
  {
    id: 'content', createdAt: 0, name: 'Content pipeline', view: 'board',
    sections: ['Ideas', 'Outline', 'Drafting', 'Editing', 'Published']
      .map((name) => ({ name, marksDone: name === 'Published', tasks: [] })),
  },
];

export function applyTemplate(d: Draft, ctx: Ctx, template: Template, name: string, parentId: string | null = null): string {
  const projectId = createProject(d, ctx, { name, view: template.view, parentId });
  for (const s of template.sections) {
    const sectionId = s.name ? createSection(d, ctx, { projectId, name: s.name, marksDone: s.marksDone }) : null;
    const stack: string[] = [];
    for (const t of s.tasks) {
      const id = createTask(d, ctx, { title: t.title, projectId, sectionId: s.marksDone ? null : sectionId, parentId: t.depth ? stack[t.depth - 1] : null });
      stack[t.depth] = id;
    }
  }
  return projectId;
}

export function templateFrom(s: Snapshot, projectId: string): Omit<Template, 'id' | 'createdAt'> | null {
  const project = s.get('projects', projectId);
  if (!project) return null;
  const tasksIn = (sectionId: string | null) => {
    const out: { title: string; depth: number }[] = [];
    const walk = (t: Task, depth: number) => {
      if (t.completedAt) return;
      out.push({ title: t.title, depth });
      children(s, t.id).forEach((c) => walk(c, depth + 1));
    };
    siblings(s, projectId, sectionId, null).forEach((t) => walk(t, 0));
    return out;
  };
  const sections = s.all('sections').filter((x) => x.projectId === projectId).sort(byOrder)
    .map((x) => ({ name: x.name, marksDone: x.marksDone, tasks: tasksIn(x.id) }));
  const loose = tasksIn(null);
  if (loose.length) sections.unshift({ name: '', marksDone: false, tasks: loose });
  return { name: project.name, view: project.view, sections };
}
