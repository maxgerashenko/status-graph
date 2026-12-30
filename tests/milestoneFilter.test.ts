import { describe, expect, it } from 'vitest';
import { buildViews } from '../server/model/buildViews.ts';
import { input, task, thread } from './model.fixtures.ts';

// All data here is invented.
const tasks = [
  task(1, { milestone: 'Garden', waitingBehind: [2] }),
  task(2, { milestone: 'House', openBlockers: [1] }),
  task(3, { milestone: 'House' }),
  task(4),
];

describe('leaving milestones out', () => {
  it('drops their issues from the list, the picks and the map, while a left-out blocker still blocks', () => {
    const views = buildViews(input({ tasks, leftOut: new Set(['Garden']) }));
    expect(views.tasks.map((view) => view.number)).toEqual([2, 3, 4]);
    expect(views.tasks[0]).toMatchObject({ blockedBy: [1], reason: 'blocked' });
    expect(views.picks.easy.map((pick) => pick.number)).not.toContain(1);
    expect(views.picks.easy.map((pick) => pick.number)).not.toContain(2);
    expect(views.mainThreads.flatMap((main) => main.rows.flatMap((row) => row.issueNumbers)).sort()).toEqual([2, 3, 4]);
    expect(views.filter).toEqual({ leftOut: [{ number: 1, title: tasks[0]!.title, milestone: 'Garden' }], needingYou: 0, withoutMilestone: 1 });
  });

  it('takes the empty name for issues without a milestone, and hides threads with nothing left', () => {
    const threads = [thread('gone', [4]), thread('loose', [])];
    const views = buildViews(input({ tasks, threads, leftOut: new Set(['']) }));
    expect(views.tasks.map((view) => view.number)).toEqual([1, 2, 3]);
    expect(views.threads.map((each) => each.id)).toEqual(['loose']);
  });
});
