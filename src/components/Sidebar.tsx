import { useEffect, useState } from 'react';
import { activeProjects, createProject, applyTemplate, BUILT_IN_TEMPLATES } from '../../shared/ops';
import { openTasks, todayLists } from '../../shared/select';
import { INBOX } from '../../shared/types';
import { act, today, useStore } from '../store/store';
import { useSync } from '../store/sync';
import { plainTitle, useCycle } from '../lib/bridge';
import { go, openTask, useRoute } from '../lib/router';
import { setUi, useUi } from '../lib/ui';
import { PROJECT_COLORS } from '../views/ProjectView';
import { Minutes, Modal } from './common';
import { Icon, Mark, type IconName } from './Icons';
import { projectTree } from './pickers';

/** The running cycle, painted like Deep Cycle's popup. */
export function NowCard() {
  const cycle = useCycle();
  const [, tick] = useState(0);
  useEffect(() => {
    if (cycle.phase === 'idle') return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [cycle.phase]);
  if (!cycle.connected || cycle.phase === 'idle') return null;
  const left = cycle.phase === 'paused' ? cycle.remainingMs : Math.max(0, cycle.endsAt - Date.now());
  const total = Math.ceil(left / 1000);
  const done = cycle.phase === 'break' ? 0 : Math.floor((cycle.plannedMin * 60_000 - left) / 60_000);
  return (
    <button type="button" className={`now-card w-full text-left ${cycle.phase}`} onClick={() => cycle.taskId && openTask(cycle.taskId)} aria-label="Current cycle">
      <div className="flex justify-between items-baseline">
        <span className="clock">{String(Math.floor(total / 60)).padStart(2, '0')}:{String(total % 60).padStart(2, '0')}</span>
        <span className="text-sm font-semibold">{cycle.phase}</span>
      </div>
      {cycle.title && <div className="text-sm truncate my-1.5">{cycle.title}</div>}
      {cycle.phase !== 'break' && <Minutes total={cycle.plannedMin} done={done} cols={cycle.plannedMin > 60 ? 20 : 10} />}
    </button>
  );
}

const SYNC_LABEL: Record<string, string> = {
  checking: 'Checking sync', syncing: 'Syncing', synced: 'Synced', offline: 'Offline, saved here', error: 'Sync problem', 'signed-out': 'Sync off, sign in', 'no-server': 'Saved on this device',
};

export function NewProjectDialog({ onClose }: { onClose: () => void }) {
  const s = useStore();
  const [name, setName] = useState('');
  const [template, setTemplate] = useState('');
  const templates = [...BUILT_IN_TEMPLATES, ...s.all('templates').sort((a, b) => a.name.localeCompare(b.name))];
  return (
    <Modal label="New project" onClose={onClose}>
      <form className="p-5 flex flex-col gap-3" onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        const chosen = templates.find((t) => t.id === template);
        const id = act('Project created', (d, c) => (chosen ? applyTemplate(d, c, chosen, name.trim()) : createProject(d, c, { name: name.trim() })));
        onClose();
        go(`/project/${id}`);
      }}>
        <h2>New project</h2>
        <input className="field" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Project name" aria-label="Project name" maxLength={120} />
        <label className="text-sm text-soft flex flex-col gap-1">Start from
          <select className="field" value={template} onChange={(e) => setTemplate(e.target.value)}>
            <option value="">Empty project</option>
            {templates.map((t) => <option key={t.id} value={t.id}>{t.name}: {t.sections.map((x) => x.name).filter(Boolean).join(', ').slice(0, 60)}</option>)}
          </select>
        </label>
        <div className="flex justify-end gap-2"><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="submit" className="btn primary" disabled={!name.trim()}>Create</button></div>
      </form>
    </Modal>
  );
}

export function NavList({ onNavigate }: { onNavigate?: () => void }) {
  const s = useStore();
  const { path } = useRoute();
  const [creating, setCreating] = useState(false);
  const open = openTasks(s);
  const counts = new Map<string, number>();
  for (const t of open) counts.set(t.projectId, (counts.get(t.projectId) ?? 0) + 1);
  const lists = todayLists(s, today());
  const todayCount = lists.planned.filter((t) => !t.completedAt).length + lists.due.length;
  const current = `/${path.join('/')}`;
  const link = (to: string, icon: IconName | null, label: string, count?: number, lead?: React.ReactNode, indent = 0) => (
    <button type="button" key={to} className={`nav ${current === to ? 'active' : ''}`} style={{ paddingLeft: 9 + indent * 16 }} aria-current={current === to ? 'page' : undefined}
      onClick={() => { go(to); onNavigate?.(); }}>
      {icon ? <Icon name={icon} /> : lead}
      <span className="truncate">{label}</span>
      {count ? <span className="count">{count}</span> : null}
    </button>
  );
  const all = s.all('projects');
  const tree = projectTree(activeProjects(s));
  const dot = (id: string) => <span style={{ width: 10, height: 10, borderRadius: 3, flex: 'none', margin: '0 4px', background: PROJECT_COLORS[s.get('projects', id)?.color ?? 'cobalt'] }} />;
  const favourites = tree.filter((p) => s.get('projects', p.id)?.favorite);
  const archived = all.filter((p) => p.archived);

  return (
    <nav aria-label="Main" className="flex flex-col gap-0.5">
      {link('/today', 'today', 'Today', todayCount)}
      {link('/inbox', 'inbox', 'Inbox', counts.get(INBOX))}
      {link('/upcoming', 'upcoming', 'Upcoming')}
      {link('/filters', 'filter', 'Filters and labels')}
      {link('/log', 'log', 'Log')}
      {link('/someday', 'someday', 'Someday')}
      {favourites.length > 0 && <h3 className="text-soft px-2 mt-4 mb-1">Favourites</h3>}
      {favourites.map((p) => <span key={`fav-${p.id}`}>{link(`/project/${p.id}`, null, p.name, counts.get(p.id), dot(p.id))}</span>)}
      <div className="flex items-center px-2 mt-4 mb-1">
        <h3 className="text-soft flex-1">Projects</h3>
        <button type="button" className="icon-btn" aria-label="New project" title="New project" onClick={() => setCreating(true)}><Icon name="plus" size={16} /></button>
      </div>
      {tree.map((p) => link(`/project/${p.id}`, null, p.name, counts.get(p.id), dot(p.id), p.depth))}
      {!tree.length && <button type="button" className="nav text-soft" onClick={() => setCreating(true)}>Create your first project</button>}
      {archived.length > 0 && (
        <details className="px-2 mt-2 text-soft text-sm">
          <summary>Archived ({archived.length})</summary>
          {archived.map((p) => (
            <div key={p.id} className="flex items-center gap-2 py-1"><span className="flex-1 truncate">{plainTitle(p.name)}</span>
              <button type="button" className="link" onClick={() => act('Project restored', (d) => d.put('projects', p.id, { archived: false }))}>Restore</button>
            </div>
          ))}
        </details>
      )}
      {creating && <NewProjectDialog onClose={() => { setCreating(false); onNavigate?.(); }} />}
    </nav>
  );
}

export function SyncLine({ onNavigate }: { onNavigate?: () => void }) {
  const sync = useSync();
  return (
    <button type="button" className="nav text-soft text-sm" onClick={() => { go('/settings'); onNavigate?.(); }}>
      <Icon name={sync.state === 'synced' || sync.state === 'syncing' ? 'sync' : 'settings'} size={16} />
      <span className="truncate">{SYNC_LABEL[sync.state]}</span><span className="count">Settings</span>
    </button>
  );
}

export function Sidebar() {
  const { sidebar } = useUi();
  if (!sidebar) {
    return <button type="button" className="icon-btn only-desktop m-2" aria-label="Show sidebar" onClick={() => setUi({ sidebar: true })}><Icon name="menu" /></button>;
  }
  return (
    <aside className="sidebar">
      <div className="flex items-center gap-2.5 px-2 pb-3">
        <Mark /><span className="font-display font-bold text-[17px] flex-1">Deep Work Tasks</span>
        <button type="button" className="icon-btn" aria-label="Hide sidebar" title="Hide sidebar (M)" onClick={() => setUi({ sidebar: false })}><Icon name="menu" size={16} /></button>
      </div>
      <button type="button" className="btn primary w-full mb-1.5" onClick={() => setUi({ quickAdd: {} })}><Icon name="plus" size={17} />Add task</button>
      <button type="button" className="nav text-soft mb-1" onClick={() => setUi({ search: true })}><Icon name="search" />Search<span className="count">Ctrl K</span></button>
      <NavList />
      <div className="mt-auto pt-3 flex flex-col gap-2"><NowCard /><SyncLine /></div>
    </aside>
  );
}

export function Drawer() {
  const { drawer } = useUi();
  if (!drawer) return null;
  const close = () => setUi({ drawer: false });
  return (
    <Modal label="Browse" onClose={close}>
      <div className="p-3 flex flex-col gap-2">
        <div className="flex items-center gap-2 px-2"><Mark /><h2 className="flex-1">Browse</h2><button type="button" className="icon-btn" aria-label="Close" onClick={close}><Icon name="x" /></button></div>
        <button type="button" className="nav" onClick={() => setUi({ drawer: false, search: true })}><Icon name="search" />Search</button>
        <NavList onNavigate={close} />
        <SyncLine onNavigate={close} />
      </div>
    </Modal>
  );
}
