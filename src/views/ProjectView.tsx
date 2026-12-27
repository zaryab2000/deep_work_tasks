import { closestCorners, DndContext, DragOverlay, pointerWithin, type CollisionDetection, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { useState } from 'react';
import { byOrder, createProject, createSection, move, orderAt, removeProject, removeSection, setDone, templateFrom, updateTask } from '../../shared/ops';
import { newId } from '../../shared/merge';
import { duration, focusOf } from '../../shared/select';
import { INBOX, type Section, type Task } from '../../shared/types';
import { act, notify, snapshot, useStore } from '../store/store';
import { askText, confirmDelete } from '../lib/actions';
import { projectDrop, type Row } from '../lib/drop';
import { go } from '../lib/router';
import { readPref, setUi, useUi, writePref } from '../lib/ui';
import { AddTask } from '../components/AddTask';
import { Empty, Menu, type MenuItem } from '../components/common';
import { Droppable, Sortable, useDragSensors } from '../components/dnd';
import { Icon } from '../components/Icons';
import { TaskRow } from '../components/TaskRow';
import { RichTitle } from '../components/RichTitle';

export const PROJECT_COLORS: Record<string, string> = {
  cobalt: '#4F6BFF', sea: '#2FB48A', amber: '#E5A50A', red: '#E5534B', violet: '#9D6CF0', pink: '#E0629B', slate: '#7C86A8', teal: '#22A6C7',
};

export function exportCsv(projectId: string, name: string) {
  const cell = (v: unknown) => {
    let text = String(v ?? '');
    if (/^(?:\s*[=+\-@]|[\t\r])/.test(text)) text = `'${text}`; // spreadsheets must not run it as a formula
    return `"${text.replace(/"/g, '""')}"`;
  };
  const rows = [['task', 'description', 'section', 'priority', 'date', 'deadline', 'labels', 'completed']];
  for (const t of snapshot.all('tasks').filter((x) => x.projectId === projectId).sort(byOrder)) {
    rows.push([t.title, t.description, snapshot.get('sections', t.sectionId ?? '')?.name ?? '', `P${t.priority}`, t.due ?? '', t.deadline ?? '',
      t.labels.map((l) => snapshot.get('labels', l)?.name).filter(Boolean).join(' '), t.completedAt ? new Date(t.completedAt).toISOString() : '']);
  }
  download(`${name.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'project'}.csv`, rows.map((r) => r.map(cell).join(',')).join('\n'), 'text/csv');
}

export function download(name: string, text: string, type: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Tasks of one section as a flat list with depths, skipping what is folded away. */
function rowsFor(tasks: Task[], sectionId: string | null, showDone: boolean): { task: Task; row: Row }[] {
  const here = tasks.filter((t) => t.sectionId === sectionId);
  const ids = new Set(here.map((t) => t.id));
  const out: { task: Task; row: Row }[] = [];
  const seen = new Set<string>();
  const walk = (parentId: string | null, depth: number) => {
    const kids = here.filter((t) => (t.parentId && ids.has(t.parentId) ? t.parentId : null) === parentId).sort(byOrder);
    for (const task of kids) {
      if (seen.has(task.id)) continue;
      seen.add(task.id);
      // A finished task may be hidden, but anything still open under it is not.
      if (task.completedAt && !showDone) { walk(task.id, depth); continue; }
      out.push({ task, row: { id: task.id, depth, sectionId, parentId: task.parentId, order: task.order } });
      if (!task.collapsed) walk(task.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

const addSection = (projectId: string) => askText('New section', '', 'Section name', 'Add section', (name) => act('Section added', (d, c) => createSection(d, c, { projectId, name })));

function sectionMenu(section: Section): (MenuItem | null)[] {
  const shift = (by: number) => act(null, (d) => {
    const all = d.all('sections').filter((x) => x.projectId === section.projectId).sort(byOrder);
    const rest = all.filter((x) => x.id !== section.id);
    const to = Math.max(0, Math.min(rest.length, all.findIndex((x) => x.id === section.id) + by));
    d.put('sections', section.id, { order: orderAt(rest, to) });
  });
  return [
    { label: 'Rename', onSelect: () => askText('Rename section', section.name, 'Section name', 'Save', (name) => act('Section renamed', (d) => d.put('sections', section.id, { name }))) },
    {
      label: 'Counts as done', checked: section.marksDone, onSelect: () => act(section.marksDone ? 'Stopped counting as done' : 'Tasks here now count as done', (d, c) => {
        d.put('sections', section.id, { marksDone: !section.marksDone });
        for (const t of d.all('tasks').filter((x) => x.sectionId === section.id && !x.parentId)) setDone(d, c, t.id, !section.marksDone);
      }),
    },
    { label: 'Move earlier', onSelect: () => shift(-1) },
    { label: 'Move later', onSelect: () => shift(1) },
    null,
    {
      label: 'Delete section', danger: true, onSelect: () => confirmDelete(`Delete “${section.name}”?`, 'Its tasks are deleted with it.', () => act('Section deleted', (d) => removeSection(d, section.id))),
    },
  ];
}

export function ProjectView({ projectId }: { projectId: string }) {
  const s = useStore();
  const { cursor } = useUi();
  const [dragging, setDragging] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(() => readPref(`done.${projectId}`) === '1');
  const sensors = useDragSensors();
  const inbox = projectId === INBOX;
  const project = s.get('projects', projectId);
  if (!inbox && !project) return <div className="page"><Empty title="This project is gone">It was deleted on this or another device.</Empty></div>;

  const name = inbox ? 'Inbox' : project!.name;
  const view = inbox ? (readPref('view.inbox') ?? 'list') : project!.view;
  const sections = s.all('sections').filter((x) => x.projectId === projectId).sort(byOrder);
  const known = new Set(sections.map((x) => x.id));
  const tasks = s.all('tasks').filter((t) => t.projectId === projectId && !t.someday)
    .map((t) => (t.sectionId && !known.has(t.sectionId) ? { ...t, sectionId: null } : t));
  const open = tasks.filter((t) => !t.completedAt).length;
  const done = tasks.length - open;
  const focus = focusOf(s.all('sessions').filter((x) => tasks.some((t) => t.id === x.taskId)));

  const toggleDoneShown = () => { writePref(`done.${projectId}`, showDone ? '0' : '1'); setShowDone(!showDone); };
  const setView = (v: 'list' | 'board') => {
    if (inbox) { writePref('view.inbox', v); setUi({}); } else act(null, (d) => d.put('projects', projectId, { view: v }));
  };

  const projectMenu = (): (MenuItem | null)[] => [
    { label: 'List', checked: view === 'list', onSelect: () => setView('list') },
    { label: 'Board', checked: view === 'board', onSelect: () => setView('board') },
    { label: 'Show completed', checked: showDone, onSelect: toggleDoneShown },
    { label: 'Add section', hint: 'S', onSelect: () => addSection(projectId) },
    { label: 'Export as CSV', onSelect: () => exportCsv(projectId, name) },
    ...(inbox ? [] : [
      null,
      { label: 'Rename', onSelect: () => askText('Rename project', name, 'Project name', 'Save', (v) => act('Project renamed', (d) => d.put('projects', projectId, { name: v }))) },
      { label: project!.favorite ? 'Remove from favourites' : 'Add to favourites', onSelect: () => act(null, (d) => d.put('projects', projectId, { favorite: !project!.favorite })) },
      { label: 'Change colour', onSelect: () => { const keys = Object.keys(PROJECT_COLORS); act(null, (d) => d.put('projects', projectId, { color: keys[(keys.indexOf(project!.color) + 1) % keys.length] })); } },
      { label: 'Add sub-project', onSelect: () => askText('New sub-project', '', 'Project name', 'Create', (v) => go(`/project/${act('Project created', (d, c) => createProject(d, c, { name: v, parentId: projectId }))}`)) },
      {
        label: 'Save as template', onSelect: () => {
          const template = templateFrom(snapshot, projectId);
          if (!template) return;
          act(null, (d, c) => d.put('templates', newId(), { ...template, createdAt: c.now }));
          notify('Saved. Pick it when you next create a project.');
        },
      },
      { label: 'Archive', onSelect: () => { act('Project archived', (d) => d.put('projects', projectId, { archived: true })); go('/today'); } },
      {
        label: 'Delete project', danger: true, onSelect: () => confirmDelete(`Delete “${name}”?`, 'All its sections, tasks and sub-projects are deleted.', () => { act('Project deleted', (d) => removeProject(d, projectId)); go('/today'); }),
      },
    ]),
  ];

  const groups = [{ section: null as Section | null, items: rowsFor(tasks, null, showDone) }, ...sections.map((section) => ({ section, items: rowsFor(tasks, section.id, showDone || (view === 'board' && section.marksDone)) }))];
  const rows: Row[] = groups.flatMap((g) => [
    ...(g.section ? [{ id: `section:${g.section.id}`, depth: 0, sectionId: g.section.id, parentId: null, order: g.section.order, header: true }] : []),
    ...(g.section?.collapsed && view === 'list' ? [] : g.items.map((x) => x.row)),
  ]);

  const onDragEnd = ({ active, over, delta }: DragEndEvent) => {
    setDragging(null);
    if (!over) return;
    const id = String(active.id);
    const overId = String(over.id);
    if (id.startsWith('section:')) {
      // The heading takes the place of the section it is dropped on, or of the one holding that task.
      const from = sections.findIndex((x) => `section:${x.id}` === id);
      const target = rows.find((r) => r.id === overId);
      const to = target?.sectionId ? sections.findIndex((x) => x.id === target.sectionId) : 0;
      if (from < 0 || to < 0 || from === to) return;
      const rest = sections.filter((_, i) => i !== from);
      act('Section moved', (d) => d.put('sections', sections[from].id, { order: orderAt(rest, to) }));
      return;
    }
    if (view === 'board') {
      const column = overId.startsWith('column:') ? overId.slice(7) || null : s.get('tasks', overId)?.sectionId ?? null;
      const list = tasks.filter((t) => t.sectionId === column && !t.parentId && t.id !== id && (!t.completedAt || showDone || sections.find((x) => x.id === column)?.marksDone)).sort(byOrder);
      const at = list.findIndex((t) => t.id === overId);
      const task = s.get('tasks', id);
      let index = at < 0 ? list.length : at;
      if (at >= 0 && task?.sectionId === column && task.order < list[at].order) index += 1;
      if (overId === id) return;
      act('Task moved', (d, c) => move(d, c, id, { sectionId: column, parentId: null, order: orderAt(list, index) }));
      return;
    }
    if (overId === id && Math.abs(delta.x) < 14) return;
    const drop = projectDrop(rows, id, overId, delta.x);
    if (!drop) return;
    act('Task moved', (d, c) => {
      move(d, c, id, { sectionId: drop.sectionId, parentId: drop.parentId, order: drop.order });
      if (drop.parentId && d.get('tasks', drop.parentId)?.collapsed) updateTask(d, c, drop.parentId, { collapsed: false });
    });
  };

  const collision: CollisionDetection = (args) => {
    const hit = pointerWithin(args);
    return hit.length && view === 'board' ? hit.sort((a) => (String(a.id).startsWith('column:') ? 1 : -1)) : closestCorners(args);
  };
  const dragTask = dragging ? s.get('tasks', dragging) : null;

  const header = (
    <header className="mb-4">
      <div className="flex items-center gap-2">
        {!inbox && <span style={{ width: 13, height: 13, borderRadius: 4, background: PROJECT_COLORS[project!.color] ?? PROJECT_COLORS.cobalt, flex: 'none' }} />}
        <h1 className="flex-1 min-w-0 break-words">{name}</h1>
        <Menu label="Project options" trigger={<Icon name="more" />} items={projectMenu} />
      </div>
      <div className="flex items-center flex-wrap gap-x-3 gap-y-1 text-soft text-sm mt-1.5 whitespace-nowrap">
        <span>{open} open{done > 0 && `, ${done} done`}</span>
        {focus.ms > 0 && <span>{duration(focus.ms)} focused</span>}
        {done > 0 && <span className="progress" style={{ width: 90 }}><i style={{ width: `${(100 * done) / tasks.length}%` }} /></span>}
        {done > 0 && <button type="button" className="link" onClick={toggleDoneShown}>{showDone ? 'Hide completed' : 'Show completed'}</button>}
      </div>
    </header>
  );

  return (
    <div className={`page ${view === 'board' ? 'wide' : ''}`}>
      {header}
      <DndContext sensors={sensors} collisionDetection={collision} onDragStart={(e) => setDragging(String(e.active.id))} onDragCancel={() => setDragging(null)} onDragEnd={onDragEnd}>
        {view === 'list' ? (
          <div className="pl-5 md:pl-0">
            <SortableContext items={rows.map((r) => r.id)} strategy={verticalListSortingStrategy}>
              {groups.map(({ section, items }) => (
                <section key={section?.id ?? 'none'} className={section ? 'mt-6' : ''}>
                  {section && (
                    <Sortable id={`section:${section.id}`}>
                      <div className="flex items-center gap-2 border-b border-line pb-1.5 relative">
                        <button type="button" className="icon-btn" style={{ position: 'absolute', left: -28 }} aria-expanded={!section.collapsed} aria-label={`${section.collapsed ? 'Show' : 'Hide'} ${section.name}`}
                          onClick={() => act(null, (d) => d.put('sections', section.id, { collapsed: !section.collapsed }))}>
                          <Icon name={section.collapsed ? 'chevron' : 'down'} size={15} />
                        </button>
                        <h3 className="flex-1">{section.name} <span className="text-soft font-normal">{items.filter((x) => !x.task.completedAt).length}</span></h3>
                        {section.marksDone && <span className="chip">counts as done</span>}
                        <Menu label={`Options for ${section.name}`} trigger={<Icon name="more" />} items={() => sectionMenu(section)} />
                      </div>
                    </Sortable>
                  )}
                  {!section?.collapsed && (
                    <>
                      {items.map(({ task, row }) => (
                        <Sortable key={task.id} id={task.id}><TaskRow task={task} depth={row.depth} /></Sortable>
                      ))}
                      <AddTask defaults={{ projectId, sectionId: section?.id ?? null }} />
                    </>
                  )}
                </section>
              ))}
            </SortableContext>
            <button type="button" className="nav text-soft mt-4" onClick={() => addSection(projectId)}><Icon name="plus" size={17} />Add section</button>
          </div>
        ) : (
          <div className="board">
            {groups.filter((g) => g.section || g.items.length || !sections.length).map(({ section, items }) => {
              const cards = items.filter((x) => x.row.depth === 0);
              return (
                <div key={section?.id ?? 'none'} className="column">
                  <div className="flex items-center gap-2 mb-2 px-1">
                    <h3 className="flex-1">{section?.name ?? (sections.length ? 'No section' : 'Tasks')} <span className="text-soft font-normal">{cards.length}</span></h3>
                    {section?.marksDone && <span className="chip">done</span>}
                    {section && <Menu label={`Options for ${section.name}`} trigger={<Icon name="more" />} items={() => sectionMenu(section)} />}
                  </div>
                  <Droppable id={`column:${section?.id ?? ''}`} className="min-h-24">
                    <SortableContext items={cards.map((x) => x.task.id)} strategy={verticalListSortingStrategy}>
                      {cards.map(({ task }) => (
                        <Sortable key={task.id} id={task.id}>
                          <BoardCard task={task} cursor={cursor === task.id} />
                        </Sortable>
                      ))}
                    </SortableContext>
                    <AddTask defaults={{ projectId, sectionId: section?.id ?? null }} />
                  </Droppable>
                </div>
              );
            })}
            <button type="button" className="btn quiet column justify-start" onClick={() => addSection(projectId)}><Icon name="plus" size={16} />Add section</button>
          </div>
        )}
        <DragOverlay dropAnimation={null}>
          {dragTask && <div className="board-card shadow-lg" style={{ opacity: 0.95 }}><RichTitle text={dragTask.title} /></div>}
        </DragOverlay>
      </DndContext>
    </div>
  );
}

function BoardCard({ task, cursor }: { task: Task; cursor: boolean }) {
  return (
    <div className={`board-card ${cursor ? 'cursor' : ''}`}>
      <TaskRow task={task} collapsible={false} className="!border-0 !p-0" />
    </div>
  );
}
