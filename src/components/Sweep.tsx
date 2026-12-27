import { useState } from 'react';
import { duration, sweepCandidates } from '../../shared/select';
import { act, today, useSettings, useStore } from '../store/store';
import { deleteTask, patchTask } from '../lib/actions';
import { setUi, useUi } from '../lib/ui';
import { Modal } from './common';
import { RichTitle } from './RichTitle';

/** One old task at a time: keep it, park it, or delete it. */
export function Sweep() {
  const { sweep } = useUi();
  return sweep ? <Body /> : null;
}

function Body() {
  const s = useStore();
  const settings = useSettings();
  const [skipped, setSkipped] = useState<string[]>([]);
  const list = sweepCandidates(s, today()).filter((t) => !skipped.includes(t.id));
  const task = list[0];
  const close = (finished: boolean) => {
    if (finished) act(null, (d) => d.put('settings', 'user', { lastSweep: Date.now() }));
    setUi({ sweep: false });
  };
  const age = task ? Math.floor((Date.now() - Math.max(task.touchedAt, task.createdAt)) / 86_400_000) : 0;
  const focused = task ? s.all('sessions').filter((x) => x.taskId === task.id).reduce((n, x) => n + x.focusMs, 0) : 0;
  const kids = task ? s.all('tasks').filter((t) => t.parentId === task.id && !t.completedAt).length : 0;

  return (
    <Modal label="Weekly sweep" onClose={() => close(false)}>
      <div className="p-5">
        {!task ? (
          <>
            <h2>Sweep done</h2>
            <p className="text-soft mt-1">Nothing left to decide this week.</p>
            <button type="button" className="btn primary mt-4" onClick={() => close(true)}>Close</button>
          </>
        ) : (
          <>
            <div className="text-soft text-sm">{list.length} left, untouched for {age} days, in {s.get('projects', task.projectId)?.name ?? 'Inbox'}</div>
            <h2 className="mt-2 break-words"><RichTitle text={task.title} /></h2>
            {task.description && <p className="text-soft mt-1 line-clamp-3">{task.description}</p>}
            {(kids > 0 || focused > 0) && <p className="text-soft text-sm mt-1">{[kids && `${kids} open sub-tasks`, focused && `${duration(focused)} focused`].filter(Boolean).join(', ')}</p>}
            <div className="grid grid-cols-3 gap-2 mt-5">
              <button type="button" className="btn" onClick={() => patchTask(task.id, {}, null)}>Keep</button>
              <button type="button" className="btn" onClick={() => patchTask(task.id, { someday: true }, 'Parked in Someday')}>Someday</button>
              <button type="button" className="btn" onClick={() => deleteTask(task.id)}>Delete</button>
            </div>
            <div className="flex justify-between mt-3 text-sm">
              <button type="button" className="link" onClick={() => setSkipped([...skipped, task.id])}>Skip</button>
              <button type="button" className="link" onClick={() => close(true)}>Finish for this week</button>
            </div>
            <p className="text-soft text-xs mt-3">Keep counts as touched, so it will not return for {settings.sweepDays} days.</p>
          </>
        )}
      </div>
    </Modal>
  );
}
