import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createTask } from '../shared/ops';
import { App } from './App';
import { startBridge } from './lib/bridge';
import { parseRoute } from './lib/router';
import { applyTheme } from './lib/ui';
import { act, loadStore, snapshot } from './store/store';
import { startSync } from './store/sync';
import './styles.css';

applyTheme();
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme());

/** The bookmarklet and share links land on #/capture?title=&url=&note= */
function captureFromAddress() {
  const { path, query } = parseRoute(location.hash.slice(1));
  if (path[0] !== 'capture') return;
  const url = /^https?:\/\//.test(query.get('url') ?? '') ? query.get('url')! : '';
  const title = (query.get('title') || query.get('note') || url).replace(/[\[\]\n]+/g, ' ').trim().slice(0, 200);
  if (!title) return;
  history.replaceState(null, '', '#/capture');
  act('Added to Inbox', (d, c) => createTask(d, c, {
    title: url && title !== url ? `[${title}](${url.replace(/\)/g, '%29')})` : title,
    description: (query.get('note') ?? '').slice(0, 5000),
  }, 'top'));
  // Only windows the bookmarklet opened may close themselves.
  if (window.opener || history.length === 1) setTimeout(() => window.close(), 1200);
}

async function start() {
  const root = createRoot(document.getElementById('root')!);
  let db;
  try {
    db = await loadStore();
  } catch {
    root.render(<p style={{ padding: 24 }}>This browser is not letting the app store data. Leave private browsing and reload.</p>);
    return;
  }
  // The server and Claude need your time zone to know what "today" is.
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  root.render(<StrictMode><App /></StrictMode>);
  captureFromAddress();
  window.addEventListener('hashchange', captureFromAddress);
  startBridge();
  await startSync(db);
  if (snapshot.get('settings', 'user')?.timeZone !== timeZone) act(null, (d) => d.put('settings', 'user', { timeZone }));
  navigator.storage?.persist?.();
  if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register('/sw.js').catch(() => {});
}
void start();
