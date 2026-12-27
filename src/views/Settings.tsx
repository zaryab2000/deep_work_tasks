import { useRef, useState } from 'react';
import { COLLECTIONS, type Collection, type Settings as S } from '../../shared/types';
import { badField } from '../../shared/validate';
import { act, deviceZone, notify, snapshot, useSettings } from '../store/store';
import { signIn, signOut, syncNow, useSync } from '../store/sync';
import { useCycle } from '../lib/bridge';
import { applyTheme, theme, type Theme } from '../lib/ui';
import { download } from './ProjectView';

export function SignInForm({ onDone }: { onDone?: () => void }) {
  const [key, setKey] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <form className="flex flex-col gap-2" onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true);
      setError('');
      try {
        await signIn(key.trim());
        setKey('');
        onDone?.();
      } catch (err) { setError((err as Error).message); }
      setBusy(false);
    }}>
      <input className="field" type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="Your app key" aria-label="App key" autoComplete="current-password" />
      {error && <p className="text-red text-sm" role="alert">{error}</p>}
      <button type="submit" className="btn primary" disabled={busy || !key.trim()}>Sign in and sync</button>
    </form>
  );
}

export function exportBackup() {
  const data = Object.fromEntries(COLLECTIONS.map((c) => [c, snapshot.all(c)]));
  download(`deep-work-backup-${new Date().toLocaleDateString('en-CA')}.json`, JSON.stringify({ app: 'deep-work-tasks', version: 1, data }, null, 1), 'application/json');
}

export async function importBackup(file: File) {
  const parsed = JSON.parse(await file.text());
  if (parsed?.app !== 'deep-work-tasks' || !parsed.data) throw new Error('That is not a Deep Work Tasks backup.');
  let count = 0;
  let dropped = 0;
  act('Backup restored', (d) => {
    for (const c of COLLECTIONS) {
      for (const item of Array.isArray(parsed.data[c]) ? parsed.data[c] : []) {
        if (typeof item?.id !== 'string') continue;
        const { id, ...fields } = item;
        // A field of the wrong type is left out rather than allowed to break the app.
        const good = Object.entries(fields).filter(([k, v]) => !badField(c as Collection, k, v));
        dropped += Object.keys(fields).length - good.length;
        d.put(c as Collection, id, { ...Object.fromEntries(good), deleted: false });
        count++;
      }
    }
  });
  return { count, dropped };
}

const bookmarklet = () => `javascript:(()=>{const q=new URLSearchParams({title:document.title,url:location.href,note:String(getSelection())});open('${location.origin}/#/capture?'+q,'_blank','popup,width=420,height=520')})()`;

export function Settings() {
  const settings = useSettings();
  const sync = useSync();
  const cycle = useCycle();
  const file = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<Theme>(theme());
  const set = (patch: Partial<S>) => act(null, (d) => d.put('settings', 'user', patch));
  const number = (label: string, key: 'cycleMin' | 'weeklyHours' | 'weeklyTasks' | 'sweepDays', min: number, max: number) => (
    <label className="flex items-center justify-between gap-3 py-1.5">
      <span>{label}</span>
      <input type="number" className="field !w-24" min={min} max={max} defaultValue={settings[key]} key={settings[key]}
        onBlur={(e) => { const n = Math.round(+e.target.value); if (n >= min && n <= max) set({ [key]: n }); else e.target.value = String(settings[key]); }} />
    </label>
  );
  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); notify('Copied'); } catch { notify('Copying needs https. Select the text instead.'); }
  };
  const section = 'card p-4 mb-3';

  return (
    <div className="page">
      <h1 className="mb-4">Settings</h1>

      <section className={section}>
        <h2 className="mb-2">Sync</h2>
        {sync.state === 'signed-out' && <><p className="text-soft mb-2">Sign in with your app key to sync this device with the others.</p><SignInForm /></>}
        {sync.state === 'no-server' && <p className="text-soft">No sync server at this address. Tasks stay on this device.</p>}
        {!['signed-out', 'no-server'].includes(sync.state) && (
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <span>{{ checking: 'Checking', syncing: 'Syncing', synced: 'Up to date', offline: 'Offline. Changes will sync later.', error: sync.message }[sync.state as 'synced']}</span>
            <span className="flex gap-2">
              <button type="button" className="btn" onClick={() => syncNow()}>Sync now</button>
              <button type="button" className="btn" onClick={() => signOut().catch(() => notify('Could not sign out while offline.'))}>Sign out</button>
            </span>
          </div>
        )}
      </section>

      <section className={section}>
        <h2 className="mb-2">Look and rhythm</h2>
        <label className="flex items-center justify-between gap-3 py-1.5"><span>Theme on this device</span>
          <select className="field !w-36" value={mode} onChange={(e) => { setMode(e.target.value as Theme); applyTheme(e.target.value as Theme); }}>
            <option value="dark">Dark</option><option value="light">Light</option><option value="system">Match system</option>
          </select>
        </label>
        <label className="flex items-center justify-between gap-3 py-1.5"><span>Opens on</span>
          <select className="field !w-36" value={settings.homeView} onChange={(e) => set({ homeView: e.target.value })}>
            <option value="today">Today</option><option value="inbox">Inbox</option><option value="upcoming">Upcoming</option>
          </select>
        </label>
        <label className="flex items-center justify-between gap-3 py-1.5"><span>Week starts</span>
          <select className="field !w-36" value={settings.weekStart} onChange={(e) => set({ weekStart: +e.target.value })}>
            <option value={1}>Monday</option><option value={0}>Sunday</option><option value={6}>Saturday</option>
          </select>
        </label>
        <label className="flex items-center justify-between gap-3 py-1.5"><span>Time zone</span>
          <select className="field !w-56" value={settings.timeZone || deviceZone()} onChange={(e) => set({ timeZone: e.target.value })}>
            {[...new Set([settings.timeZone, deviceZone(), ...Intl.supportedValuesOf('timeZone')])].filter(Boolean).map((z) => <option key={z}>{z}</option>)}
          </select>
        </label>
        {settings.timeZone && settings.timeZone !== deviceZone() && (
          <p className="text-soft text-sm py-1">This device is in {deviceZone()}. “Today” follows the zone above. <button type="button" className="link" onClick={() => set({ timeZone: deviceZone() })}>Use this device's zone</button></p>
        )}
        {number('Minutes in a cycle', 'cycleMin', 5, 180)}
        {number('Deep-work hours a week (0 for no goal)', 'weeklyHours', 0, 100)}
        {number('Tasks to finish a week (0 for no goal)', 'weeklyTasks', 0, 500)}
        {number('Sweep tasks untouched for (days)', 'sweepDays', 7, 365)}
      </section>

      <section className={section}>
        <h2 className="mb-2">Deep Cycle</h2>
        {cycle.connected ? <p className="text-sea">Connected. Focus buttons start a cycle.</p> : (
          <ol className="list-decimal pl-5 text-soft space-y-1">
            <li>Install Deep Cycle version 3 or later in this browser.</li>
            <li>Open the extension, then Settings.</li>
            <li>Under Deep Work Tasks, enter <code className="text-ink break-all">{location.origin}</code> and save.</li>
            <li>Reload this page.</li>
          </ol>
        )}
      </section>

      <section className={section}>
        <h2 className="mb-2">Capture from anywhere</h2>
        <p className="text-soft">With Deep Cycle connected, right-click any page, link or selection and choose “Add to Deep Work Inbox”.</p>
        <p className="text-soft mt-2">Without it, make a bookmark whose address is the text below.</p>
        <textarea className="field mt-2 text-xs font-mono" rows={3} readOnly value={bookmarklet()} aria-label="Bookmarklet" onFocus={(e) => e.target.select()} />
        <button type="button" className="btn mt-2" onClick={() => copy(bookmarklet())}>Copy bookmarklet</button>
      </section>

      <section className={section}>
        <h2 className="mb-2">Claude</h2>
        <p className="text-soft">After deployment, add <code className="text-ink break-all">{location.origin}/mcp</code> as a custom connector. Choose no sign-in, then under Request headers add <code className="text-ink">authorization</code> with the value <code className="text-ink">Bearer</code>, a space, and your Claude key. Claude can read, add, edit and complete tasks. It cannot delete. Steps are in DEPLOY.md.</p>
      </section>

      <section className={section}>
        <h2 className="mb-2">Your data</h2>
        <div className="flex gap-2 flex-wrap">
          <button type="button" className="btn" onClick={exportBackup}>Download backup</button>
          <button type="button" className="btn" onClick={() => file.current!.click()}>Restore a backup</button>
          <input ref={file} type="file" accept="application/json,.json" hidden onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            try {
              const { count, dropped } = await importBackup(f);
              notify(`Restored ${count} items${dropped ? `, leaving out ${dropped} unreadable fields` : ''}`);
            } catch (err) { notify((err as Error).message); }
          }} />
        </div>
        <p className="text-soft text-sm mt-2">A single project can be exported as CSV from its menu.</p>
      </section>
    </div>
  );
}
