export type Priority = 1 | 2 | 3 | 4;

export interface Base {
  id: string;
  createdAt: number;
  deleted?: boolean;
}

export interface Recurrence {
  every: number;
  unit: 'day' | 'weekday' | 'week' | 'month' | 'year';
  /** 0 = Sunday. Only used with unit 'week'. */
  days?: number[];
  /** "every!" counts from the day you finish, not the day it was due. */
  fromDone?: boolean;
}

export interface Task extends Base {
  title: string;
  description: string;
  projectId: string;
  sectionId: string | null;
  parentId: string | null;
  order: number;
  priority: Priority;
  labels: string[];
  due: string | null; // YYYY-MM-DD
  time: string | null; // HH:MM
  deadline: string | null;
  recurrence: Recurrence | null;
  completedAt: number | null;
  someday: boolean;
  collapsed: boolean;
  plannedFor: string | null;
  planOrder: number;
  estimate: number; // focus cycles, 0 = not sized
  touchedAt: number; // last time you changed it, for the weekly sweep
}

export interface Project extends Base {
  name: string;
  color: string;
  parentId: string | null;
  order: number;
  view: 'list' | 'board';
  favorite: boolean;
  archived: boolean;
}

export interface Section extends Base {
  projectId: string;
  name: string;
  order: number;
  marksDone: boolean;
  collapsed: boolean;
}

export interface Label extends Base {
  name: string;
  color: string;
}

export interface Comment extends Base {
  taskId: string;
  body: string;
}

export interface Filter extends Base {
  name: string;
  query: string;
  order: number;
}

export interface FocusSession extends Base {
  taskId: string;
  title: string;
  startedAt: number;
  endedAt: number;
  focusMs: number;
  full: boolean;
  outcome: string;
  note: string;
}

export interface Completion extends Base {
  taskId: string;
  title: string;
  projectId: string;
  at: number;
}

export interface Template extends Base {
  name: string;
  view: 'list' | 'board';
  sections: { name: string; marksDone: boolean; tasks: { title: string; depth: number }[] }[];
}

export interface Settings extends Base {
  weekStart: number; // 0 Sunday, 1 Monday
  homeView: string;
  cycleMin: number;
  breakMin: number;
  weeklyHours: number;
  weeklyTasks: number;
  sweepDays: number;
  lastSweep: number;
  timeZone: string;
}

export interface Collections {
  tasks: Task;
  projects: Project;
  sections: Section;
  labels: Label;
  comments: Comment;
  filters: Filter;
  sessions: FocusSession;
  completions: Completion;
  templates: Template;
  settings: Settings;
}

export type Collection = keyof Collections;

export const COLLECTIONS: Collection[] = [
  'tasks', 'projects', 'sections', 'labels', 'comments', 'filters', 'sessions', 'completions', 'templates', 'settings',
];

/** A change to some fields of one record, each stamped with the time it was made. */
export interface Change {
  c: Collection;
  id: string;
  f: Record<string, unknown>;
  t: Record<string, number>;
}

/** What the app wants to write; the store adds the timestamps. */
export interface Patch {
  c: Collection;
  id: string;
  f: Record<string, unknown>;
}

export const INBOX = 'inbox';

export const DEFAULT_SETTINGS: Settings = {
  id: 'user',
  createdAt: 0,
  weekStart: 1,
  homeView: 'today',
  cycleMin: 50,
  breakMin: 10,
  weeklyHours: 15,
  weeklyTasks: 30,
  sweepDays: 60,
  lastSweep: 0,
  timeZone: '',
};
