import { useSyncExternalStore } from 'react';

export interface Route { path: string[]; query: URLSearchParams; hash: string }

const read = () => window.location.hash.slice(1) || '/';
const subscribe = (cb: () => void) => {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
};

export function parseRoute(hash: string): Route {
  const [path, query = ''] = hash.split('?');
  return { path: path.split('/').filter(Boolean), query: new URLSearchParams(query), hash };
}

export const useRoute = (): Route => parseRoute(useSyncExternalStore(subscribe, read));
export const route = () => parseRoute(read());
export const go = (to: string) => { window.location.hash = to; };

/** The task panel lives in the address, so the phone's back gesture closes it. */
export function openTask(id: string) {
  const { path, query } = route();
  const had = query.has('task');
  query.set('task', id);
  const next = `#/${path.join('/')}?${query}`;
  if (had) history.replaceState(null, '', next);
  else history.pushState({ task: true }, '', next);
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

export function closeTask() {
  const { path, query } = route();
  if (!query.has('task')) return;
  if (history.state?.task) return history.back();
  query.delete('task');
  const rest = String(query);
  history.replaceState(null, '', `#/${path.join('/')}${rest ? `?${rest}` : ''}`);
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}
