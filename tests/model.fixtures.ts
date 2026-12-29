import type { ModelInput } from '../server/interfaces.ts';
import type { ImpactScore, Resource, Task, Thread } from '../shared/types.ts';

export function task(number: number, extra: Partial<Task> = {}): Task {
  return {
    number, title: `Invented task ${number}`, url: `https://example.test/issues/${number}`, labels: [], lane: 'cloud',
    size: 'M', milestone: null, assignees: [], createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z',
    bodyStart: '', openBlockers: [], waitingBehind: [], steps: [], openQuestions: [], ...extra,
  };
}

export function thread(id: string, issueNumbers: number[], extra: Partial<Thread> = {}): Thread {
  return {
    id, source: 'mac', lane: 'mac', title: `Thread ${id}`, state: 'stopped', issueNumbers, branch: null,
    updatedAt: '2026-01-02T00:00:00Z', url: null, lastText: null, ...extra,
  };
}

export function score(impact: number, notYet = false): ImpactScore {
  return { impact, notYet, reason: 'Because.', setByHand: false };
}

export function resource(id: Resource['id'], users: Resource['users']): Resource {
  return { id, name: id, known: true, users };
}

export function input(extra: Partial<ModelInput> = {}): ModelInput {
  return {
    project: {
      id: 'demo', name: 'Demo', repository: 'someone/demo', laneLabels: {}, sizeLabels: {},
      decisionLabel: 'decision', inProgressLabel: 'coding', folderNames: [], projectChats: [],
    },
    tasks: [], pullRequests: [], threads: [], resources: [], questions: [], scores: new Map(), login: 'owner',
    threadLinks: {}, ...extra,
  };
}
