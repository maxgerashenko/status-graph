import { NO_MILESTONE_KEY, type Task, type TaskView, type Thread } from '../../shared/types.ts';
import type { ModelInput, ModelViews } from '../interfaces.ts';
import { buildGraph, type TaskGraph } from './graph.ts';
import { buildMainThreads } from './mainThreads.ts';
import { buildPicks, isImportant } from './picks.ts';
import { resourceUses, stopOf } from './stopReasons.ts';

export function buildViews(input: ModelInput): ModelViews {
  const graph = buildGraph(input.tasks);
  const threadsByIssue = new Map<number, Thread[]>();
  for (const thread of input.threads) {
    for (const number of new Set(thread.issueNumbers)) threadsByIssue.set(number, [...(threadsByIssue.get(number) ?? []), thread]);
  }
  const threadsOf = (number: number) => threadsByIssue.get(number) ?? [];
  const all = input.tasks.map((task) => viewOf(task, graph, threadsOf(task.number), input));
  // Views are made from every task first, so that a left-out blocker still blocks.
  const isLeftOut = (task: { milestone: string | null }) => input.leftOut?.has(task.milestone ?? NO_MILESTONE_KEY) ?? false;
  const tasks = all.filter((task) => !isLeftOut(task));
  const leftOut = all.filter(isLeftOut);
  const hidden = new Set(leftOut.map((task) => task.number));
  const threads = input.threads.filter((thread) => keepsSome(thread.issueNumbers, hidden));

  const picks = buildPicks({
    ready: tasks.filter((task) => task.blockedBy.length === 0 && !input.scores.get(task.number)?.notYet),
    impactWaitingBehind: (task) => graph.byNumber.get(task.number)!.waitingBehind
      .filter((number) => isImportant(input.scores.get(number)?.impact ?? 0)).length,
    resourcesNeeded: (task) => resourceUses(task.number, threadsOf(task.number), input).map((use) => use.id),
  });

  const shownGraph = hidden.size === 0 ? graph : buildGraph(input.tasks.filter((task) => !hidden.has(task.number)));
  return {
    tasks,
    threads,
    mainThreads: buildMainThreads(shownGraph, threads, input.threadLinks),
    picks,
    filter: {
      leftOut: leftOut.map(({ number, title, milestone }) => ({ number, title, milestone })),
      needingYou: leftOut.filter((task) => task.reason === 'decision').length,
      withoutMilestone: all.filter((task) => task.milestone === null).length,
    },
  };
}

/** Whether something that belongs to these issues stays: it has none, or one of them is included. */
export function keepsSome(issueNumbers: number[], leftOut: Set<number>): boolean {
  return issueNumbers.length === 0 || issueNumbers.some((number) => !leftOut.has(number));
}

function viewOf(task: Task, graph: TaskGraph, threads: Thread[], input: ModelInput): TaskView {
  const score = input.scores.get(task.number);
  return {
    number: task.number,
    title: task.title,
    url: task.url,
    lane: task.lane ?? 'you',
    size: task.size,
    milestone: task.milestone,
    impact: score?.impact ?? null,
    impactReason: score?.reason ?? null,
    ...stopOf(task, threads, input),
    blockedBy: graph.blockedBy.get(task.number)!,
    blocks: graph.blocks.get(task.number)!,
    freesCount: task.waitingBehind.length,
    steps: task.steps,
    threadIds: threads.map((thread) => thread.id),
    updatedAt: task.updatedAt,
    createdAt: task.createdAt,
  };
}
