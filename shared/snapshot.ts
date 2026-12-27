import { COLLECTIONS, DEFAULT_SETTINGS, type Collection, type Collections, type Patch, type Settings, type Task } from './types';

/** Read access to everything that is not deleted. Implemented by the app and by the server. */
export interface Snapshot {
  all<C extends Collection>(c: C): Collections[C][];
  get<C extends Collection>(c: C, id: string): Collections[C] | undefined;
}

const TASK_DEFAULTS: Omit<Task, 'id' | 'createdAt'> = {
  title: '', description: '', projectId: 'inbox', sectionId: null, parentId: null, order: 0, priority: 4, labels: [],
  due: null, time: null, deadline: null, recurrence: null, completedAt: null, someday: false, collapsed: false,
  plannedFor: null, planOrder: 0, estimate: 0, touchedAt: 0,
};

/** Old or partial records still behave: every field has a default. */
export const DEFAULTS: { [C in Collection]: Partial<Collections[C]> } = {
  tasks: TASK_DEFAULTS,
  projects: { name: '', color: 'cobalt', parentId: null, order: 0, view: 'list', favorite: false, archived: false },
  sections: { projectId: 'inbox', name: '', order: 0, marksDone: false, collapsed: false },
  labels: { name: '', color: 'cobalt' },
  comments: { taskId: '', body: '' },
  filters: { name: '', query: '', order: 0 },
  sessions: { taskId: '', title: '', startedAt: 0, endedAt: 0, focusMs: 0, full: false, outcome: '', note: '' },
  completions: { taskId: '', title: '', projectId: 'inbox', at: 0 },
  templates: { name: '', view: 'list', sections: [] },
  settings: DEFAULT_SETTINGS,
};

export type Entities = { [C in Collection]: Map<string, Collections[C]> };
export const emptyEntities = () => Object.fromEntries(COLLECTIONS.map((c) => [c, new Map()])) as Entities;

export const toEntity = <C extends Collection>(c: C, id: string, fields: Record<string, unknown>) =>
  ({ createdAt: 0, ...DEFAULTS[c], ...fields, id }) as Collections[C];

/** A snapshot that also shows changes not yet written, so one action can build on itself. */
export function draft(base: Snapshot) {
  const patches: Patch[] = [];
  const own = new Map<string, Record<string, unknown>>();
  const at = new Map<string, number>();
  const read = <C extends Collection>(c: C, id: string): Collections[C] | undefined => {
    const before = base.get(c, id);
    const mine = own.get(`${c}/${id}`);
    if (!mine) return before;
    const next = toEntity(c, id, { ...before, ...mine });
    return next.deleted ? undefined : next;
  };
  return {
    patches,
    get: read,
    all<C extends Collection>(c: C): Collections[C][] {
      const ids = new Set(base.all(c).map((x) => x.id));
      for (const key of own.keys()) if (key.startsWith(`${c}/`)) ids.add(key.slice(c.length + 1));
      return [...ids].map((id) => read(c, id)).filter((x): x is Collections[C] => Boolean(x));
    },
    put<C extends Collection>(c: C, id: string, f: Partial<Collections[C]>) {
      const key = `${c}/${id}`;
      own.set(key, { ...own.get(key), ...f });
      // One patch per record: an action writes under a single timestamp, so a second patch
      // for the same field would tie with the first and be dropped.
      const i = at.get(key);
      if (i === undefined) at.set(key, patches.push({ c, id, f: { ...f } }) - 1);
      else Object.assign(patches[i].f, f);
    },
  };
}

export type Draft = ReturnType<typeof draft>;

export const settingsOf = (s: Snapshot): Settings => ({ ...DEFAULT_SETTINGS, ...s.get('settings', 'user') });
