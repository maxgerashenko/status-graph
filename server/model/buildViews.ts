import type { Task, TaskView, Thread } from '../../shared/types.ts';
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
  const tasks = input.tasks.map((task) => viewOf(task, graph, threadsOf(task.number), input));

  const picks = buildPicks({
    ready: tasks.filter((task) => task.blockedBy.length === 0 && !input.scores.get(task.number)?.notYet),
    impactWaitingBehind: (task) => graph.byNumber.get(task.number)!.waitingBehind
      .filter((number) => isImportant(input.scores.get(number)?.impact ?? 0)).length,
    resourcesNeeded: (task) => resourceUses(task.number, threadsOf(task.number), input).map((use) => use.id),
  });

  return { tasks, mainThreads: buildMainThreads(graph, input.threads, input.threadLinks), picks };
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
