import { useSyncExternalStore } from 'react';
import type { Task } from '../../shared/types';

export interface Ask {
  title: string;
  body?: string;
  confirm: string;
  danger?: boolean;
  /** When set, the dialog asks for a line of text and passes it back. */
  input?: { value: string; placeholder: string };
  onDone: (value: string) => void;
}

export interface UiState {
  quickAdd: Partial<Task> | null;
  search: boolean;
  help: boolean;
  drawer: boolean;
  sweep: boolean;
  planner: boolean;
  cursor: string | null; // the task row the keyboard is on
  ask: Ask | null;
  /** A picker opened from the keyboard for one task. */
  picker: { kind: 'date' | 'deadline' | 'priority' | 'labels' | 'move'; id: string } | null;
  sidebar: boolean;
}

let state: UiState = {
  quickAdd: null, search: false, help: false, drawer: false, sweep: false, planner: false,
  cursor: null, ask: null, picker: null, sidebar: true,
};
const listeners = new Set<() => void>();

export const ui = () => state;
export function setUi(patch: Partial<UiState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}
export const useUi = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => state);
export const overlayOpen = () => Boolean(state.quickAdd || state.search || state.help || state.drawer || state.sweep || state.planner || state.ask || state.picker);

/* ---------- preferences kept on this device only ---------- */

export type Theme = 'dark' | 'light' | 'system';
export function readPref(key: string): string | null {
  try { return localStorage.getItem(`dwt.${key}`); } catch { return null; }
}
export function writePref(key: string, value: string) {
  try { localStorage.setItem(`dwt.${key}`, value); } catch { /* private mode: not remembered */ }
}
export const theme = (): Theme => (readPref('theme') as Theme) || 'dark';
export function applyTheme(next: Theme = theme()) {
  writePref('theme', next);
  const dark = next === 'dark' || (next === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#0F1428' : '#F4F6FC');
}
