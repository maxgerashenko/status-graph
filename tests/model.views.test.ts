import { describe, expect, it } from 'vitest';
import { buildViews } from '../server/model/buildViews.ts';
import { input, resource, score, task, thread } from './model.fixtures.ts';

const reasonOfFirst = (extra: Parameters<typeof input>[0]) => buildViews(input(extra)).tasks[0]!.reason;

describe('stop reasons', () => {
  it('is idle when nothing happens and blocked when it waits on an open issue', () => {
    expect(reasonOfFirst({ tasks: [task(1)] })).toBe('idle');
    expect(buildViews(input({ tasks: [task(1), task(2, { openBlockers: [1] })] })).tasks[1]!.reason).toBe('blocked');
  });

  it('asks for a decision on an open question, the label, a thread that needs you or a merge', () => {
    expect(reasonOfFirst({ tasks: [task(1, { openQuestions: [{ question: 'Which?', options: ['a'] }] })] })).toBe('decision');
    expect(reasonOfFirst({ tasks: [task(1, { labels: ['decision'] })] })).toBe('decision');
    expect(reasonOfFirst({ tasks: [task(1)], threads: [thread('a', [1], { state: 'needs-you' })] })).toBe('decision');
    expect(reasonOfFirst({
      tasks: [task(1)],
      questions: [{ id: 'merge:9', kind: 'merge', number: 9, issueNumbers: [1], question: 'Merge?', options: [], fingerprint: 'f', url: '' }],
    })).toBe('decision');
  });

  it('does not treat a risk label as a question', () => {
    expect(reasonOfFirst({ tasks: [task(1, { labels: ['critical-decision'] })] })).toBe('idle');
  });

  it('shows the shared resource it waits for', () => {
    const view = buildViews(input({
      tasks: [task(1)], threads: [thread('a', [1], { state: 'working' })],
      resources: [resource('database', [{ label: 'x', issueNumbers: [], threadId: 'a', state: 'waiting' }])],
    })).tasks[0]!;
    expect([view.reason, view.waitsForResource]).toEqual(['resource', 'database']);
  });

  it('is working for a live thread, the label, a closing pull request or an owner assignment', () => {
    expect(reasonOfFirst({ tasks: [task(1)], threads: [thread('a', [1], { state: 'working' })] })).toBe('working');
    expect(reasonOfFirst({ tasks: [task(1, { labels: ['coding'] })] })).toBe('working');
    expect(reasonOfFirst({ tasks: [task(1, { assignees: ['Owner'] })] })).toBe('working');
    expect(reasonOfFirst({
      tasks: [task(1)],
      pullRequests: [{ number: 5, title: 't', url: '', draft: true, branch: 'b', headSha: 's', labels: [], updatedAt: '', closesIssues: [1], userSteps: [], saysWait: false }],
    })).toBe('working');
  });
});

describe('task views', () => {
  it('links blockers both ways and carries the score and threads', () => {
    const views = buildViews(input({
      tasks: [task(1, { waitingBehind: [2, 3], lane: null }), task(2, { openBlockers: [1] })],
      threads: [thread('a', [1])], scores: new Map([[1, score(4)]]),
    })).tasks;
    expect(views[0]).toMatchObject({ lane: 'you', blocks: [2], freesCount: 2, impact: 4, impactReason: 'Because.', threadIds: ['a'] });
    expect(views[1]).toMatchObject({ blockedBy: [1], impact: null, impactReason: null });
  });
});

describe('picks', () => {
  const tasks = [
    task(1, { size: 'L', lane: 'cloud', waitingBehind: [4, 5] }),
    task(2, { size: 'S', lane: 'mac' }),
    task(3, { size: 'S', lane: 'you', waitingBehind: [4] }),
    task(4, { openBlockers: [1, 3] }),
    task(5, { openBlockers: [1] }),
    task(6, { size: 'S' }),
  ];
  const scores = new Map([[1, score(3)], [2, score(2)], [3, score(5)], [4, score(5)], [5, score(4)], [6, score(5, true)]]);
  const numbers = (strategy: 'easy' | 'impact' | 'parallel' | 'unblocks' | 'blocker', extra = {}) =>
    buildViews(input({ tasks, scores, ...extra })).picks[strategy].map((pick) => pick.number);

  it('orders only ready tasks by each strategy', () => {
    expect(numbers('easy')).toEqual([3, 2, 1]);
    expect(numbers('impact')).toEqual([3, 1, 2]);
    expect(numbers('unblocks')).toEqual([1, 3]);
    expect(numbers('blocker')).toEqual([1, 3]);
    expect(numbers('parallel')).toEqual([3, 1, 2]);
  });

  it('keeps parallel picks off the same shared resource', () => {
    const resources = [resource('database', [{ label: 'x', issueNumbers: [1, 3], threadId: null, state: 'working' }])];
    expect(numbers('parallel', { resources })).toEqual([3, 2]);
  });

  it('gives each pick a short lead', () => {
    const picks = buildViews(input({ tasks, scores })).picks;
    expect(picks.impact[0]!.lead).toBe('Impact 5 of 5');
    expect(picks.unblocks[0]!.lead).toBe('Unblocks the most: 2 tasks');
    expect(picks.blocker[0]!.lead).toBe('Blocks 2 important tasks');
    expect(picks.easy[0]!.lead).toBe('Small, frees 1, needs you');
    expect(picks.parallel[0]!.lead).toBe('Lane 1: you');
  });
});
