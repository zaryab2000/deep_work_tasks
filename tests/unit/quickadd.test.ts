import { describe, expect, it } from 'vitest';
import { outline, parseDate, quickAdd } from '../../shared/quickadd';

// 27 Dec 2026 is a Sunday.
const today = '2026-12-27';
const ctx = {
  today,
  projects: [{ id: 'inbox', name: 'Inbox' }, { id: 'ai', name: '🗂️ AI' }, { id: 'airp', name: 'AI Research Projects' }],
  sections: [{ id: 's1', name: 'In progress', projectId: 'airp' }, { id: 's2', name: 'In progress', projectId: 'ai' }],
};
const parse = (text: string) => quickAdd(text, ctx);

describe('quick add', () => {
  it('reads everything in one line', () => {
    expect(parse('Draft the post tomorrow p1 #AI Research Projects /In progress @writing ~3 {5 jan}')).toMatchObject({
      title: 'Draft the post', due: '2026-12-28', priority: 1, project: 'airp', section: 's1', labels: ['writing'], estimate: 3, deadline: '2027-01-05',
    });
  });
  it('matches a project typed without its emoji and keeps other emoji', () => {
    expect(parse('🚀 launch notes #ai')).toMatchObject({ title: '🚀 launch notes', project: 'ai' });
    expect(parse('plan 🎉 #🗂️ AI today')).toMatchObject({ title: 'plan 🎉', project: 'ai', due: today });
  });
  it('leaves links alone', () => {
    const url = 'https://example.com/2026/12/28/today-p1-@x';
    expect(parse(`Read ${url}`)).toMatchObject({ title: `Read ${url}`, due: null, priority: null, labels: [] });
    expect(parse('Read [notes for monday](https://example.com/a)').due).toBeNull();
  });
  it('does not treat ordinary words as dates', () => {
    for (const text of ['We sat down with the team', 'Enjoy the sun', 'Buy a tom', 'Update P10 dashboard', 'Version 1.2 notes']) {
      expect(parse(text)).toMatchObject({ title: text, due: null, priority: null });
    }
  });
  it('reads repeats', () => {
    expect(parse('Review every monday')).toMatchObject({ title: 'Review', due: '2026-12-28', recurrence: { unit: 'week', days: [1] } });
    expect(parse('Water plants every! 3 days')).toMatchObject({ recurrence: { every: 3, unit: 'day', fromDone: true }, due: today });
    expect(parse('Standup every weekday').due).toBe('2026-12-28');
    expect(parse('Gym every mon, thu').recurrence?.days).toEqual([1, 4]);
  });
  it('reads times', () => {
    expect(parse('Call at 5pm')).toMatchObject({ title: 'Call', time: '17:00', due: today });
    expect(parse('Call 28 dec 09:30')).toMatchObject({ due: '2026-12-28', time: '09:30' });
  });
});

describe('dates', () => {
  it('understands the usual words', () => {
    expect(parseDate('today', today)).toBe(today);
    expect(parseDate('next week', today)).toBe('2026-12-28');
    expect(parseDate('in 2 weeks', today)).toBe('2027-01-10');
    expect(parseDate('fri', today)).toBe('2027-01-01');
    expect(parseDate('3 jan', today)).toBe('2027-01-03');
    expect(parseDate('31/12', today)).toBe('2026-12-31');
    expect(parseDate('31 feb', today)).toBeNull();
    expect(parseDate('soonish', today)).toBeNull();
  });
});

describe('pasted lists', () => {
  it('turns indentation and bullets into levels', () => {
    expect(outline('- Parent\n  - Child\n    Grandchild\n* Next\n\n1. Numbered')).toEqual([
      { title: 'Parent', depth: 0 }, { title: 'Child', depth: 1 }, { title: 'Grandchild', depth: 2 }, { title: 'Next', depth: 0 }, { title: 'Numbered', depth: 0 },
    ]);
  });
});
