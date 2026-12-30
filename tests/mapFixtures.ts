/** Invented data for the thread map and lane strip tests. */
import type { AppState, Lane, MainThread, StopReason, TaskView, Thread } from '../shared/types.ts';

export function task(number: number, extra: Partial<TaskView> = {}): TaskView {
  return {
    number, title: `Invented task ${number}`, url: `https://example.test/${number}`, lane: 'mac', size: 'S',
    milestone: null, impact: null, impactReason: null, reason: 'idle', waitsForResource: null, blockedBy: [],
    blocks: [], freesCount: 0, steps: [], threadIds: [], updatedAt: '2026-01-01T00:00:00Z',
    createdAt: '2026-01-01T00:00:00Z', ...extra,
  };
}

export function thread(id: string, extra: Partial<Thread> = {}): Thread {
  return {
    id, source: 'mac', lane: 'mac' as Lane, title: id, state: 'working', issueNumbers: [], branch: null,
    updatedAt: '2026-01-01T00:00:00Z', url: null, lastText: null, ...extra,
  };
}

export function group(id: string, rows: number[][], extra: Partial<MainThread> = {}): MainThread {
  return {
    id, issueNumber: null, title: id,
    rows: rows.map((issueNumbers, index) => ({ id: `${id}/${index}`, threadId: null, title: `Row ${index}`, issueNumbers })),
    ...extra,
  };
}

export function appState(extra: Partial<AppState> = {}): AppState {
  return {
    project: { id: 'demo', name: 'Demo', repository: 'someone/demo' }, projects: [], checkedAt: null, checking: false,
    tasks: [], threads: [], mainThreads: [], milestones: [], hiddenThreads: 0, filter: { leftOut: [], needingYou: 0, withoutMilestone: 0 }, resources: [], questions: [], sources: [],
    picks: { easy: [], impact: [], parallel: [], unblocks: [], blocker: [] }, ...extra,
  };
}

/** 1 blocks 2 blocks 3; 4 stands alone. */
export function chainTasks(reasons: StopReason[] = []): TaskView[] {
  return [
    task(1, { blocks: [2], reason: reasons[0] ?? 'idle' }),
    task(2, { blockedBy: [1], blocks: [3], reason: 'blocked' }),
    task(3, { blockedBy: [2], reason: 'blocked' }),
    task(4, { milestone: 'Launch', lane: 'you' }),
  ];
}
