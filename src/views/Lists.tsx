/** Filters, labels, Someday, and the lists they open. */
import { useState } from 'react';
import { compileFilter } from '../../shared/filters';
import type { Snapshot } from '../../shared/snapshot';
import { newId } from '../../shared/merge';
import { archivedProjectIds, byOrder } from '../../shared/ops';
import { byDue, openTasks } from '../../shared/select';
import type { Task } from '../../shared/types';
import { act, today, useStore, zone } from '../store/store';
import { askText, confirmDelete } from '../lib/actions';
import { go } from '../lib/router';
import { Empty, Menu } from '../components/common';
import { Icon } from '../components/Icons';
import { TaskRow } from '../components/TaskRow';

export const BUILT_IN_FILTERS = [
  { id: 'p1', name: 'Priority 1', query: 'p1' },
  { id: 'soon', name: 'Next 7 days', query: '7 days' },
  { id: 'nodate-p1p2', name: 'Important, no date', query: '(p1 | p2) & no date' },
];

/** Parked tasks only join in when the filter asks about them. */
const matching = (s: Snapshot, query: string) => openTasks(s, /someday/i.test(query)).filter(compileFilter(query, s, today(), zone()));

function TaskResults({ tasks }: { tasks: Task[] }) {
  return tasks.length
    ? <>{tasks.sort(byDue).slice(0, 300).map((t) => <TaskRow key={t.id} task={t} showProject collapsible={false} />)}</>
    : <Empty title="Nothing here" />;
}

function FilterForm({ onSaved }: { onSaved: () => void }) {
  const s = useStore();
  const [name, setName] = useState('');
  const [query, setQuery] = useState('');
  let error = '';
  let count: number | null = null;
  if (query.trim()) {
    try { count = matching(s, query).length; } catch (e) { error = (e as Error).message; }
  }
  return (
    <form className="card p-3 flex flex-col gap-2 my-2" onSubmit={(e) => {
      e.preventDefault();
      if (!name.trim() || !query.trim() || error) return;
      act('Filter saved', (d, c) => d.put('filters', newId(), { name: name.trim(), query: query.trim(), order: c.now, createdAt: c.now }));
      onSaved();
    }}>
      <input className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder="Filter name" aria-label="Filter name" autoFocus />
      <input className="field" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="p1 & ##All in AI" aria-label="Filter query" />
      <p className={`text-sm ${error ? 'text-red' : 'text-soft'}`}>{error || (count === null ? 'Use p1, today, 7 days, no date, #Project, ##Project, /Section, @label, search: word, with & | ! and brackets. Quote a search that contains & or |.' : `${count} matching tasks`)}</p>
      <div className="flex justify-end gap-2">
        <button type="button" className="btn" onClick={onSaved}>Cancel</button>
        <button type="submit" className="btn primary" disabled={!name.trim() || !query.trim() || Boolean(error)}>Save filter</button>
      </div>
    </form>
  );
}

export function Filters() {
  const s = useStore();
  const [adding, setAdding] = useState(false);
  const mine = s.all('filters').sort(byOrder);
  const labels = s.all('labels').sort((a, b) => a.name.localeCompare(b.name));
  const open = openTasks(s);
  const count = (query: string) => {
    try { return matching(s, query).length; } catch { return 0; }
  };
  return (
    <div className="page">
      <h1 className="mb-4">Filters and labels</h1>
      <h2 className="mb-1">Filters</h2>
      {[...BUILT_IN_FILTERS, ...mine].map((f) => (
        <div key={f.id} className="flex items-center gap-2 border-b border-line">
          <button type="button" className="nav" onClick={() => go(`/filter/${f.id}`)}><Icon name="filter" />{f.name}<span className="count">{count(f.query)}</span></button>
          {mine.some((x) => x.id === f.id) && (
            <button type="button" className="icon-btn" aria-label={`Delete filter ${f.name}`} onClick={() => act('Filter deleted', (d) => d.put('filters', f.id, { deleted: true }))}><Icon name="trash" size={16} /></button>
          )}
        </div>
      ))}
      {adding ? <FilterForm onSaved={() => setAdding(false)} /> : <button type="button" className="nav text-soft" onClick={() => setAdding(true)}><Icon name="plus" size={17} />Add filter</button>}

      <h2 className="mt-8 mb-1">Labels</h2>
      {labels.map((l) => (
        <div key={l.id} className="flex items-center gap-2 border-b border-line">
          <button type="button" className="nav" onClick={() => go(`/label/${l.id}`)}><Icon name="tag" />{l.name}<span className="count">{open.filter((t) => t.labels.includes(l.id)).length}</span></button>
          <Menu label={`Options for ${l.name}`} trigger={<Icon name="more" />} items={() => [
            { label: 'Rename', onSelect: () => askText('Rename label', l.name, 'Label name', 'Save', (name) => act('Label renamed', (d) => d.put('labels', l.id, { name: name.replace(/\s+/g, '-') }))) },
            {
              label: 'Delete', danger: true, onSelect: () => confirmDelete(`Delete @${l.name}?`, 'Tasks stay; they only lose this label.', () => act('Label deleted', (d) => {
                for (const t of d.all('tasks').filter((x) => x.labels.includes(l.id))) d.put('tasks', t.id, { labels: t.labels.filter((x) => x !== l.id) });
                d.put('labels', l.id, { deleted: true });
              })),
            },
          ]} />
        </div>
      ))}
      {!labels.length && <p className="text-soft py-2">Type @name in a task to make your first label.</p>}
    </div>
  );
}

export function FilterView({ id }: { id: string }) {
  const s = useStore();
  const filter = BUILT_IN_FILTERS.find((f) => f.id === id) ?? s.get('filters', id);
  if (!filter) return <div className="page"><Empty title="This filter is gone" /></div>;
  let tasks: Task[] = [];
  let error = '';
  try { tasks = matching(s, filter.query); } catch (e) { error = (e as Error).message; }
  return (
    <div className="page">
      <h1>{filter.name}</h1>
      <p className="text-soft mb-3">{filter.query}</p>
      {error ? <p className="text-red">{error}</p> : <TaskResults tasks={tasks} />}
    </div>
  );
}

export function LabelView({ id }: { id: string }) {
  const s = useStore();
  const label = s.get('labels', id);
  if (!label) return <div className="page"><Empty title="This label is gone" /></div>;
  return (
    <div className="page">
      <h1 className="mb-3">@{label.name}</h1>
      <TaskResults tasks={openTasks(s).filter((t) => t.labels.includes(id))} />
    </div>
  );
}

export function Someday() {
  const s = useStore();
  const hidden = archivedProjectIds(s);
  const tasks = s.all('tasks').filter((t) => t.someday && !t.completedAt && !hidden.has(t.projectId));
  return (
    <div className="page">
      <h1>Someday</h1>
      <p className="text-soft mb-3">Parked ideas. They stay out of your lists and counts until you bring them back.</p>
      {tasks.length ? tasks.sort((a, b) => b.touchedAt - a.touchedAt).map((t) => <TaskRow key={t.id} task={t} showProject collapsible={false} />) : <Empty title="Nothing parked">Use a task’s menu, or the weekly sweep.</Empty>}
    </div>
  );
}
