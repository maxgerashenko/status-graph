import { describe, expect, it } from 'vitest';
import { buildViews } from '../server/model/buildViews.ts';
import { input, task, thread } from './model.fixtures.ts';

const map = (extra: Parameters<typeof input>[0]) => buildViews(input(extra)).mainThreads;

describe('thread map', () => {
  it('groups a chain under its far end, blockers first', () => {
    const [group] = map({ tasks: [task(3, { openBlockers: [2] }), task(2, { openBlockers: [1] }), task(1)] });
    expect(group).toMatchObject({ id: 'main:3', issueNumber: 3 });
    expect(group!.rows.flatMap((row) => row.issueNumbers)).toEqual([1, 2, 3]);
  });

  it('puts a task that leads to two ends only in the bigger group', () => {
    const groups = map({ tasks: [task(1), task(2, { openBlockers: [1] }), task(3, { openBlockers: [1, 4] }), task(4)] });
    const all = groups.flatMap((group) => group.rows.flatMap((row) => row.issueNumbers));
    expect([...all].sort()).toEqual([1, 2, 3, 4]);
    expect(groups[0]!.id).toBe('main:3');
  });

  it('shows a lone side branch in the group of its blocker', () => {
    const groups = map({ tasks: [task(1), task(2, { openBlockers: [1] }), task(3, { openBlockers: [2] }), task(4, { openBlockers: [1] })] });
    expect(groups.map((group) => group.id)).toEqual(['main:3']);
  });

  it('labels a group without the area prefix of the title', () => {
    const [group] = map({ tasks: [task(1), task(2, { openBlockers: [1], title: 'Billing: send the first invoice to a customer' })] });
    expect(group!.title).toBe('send the first');
  });

  it('keeps every task of a loop', () => {
    const groups = map({ tasks: [task(1, { openBlockers: [2] }), task(2, { openBlockers: [1] })] });
    expect(groups.flatMap((group) => group.rows.flatMap((row) => row.issueNumbers)).sort()).toEqual([1, 2]);
  });

  it('splits long chains into rows of at most five', () => {
    const tasks = Array.from({ length: 12 }, (_, i) => task(i + 1, { openBlockers: i ? [i] : [] }));
    const [group] = map({ tasks });
    expect(group!.rows.map((row) => row.issueNumbers)).toEqual([[1, 2, 3, 4, 5], [6, 7, 8, 9, 10], [11, 12]]);
    expect(new Set(group!.rows.map((row) => row.id)).size).toBe(3);
  });

  it('groups tasks without links under their milestone', () => {
    const groups = map({ tasks: [task(1, { milestone: 'Launch' }), task(2)] });
    expect(groups.map((group) => [group.id, group.issueNumber])).toEqual([['milestone:Launch', null], ['milestone:No milestone', null]]);
  });

  it('shows every thread at least once and every task once', () => {
    const groups = map({
      tasks: [task(1, { milestone: 'Launch' })],
      threads: [thread('a', [1]), thread('b', [1]), thread('free', []), thread('gone', [99]), thread('linked', [])],
      threadLinks: { linked: 1 },
    });
    const rows = groups.flatMap((group) => group.rows);
    expect(rows.map((row) => row.threadId).sort()).toEqual(['a', 'b', 'free', 'gone', 'linked']);
    expect(rows.flatMap((row) => row.issueNumbers)).toEqual([1]);
    expect(groups[0]!.rows.map((row) => row.threadId)).toContain('linked');
    expect(groups.at(-1)!.rows.map((row) => row.threadId)).toEqual(['free', 'gone']);
  });
});
