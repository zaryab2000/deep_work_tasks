import { useEffect } from 'react';
import { AskDialog, Modal, Toaster, useEscape } from './components/common';
import { Icon } from './components/Icons';
import { PickerDialog } from './components/pickers';
import { Planner } from './components/Planner';
import { QuickAddDialog } from './components/QuickAdd';
import { Search } from './components/Search';
import { Drawer, NowCard, Sidebar } from './components/Sidebar';
import { Sweep } from './components/Sweep';
import { TaskDetail } from './components/TaskDetail';
import { contextDefaults, onKey, SHORTCUTS } from './lib/shortcuts';
import { closeTask, go, useRoute } from './lib/router';
import { setUi, useUi } from './lib/ui';
import { useSettings, useStore } from './store/store';
import { useSync } from './store/sync';
import { FilterView, Filters, LabelView, Someday } from './views/Lists';
import { Log } from './views/Log';
import { ProjectView } from './views/ProjectView';
import { Settings, SignInForm } from './views/Settings';
import { Today } from './views/Today';
import { Upcoming } from './views/Upcoming';

function Page() {
  const { path } = useRoute();
  const settings = useSettings();
  const [view = settings.homeView, id = ''] = path;
  switch (view) {
    case 'inbox': return <ProjectView key="inbox" projectId="inbox" />;
    case 'project': return <ProjectView key={id} projectId={id} />;
    case 'upcoming': return <Upcoming />;
    case 'filters': return <Filters />;
    case 'filter': return <FilterView key={id} id={id} />;
    case 'label': return <LabelView key={id} id={id} />;
    case 'log': return <Log />;
    case 'someday': return <Someday />;
    case 'settings': return <Settings />;
    case 'task': return <div className="page !p-0 md:!py-4 h-full"><TaskDetail key={id} id={id} page onClose={() => go('/today')} /></div>;
    default: return <Today />;
  }
}

function Help() {
  const { help } = useUi();
  if (!help) return null;
  const close = () => setUi({ help: false });
  return (
    <Modal label="Keyboard shortcuts" onClose={close}>
      <div className="p-5">
        <div className="flex justify-between items-center mb-3"><h2>Keyboard shortcuts</h2><button type="button" className="icon-btn" aria-label="Close" onClick={close}><Icon name="x" /></button></div>
        {SHORTCUTS.map(([group, keys]) => (
          <section key={group} className="mb-3">
            <h3 className="mb-1">{group}</h3>
            {keys.map(([k, what]) => (
              <div key={k} className="flex justify-between gap-3 border-b border-line py-1 text-sm"><span>{what}</span><kbd className="text-soft">{k}</kbd></div>
            ))}
          </section>
        ))}
      </div>
    </Modal>
  );
}

function Panel({ id }: { id: string }) {
  return (
    <Modal label="Task" large onClose={closeTask}>
      <TaskDetail key={id} id={id} onClose={closeTask} />
    </Modal>
  );
}

/** First visit on a device where a server is waiting. */
function Welcome() {
  const sync = useSync();
  const s = useStore();
  const { path } = useRoute();
  const hidden = sessionStorage.getItem('dwt.local') === '1';
  if (sync.state !== 'signed-out' || hidden || s.all('tasks').length || path[0] === 'capture' || path[0] === 'settings') return null;
  return (
    <div className="overlay">
      <div className="dialog !max-w-sm p-6" role="dialog" aria-label="Sign in">
        <h2 className="mb-1">Deep Work Tasks</h2>
        <p className="text-soft mb-4">Sign in to sync this device.</p>
        <SignInForm />
        <button type="button" className="link mt-3 text-sm" onClick={() => { sessionStorage.setItem('dwt.local', '1'); go('/today'); setUi({}); }}>Use on this device only for now</button>
      </div>
    </div>
  );
}

function Capture() {
  useEscape(() => go('/inbox'));
  return (
    <div className="page text-center">
      <h1>Capture</h1>
      <p className="text-soft mt-2">Saved items appear in your Inbox.</p>
      <button type="button" className="btn mt-4" onClick={() => go('/inbox')}>Open Inbox</button>
    </div>
  );
}

function TabBar() {
  const { path } = useRoute();
  const view = path[0] ?? 'today';
  const tab = (name: string, icon: 'today' | 'inbox' | 'upcoming', label: string) => (
    <button type="button" className={view === name ? 'active' : ''} onClick={() => go(`/${name}`)}><Icon name={icon} size={21} />{label}</button>
  );
  return (
    <nav className="tabbar" aria-label="Tabs">
      {tab('today', 'today', 'Today')}
      {tab('inbox', 'inbox', 'Inbox')}
      <button type="button" className="add" aria-label="Add task" onClick={() => setUi({ quickAdd: contextDefaults() })}><Icon name="plus" size={28} /></button>
      {tab('upcoming', 'upcoming', 'Upcoming')}
      <button type="button" className={['today', 'inbox', 'upcoming'].includes(view) ? '' : 'active'} onClick={() => setUi({ drawer: true })}><Icon name="menu" size={21} />Browse</button>
    </nav>
  );
}

export function App() {
  const { query, path } = useRoute();
  const taskId = query.get('task');
  const s = useStore();
  useEffect(() => {
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => {
    const name = path[0] === 'project' ? s.get('projects', path[1])?.name : path[0] ? path[0][0].toUpperCase() + path[0].slice(1) : 'Today';
    document.title = `${name ?? 'Tasks'} · Deep Work`;
  }, [path, s]);

  return (
    <div className="shell">
      <Sidebar />
      <main className="main" tabIndex={-1}>
        <div className="only-mobile !block px-3 pt-2"><NowCard /></div>
        {path[0] === 'capture' ? <Capture /> : <Page />}
      </main>
      <TabBar />
      {taskId && <Panel id={taskId} />}
      <QuickAddDialog />
      <Planner />
      <Sweep />
      <Search />
      <Drawer />
      <PickerDialog />
      <AskDialog />
      <Help />
      <Welcome />
      <Toaster />
    </div>
  );
}
