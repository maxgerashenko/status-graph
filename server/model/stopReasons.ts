import type { ResourceId, ResourceUser, StopReason, Task, Thread } from '../../shared/types.ts';
import type { ModelInput } from '../interfaces.ts';

export interface Stop {
  reason: StopReason;
  waitsForResource: ResourceId | null;
}

export function stopOf(task: Task, threads: Thread[], input: ModelInput): Stop {
  const uses = resourceUses(task.number, threads, input);
  if (needsDecision(task, threads, input) || uses.some((use) => use.state === 'waits-for-you')) return stop('decision');
  const waiting = uses.find((use) => use.state === 'waiting');
  if (waiting) return { reason: 'resource', waitsForResource: waiting.id };
  if (isWorkedOn(task, threads, input) || uses.some((use) => use.state === 'working')) return stop('working');
  return stop(task.openBlockers.length > 0 ? 'blocked' : 'idle');
}

/** The shared resources that the task, or one of its threads, holds or waits for. */
export function resourceUses(number: number, threads: Thread[], input: ModelInput): { id: ResourceId; state: ResourceUser['state'] }[] {
  const threadIds = new Set(threads.map((thread) => thread.id));
  return input.resources.flatMap((resource) => resource.users
    .filter((user) => user.issueNumbers.includes(number) || (user.threadId !== null && threadIds.has(user.threadId)))
    .map((user) => ({ id: resource.id, state: user.state })));
}

function stop(reason: StopReason): Stop {
  return { reason, waitsForResource: null };
}

function needsDecision(task: Task, threads: Thread[], input: ModelInput): boolean {
  return task.openQuestions.length > 0
    || task.labels.includes(input.project.decisionLabel)
    || threads.some((thread) => thread.state === 'needs-you')
    || input.questions.some((question) => question.issueNumbers.includes(task.number));
}

function isWorkedOn(task: Task, threads: Thread[], input: ModelInput): boolean {
  const owner = input.login.toLowerCase();
  return threads.some((thread) => thread.state === 'working')
    || task.labels.includes(input.project.inProgressLabel)
    || input.pullRequests.some((pullRequest) => pullRequest.closesIssues.includes(task.number))
    || task.assignees.some((assignee) => assignee.toLowerCase() === owner);
}
