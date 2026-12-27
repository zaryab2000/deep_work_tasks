import { useEffect, useState } from 'react';
import { activeProjects, archivedProjectIds } from '../../shared/ops';
import { plain } from '../../shared/quickadd';
import { undo, useStore } from '../store/store';
import { go, openTask } from '../lib/router';
import { applyTheme, setUi, theme, useUi } from '../lib/ui';
import { Modal } from './common';
import { Icon, type IconName } from './Icons';

interface Result { key: string; group: string; label: string; icon: IconName; hint?: string; run: () => void }

export function Search() {
  const { search } = useUi();
  return search ? <Body /> : null;
}

function Body() {
  const s = useStore();
  const [text, setText] = useState('');
  const [at, setAt] = useState(0);
  const q = plain(text);
  const close = () => setUi({ search: false });
  const nav = (label: string, path: string, icon: IconName, hint?: string): Result => ({ key: path, group: 'Go to', label, icon, hint, run: () => go(path) });

  const commands: Result[] = [
    { key: 'add', group: 'Commands', label: 'Add task', icon: 'plus', hint: 'Q', run: () => setUi({ quickAdd: {} }) },
    { key: 'plan', group: 'Commands', label: 'Plan my day', icon: 'today', run: () => { go('/today'); setUi({ planner: true }); } },
    { key: 'sweep', group: 'Commands', label: 'Run the weekly sweep', icon: 'broom', run: () => setUi({ sweep: true }) },
    { key: 'undo', group: 'Commands', label: 'Undo', icon: 'repeat', hint: 'Z', run: undo },
    { key: 'theme', group: 'Commands', label: 'Switch light or dark', icon: 'today', run: () => applyTheme(theme() === 'light' ? 'dark' : 'light') },
    { key: 'keys', group: 'Commands', label: 'Keyboard shortcuts', icon: 'menu', hint: '?', run: () => setUi({ help: true }) },
    nav('Today', '/today', 'today', 'G T'), nav('Inbox', '/inbox', 'inbox', 'G I'), nav('Upcoming', '/upcoming', 'upcoming', 'G U'),
    nav('Filters and labels', '/filters', 'filter', 'G V'), nav('Log', '/log', 'log', 'G L'), nav('Someday', '/someday', 'someday'), nav('Settings', '/settings', 'settings'),
  ];
  const hidden = archivedProjectIds(s);
  const projects: Result[] = activeProjects(s).map((p) => ({ key: p.id, group: 'Projects', label: p.name, icon: 'inbox', run: () => go(`/project/${p.id}`) }));
  const labels: Result[] = s.all('labels').map((l) => ({ key: l.id, group: 'Labels', label: `@${l.name}`, icon: 'tag', run: () => go(`/label/${l.id}`) }));
  const words = q.split(' ');
  const hit = (value: string) => words.every((w) => value.toLowerCase().includes(w));
  const tasks: Result[] = !q ? [] : s.all('tasks')
    .filter((t) => !hidden.has(t.projectId) && hit(`${t.title} ${t.description}`))
    .sort((a, b) => Number(Boolean(a.completedAt)) - Number(Boolean(b.completedAt)) || Number(hit(b.title)) - Number(hit(a.title)) || b.touchedAt - a.touchedAt)
    .slice(0, 25)
    .map((t) => ({ key: t.id, group: 'Tasks', label: t.title, icon: t.completedAt ? 'check' : 'focus', hint: s.get('projects', t.projectId)?.name ?? 'Inbox', run: () => openTask(t.id) }));

  const results = q ? [...tasks, ...[...projects, ...labels, ...commands].filter((r) => hit(r.label))] : [...commands, ...projects];
  useEffect(() => { setAt(0); }, [text]);
  useEffect(() => { document.querySelector('[data-result].active')?.scrollIntoView({ block: 'nearest' }); }, [at]);
  const run = (r?: Result) => {
    if (!r) return;
    close();
    // Let the dialog close before the next one, or the next page, opens.
    setTimeout(() => r.run(), 0);
  };

  return (
    <Modal label="Search" onClose={close}>
      <div className="p-3">
        <input className="field" autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="Search tasks, or type a command" aria-label="Search"
          role="combobox" aria-expanded="true" aria-controls="search-results"
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setAt(Math.min(results.length - 1, at + 1)); }
            if (e.key === 'ArrowUp') { e.preventDefault(); setAt(Math.max(0, at - 1)); }
            if (e.key === 'Enter') { e.preventDefault(); run(results[at]); }
          }} />
        <div id="search-results" role="listbox" className="mt-2 overflow-auto" style={{ maxHeight: '56vh' }}>
          {results.map((r, i) => (
            <div key={r.group + r.key}>
              {results[i - 1]?.group !== r.group && <div className="text-soft text-xs font-semibold px-2 pt-2 pb-1">{r.group}</div>}
              <button type="button" role="option" aria-selected={i === at} data-result className={`menu-item ${i === at ? 'active' : ''}`} onClick={() => run(r)} onMouseMove={() => setAt(i)}>
                <Icon name={r.icon} size={16} />
                <span className="flex-1 min-w-0 truncate">{r.label}</span>
                {r.hint && <span className="text-soft text-xs truncate max-w-[40%]">{r.hint}</span>}
              </button>
            </div>
          ))}
          {!results.length && <p className="text-soft p-3">Nothing matches “{text}”.</p>}
        </div>
      </div>
    </Modal>
  );
}
